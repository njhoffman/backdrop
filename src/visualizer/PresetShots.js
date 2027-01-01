import fs from 'fs-extra';
import path from 'path';

// Screenshots of the visualizer presets for the rofi menu and the web page (docs/specs/visualizer.md): once a preset
// has been in force for DELAY_MS with sound playing, no menu changes over it and the visualizer showing, the daemon
// grabs a monitor that nothing but backdrop's own windows covers (dock bars cropped off) and keeps it as
// visualizer-<preset>.jpg in the thumbnail folder. A monitor covered at that point is looked at again every
// DELAY_MS for as long as the conditions hold; each preset switch, or edit of the preset in force in the config
// file, takes one screenshot, replacing the last.

export const DELAY_MS = 30000;
const TICK_MS = 5000;
// 16:9 on the usual monitors, large enough for the menu's banner and the web page's cards
const WIDTH = 960;

// With / (and %, keeping names apart) encoded, a preset named with / or .. stays one file in dir; other names are as they were
export function presetShotPath(dir, name) {
  return path.join(dir, `visualizer-${String(name).replace(/%/g, '%25').replace(/\//g, '%2F')}.jpg`);
}

// The screenshot of a preset: { path, mtime } (mtime in ms), or null when none has been taken
export async function presetShot(dir, name) {
  const file = presetShotPath(dir, name);
  const stat = await fs.stat(file).catch(() => null);
  return stat?.isFile() ? { path: file, mtime: Math.round(stat.mtimeMs) } : null;
}

export class PresetShots {
  // manager is the VisualizerManager; exec runs ffmpeg; display is the X display to grab ($DISPLAY)
  constructor({ manager, exec, logger, now = Date.now, delay = DELAY_MS, tick = TICK_MS, display = process.env.DISPLAY ?? ':0' }) {
    Object.assign(this, { manager, exec, logger, now, delay, tick, display });
    this.timer = null;
    // The preset the conditions hold for, since when, and when to look next
    this.key = null;
    this.since = 0;
    this.nextTry = 0;
    // The preset last captured; another capture waits for a switch away from it
    this.taken = null;
    this.busy = false;
  }

  // Whether the section asks for screenshots of the preset in force
  get wanted() {
    const settings = this.manager.settings;
    return Boolean(settings?.screenshots && settings.preset) && this.manager.active && !this.manager.stopping;
  }

  // Starts or stops the ticks as the settings want them; the manager calls it after each configure
  update() {
    if (this.wanted && !this.timer) {
      this.timer = setInterval(() => this.check(), this.tick);
      this.timer.unref?.();
    } else if (!this.wanted) {
      this.stop();
    }
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.key = null;
  }

  // The preset the conditions hold for now, or null: wanted, not suspended for the load, no menu changes, sound
  // playing (or no way to tell, with audio: fifo), no instance idling in silence and an instance running with its
  // window found
  current() {
    return this.blocker() === null ? this.manager.settings.preset : null;
  }

  // Why no screenshot of the preset in force can be taken now, or null when nothing stands in the way
  // asked: even with visualizer.screenshots off
  blocker({ asked = false } = {}) {
    const manager = this.manager;
    if (!(asked ? manager.active && manager.settings?.preset && !manager.stopping : this.wanted)) return 'not wanted';
    if (manager.suspended) return 'suspended for the load';
    // Covers stand still, or are a plain color, under load: not what the preset looks like
    if (manager.loadLightened) return 'covers held still for the load';
    if (Object.keys(manager.live ?? {}).length) return 'menu changes over the preset';
    if (manager.styles) return 'styles picked over the preset';
    if (manager.background) return 'a background picked over the preset';
    const playing = manager.settings.audio === 'fifo' ? manager.audio.playing !== false : manager.audio.playing === true;
    if (!playing) return 'no sound playing';
    // An instance paused for silence of its own (GLava's setidle, milkglass's --idle) draws nothing, or black: the sound
    // here can still be playing while a relayed stream is quiet between songs
    if ([...manager.entries.values()].some(entry => entry.idle && manager.current(entry))) return 'an instance idles in silence';
    return this.monitorsShowing().length ? null : 'no instance running with its window found';
  }

  // Says once a preset why its screenshot waits, once it has waited the delay: what stands in the way, or the window
  // covering each monitor (the logger's info, since a preset left without one otherwise says nothing)
  noteWait(preset, reason, details = {}) {
    const note = `${preset}\n${reason}`;
    if (!preset || this.noted === note || this.now() - (this.waitSince ?? this.now()) < this.delay) return;
    this.noted = note;
    this.logger.info('Visualizer preset screenshot waits', { preset, reason, ...details });
  }

  // The monitors with a running instance whose window is found, in the daemon's order; not one given its own preset,
  // which shows another look than the preset in force
  monitorsShowing() {
    const own = this.manager.settings?.monitorPresets ?? {};
    const names = new Set([...this.manager.entries.values()].filter(entry => entry.window && this.manager.current(entry) && !entry.instance?.monitor).map(entry => entry.monitor.name));
    return [...this.manager.monitors.keys()].filter(name => names.has(name) && !Object.hasOwn(own, name));
  }

