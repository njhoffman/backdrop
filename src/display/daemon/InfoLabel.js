import { styleWords } from '../../visualizer/styles.js';
import { execFile } from 'node:child_process';
import { readGlavaVersion } from '../../visualizer/GlavaVisualizer.js';
import { readPresets } from '../../visualizer/galleryPresets.js';
import { lookLines, selectedLooks, veilName } from '../../visualizer/selectedLooks.js';
import { readRatings } from '../../visualizer/presetRatings.js';
import { randomWords } from '../../visualizer/random.js';
import { lookInstances, mainLive, monitorLive } from '../../visualizer/settings.js';
import { LabelWindows, renderLabel } from '../labelWindow.js';
import { getChosenMode } from '../Playlist.js';
import { isPicture } from '../../visualizer/SleevePages.js';
import { countFrames, Usage } from '../usage.js';
import { ratedWords } from './PresetPanel.js';

// How often the numbers on a label are taken anew
export const STATS_EVERY_MS = 3000;

// The line that names what each of them changes, marked with the shuffle icon
const RANDOM_LINES = { presets: 'preset', glava: 'visualizer', styles: 'styles', backgrounds: 'background' };
const RANDOM_WHAT = { glava: 'GLava presets' };
const randomLine = ({ what, mode }) => `${RANDOM_WHAT[what] ?? what} ${randomWords(mode)}`;
const shuffled = ([kind, text]) => [kind, text, undefined, 'shuffle'];
// A line that changes by itself all the time: it shows what it says now, but never brings the label up (change)
const QUIET = 'wallpaper';
// How long to the next, in seconds under a minute
const leftWords = ms => (ms < 60_000 ? `in ${Math.ceil(ms / 1000)} s` : `in ${Math.round(ms / 60_000)} min`);

const installedGlava = () => readGlavaVersion((file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 5000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
}));

// The label at the bottom right of each monitor naming the looks selected (display.info_label), for a Daemon (passed
// in): the backdrop preset, each visualizer's gallery look, the lyrics look and the veil, a line each, with the preset's
// rating and what changes by itself (Randomizer), and when, the wallpaper showing, and why something
// is held back; no label when none is.
// change shows it for display.info_label_seconds whenever one of them changes, always keeps it there. The daemon calls
// update after each write of its state, which is when a look may have changed. With display.info_label_stats
// under the looks are the frames a second the wallpaper and each visualizer there draw, a line each, and last how busy the
// processor and graphics card are and how full the card's memory is, taken only while a label shows.
export class InfoLabel {
  constructor(daemon, { windows = new LabelWindows(), render = renderLabel, glavaVersion = installedGlava, gallery = readPresets, usage = new Usage(), frames = countFrames } = {}) {
    Object.assign(this, { daemon, windows, render, glavaVersion, gallery, usage, frames });
    // The labels that show: each monitor's { monitor, lines, width }, and the numbers last taken
    this.shown = new Map();
    this.numbers = { fps: new Map(), cpu: null, gpu: null, memory: null };
    this.ticking = null;
    // The labels' windows went with their connection to X: shown again
    windows.onLost = () => {
      for (const name of this.shown.keys()) this.said.delete(name);
      this.shown.clear();
      this.update();
    };
    // What each monitor's label says, shown or not, and the timers that take it away
    this.said = new Map();
    this.timers = new Map();
    this.mode = 'off';
    this.held = false;
    this.updating = Promise.resolve();
  }

  get settings() {
    const { info_label: mode = 'off', info_label_seconds: seconds = 8, info_label_stats: stats = true, info_label_wallpaper: wallpaper = true } = this.daemon.config.get().display ?? {};
    return { mode, seconds, stats, wallpaper };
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
    const { mode, seconds, stats } = this.settings;
    const switched = mode !== this.mode;
    this.mode = mode;
    if (mode === 'off' || daemon.stopping) return this.clear();
    if (this.held) return;
    await this.loadGallery();
    const monitors = daemon.visualizers.active ? [...daemon.monitors.values()].filter(monitor => !daemon.monitorsOff?.has(monitor.name)) : [];
    for (const name of [...this.said.keys()].filter(name => !monitors.some(monitor => monitor.name === name))) await this.drop(name);
    for (const monitor of monitors) {
      const lines = this.linesOn(monitor.name);
      const said = JSON.stringify([lines.filter(([kind]) => kind !== QUIET), stats, monitor.x, monitor.y, monitor.width, monitor.height]);
      // The looks the daemon starts with are no change; a mode just chosen shows what it will say
      const first = !this.said.has(monitor.name) && !switched;
      if (said === this.said.get(monitor.name) && !switched) {
        const label = this.shown.get(monitor.name);
        if (label && JSON.stringify(label.lines) !== JSON.stringify(lines)) await this.redraw(monitor.name, label, lines);
        continue;
      }
      if (!lines.length) await this.drop(monitor.name);
      if (!lines.length || (mode === 'change' && first)) {
        this.said.set(monitor.name, said);
        continue;
      }
      const image = await this.render(stats ? this.withNumbers(monitor.name, lines) : lines, monitor);
      await this.windows.show(monitor, image);
      // Only now: one that failed is tried again
      this.said.set(monitor.name, said);
      this.shown.set(monitor.name, { monitor, lines, width: image.width });
      await daemon.visualizers.restack?.(monitor.name, { scan: true });
      clearTimeout(this.timers.get(monitor.name));
      this.timers.delete(monitor.name);
      if (mode === 'change') this.hideAfter(monitor.name, seconds * 1000);
    }
    this.tick();
  }

