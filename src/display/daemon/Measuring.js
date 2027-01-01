import os from 'node:os';
import fs from 'fs-extra';
import { storeMeasure } from '../../library/measure.js';

// How often one item is measured, and the 1-minute load per CPU over which it waits
export const MEASURE_INTERVAL_MS = 15_000;
const BUSY = 0.5;

// Measures the library items that have no numbers of how they look (src/library/measure.js), for a Daemon (passed in): those
// there before it was kept, or whose file changed. One at a time, niced, and only while the machine has room: new items
// are measured by the import and the download, and `backdrop rescan` does the rest at once.
export class Measuring {
  constructor(daemon, { measure, loadavg = os.loadavg, cpus = os.availableParallelism() } = {}) {
    Object.assign(this, { daemon, measure, loadavg, cpus });
    this.running = null;
    // Ones that could not be measured, left out for the daemon's life
    this.failed = new Set();
  }

  begin() {
    this.daemon.every(MEASURE_INTERVAL_MS, () => this.tick());
  }

  get allowed() {
    const { daemon } = this;
    return !this.running && !daemon.stopping && !daemon.encodesPaused && daemon.load.level === 'normal' && this.loadavg()[0] / this.cpus < BUSY;
  }

  // Measures the next one; whether there was any
  async tick() {
    if (!this.allowed) return false;
    const media = this.daemon.database.withoutMeasure().find(item => !this.failed.has(item.id));
    if (!media) return false;
    await this.make(media);
    return true;
  }

  // Measures one that shows and is to be evened out, whatever the load; whether it has its numbers
  async now(media) {
    while (this.running) await this.running.done;
    if (this.daemon.stopping || this.failed.has(media.id)) return false;
    return Boolean(this.daemon.database.getMeasure(media.id)) || this.make(media);
  }

  async make(media) {
    const running = new AbortController();
    this.running = running;
    let finish;
    running.done = new Promise(resolve => { finish = resolve; });
    try {
      const { database, logger } = this.daemon;
      const stored = await fs.pathExists(media.path) && await storeMeasure(database, media, { ...(this.measure ? { make: this.measure } : {}), logger, signal: running.signal });
      if (!stored) this.failed.add(media.id);
      return stored;
    } finally {
      this.running = null;
      finish();
    }
  }

  end() {
    this.running?.abort();
  }
}
