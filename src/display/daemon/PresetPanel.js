import { MEASURES } from '../../library/where.js';
import { LabelWindows } from '../labelWindow.js';
import { describeMedia } from '../../utils/output.js';
import { KeysPanel } from './KeysPanel.js';

// The measures of a projectM preset, and of a wallpaper, that have a bar, each with the value that fills it: as far as most presets go, as in
// milkglass-gallery. The strongest go beyond
const BARS = { ...Object.fromEntries(Object.entries(MEASURES).filter(([name]) => name !== 'flashes').map(([name, { most }]) => [name, most])), reaction: 1 };
const TITLE_LENGTH = 48;

const short = name => (name.length > TITLE_LENGTH ? `${name.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : name);
export const ratedWords = rating => (rating === null || rating === undefined ? 'not rated' : rating === 0 ? 'skipped' : `${rating} of 3`);
const figure = number => String(Number(number.toPrecision(3)));
// 1 to 5 from red to green, by halves, as milkglass-gallery colors them
const WORTH = ['ff5f5f', 'ff875f', 'ffaf5f', 'ffd75f', 'ffff5f', 'd7ff5f', 'afff5f', '87ff5f', '5fff5f'];
const worthColor = rated => `0x${WORTH[Math.max(0, Math.min(WORTH.length - 1, Math.round((rated - 1) * 2)))]}`;

const has = (numbers, name) => Number.isFinite(numbers?.[name]);
const bars = numbers => Object.entries(BARS).filter(([name]) => has(numbers, name)).map(([name, most]) => ['bar', name, Math.max(0, Math.min(1, numbers[name] / most)), figure(numbers[name])]);

const flashesLine = ({ flashes }) => ['fact', 'flashes', `${figure(flashes)} a second`];

// The panel's lines for a wallpaper: { media, rating, measure, looks } (src/library/measure.js; measure is null when not measured)
export function wallpaperLines({ media, rating, measure, looks = [] }) {
  return [
    ['title', short(`#${media.id}  ${media.original_name ?? media.source}`)],
    ['fact', 'your rating', ratedWords(rating)],
    ['fact', 'file', describeMedia(media)],
    ...(looks.length ? [['fact', 'looks', looks.join(', ')]] : []),
    ...(measure?.colors.length ? [['swatches', 'colors', measure.colors]] : []),
    ...(measure ? bars(measure) : [['fact', 'measures', 'none yet (backdrop rescan)']]),
    ...(has(measure, 'flashes') ? [flashesLine(measure)] : [])
  ];
}

// The panel's lines (renderLabel) for a projectM preset: { preset, rating, traits, colors, numbers } as
// VisualizerManager.projectmOn gives it, or null for nothing to tell about
export function presetLines(shown) {
  if (!shown) return [['title', 'Nothing known here']];
  const { preset, rating, traits = [], colors = [], numbers } = shown;
  const facts = [['flashes', value => `${figure(value)} a second`], ['frame_ms', value => `${figure(value)} ms`, 'frame'], ['load_ms', value => `${figure(value)} ms`, 'load']];
  return [
    ['title', short(preset)],
    ['fact', 'your rating', ratedWords(rating)],
    ...(has(numbers, 'rated') && numbers.rated >= 0 ? [['fact', 'community', `${figure(numbers.rated)} of 5`, worthColor(numbers.rated)]] : []),
    ...(traits.length ? [['fact', 'traits', traits.join(', ')]] : []),
    ...(colors.length ? [['swatches', 'colors', colors]] : []),
    ...(numbers ? [] : [['fact', 'analysis', 'none (milkglass --analyze)']]),
    ...bars(numbers),
    ...facts.filter(([name]) => has(numbers, name)).map(([name, words, label = name]) => ['fact', label, words(numbers[name])])
  ];
}

// The panel of what milkglass found about the projectM preset showing, or backdrop about the wallpaper where there is none, at the bottom right of a monitor right above the
// info label, for a Daemon (passed in). It stays until it is closed, whatever has the focus, and the daemon calls update after each write of its state,
// which is when the preset or its rating may have changed.
export class PresetPanel extends KeysPanel {
  constructor(daemon, { windows = new LabelWindows({ title: 'backdrop preset panel', above: daemon.infoLabel?.windows }), ...options } = {}) {
    super(daemon, { ...options, windows });
    // What it says now and where, or null while it is off the screen
    this.said = null;
  }

  // What shows on a monitor that something is known of: { projectm }, { media } or { glava } alone, or null
  about(name) {
    const { visualizers } = this.daemon;
    const projectm = visualizers.active ? visualizers.projectmOn(name) : null;
    const media = this.daemon.screenOn?.(name)?.media;
    return projectm ? { projectm } : media ? { media } : this.glavaOn(name).length ? { glava: true } : null;
  }

  glavaOn(name) {
    return this.daemon.infoLabel?.glavaOn?.(name) ?? [];
  }

  lines(name) {
    const { database } = this.daemon;
    const { projectm = null, media, glava = false } = this.about(name) ?? {};
    const names = this.glavaOn(name);
    if (glava) return [['title', names.join(', ')]];
    const [title, ...rest] = media ? wallpaperLines({ media, rating: database.getLatestRating(media.id)?.rating, measure: database.getMeasure(media.id), looks: database.getLooks(media.id) }) : presetLines(projectm);
    return [title, ...(names.length ? [['fact', 'glava', names.join(', ')]] : []), ...rest];
  }

  image(monitor) {
    return this.render(this.lines(monitor.name), monitor);
  }

  async show(monitor) {
    // Not read yet with the label off
    await this.daemon.infoLabel?.loadGallery?.();
    const said = this.saying(monitor);
    await super.show(monitor);
    this.said = said;
  }

  saying({ name, x, y, width, height }) {
    return { lines: JSON.stringify(this.lines(name)), place: [x, y, width, height].join() };
  }

  close() {
    this.said = null;
    return super.close();
  }

  async hold(held) {
    if (held) this.said = null;
    await super.hold(held);
  }

  // Draws it again when it would say something else, takes it off a monitor that is gone or off, and back with that
  update() {
    if (!this.isOpen) return this.drawing;
    return this.queue(async () => {
      if (!this.isOpen || this.held) return;
      const { daemon, said } = this;
      const monitor = daemon.monitors.get(this.monitor);
      if (!monitor || daemon.monitorsOff?.has(this.monitor)) {
        this.said = null;
        if (said) await this.windows.hide(this.monitor);
        return;
      }
      const now = this.saying(monitor);
      if (said?.place !== now.place) await this.show(monitor);
      else if (said.lines !== now.lines) {
        this.said = now;
        await this.windows.update(monitor, await this.image(monitor));
      }
    });
  }
}
