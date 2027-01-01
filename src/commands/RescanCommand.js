import fs from 'fs-extra';
import path from 'path';
import { probeMedia } from '../library/probe.js';
import { IMPORT_CONCURRENCY } from '../library/Importer.js';
import { inOrder } from '../utils/pool.js';
import { DisplayControl } from '../display/DisplayControl.js';
import { out, fmt, ProgressBar, displayPath, formatClock, formatFps } from '../utils/output.js';
import { LOOK_PREFIX } from '../library/looks.js';
import { storeMeasure } from '../library/measure.js';
import { storeFingerprint } from '../library/similar.js';

// Fields a probe can correct; fps alone never changes what a monitor may play
const PLAYBACK_FIELDS = ['kind', 'width', 'height'];

function describeField(field, value) {
  if (value === null || value === undefined) return '?';
  if (field === 'duration') return formatClock(value);
  if (field === 'fps') return formatFps(value);
  return String(value);
}

// Probes library files again with ffprobe. By default only videos and GIFs without a frame rate
// (added before it was recorded); --all re-checks every file's kind, size, duration and frame rate. Either then
// fingerprints the items that have none (added before that, or their file replaced), for near duplicates, and measures
// those without numbers of how they look (measure.js).
export class RescanCommand {
  constructor(config, database, logger, { probe = probeMedia, control, fingerprint, measure } = {}) {
    this.config = config;
    this.database = database;
    this.logger = logger;
    this.probe = probe;
    this.fingerprint = fingerprint;
    this.measure = measure;
    this.control = control ?? new DisplayControl({ config, database });
  }

  candidates(all) {
    const media = this.database.findMedia({ downloaded: true });
    return all ? media : media.filter(item => item.kind !== 'image' && !item.fps);
  }

  async rescan(options = {}) {
    const all = Boolean(options.all);
    const items = this.candidates(all);
    const summary = { scanned: 0, updated: [], missing: [], failed: [] };
    const bar = new ProgressBar({ label: 'Rescanning', total: items.length });
    const replaced = [];
    try {
      // Probes run several at once; results are applied and printed in library order
      const probe = async media => {
        if (!await fs.pathExists(media.path)) return { missing: true };
        const info = await this.probe(media.path).catch(error => {
          this.logger.warn('Rescan probe failed', { mediaId: media.id, error: error.message });
          return null;
        });
        return { info };
      };
      for await (const { item: media, result: { missing, info } } of inOrder(items, probe, { concurrency: IMPORT_CONCURRENCY })) {
        bar.update(summary.scanned, path.basename(media.path));
        summary.scanned++;
        if (missing) {
          summary.missing.push(media);
          out.warn(`#${media.id}: missing ${displayPath(media.path)}`);
          continue;
        }
        if (!info) {
          summary.failed.push(media);
          out.error(`#${media.id}: cannot probe ${displayPath(media.path)}`);
          continue;
        }
        const changes = this.changes(media, info, all);
        if (!Object.keys(changes).length) continue;
        this.database.updateMedia(media.id, changes);
        summary.updated.push(media.id);
        if (PLAYBACK_FIELDS.some(field => field in changes)) replaced.push(media);
        out.print(`${fmt.bold(`#${media.id}`)}  ${Object.entries(changes)
          .map(([field, value]) => `${field} ${fmt.dim(describeField(field, media[field]))} → ${fmt.cyan(describeField(field, value))}`)
          .join(', ')}`);
      }
      bar.update(summary.scanned);
    } finally {
      bar.stop();
    }

    summary.fingerprinted = await this.fillIn('Fingerprinting', this.database.withoutFingerprint(), media => storeFingerprint(this.database, media, { make: this.fingerprint, logger: this.logger }));
    summary.measured = await this.fillIn('Measuring', this.database.withoutMeasure(), media => storeMeasure(this.database, media, { make: this.measure, logger: this.logger }));

    // A new kind or size can change which mode or monitor an item belongs to
    try {
      for (const media of replaced) await this.control.refreshMedia(media);
      await this.control.appendMedia(replaced.map(media => media.id));
    } catch (error) {
      out.warn(`Rescan saved; playlist update failed: ${error.message}`);
    }

    const counts = [`Scanned ${summary.scanned}`, `updated ${summary.updated.length}`,
      `missing ${summary.missing.length}`, `failed ${summary.failed.length}`].join(', ');
    if (!items.length && !summary.fingerprinted && !summary.measured) out.info(all ? 'No downloaded media to rescan' : 'Every video already has a frame rate; use --all to re-check everything');
    else if (items.length) out.print(counts);
    if (summary.fingerprinted) out.print(`Fingerprinted ${summary.fingerprinted} for near duplicates (backdrop doctor lists them)`);
    if (summary.measured) out.print(`Measured ${summary.measured} (backdrop tags ${LOOK_PREFIX} lists what they look like)`);
    if (summary.missing.length) out.detail('Missing files are left in the library; remove them with `backdrop remove <id>`');
    if (summary.failed.length) process.exitCode = 1;
    return summary;
  }

  // Slow for videos (a second or some each), so with a progress bar of its own; stopped, it goes on where it was next time
  async fillIn(label, items, store) {
    if (!items.length) return 0;
    const bar = new ProgressBar({ label, total: items.length });
    let done = 0;
    let stored = 0;
    try {
      for await (const { item, result } of inOrder(items, async media => await fs.pathExists(media.path) && store(media), { concurrency: IMPORT_CONCURRENCY })) {
        bar.update(done++, path.basename(item.path));
        if (result) stored++;
      }
      bar.update(done);
    } finally {
      bar.stop();
    }
    return stored;
  }

  // Probed values that differ from the stored ones. Without --all only a missing frame rate is filled.
  changes(media, info, all) {
    const changes = {};
    if (info.fps && info.fps !== media.fps) changes.fps = info.fps;
    if (!all) return changes;
    for (const field of [...PLAYBACK_FIELDS, 'duration']) {
      const value = info[field] ?? null;
      const stored = media[field] ?? null;
      const same = field === 'duration' && value !== null && stored !== null ? Math.abs(value - stored) < 0.5 : value === stored;
      if (!same) changes[field] = value;
    }
    if (info.kind === 'image' && media.fps) changes.fps = null;
    return changes;
  }
}