  // The next numbers, while a label shows; the first at once
  tick(ms = 0) {
    if (this.ticking) return;
    if (!this.shown.size || !this.settings.stats) {
      this.measured = false;
      return;
    }
    const timer = setTimeout(async () => {
      // The last label went meanwhile
      if (!this.shown.size) {
        this.ticking = null;
        this.tick();
        return;
      }
      const taken = await this.measure().catch(error => ({ error }));
      // Cleared, or begun again, meanwhile
      if (this.ticking !== timer) return;
      this.updating = this.updating.then(() => (this.ticking === timer && !taken.error ? this.refresh(taken) : undefined))
        .catch(error => { taken.error ??= error; });
      await this.updating;
      if (taken.error && !this.unmeasured) this.daemon.logger.warn('Info label numbers not taken', { error: taken.error.message });
      this.unmeasured = Boolean(taken.error);
      if (this.ticking !== timer) return;
      this.ticking = null;
      this.tick(STATS_EVERY_MS);
    }, ms);
    timer.unref?.();
    this.ticking = timer;
  }

  // What draws on a monitor: the wallpaper, then its visualizers, each with its window
  layersOn(name) {
    const { visualizers } = this.daemon;
    const wallpaper = this.daemon.screenOn?.(name)?.window;
    return [...(wallpaper ? [{ name: 'wallpaper', window: wallpaper }] : []),
      ...[...visualizers.entries?.values() ?? []].filter(entry => entry.window && entry.monitor.name === name).map(entry => ({ name: entry.instance.name.split('@')[0], window: entry.window }))];
  }

  async measure() {
    const windows = [...this.shown.keys()].flatMap(name => this.layersOn(name).map(layer => layer.window));
    // Counting takes a second, which is also what the other two cover the first time
    if (!this.measured) await this.usage.read();
    this.measured = true;
    const fps = await this.frames([...new Set(windows)]);
    return { fps, ...await this.usage.read() };
  }

  // The looks' lines with the numbers under them (renderLabel); a figure that cannot be had is left out, and so is what
  // stands still
  withNumbers(name, lines) {
    const { fps, ...figures } = this.numbers;
    const known = Object.entries(figures).filter(([, value]) => value !== null || !this.measured);
    const rates = this.layersOn(name).filter(layer => fps.get(layer.window)).map(layer => [String(fps.get(layer.window)), layer.name]);
    if (!rates.length) rates.push([this.measured ? '0' : '…', '']);
    return [...this.countedDown(name, lines), ...rates.map(([rate, layer], index) => [index ? null : 'fps', rate, layer]),
      ...(known.length ? [['usage', Object.fromEntries(known.map(([key, value]) => [key, value === null ? '…' : `${value}%`]))]] : [])];
  }

  async refresh(numbers) {
    this.numbers = numbers;
    // The lines anew too: a rating given from the command line writes no state
    for (const [name, label] of this.shown) await this.redraw(name, label, this.linesOn(name));
  }

  // In the window that shows
  async redraw(name, label, lines) {
    label.lines = lines;
    const image = await this.render(this.settings.stats ? this.withNumbers(name, lines) : lines, label.monitor, { minWidth: label.width });
    label.width = image.width;
    if (this.shown.get(name) === label) await this.windows.update(label.monitor, image);
  }

  // GLava's gallery presets, read once: the looks are named by them
  async loadGallery() {
    this.presets ??= await this.gallery(await this.glavaVersion()).catch(() => []);
  }

  // The look a monitor shows, as the looks' functions take it: its preset with its changes and the styles in force
  optionsOn(name) {
    const { visualizers } = this.daemon;
    const own = visualizers.settings?.monitorPresets?.[name];
    const styles = visualizers.picked ?? {};
    return own ? { preset: own, live: monitorLive(visualizers.live, name) ?? {}, ...styles } : { preset: visualizers.settings?.preset ?? null, live: mainLive(visualizers.live) ?? {}, ...styles };
  }

