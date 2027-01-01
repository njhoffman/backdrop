import { LabelWindows } from '../labelWindow.js';
import { KeysPanel } from './KeysPanel.js';

// The measures of a projectM preset that have a bar, each with the value that fills it: as far as most presets go, as in
// milkglass-gallery. The strongest go beyond
const BARS = { brightness: 1, contrast: 1, dark: 1, color: 1.2, detail: 0.15, symmetry: 1, motion: 0.2, jerk: 1, reaction: 1 };
const TITLE_LENGTH = 48;

export const short = (name, most = TITLE_LENGTH) => (name.length > most ? `${name.slice(0, most - 1).trimEnd()}…` : name);
export const ratedWords = rating => (rating === null || rating === undefined ? 'not rated' : rating === 0 ? 'skipped' : `${rating} of 3`);
const figure = number => String(Number(number.toPrecision(3)));
// 1 to 5 from red to green, by halves, as milkglass-gallery colors them
const WORTH = ['ff5f5f', 'ff875f', 'ffaf5f', 'ffd75f', 'ffff5f', 'd7ff5f', 'afff5f', '87ff5f', '5fff5f'];
const worthColor = rated => `0x${WORTH[Math.max(0, Math.min(WORTH.length - 1, Math.round((rated - 1) * 2)))]}`;

// The panel's lines (renderLabel) for a projectM preset: { preset, rating, traits, colors, numbers } as
// VisualizerManager.projectmOn gives it, or null for none
export function presetLines(shown) {
  if (!shown) return [['title', 'No projectM preset here']];
  const { preset, rating, traits = [], colors = [], numbers } = shown;
  const has = name => Number.isFinite(numbers?.[name]);
  const facts = [['flashes', value => `${figure(value)} a second`], ['frame_ms', value => `${figure(value)} ms`, 'frame'], ['load_ms', value => `${figure(value)} ms`, 'load']];
  return [
    ['title', short(preset)],
    ['fact', 'rating', ratedWords(rating)],
    ...(has('rated') && numbers.rated >= 0 ? [['fact', 'in its file', `${figure(numbers.rated)} of 5`, worthColor(numbers.rated)]] : []),
    ...(traits.length ? [['fact', 'traits', traits.join(', ')]] : []),
    ...(colors.length ? [['swatches', 'colors', colors]] : []),
    ...(numbers ? [] : [['fact', 'analysis', 'none (milkglass --analyze)']]),
    ...Object.entries(BARS).filter(([name]) => has(name)).map(([name, most]) => ['bar', name, Math.max(0, Math.min(1, numbers[name] / most)), figure(numbers[name])]),
    ...facts.filter(([name]) => has(name)).map(([name, words, label = name]) => ['fact', label, words(numbers[name])])
  ];
}

// The panel of what milkglass found about the projectM preset showing, at the bottom left of a monitor, for a Daemon (passed
// in). It stays until it is closed, whatever has the focus, and the daemon calls update after each write of its state,
// which is when the preset or its rating may have changed.
export class PresetPanel extends KeysPanel {
  constructor(daemon, { windows = new LabelWindows({ title: 'backdrop preset panel', left: true }), ...options } = {}) {
    super(daemon, { ...options, windows });
    // What it says now and where, or null while it is off the screen
    this.said = null;
  }

  lines(name) {
    return presetLines(this.daemon.visualizers.active ? this.daemon.visualizers.projectmOn(name) : null);
  }

  image(monitor) {
    return this.render(this.lines(monitor.name), monitor);
  }

  async show(monitor) {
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
