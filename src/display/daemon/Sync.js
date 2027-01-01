import path from 'path';
import { fileURLToPath } from 'url';
import { OutageLog } from '../../utils/outageLog.js';

// How often the daemon looks for a change made here to sync (a rating, undo, speed or bounce): its log's head moving
export const SYNC_CHECK_MS = 15_000;
// A sync, or a run of its downloads, that takes longer is ended
const SYNC_TIMEOUT_MS = 15 * 60_000;
const BACKDROP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../index.js');

// Runs `backdrop sync --quiet` as a child (docs/specs/sync.md), never in the daemon's queue: within SYNC_CHECK_MS of a
// change made here, and every sync.interval_minutes for the other machine's. A failed one waits for the next interval,
// whatever changes meanwhile, so a peer that is off is not asked every 15 s. Its downloads are a child of their own
// after it, so that changes made during them still go out.
export class SyncSchedule {
  constructor(daemon, { run = null, fetch = null } = {}) {
    this.daemon = daemon;
    const sync = option => () => daemon.exec(process.execPath, [BACKDROP, 'sync', '--quiet', option], { timeout: SYNC_TIMEOUT_MS });
    this.run = run ?? sync('--no-download');
    this.fetch = fetch ?? sync('--downloads');
    this.running = null;
    this.fetching = null;
    this.outage = new OutageLog(daemon.logger, { lost: 'Sync failed', back: 'Sync works again' });
    this.lastHead = undefined;
    this.lastRun = null;
  }

  get settings() {
    return this.daemon.config.get().sync ?? {};
  }

  // The section changed (another peer, a new interval): the next tick syncs, whatever came of the last one
  reconfigure() {
    this.failed = false;
    this.lastRun = null;
  }

  // The newest change made here, or 0
  head() {
    const { database } = this.daemon;
    return database.db.prepare('SELECT MAX(seq) AS seq FROM sync_log WHERE host = ?').get(database.syncHost())?.seq ?? 0;
  }

  // Called every SYNC_CHECK_MS; returns the run it started, if any
  tick() {
    const { peer, interval_minutes: minutes = 5 } = this.settings;
    if (!peer || this.running || this.daemon.stopping) return null;
    let head;
    try {
      head = this.head();
    } catch (error) {
      this.daemon.logger.debug('Cannot read the sync log', { error: error.message });
      return null;
    }
    const now = this.daemon.now();
    const due = this.lastRun === null || now - this.lastRun >= minutes * 60_000;
    if (!due && head === this.lastHead) return null;
    // A failed run is not retried for a change: the peer is likely off until the next interval
    if (!due && this.failed) return null;
    this.lastHead = head;
    this.lastRun = now;
    this.running = Promise.resolve().then(() => this.run())
      .then(() => {
        this.failed = false;
        this.outage.up({ peer });
        this.startDownloads();
      })
      .catch(error => {
        this.failed = true;
        this.outage.down(`${peer}: ${error.message}`, { peer, error: error.message });
      })
      .finally(() => { this.running = null; });
    return this.running;
  }

  // The items kept on the other machine without a file here, unless the last sync's are still coming down
  startDownloads() {
    if (this.fetching || this.daemon.stopping || this.settings.download_kept === false) return;
    const missing = this.daemon.database.findMedia({ downloaded: false, status: 'kept' }).some(media => media.source !== 'local');
    if (!missing) return;
    this.fetching = Promise.resolve().then(() => this.fetch())
      .catch(error => this.daemon.logger.warn('Sync could not download the kept items', { error: error.message }))
      .finally(() => { this.fetching = null; });
  }
}
