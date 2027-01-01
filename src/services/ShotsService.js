import fs from 'fs-extra';
import { sendControl } from '../display/control.js';
import { reservedPresets } from '../display/daemon/Screensaver.js';
import { presetShotPath } from '../visualizer/PresetShots.js';
import { listedPresets } from '../visualizer/layouts.js';
import { lookInstances, presetsOf } from '../visualizer/settings.js';
import { randomModeOf, randomModes } from '../visualizer/random.js';

// How long a look gets with music playing before its picture, and how long past that one is waited for
export const SETTLE_S = 30;
const GIVE_UP_MS = 20_000;
const POLL_MS = 1000;

// Takes the screenshots of the visualizer presets one after another (`backdrop visualizer shots`): each preset is shown,
// given settle seconds with the music, and pictured by the daemon (PresetShots.take); the preset before, the automatic
// preset and random presets come back at the end, however it ends.
export class ShotsService {
  constructor({ config, control, send = sendControl, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now }) {
    Object.assign(this, { config, control, sendControl: send, sleep, now });
  }

  get dir() {
    return this.config.get().paths.thumbnails;
  }

  async mtime(name) {
    return (await fs.stat(presetShotPath(this.dir, name)).catch(() => null))?.mtimeMs ?? null;
  }

  // The presets to picture: the one named, every one (all), or those without a picture. Not the screensaver's own,
  // which show only in it, nor one that shows no visualizer.
  async names({ name = null, all = false } = {}) {
    const section = this.config.get().visualizer ?? {};
    const presets = presetsOf(section);
    if (name !== null && !presets[name]) throw new Error(`No preset ${name} (backdrop visualizer preset lists them)`);
    const reserved = reservedPresets(this.config.get(), false);
    const shows = preset => presets[preset].visible !== false && lookInstances(section, { preset, live: {} }).some(item => item.visible);
    if (name !== null) {
      if (reserved.includes(name)) throw new Error(`${name} shows only in the screensaver, which takes its screenshot by itself`);
      if (!shows(name)) throw new Error(`${name} shows no visualizer to take a screenshot of`);
      return [name];
    }
    const names = listedPresets(section).filter(preset => !reserved.includes(preset) && shows(preset));
    if (all) return names;
    const taken = await Promise.all(names.map(preset => this.mtime(preset)));
    return names.filter((preset, index) => taken[index] === null);
  }

  send(state, change) {
    const { paths } = this.config.get();
    return this.sendControl(paths.runtime, state, change, { logfile: paths.logfile });
  }

  // Resolves to [{ name, taken, reason }]. onProgress({ name, index, total }) before each, and with its result after.
  // signal: an AbortSignal that ends it after the preset showing, with everything put back.
  async run(names, { monitor = null, settle = SETTLE_S, onProgress = () => {}, signal = null } = {}) {
    const state = await this.control.state();
    if (!state.visualizer?.enabled) throw new Error('The visualizer is off (backdrop start --visualizer)');
    if (state.screensaver?.active) throw new Error('The screensaver is on; leave it first');
    if (Object.keys(state.visualizer.live ?? {}).length) throw new Error('The look has unsaved changes; save or reset them first (backdrop menu visualizer)');
    const known = (state.monitors ?? []).map(item => item.name);
    if (monitor && !known.includes(monitor)) throw new Error(`No monitor ${monitor}; the daemon shows ${known.join(', ') || 'none'}`);
    const before = { preset: state.visualizer.chosen ?? state.visualizer.preset ?? null, auto: Boolean(state.auto?.enabled), random: randomModes(state.random) };
    const randoms = [null, ...Object.keys(before.random.monitors)].map(name => ({ monitor: name, value: randomModeOf(before.random, 'presets', name) })).filter(item => item.value !== 'off');
    const setRandom = ({ monitor: name, value }) => this.send(state, { random: { what: 'presets', value, ...(name ? { monitor: name } : {}) } });
    const styles = state.visualizer.styles?.picked ?? {};
    const picked = Object.keys(styles);
    const background = state.visualizer.background ?? null;
    const results = [];
    try {
      // The presets with their own text, not the styles picked over them
      if (picked.length) await this.send(state, { styles: Object.fromEntries(picked.map(kind => [kind, null])) });
      if (background) await this.send(state, { background: null });
      // Either would switch the preset meanwhile
      if (before.auto) await this.send(state, { auto: false });
      for (const item of randoms) await setRandom({ ...item, value: 'off' });
      for (const [index, name] of names.entries()) {
        if (signal?.aborted) break;
        onProgress({ name, index, total: names.length });
        const result = { name, ...await this.shoot(state, name, { monitor, settle, signal }) };
        results.push(result);
        onProgress({ ...result, index, total: names.length, done: true });
      }
    } finally {
      await this.send(state, { ...(picked.length ? { styles } : {}), ...(background ? { background } : {}), preset: before.preset });
      for (const item of randoms) await setRandom(item);
      if (before.auto) await this.send(state, { auto: true });
    }
    return results;
  }

  async shoot(state, name, { monitor, settle, signal }) {
    const start = this.now();
    const had = await this.mtime(name);
    const taken = async () => { const mtime = await this.mtime(name); return mtime !== null && mtime !== had; };
    await this.send(state, { preset: name });
    while (this.now() - start < settle * 1000) {
      if (signal?.aborted) return { taken: false, reason: 'stopped' };
      await this.sleep(POLL_MS);
    }
    // The daemon may have taken it by itself meanwhile, as it does for any preset in force
    let reason = null;
    for (const until = this.now() + GIVE_UP_MS; !await taken();) {
      if (signal?.aborted) return { taken: false, reason: 'stopped' };
      if (reason !== null && this.now() >= until) return { taken: false, reason };
      const answer = await this.send(state, { shot: { preset: name, monitor } });
      reason = answer?.visualizer?.shot?.preset === name ? answer.visualizer.shot.reason ?? 'the picture could not be taken' : 'the daemon did not answer';
      if (!await taken()) await this.sleep(POLL_MS);
    }
    return { taken: true, reason: null };
  }
}
