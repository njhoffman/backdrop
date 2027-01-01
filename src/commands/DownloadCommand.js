import axios from 'axios';
import fs from 'fs-extra';
import path from 'path';
import { randomUUID } from 'crypto';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { SourceRegistry } from '../sources/SourceRegistry.js';
import { DisplayControl } from '../display/DisplayControl.js';
import { hashFile } from '../library/Importer.js';
import { probeMedia } from '../library/probe.js';
import { targetResolution, positiveInteger, selectVariant, fits, tooShort } from '../library/quality.js';
import { out, quietOut, fmt, icon, mark, ProgressBar, formatBytes, formatDuration, formatResolution, formatQueries, displayPath } from '../utils/output.js';
import { printMedia } from '../utils/mediaView.js';
import { matchFilters, hasMatchFilters } from '../library/match.js';
import { removePartials } from '../library/partials.js';
import { isDiskFull } from '../library/reverse.js';
import { storeMeasure } from '../library/measure.js';
import { storeFingerprint } from '../library/similar.js';

const KINDS = { both: ['image', 'video', 'gif'], images: ['image'], videos: ['video', 'gif'] };
const EXTENSIONS = { 'video/mp4': '.mp4', 'video/webm': '.webm', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

// A download whose body sends nothing for this long fails
const STALL_MS = 30000;

// Whether a download failed for the network here or there rather than for the item
const LOST_CODES = ['ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'EPIPE', 'ERR_NETWORK'];
const connectionLost = error => [error, error?.cause].some(item => LOST_CODES.includes(item?.code)) || (error?.status >= 500 && error.status < 600);

// measured: its real size, when the source listed another
const undersized = (info, variant) => Object.assign(new Error(`Downloaded file is ${info.width}x${info.height}, which does not meet the required dimensions`),
  { measured: variant.width === info.width && variant.height === info.height ? null : { width: info.width, height: info.height } });

export class DownloadCommand {
  // quiet: print nothing and leave the exit code (the web interface's downloads)
  constructor(config, database, logger, { sources, control, monitors, probe = probeMedia, transfer, stallTimeout = STALL_MS, quiet = false, fingerprint, measure } = {}) {
    this.quiet = quiet;
    this.out = quiet ? quietOut : out;
    this.stallTimeout = stallTimeout;
    this.config = config;
    this.database = database;
    this.logger = logger;
    this.sources = sources ?? new SourceRegistry(config, null, { database });
    this.control = control ?? new DisplayControl({ config, database });
    this.monitors = monitors;
    this.probe = probe;
    this.fingerprint = fingerprint;
    this.measure = measure;
    this.transfer = transfer ?? this.downloadFile.bind(this);
  }

  // onBytes(received, total) reports transfer progress; total is null without a Content-Length. axios' timeout covers
  // only the wait for the response, so a body that stops arriving for stallTimeout fails here, as does one that
  // runs past its Content-Length.
  // signal: an AbortSignal that ends the transfer (the web server stopping)
  async downloadFile(url, file, onBytes = () => {}, signal = null) {
    const controller = new AbortController();
    if (signal?.aborted) throw new Error('Download cancelled');
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    const response = await axios.get(url, { responseType: 'stream', timeout: 30000, signal: controller.signal });
    const total = Number(response.headers?.['content-length']) || null;
    const stallTimeout = this.stallTimeout;
    let received = 0;
    let timer;
    const meter = new Transform({
      transform(chunk, encoding, callback) {
        received += chunk.length;
        if (total && received > total) {
          callback(new Error(`Download sent more than its Content-Length (${received} of ${total} bytes)`));
          return;
        }
        onBytes(received, total);
        arm();
        callback(null, chunk);
      }
    });
    function arm() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // As a connection that timed out, which it is
        meter.destroy(Object.assign(new Error(`Download stalled: no data for ${Math.round(stallTimeout / 1000)} s`), { code: 'ETIMEDOUT' }));
        controller.abort();
      }, stallTimeout);
    }
    arm();
    try {
      await pipeline(response.data, meter, fs.createWriteStream(file, { flags: 'wx' }));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  async filters(options, { requireTarget = true } = {}) {
    const total = positiveInteger(options.total ?? 50, 'Total');
    const kind = KINDS[options.type ?? 'both'];
    if (!kind) throw new Error('Type must be images, videos or both');
    if (options.source) this.sources.get(options.source);
    let target = null;
    try {
      target = await targetResolution(this.config, options.resolution, this.monitors);
    } catch (error) {
      if (requireTarget || options.resolution !== undefined) throw error;
    }
    return { total, kind, target, match: matchFilters(this.database, options) };
  }

  // match holds the --query, --tag and --keywords filters
  // status: 'kept' for items another machine kept that have no file here (rating sync)
  pendingItems(kind, source, match = {}, status = 'new') {
    return this.database.findMedia({ downloaded: false, status, kind, ...(source ? { source } : {}), ...match });
  }

  // The variants stored at search time that a download may use (see Source.usableVariants), offline
  storedVariants(media) {
    try {
      return this.sources.get(media.source).usableVariants(media);
    } catch {
      return media.variants ?? [];
    }
  }

  // Lists media saved by searches and not yet downloaded, offline: the variant shown is chosen from
  // the variants stored at search time (sources that store none pick one at download time)
  async pending(options = {}) {
    const { kind, target, match } = await this.filters(options, { requireTarget: false });
    const items = this.pendingItems(kind, options.source, match);
    const shown = options.number === undefined ? items : items.slice(0, positiveInteger(options.number, 'Number'));
    // Per query (first spelling seen): the pending items shown, split by kind
    const byQuery = new Map();
    let unsuitable = 0;
    for (const media of shown) {
      const extra = [];
      if (target && media.variants?.length) {
        const variant = selectVariant(this.storedVariants(media), target, this.config);
        if (variant) extra.push(`${fmt.dim(`${icon('download')}`)}${formatResolution(variant.width, variant.height)} ${fmt.dim(variant.mime ?? '')}`.trim());
        else { unsuitable++; extra.push(fmt.yellow('no suitable variant')); }
      }
      printMedia(this.database, media, { extra });
      for (const query of this.database.getQueries(media.id)) {
        const row = byQuery.get(query) ?? { pending: 0, images: 0, videos: 0 };
        row.pending++;
        row[media.kind === 'image' ? 'images' : 'videos']++;
        byQuery.set(query, row);
      }
    }
    if (!items.length) {
      out.info(hasMatchFilters(match) ? 'Nothing pending matches the filters'
        : 'Nothing pending; add some with `backdrop search-images` or `backdrop search-videos`');
      return { items: [], byQuery };
    }
    out.print();
    if (byQuery.size) this.printQueryTable(byQuery, shown, kind);
    const counts = Object.entries(Object.groupBy(items, media => media.kind)).map(([name, list]) => `${list.length} ${name}s`);
    const partial = shown.length < items.length ? ` (showing ${shown.length})` : '';
    out.print(`${mark('info')}${fmt.bold(items.length)} pending: ${counts.join(', ')}${partial}`
      + (target ? fmt.dim(`  target ${formatResolution(target.width, target.height)}`) : '')
      + (unsuitable ? fmt.yellow(`, ${unsuitable} without a suitable variant`) : ''));
    if (!target) out.detail('Monitor size unknown; pass --resolution WIDTHxHEIGHT to see the variant each item would download');
    return { items: shown, byQuery };
  }

  // The pending items of each query, split into images and videos, with the items it found that were
  // already downloaded, as aligned columns; the total row counts each item once, however many queries found it
  printQueryTable(byQuery, shown, kind) {
    const downloaded = this.database.getDownloadedByQuery(kind);
    const rows = [...byQuery].sort((a, b) => b[1].pending - a[1].pending)
      .map(([query, row]) => [`"${query}"`, row.pending, row.images, row.videos, downloaded.byQuery.get(query.toLowerCase()) ?? 0]);
    const images = shown.filter(media => media.kind === 'image').length;
    const total = ['total', shown.length, images, shown.length - images, downloaded.total];
    const header = ['', 'pending', 'images', 'videos', 'downloaded'];
    const widths = header.map((title, column) => Math.max(title.length, ...[...rows, total].map(row => String(row[column]).length)));
    const line = cells => cells.map((cell, column) => (column ? String(cell).padStart(widths[column]) : String(cell).padEnd(widths[0]))).join('  ');
    out.heading(`${icon('query')}By query`);
    out.print(fmt.dim(`  ${line(header)}`));
    for (const row of rows) out.print(`  ${line(row)}`);
    out.print(fmt.bold(`  ${line(total)}`));
  }

  async download(options = {}) {
    if (options.upgrade) return this.upgrade(options);
    const { total, kind, target, match } = await this.filters(options);
    // ids: only these pending items, in that order (the web Search panel's picks)
    const pending = this.pendingItems(kind, options.source, match, options.kept ? 'kept' : 'new');
    const items = options.ids ? options.ids.map(id => pending.find(media => media.id === id)).filter(Boolean) : pending;
    // errors: [{ id, error }], for a caller that shows them (the web Search panel)
    const summary = { downloaded: [], duplicates: [], originals: [], unreached: [], skipped: 0, short: 0, failed: 0, bytes: 0, errors: [] };
    const started = Date.now();
    await removePartials(this.config.get().paths).catch(error => this.logger.warn('Failed to remove interrupted downloads', { error: error.message }));
    const bar = this.quiet ? { setDetail() {}, update() {}, stop() {} } : new ProgressBar({ label: 'Downloading', total: Math.min(total, items.length) });
    // onProgress({ summary, media, received, size }): each item as it starts and its bytes as they arrive
    const progress = options.onProgress ?? (() => {});
    // signal: an AbortSignal that ends the run, the transfer under way included (the web server stopping)
    const { signal = null } = options;
    // The items not tried yet, or whose trouble was the service's or the connection's rather than theirs
    const unreached = new Set(items.map(media => media.id));
    try {
      for (const media of items) {
        if (summary.downloaded.length >= total) break;
        if (signal?.aborted) {
          summary.cancelled = true;
          break;
        }
        // Saved before library.min_duration, or by a search without it
        unreached.delete(media.id);
        if (tooShort(media, this.config)) { summary.short++; continue; }
        try {
          const source = this.sources.get(media.source);
          const variants = await source.downloadVariants(media);
          if (!selectVariant(variants, target, this.config)) { summary.skipped++; continue; }
          bar.setDetail(`#${media.id}`);
          progress({ summary, media, received: 0, size: null });
          const onBytes = (received, size) => {
            bar.setDetail(`#${media.id} ${formatBytes(received)}${size ? ` / ${formatBytes(size)}` : ''}`);
            progress({ summary, media, received, size });
          };
          const downloaded = await this.fetchFitting(media, variants, target, variant => this.downloadItem(media, variant, target, onBytes, signal));
          if (downloaded.duplicate_of) {
            summary.duplicates.push(media.id);
            // The original as it was, when the duplicate's ratings changed its status: for sync to move its file
            if (this.database.getMedia(downloaded.duplicate_of)?.status !== downloaded.original?.status) summary.originals.push(downloaded.original);
            const queries = this.database.getQueries(downloaded.duplicate_of);
            this.out.print(`${mark('warn')}${fmt.bold(`#${media.id}`)}  ${fmt.yellow(`${icon('duplicate')}duplicate of #${downloaded.duplicate_of}`)}`
              + fmt.dim(queries.length ? `; its queries are now ${formatQueries(queries)}` : ''));
            continue;
          }
          const bytes = (await fs.stat(downloaded.path)).size;
          summary.bytes += bytes;
          summary.downloaded.push(downloaded.id);
          if (!this.quiet) printMedia(this.database, downloaded, { tone: 'success', extra: [fmt.dim(formatBytes(bytes))] });
          bar.update(summary.downloaded.length, '');
        } catch (error) {
          // Cancelled mid-transfer: not a failure of the item
          if (signal?.aborted) {
            summary.cancelled = true;
            break;
          }
          summary.failed++;
          summary.errors.push({ id: media.id, error: error.message });
          if (error.status === 429 || connectionLost(error)) unreached.add(media.id);
          this.logger.error('Download failed', { mediaId: media.id, error: error.message });
          // Every later item would fail the same way
          if (isDiskFull(error)) {
            unreached.add(media.id);
            this.out.error(`#${media.id}: the disk is full (${displayPath(this.config.get().paths.inbox)}); the rest waits for the next download`);
            break;
          }
          if (error.status === 429) {
            this.out.error(`#${media.id}: ${error.message}; the rest waits for the next download`);
            break;
          }
          this.out.error(`#${media.id}: ${error.message}`);
        }
      }
    } finally {
      bar.stop();
    }
    try {
      await this.control.appendMedia(summary.downloaded);
    } catch (error) {
      this.logger.warn('Downloads saved but playlist update failed', { error: error.message });
      this.out.warn(`Downloads saved; playlist update failed: ${error.message}`);
    }
    summary.unreached = [...unreached];
    const remaining = this.pendingItems(kind, options.source, match).length;
    const overall = hasMatchFilters(match) ? fmt.dim(` (${this.pendingItems(kind, options.source).length} overall)`) : '';
    const elapsed = (Date.now() - started) / 1000;
    const parts = [
      `${fmt.bold(`Downloaded ${summary.downloaded.length}`)} ${fmt.dim(`(${formatBytes(summary.bytes)} in ${formatDuration(elapsed)})`)}`,
      `duplicates ${summary.duplicates.length}`,
      `no suitable variant ${summary.skipped}`,
      ...(summary.short ? [`shorter than library.min_duration ${summary.short}`] : []),
      summary.failed ? fmt.red(`failed ${summary.failed}`) : 'failed 0',
      `pending ${remaining}${overall}`
    ];
    this.out.print(`${mark(summary.failed ? 'warn' : 'success')}${parts.join(fmt.dim('  ·  '))}`);
    if (summary.failed && !this.quiet) process.exitCode = 1;
    return summary;
  }

  // Runs attempt(variant) with the best variant for the target. One smaller than its source says is kept with its real size,
  // so it is not downloaded again for a monitor it does not fit, and the next larger one is tried while usable takes it.
  async fetchFitting(media, variants, target, attempt, usable = () => true) {
    for (;;) {
      const variant = selectVariant(variants, target, this.config);
      try {
        return await attempt(variant);
      } catch (error) {
        if (!error.measured) throw error;
        // measured: a later search keeps these over what the source lists (DatabaseManager.upsertMedia)
        variants = variants.map(item => (item.url === variant.url ? { ...item, ...error.measured, measured: true } : item));
        const { width, height, duration } = error.measured;
        this.database.updateMedia(media.id, { variants, ...(duration !== undefined && !media.path ? { duration } : {}) });
        if (width) this.logger.info('A variant is smaller than its source lists it', { mediaId: media.id, listed: `${variant.width}x${variant.height}`, real: `${width}x${height}` });
        const next = selectVariant(variants, target, this.config);
        // The same again when its length was the trouble, which every variant shares
        if (!next || next.url === variant.url || duration !== undefined || !usable(next)) throw error;
      }
    }
  }

  // The item as it now is, its new file fingerprinted for near duplicates and measured
  async seen(id) {
    const media = this.database.getMedia(id);
    await storeFingerprint(this.database, media, { make: this.fingerprint, logger: this.logger });
    await storeMeasure(this.database, media, { make: this.measure, logger: this.logger });
    return media;
  }

  async downloadItem(media, variant, target, onBytes, signal = null) {
    const extension = EXTENSIONS[variant.mime];
    if (!extension) throw new Error(`Unsupported download format: ${variant.mime}`);
    const directory = this.config.get().paths.inbox;
    await fs.ensureDir(directory);
    const file = path.join(directory, `remote-${media.id}${extension}`);
    const partial = `${file}.${randomUUID()}.partial`;
    let moved = false;
    try {
      await this.transfer(variant.url, partial, onBytes, signal);
      const info = await this.probe(partial);
      if (!info) throw new Error('Downloaded file cannot be read');
      if (!fits(info, target, this.config)) {
        throw undersized(info, variant);
      }
      // The source's duration can be rounded or missing; the file's is the one that plays
      if (tooShort(info, this.config)) {
        throw Object.assign(new Error(`Downloaded video is ${info.duration.toFixed(1)} s, shorter than library.min_duration`), { measured: { duration: info.duration } });
      }
      const sha256 = await hashFile(partial);
      // A purged item keeps its hash, so the same content downloaded again finds the item itself: not a duplicate
      const duplicate = this.database.getMediaBySha256(sha256);
      if (duplicate && duplicate.id !== media.id) {
        const original = this.database.markDuplicate(media.id, duplicate.id);
        return { ...this.database.getMedia(media.id), original };
      }
      await fs.move(partial, file, { overwrite: false });
      moved = true;
      this.database.transaction(() => {
        const latest = this.database.getMedia(media.id);
        if (!latest || latest.path || latest.status !== media.status) throw new Error('Media changed during download');
        const duplicate = this.database.getMediaBySha256(sha256);
        if (duplicate && duplicate.id !== media.id) throw new Error(`Duplicate content of #${duplicate.id}`);
        this.database.updateMedia(media.id, { path: file, sha256, kind: info.kind,
          width: info.width, height: info.height, duration: info.duration, fps: info.fps ?? null, original_name: path.basename(file) });
      });
      return await this.seen(media.id);
    } catch (error) {
      if (moved) await fs.unlink(file);
      throw error;
    } finally {
      await fs.remove(partial);
    }
  }

  // Replaces downloaded remote media that is smaller than the current target (e.g. after attaching
  // a larger monitor) with a larger stored variant. Ratings, speed, dim and history stay with the item.
  async upgrade(options = {}) {
    const { total, kind, target, match } = await this.filters(options);
    const items = this.database.findMedia({
      downloaded: true, status: ['new', 'kept'], kind, excludeLocal: true, ...(options.source ? { source: options.source } : {}), ...match
    }).filter(media => !fits(media, target, this.config));
    const summary = { upgraded: [], skipped: 0, failed: 0 };
    const bar = new ProgressBar({ label: 'Upgrading', total: Math.min(total, items.length) });
    try {
      for (const media of items) {
        if (summary.upgraded.length >= total) break;
        try {
          const source = this.sources.get(media.source);
          const variants = await source.downloadVariants(media);
          const larger = variant => variant.width * variant.height > media.width * media.height;
          const first = selectVariant(variants, target, this.config);
          if (!first || !larger(first)) { summary.skipped++; continue; }
          const upgraded = await this.fetchFitting(media, variants, target, variant => this.upgradeItem(media, variant, target, (received, size) => {
            bar.setDetail(`#${media.id} ${formatBytes(received)}${size ? ` / ${formatBytes(size)}` : ''}`);
          }), larger);
          summary.upgraded.push(upgraded.id);
          out.success(`Upgraded ${fmt.bold(`#${media.id}`)}: ${formatResolution(media.width, media.height)} -> `
            + `${formatResolution(upgraded.width, upgraded.height)} ${fmt.dim(displayPath(upgraded.path))}`);
          bar.update(summary.upgraded.length, '');
          try {
            await this.control.refreshMedia(media);
            await this.control.appendMedia([media.id]);
            await this.control.mediaReplaced(media);
          } catch (error) {
            out.warn(`#${media.id} upgraded; playlist update failed: ${error.message}`);
          }
        } catch (error) {
          summary.failed++;
          this.logger.error('Upgrade failed', { mediaId: media.id, error: error.message });
          if (isDiskFull(error)) {
            out.error(`#${media.id}: the disk is full; the rest waits for the next upgrade`);
            break;
          }
          if (error.status === 429) {
            out.error(`#${media.id}: ${error.message}; the rest waits for the next upgrade`);
            break;
          }
          out.error(`#${media.id}: ${error.message}`);
        }
      }
    } finally {
      bar.stop();
    }
    out.print(`Upgraded ${summary.upgraded.length}, no larger variant ${summary.skipped}, failed ${summary.failed}`);
    if (summary.failed) process.exitCode = 1;
    return summary;
  }

  // The old file is set aside until the database update commits, so a failure leaves the item as it was
  async upgradeItem(media, variant, target, onBytes) {
    const extension = EXTENSIONS[variant.mime];
    if (!extension) throw new Error(`Unsupported download format: ${variant.mime}`);
    const { dir, name } = path.parse(media.path);
    const file = path.join(dir, `${name}${extension}`);
    const partial = `${media.path}.${randomUUID()}.partial`;
    const backup = `${media.path}.${randomUUID()}.previous`;
    let state = 'downloading';
    try {
      await this.transfer(variant.url, partial, onBytes);
      const info = await this.probe(partial);
      if (!info) throw new Error('Downloaded file cannot be read');
      if (!fits(info, target, this.config)) throw undersized(info, variant);
      const sha256 = await hashFile(partial);
      const duplicate = this.database.getMediaBySha256(sha256);
      if (duplicate && duplicate.id !== media.id) throw new Error(`Duplicate content of #${duplicate.id}`);
      if (file !== media.path && await fs.pathExists(file)) throw new Error(`${file} already exists`);
      await fs.move(media.path, backup);
      state = 'set-aside';
      await fs.move(partial, file);
      state = 'replaced';
      this.database.transaction(() => {
        const latest = this.database.getMedia(media.id);
        if (!latest || latest.path !== media.path) throw new Error('Media changed during upgrade');
        this.database.updateMedia(media.id, { path: file, sha256, kind: info.kind,
          width: info.width, height: info.height, duration: info.duration, fps: info.fps ?? null });
        if (file !== media.path) this.database.renameRatingPaths(media.id, path.basename(media.path), path.basename(file));
      });
      state = 'committed';
      await fs.remove(backup).catch(error => this.logger.warn('Could not remove replaced file', { path: backup, error: error.message }));
      return await this.seen(media.id);
    } catch (error) {
      if (state === 'replaced') await fs.remove(file);
      if (state === 'set-aside' || state === 'replaced') await fs.move(backup, media.path);
      throw error;
    } finally {
      await fs.remove(partial);
    }
  }
}