  // What a screenshot shows: the preset and its look as the file sets it (the manager's fileLook), so editing the
  // preset in force takes another, as a switch does
  lookKey(preset) {
    return preset ? `${preset}\n${this.manager.look ?? ''}` : null;
  }

  async check() {
    const preset = this.current();
    const key = this.lookKey(preset);
    const time = this.now();
    // How long the preset in force has gone without a screenshot, for noteWait
    const inForce = this.wanted ? this.manager.settings.preset : null;
    if (inForce !== this.waitPreset) Object.assign(this, { waitPreset: inForce, waitSince: time });
    if (!preset && inForce && this.taken !== this.lookKey(inForce)) this.noteWait(inForce, this.blocker());
    if (key !== this.key) {
      Object.assign(this, { key, since: time, nextTry: time + this.delay });
      // A pause leaves the mark, so the same preset is not taken again when the sound comes back
      if (key && key !== this.taken) this.taken = null;
    }
    if (!key || this.taken === key || this.busy || time < this.nextTry) return false;
    this.busy = true;
    try {
      this.passing = false;
      const done = await this.capture(preset);
      if (done) this.taken = key;
      else this.nextTry = this.now() + (this.passing ? this.tick : this.delay);
      return done;
    } finally {
      this.busy = false;
    }
  }

  // A screenshot asked for (`backdrop visualizer shots`), of the preset in force, on monitor or the first nothing covers:
  // { preset, taken, reason }, also kept for the daemon's state
  async take({ preset, monitor = null }) {
    const inForce = this.manager.settings?.preset ?? null;
    const reason = preset !== inForce ? `${inForce ?? 'no preset'} is in force` : this.busy ? 'another is being taken' : this.blocker({ asked: true });
    if (reason) return (this.last = { preset, taken: false, reason });
    this.busy = true;
    const key = this.key;
    this.key = this.lookKey(preset);
    try {
      const taken = await this.capture(preset, { only: monitor, asked: true });
      if (taken) this.taken = this.key;
      const covering = this.covered?.[0];
      return (this.last = { preset, taken, reason: taken ? null : covering ? `${covering.monitor} is covered by ${covering.title ?? covering.window}` : `${monitor ?? 'every monitor'} is covered, or shows no visualizer` });
    } finally {
      if (!this.last?.taken) this.key = key;
      this.busy = false;
    }
  }

  // Grabs the first monitor nothing covers; false when every one is covered or the grab failed
  async capture(preset, { only = null, asked = false } = {}) {
    const manager = this.manager;
    const covered = [];
    this.covered = covered;
    for (const name of this.monitorsShowing().filter(item => only === null || item === only)) {
      const monitor = manager.monitors.get(name);
      if (!monitor) continue;
      let area = null;
      try {
        area = await manager.x11(async x => {
          const own = new Set();
          const wallpaper = await manager.wallpaperWindow(name, x);
          if (wallpaper) own.add(wallpaper);
          for (const entry of manager.monitorEntries(name)) {
            if (entry.window && manager.current(entry)) own.add(await x.topLevel(entry.window).catch(() => entry.window));
          }
          for (const overlay of manager.overlaysOn(name)) own.add(overlay.window);
          const uncovered = await x.uncoveredArea(monitor, own);
          if (!uncovered && x.covering) {
            covered.push({ monitor: name, window: `0x${x.covering.toString(16)}`, title: x.windowName ? await x.windowName(x.covering).catch(() => null) : null,
              ...(x.passing ? { popup: true } : {}) });
          }
          return uncovered;
        });
      } catch (error) {
        this.logger.warn('Failed to look at the monitor for a preset screenshot', { monitor: name, error: error.message });
        continue;
      }
      if (!area) continue;
      // The preset or its look may have changed while the windows were looked at
      if ((asked ? this.manager.settings?.preset : this.current()) !== preset || this.lookKey(preset) !== this.key) return false;
      return this.grab(preset, name, area);
    }
    this.logger.debug('Every monitor is covered, no preset screenshot yet', { preset });
    this.noteWait(preset, 'every monitor covered', { covered });
    // Covered only by notification popups, which go by themselves: looked at again at the next tick, not a delay
    // later (backdrop's own for each projectM preset come every preset's duration, in step with the delay)
    this.passing = covered.length > 0 && covered.every(item => item.popup);
    return false;
  }

  async grab(preset, monitor, area) {
    const dir = this.manager.config.get().paths.thumbnails;
    const target = presetShotPath(dir, preset);
    const partial = `${target}.${process.pid}.jpg`;
    try {
      await fs.ensureDir(dir);
      await this.manager.beforeShot?.();
      await this.exec('nice', ['-n', '19', 'ffmpeg', '-v', 'error', '-y', '-f', 'x11grab', '-draw_mouse', '0',
        '-video_size', `${area.width}x${area.height}`, '-i', `${this.display}+${area.x},${area.y}`,
        '-frames:v', '1', '-vf', `scale=${WIDTH}:-2`, '-q:v', '3', partial]);
      await fs.rename(partial, target);
      this.logger.info('Visualizer preset screenshot taken', { preset, monitor });
      return true;
    } catch (error) {
      await fs.remove(partial).catch(() => {});
      this.logger.warn('Visualizer preset screenshot failed', { preset, monitor, error: error.message });
      return false;
    } finally {
      await this.manager.afterShot?.();
    }
  }
}
