import { execFile } from 'node:child_process';
import { readGlavaVersion } from '../../visualizer/GlavaVisualizer.js';
import { readPresets } from '../../visualizer/galleryPresets.js';
import { lookLines, selectedLooks } from '../../visualizer/selectedLooks.js';
import { mainLive, monitorLive } from '../../visualizer/settings.js';
import { LabelWindows, renderLabel } from '../labelWindow.js';

const installedGlava = () => readGlavaVersion((file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 5000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
}));

// The label at the bottom right of each monitor naming the looks selected (display.info_label), for a Daemon (passed
// in): the backdrop preset, each visualizer's gallery look and the lyrics look, a line each; no label when none is.
// change shows it for display.info_label_seconds whenever one of them changes, always keeps it there. The daemon calls
// update after each write of its state, which is when a look may have changed.
export class InfoLabel {
  constructor(daemon, { windows = new LabelWindows(), render = renderLabel, glavaVersion = installedGlava, gallery = readPresets } = {}) {
    Object.assign(this, { daemon, windows, render, glavaVersion, gallery });
    // What each monitor's label says, shown or not, and the timers that take it away
    this.said = new Map();
    this.timers = new Map();
    this.mode = 'off';
    this.held = false;
    this.updating = Promise.resolve();
  }

  get settings() {
    const { info_label: mode = 'off', info_label_seconds: seconds = 8 } = this.daemon.config.get().display ?? {};
    return { mode, seconds };
  }

  // One at a time; a failure (no X, no ffmpeg) is logged once until it works again
  update() {
    if (this.settings.mode === 'off' && this.mode === 'off') return this.updating;
    this.updating = this.updating.then(() => this.apply()).then(() => { this.failed = false; }, error => {
      if (!this.failed) this.daemon.logger.warn('Info label failed', { error: error.message });
      this.failed = true;
    });
    return this.updating;
  }

  async apply() {
    const { daemon } = this;
    const { mode, seconds } = this.settings;
    const switched = mode !== this.mode;
    this.mode = mode;
    if (mode === 'off' || daemon.stopping) return this.clear();
    if (this.held) return;
    this.presets ??= await this.gallery(await this.glavaVersion()).catch(() => []);
    const monitors = daemon.visualizers.active ? [...daemon.monitors.values()].filter(monitor => !daemon.monitorsOff?.has(monitor.name)) : [];
    for (const name of [...this.said.keys()].filter(name => !monitors.some(monitor => monitor.name === name))) await this.drop(name);
    for (const monitor of monitors) {
      const lines = this.linesOn(monitor.name);
      const said = JSON.stringify([lines, monitor.x, monitor.y, monitor.width, monitor.height]);
      // The looks the daemon starts with are no change; a mode just chosen shows what it will say
      const first = !this.said.has(monitor.name) && !switched;
      if (said === this.said.get(monitor.name) && !switched) continue;
      if (!lines.length) await this.drop(monitor.name);
      this.said.set(monitor.name, said);
      if (!lines.length || (mode === 'change' && first)) continue;
      await this.windows.show(monitor, await this.render(lines, monitor));
      await daemon.visualizers.restack?.(monitor.name, { scan: true });
      clearTimeout(this.timers.get(monitor.name));
      this.timers.delete(monitor.name);
      if (mode === 'change') this.hideAfter(monitor.name, seconds * 1000);
    }
  }

  linesOn(name) {
    const { config, visualizers } = this.daemon;
    const own = visualizers.settings?.monitorPresets?.[name];
    const options = own ? { preset: own, live: monitorLive(visualizers.live, name) ?? {} } : { preset: visualizers.settings?.preset ?? null, live: mainLive(visualizers.live) ?? {} };
    return lookLines(selectedLooks(config.get().visualizer, options, { gallery: this.presets }));
  }

  hideAfter(name, ms) {
    const timer = setTimeout(() => {
      this.timers.delete(name);
      this.updating = this.updating.then(() => this.windows.hide(name, { fade: true }))
        .catch(error => this.daemon.logger.warn('Info label failed', { error: error.message }));
    }, ms);
    timer.unref?.();
    this.timers.set(name, timer);
  }

  async drop(name) {
    clearTimeout(this.timers.get(name));
    this.timers.delete(name);
    this.said.delete(name);
    await this.windows.hide(name);
  }

  async clear() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.said.clear();
    await this.windows.close();
  }

  // Off the screen while a preset's screenshot is taken, and back after
  async hold(held) {
    if (this.held === held || this.mode === 'off') return;
    await this.updating;
    this.held = held;
    if (held) await this.clear();
    else {
      // As switched to, so that always shows it again; change stays quiet
      if (this.mode === 'always') this.mode = 'held';
      await this.update();
    }
  }

  async stop() {
    await this.updating;
    await this.clear();
  }
}
