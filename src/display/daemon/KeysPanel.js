import { LabelWindows, renderLabel } from '../labelWindow.js';

// How long a pressed key stays lit once what it does is done
export const LIT_MS = 300;

// The panel of keys, drawn as the info label is, in the middle of a monitor: each key with what it does, and the one pressed lit
// while it is done (red when nothing came of it). For a Daemon (passed in); VisualizerKeys opens, closes and lights it.
export class KeysPanel {
  // rows(monitor): its lines, as [[{ id, text }], words], or a line of renderLabel's
  constructor(daemon, { rows, windows = new LabelWindows({ title: 'backdrop keys', middle: true }), render = renderLabel, litMs = LIT_MS }) {
    Object.assign(this, { daemon, rows, windows, render, litMs });
    this.monitor = null;
    this.width = 0;
    // The key that is lit: { id, failed }
    this.lit = null;
    this.held = false;
    this.drawing = Promise.resolve();
    // Gone with its connection to X: opened again with the next ?
    windows.onLost = () => { this.monitor = null; };
  }

  get isOpen() {
    return this.monitor !== null;
  }

  // One after another; a failure (no X, no ffmpeg) leaves it closed
  queue(work) {
    this.drawing = this.drawing.then(work).catch(error => {
      this.monitor = null;
      this.daemon.logger.warn(`The ${this.windows.title ?? 'panel'} failed`, { error: error.message });
    });
    return this.drawing;
  }

  image(monitor, litOf = id => (this.lit?.id === id ? (this.lit.failed ? 'failed' : 'done') : null)) {
    const lines = this.rows(monitor.name).map(row => (typeof row[0] === 'string' ? row : ['keys', row[0].map(key => ({ ...key, lit: litOf(key.id) })), row[1]]));
    return this.render(lines, monitor, { minWidth: this.width });
  }

  // On a monitor, in place of the one on another
  open(name) {
    const monitor = this.daemon.monitors.get(name);
    if (!monitor) return this.drawing;
    const before = this.monitor;
    this.monitor = name;
    if (before !== name) this.width = 0;
    return this.queue(async () => {
      if (before && before !== name) await this.windows.hide(before);
      if (this.monitor !== name || this.held) return;
      await this.show(monitor);
      // Every key lit, for nothing but to have the pieces drawn (renderLabel keeps them): a press then shows at once
      await this.image(monitor, () => 'done');
    });
  }

  async show(monitor) {
    const image = await this.image(monitor);
    this.width = image.width;
    await this.windows.show(monitor, image);
    await this.daemon.visualizers.restack?.(monitor.name, { scan: true });
  }

  close() {
    if (!this.isOpen) return this.drawing;
    this.monitor = null;
    this.lit = null;
    return this.queue(() => this.windows.close());
  }

  // Draws it again in its window
  draw() {
    return this.queue(async () => {
      const monitor = this.daemon.monitors.get(this.monitor);
      if (!monitor || this.held) return;
      const image = await this.image(monitor);
      this.width = image.width;
      await this.windows.update(monitor, image);
    });
  }

  // Lights a key while work runs, which answers false or fails when nothing came of it
  async light(id, work) {
    if (!this.isOpen) return work();
    const lit = { id, failed: false };
    this.lit = lit;
    let shown = this.draw();
    try {
      if (await work() === false) lit.failed = true;
    } catch (error) {
      lit.failed = true;
      throw error;
    } finally {
      if (lit.failed && this.lit === lit) shown = this.draw();
      // From when it is on the screen, or a short action would not be seen
      shown.then(() => {
        setTimeout(() => {
          // Another key was pressed meanwhile
          if (this.lit !== lit) return;
          this.lit = null;
          this.draw();
        }, this.litMs).unref?.();
      });
    }
  }

  // Off the screen while a screenshot of a preset is taken, and back after
  async hold(held) {
    if (this.held === held) return;
    this.held = held;
    if (!this.isOpen) return;
    await this.queue(async () => {
      const monitor = this.daemon.monitors.get(this.monitor);
      if (held) await this.windows.close();
      else if (monitor) await this.show(monitor);
    });
  }
}
