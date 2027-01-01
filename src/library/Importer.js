import crypto from 'crypto';
import fs from 'fs-extra';
import path from 'path';
import { pipeline } from 'stream/promises';
import { MEDIA_EXTENSIONS, ffprobeVersion, probeMedia, meetsMinimum, UnsupportedMedia } from './probe.js';
import { inOrder } from '../utils/pool.js';
import { ImportLock, importLockPath } from './importLock.js';
import { fingerprint as fingerprintOf } from './similar.js';
import { measure as measureOf } from './measure.js';

export const LOCAL_SOURCE = 'local';

// Files hashed and probed at once; ffprobe spends most of its ~0.2s per file starting up
export const IMPORT_CONCURRENCY = 4;

export async function hashFile(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

function isInside(file, dir) {
  const relative = path.relative(dir, file);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// Outcomes `import --retry` checks again although the file is unchanged
// How long after a failed import of a file the next run tries it again
const FAILED_AGAIN_MS = 3600_000;
export const RETRIED_STATUSES = ['unsupported', 'too_small', 'failed'];

function emptySummary() {
  return { locked: false, scanned: 0, unchanged: 0, recent: 0, imported: [], restored: [], duplicates: 0, tooSmall: 0, unsupported: 0, failed: 0 };
}

// Copies approved local media into the library as local-<n>.<ext>, kept with the default rating.
// Each source file's size and mtime are recorded, so unchanged files are skipped on later runs.
export class Importer {
  constructor({ config, database, logger, probe = probeMedia, probeVersion = ffprobeVersion, lock, fingerprint = fingerprintOf, measure = measureOf, now = Date.now }) {
    this.now = now;
    this.config = config;
    this.database = database;
    this.logger = logger;
    this.probe = probe;
    this.probeVersion = probeVersion;
    this.fingerprint = fingerprint;
    this.measure = measure;
    // The FFmpeg version of the run in progress (null when ffprobe does not say), recorded with each file
    this.version = null;
    // The files of the run in progress that were given by name rather than found in a folder
    this.named = new Set();
    this.lock = lock ?? new ImportLock(importLockPath(config));
  }

  // The media files under each import folder (or each file given), sorted. Hidden names are skipped, and so is anything
  // in the library's own media and trash folders.
  async findFiles(dirs) {
    const { media, trash } = this.config.get().paths;
    const files = [];
    this.named.clear();

    for (const dir of dirs) {
      let stat;
      try {
        stat = await fs.promises.stat(dir);
      } catch {
        this.logger.warn('Import directory does not exist', { dir });
        continue;
      }
      // One file given (backdrop import ~/Downloads/clip.mp4)
      if (!stat.isDirectory()) {
        if (stat.isFile() && MEDIA_EXTENSIONS.includes(path.extname(dir).toLowerCase()) && !isInside(dir, media) && !isInside(dir, trash)) {
          files.push(dir);
          this.named.add(dir);
        }
        else this.logger.warn('Not a media file to import', { file: dir });
        continue;
      }
      await this.walk(dir, dir, files, { media, trash, visited: new Set() });
    }
    return [...new Set(files)].sort();
  }

  // Collects a folder's media files, its subfolders' too. A folder that cannot be read is logged and skipped, not
  // the whole import. A linked folder is followed once per real folder (a loop ends there), and not when it holds
  // the import folder itself (a link to .. or ~) or lies in the library's media or trash.
  async walk(root, dir, files, context) {
    const { media, trash, visited } = context;
    let real;
    try {
      real = await fs.promises.realpath(dir);
    } catch (error) {
      this.logger.warn('Skipped a broken link in an import folder', { file: dir, error: error.message });
      return;
    }
    if (visited.has(real) || isInside(real, media) || isInside(real, trash)) return;
    visited.add(real);
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (error) {
      this.logger.warn('Skipped a folder the import cannot read', { dir, error: error.message });
      return;
    }
    // In name order, so which of two links to one folder is followed does not depend on the filesystem
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await this.walk(root, file, files, context);
      } else if (entry.isSymbolicLink()) {
        const target = await fs.promises.stat(file).catch(() => null);
        if (target?.isDirectory()) {
          const targetReal = await fs.promises.realpath(file).catch(() => null);
          if (targetReal && isInside(await fs.promises.realpath(root), targetReal)) {
            this.logger.warn('Skipped a link to a folder holding the import folder', { file, target: targetReal });
            continue;
          }
          await this.walk(root, file, files, context);
        } else if (MEDIA_EXTENSIONS.includes(path.extname(entry.name).toLowerCase()) && await this.linksToFile(file, { media, trash })) {
          files.push(file);
        }
      } else if (entry.isFile() && MEDIA_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())
        && !isInside(file, media) && !isInside(file, trash)) {
        files.push(file);
      }
    }
  }

  // A link in an import folder (a curated folder of links, say) is imported when it reaches a regular file outside
  // the library; a broken one is logged and left
  async linksToFile(file, { media, trash }) {
    try {
      const target = await fs.promises.realpath(file);
      if (isInside(target, media) || isInside(target, trash)) return false;
      return (await fs.promises.stat(target)).isFile();
    } catch (error) {
      this.logger.warn('Skipped a broken link in an import folder', { file, error: error.message });
      return false;
    }
  }

  // resolution: the monitor the default rating is recorded against (e.g. '2304x1296'), or null.
  // shouldStop: checked between files so a stopping daemon does not wait for a long import.
  // onStart(total) runs once the file list is known; onFile(file, outcome, done) after each file.
  // concurrency: files hashed and probed at once. They are added to the library one at a time in path
  // order, so local-<n> numbers follow the file names and duplicates within a run are caught.
  // settle: files changed less than this many ms ago are left alone (status 'recent', not recorded), so a
  // watched folder does not import a file that is still being copied in.
  // Only one import runs at a time: whenLocked 'wait' waits for another process's import to finish
  // (calling onWait(holder) once), 'skip' returns at once with summary.locked set.
  async importDirs(dirs, { whenLocked = 'wait', onWait = () => {}, ...options } = {}) {
    const acquired = whenLocked === 'skip'
      ? this.lock.tryAcquire()
      : await this.lock.acquire({ onWait, shouldStop: options.shouldStop });
    if (!acquired) {
      this.logger.info('Import skipped: another import is running', { holder: this.lock.holder()?.pid ?? null });
      return { ...emptySummary(), locked: true };
    }
    try {
      return await this.importLocked(dirs, options);
    } finally {
      this.lock.release();
    }
  }

  // retry: probe files recorded as unsupported, too small or failed again although they are unchanged
  async importLocked(dirs, { resolution = null, shouldStop = () => false, onStart = () => {}, onFile = () => {}, concurrency = IMPORT_CONCURRENCY, settle = 0, retry = false } = {}) {
    const summary = emptySummary();
    this.version = await this.probeVersion();
    const files = await this.findFiles(dirs);
    onStart(files.length);

    for await (const { item: file, result, error } of inOrder(files, file => this.prepare(file, { settle, retry }), { concurrency, shouldStop })) {
      if (shouldStop()) {
        break;
      }
      summary.scanned++;
      const outcome = await (error ? this.fail(file, null, error) : this.commit(file, result, resolution));
      onFile(file, outcome, summary.scanned);

      if (outcome.status === 'unchanged') summary.unchanged++;
      else if (outcome.status === 'recent') summary.recent++;
      else if (outcome.status === 'imported') summary.imported.push(outcome.mediaId);
      else if (outcome.status === 'restored') summary.restored.push(outcome.mediaId);
      else if (outcome.status === 'duplicate') summary.duplicates++;
      else if (outcome.status === 'too_small') summary.tooSmall++;
      else if (outcome.status === 'unsupported') summary.unsupported++;
      else summary.failed++;
    }

    this.logger.info('Import finished', { ...summary, imported: summary.imported.length, restored: summary.restored.length });
    return summary;
  }

  async importFile(file, resolution = null) {
    let prepared;
    try {
      prepared = await this.prepare(file);
    } catch (error) {
      return this.fail(file, null, error);
    }
    return this.commit(file, prepared, resolution);
  }

  // Whether an unchanged file's record is worth another look: any unsupported, too small or failed one with retry; a
  // failed one (a full disk, an ffprobe that did not finish) an hour after its last try; an
  // unsupported one probed with another FFmpeg (or before versions were recorded); a too small one the library's
  // minimum size now lets in
  recheck(known, { retry = false } = {}) {
    if (retry && RETRIED_STATUSES.includes(known.status)) return true;
    if (known.status === 'failed') return !(this.now() - Date.parse(`${String(known.checked_at).replace(' ', 'T')}Z`) < FAILED_AGAIN_MS);
    if (known.status === 'unsupported') return Boolean(this.version) && known.ffprobe_version !== this.version;
    if (known.status === 'too_small') {
      const size = /^(\d+)x(\d+)$/.exec(known.detail ?? '');
      const { min_width: minWidth, min_height: minHeight } = this.config.get().library;
      return Boolean(size) && meetsMinimum({ width: Number(size[1]), height: Number(size[2]) }, minWidth, minHeight);
    }
    return false;
  }

  // An item whose file was purged from the trash and which was kept since, on the other machine say. A skipped one is
  // not wanted, so no import brings it back, also when its file is named.
  lacksFile(media) {
    return Boolean(media && !media.path && !media.duplicate_of && media.status === 'kept');
  }

  // What an import says of a file whose item was skipped, so one named on the command line does not seem ignored
  skippedDetail(media) {
    return media?.status === 'skipped' ? `skipped before as #${media.id}` : null;
  }

  // The part that can run for several files at once: reads only, writes nothing. An unchanged file checked again
  // keeps its recorded hash, which cannot have changed with its size and mtime.
  async prepare(file, { settle = 0, retry = false } = {}) {
    const stat = await fs.stat(file);
    const known = this.database.getImportedFile(file);
    const same = known && known.size === stat.size && known.mtime_ms === Math.trunc(stat.mtimeMs);
    if (same && !this.recheck(known, { retry }) && !this.lacksFile(this.database.getMedia(known.media_id))) {
      return { stat, unchanged: known };
    }
    // ctime also moves when a copy that keeps the original mtime (cp -p) sets it at the end
    if (settle && Date.now() - Math.max(stat.mtimeMs, stat.ctimeMs) < settle) {
      return { stat, recent: true };
    }
    const sha256 = (same && known.sha256) || await hashFile(file);
    let reason = null;
    const info = await this.probe(file).catch(error => {
      if (error.passing) throw error;
      if (error instanceof UnsupportedMedia) reason = error.message;
      return null;
    });
    return { stat, sha256, info, reason, ...await this.seen(file, sha256, info) };
  }

  // A new item's fingerprint for near duplicates (similar.js) and its numbers (measure.js); null for one it has not, which
  // `backdrop rescan` tries again
  async seen(file, sha256, info) {
    const { min_width: minWidth, min_height: minHeight } = this.config.get().library;
    if (!info || !meetsMinimum(info, minWidth, minHeight) || this.database.getMediaBySha256(sha256)) return {};
    const attempt = (make, words) => make({ ...info, path: file }).catch(error => {
      this.logger.warn(words, { file, error: error.message });
      return null;
    });
    return { hashes: await attempt(this.fingerprint, 'Could not fingerprint a file for near duplicates'), measured: await attempt(this.measure, 'Could not measure a file') };
  }

  record(file, stat, fields) {
    this.database.recordImportedFile({ source_path: file, size: stat.size, mtime_ms: stat.mtimeMs, ffprobe_version: this.version, ...fields });
    return { status: fields.status, mediaId: fields.media_id ?? null, detail: fields.detail ?? null };
  }

  async fail(file, stat, error) {
    this.logger.error('Import failed', { file, error: error.message });
    // A file that vanished before it could be read has nothing to record against
    const known = stat ?? await fs.stat(file).catch(() => null);
    if (!known) return { status: 'failed', mediaId: null, detail: error.message };
    return this.record(file, known, { status: 'failed', detail: error.message });
  }

  // One file at a time, in order: duplicate check, minimum size and the library insert
  async commit(file, { stat, unchanged, recent, sha256, info, reason, hashes = null, measured = null }, resolution) {
    if (unchanged) {
      const detail = this.named.has(file) ? this.skippedDetail(this.database.getMedia(unchanged.media_id)) : null;
      return { status: 'unchanged', mediaId: unchanged.media_id, detail };
    }
    if (recent) {
      return { status: 'recent', mediaId: null, detail: 'still changing' };
    }
    const record = fields => this.record(file, stat, fields);

    try {
      const existing = this.database.getMediaBySha256(sha256);
      if (existing && this.lacksFile(existing)) {
        await this.restore(existing, file);
        return { ...record({ status: 'imported', sha256, media_id: existing.id }), status: 'restored' };
      }
      if (existing) {
        return { ...record({ status: 'duplicate', sha256, media_id: existing.id }), detail: this.skippedDetail(existing) };
      }
      if (!info) {
        return record({ status: 'unsupported', sha256, detail: reason ?? 'no picture stream' });
      }

      const { min_width: minWidth, min_height: minHeight } = this.config.get().library;
      if (!meetsMinimum(info, minWidth, minHeight)) {
        return record({ status: 'too_small', sha256, detail: `${info.width}x${info.height}` });
      }

      const mediaId = await this.addToLibrary(file, sha256, info, resolution, { hashes, measured });
      return record({ status: 'imported', sha256, media_id: mediaId });
    } catch (error) {
      if (error.duplicate) {
        return record({ status: 'duplicate', sha256: error.sha256, media_id: error.mediaId });
      }
      return this.fail(file, stat, error);
    }
  }

  // Gives a kept item its file back under the name it had
  async restore(media, file) {
    const target = await this.copyIn(file, `${media.source}-${media.source_id}`);
    try {
      this.database.updateMedia(media.id, { path: target });
    } catch (error) {
      await fs.remove(target);
      throw error;
    }
  }

  // Copies a file into the library as name with the file's extension; returns its path there
  async copyIn(file, name) {
    const { paths } = this.config.get();
    const target = path.join(paths.media, `${name}${path.extname(file).toLowerCase()}`);
    const partial = `${target}.partial`;

    await fs.ensureDir(paths.media);
    try {
      // dereference: a linked source is copied as its file, not as the link
      await fs.copy(file, partial, { preserveTimestamps: true, dereference: true });
      await fs.rename(partial, target);
    } catch (error) {
      // A full disk or a source gone mid-copy would otherwise leave the partial copy in media/ for good
      await fs.remove(partial).catch(() => {});
      throw error;
    }
    return target;
  }

  async addToLibrary(file, sha256, info, resolution, { hashes = null, measured = null } = {}) {
    const { library } = this.config.get();
    const number = this.database.nextSequence(LOCAL_SOURCE);
    const target = await this.copyIn(file, `${LOCAL_SOURCE}-${number}`);

    try {
      return this.database.transaction(() => {
        const mediaId = this.database.addMedia({
          kind: info.kind,
          source: LOCAL_SOURCE,
          source_id: number,
          path: target,
          original_name: path.basename(file),
          width: info.width,
          height: info.height,
          duration: info.duration,
          fps: info.fps ?? null,
          sha256
        });
        this.database.addRating(mediaId, library.default_import_rating, resolution, { isDefault: true });
        if (hashes !== null) this.database.setFingerprint(mediaId, hashes, sha256);
        if (measured) this.database.setMeasure(mediaId, measured, sha256);
        return mediaId;
      });
    } catch (error) {
      await fs.remove(target);
      // Another import (daemon or CLI) added the same content first
      const winner = this.database.getMediaBySha256(sha256);
      if (winner) {
        throw Object.assign(new Error('duplicate'), { duplicate: true, mediaId: winner.id, sha256 });
      }
      throw error;
    }
  }
}