  // The names of the GLava looks there, for the preset panel; a gallery that could not be read names none
  glavaOn(name) {
    if (!this.daemon.visualizers.active || !this.presets) return [];
    return selectedLooks(this.daemon.config.get().visualizer, this.optionsOn(name), { gallery: this.presets, named: this.presets.length > 0 }).visualizers;
  }

  linesOn(name) {
    const { config, visualizers } = this.daemon;
    const options = this.optionsOn(name);
    const section = config.get().visualizer;
    // A wallpaper or projectM picked over the preset has no page to be read from
    const background = veilName(section, options) ?? visualizers.background ?? null;
    // How far the veil darkens the wallpaper here now (display.veil), when it does
    const level = this.daemon.dims?.veil ?? 'off';
    const darker = background?.startsWith('cover') || background?.startsWith('artist') ? 0 : this.daemon.dims?.veilDim(null, name) ?? 0;
    const looks = lookLines(selectedLooks(section, options, { gallery: this.presets ?? [], named: Boolean(this.presets?.length) }));
    const rating = readRatings(this.daemon.database)[options.preset];
    // Under the preset, which comes first
    if (rating !== undefined) looks.splice(1, 0, ['rating', `${rating} of 3`]);
    const styled = styleWords(this.daemon.styles?.picked);
    const instances = lookInstances(section, options);
    const engines = instances.filter(item => item.visible).map(item => item.engine);
    const random = this.randomOn(name, engines);
    const marked = random.map(({ what }) => RANDOM_LINES[what]);
    // Changes over the preset that are in no preset yet; a gallery look picked at random is none of the user's
    const glava = marked.includes('visualizer') ? instances.filter(item => item.engine === 'glava').map(item => item.name) : [];
    const unsaved = Object.entries(options.live).some(([key, changes]) => !glava.includes(key) && Object.keys(changes ?? {}).length);
    if (unsaved && looks[0]?.[0] === 'preset') looks[0] = ['preset', `${looks[0][1]} *`];
    return [...looks, ...(styled && engines.includes('sleeve') ? [['styles', styled]] : []), ...(background ? [['background', background]] : [])].map(line => (marked.includes(line[0]) ? shuffled(line) : line))
      .concat(darker ? [['veil', `${level}, ${darker}% darker`]] : [], this.showingOn(name), random.map((item, index) => (index ? [null, randomLine(item)] : shuffled(['random', randomLine(item)]))), this.reasonsOn(name));
  }

  // The wallpaper showing there, with its rating
  showingOn(name) {
    const { daemon } = this;
    const screen = this.settings.wallpaper ? daemon.screenOn?.(name) : null;
    const media = screen?.media;
    return media ? [['wallpaper', `#${media.id}, ${ratedWords(daemon.database.getLatestRating(media.id)?.rating)}`]] : screen?.stream ? [['wallpaper', 'stream']] : [];
  }

  // What the load, the battery or a missing GPU holds back there, and why
  reasonsOn(name) {
    const { daemon } = this;
    const busy = (daemon.load?.level ?? 'normal') !== 'normal';
    const covers = daemon.visualizers.lightened && [...daemon.visualizers.entries?.values() ?? []]
      .some(({ monitor, instance }) => monitor.name === name && (isPicture(instance.sleeve?.background) || isPicture(instance.sleeve?.lyricsBackground)));
    const images = (busy || daemon.power?.holdsImages) && daemon.screenOn?.(name) && getChosenMode(daemon.database) !== 'image';
    const held = [...(images ? [['images only', busy ? 'the machine is busy' : 'on battery']] : []),
      ...(covers ? [['covers still', busy ? 'the machine is busy' : 'drawn without the GPU']] : [])];
    return [...new Set(held.map(([, why]) => why))].map(why => ['limited', `${held.filter(item => item[1] === why).map(([what]) => what).join(', ')}: ${why}`]);
  }

  // What changes by itself there
  randomOn(name, engines) {
    return (this.daemon.randomizer?.on(name) ?? []).filter(({ what }) => what === 'presets' || (what === 'backgrounds' ? engines.length > 0 : engines.includes(what === 'glava' ? 'glava' : 'sleeve')));
  }

  // The random lines with how long to the next one, for a label that is drawn anew every few seconds
  countedDown(name, lines) {
    const left = new Map((this.daemon.randomizer?.on(name) ?? []).filter(item => item.left !== null).map(item => [randomLine(item), leftWords(item.left)]));
    return lines.map(([kind, text, ...rest]) => ((kind === 'random' || kind === null) && left.has(text) ? [kind, `${text}, ${left.get(text)}`, ...rest] : [kind, text, ...rest]));
  }

  hideAfter(name, ms) {
    const timer = setTimeout(() => {
      this.timers.delete(name);
      this.shown.delete(name);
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
    this.shown.delete(name);
    await this.windows.hide(name);
  }

  async clear() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.said.clear();
    this.shown.clear();
    clearTimeout(this.ticking);
    this.ticking = null;
    this.measured = false;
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
