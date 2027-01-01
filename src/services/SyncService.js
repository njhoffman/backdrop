import os from 'os';
import path from 'path';
import readline from 'readline';
import { spawn as spawnProcess } from 'child_process';
import fs from 'fs-extra';
import { FileLock } from '../utils/fileLock.js';
import { syncDownloadsLockPath, syncLockPath, syncStatusPath } from '../display/runtimeFiles.js';
import { applyEntries, applyPending, compactSeen, entriesAfter, markSent, renumberRestored, seenVector } from '../sync/log.js';
import { syncItem } from '../database/DatabaseManager.js';
import { notifyError } from '../utils/notify.js';

// Rating sync with another machine (docs/specs/sync.md): `backdrop sync` runs the client, `backdrop sync --serve` the
// other end over SSH. Both apply what they are sent, then move files to where their status puts them and update their
// own daemon's playlists; the client also fetches the items kept elsewhere that have no file here.

export const SYNC_PROTOCOL = 1;
const SSH_OPTIONS = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4'];
// An exchange that takes longer than this has hung: the peer is killed and the sync fails
const EXCHANGE_TIMEOUT_MS = 120_000;
// Kept items downloaded per sync, oldest kept first: a first sync can bring hundreds, which trickle in over the turns
// instead of filling the disk and the link at once
export const DOWNLOADS_PER_SYNC = 10;
// A kept item that did not download (no variant big enough here, a dead link) is tried again after this long, so a few
// of them cannot hold every slot for good
const DOWNLOAD_RETRY_MS = 24 * 3600_000;
const FAILED_SETTING = 'sync.download_failed';
// When each kept item of the last hour came down, for sync.downloads_per_hour
const RECENT_SETTING = 'sync.downloads_recent';
const HOUR_MS = 3600_000;
// Whether the kept items are held back for the disk, so that it is said once rather than at every sync
const HELD_SETTING = 'sync.downloads_held';

export function shellQuote(word) {
  return `'${String(word).replace(/'/g, `'\\''`)}'`;
}

// What ssh runs on the peer: a login shell, so PATH has node as the user's shell sets it
export function serveCommand(command) {
  return `bash -lc ${shellQuote(`exec ${command}`)}`;
}

// Reads JSON lines one at a time from a stream: next() resolves with the next message, or null at the end
function lineReader(input) {
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  const queue = [];
  const waiters = [];
  let ended = false;
  lines.on('line', line => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (waiters.length) waiters.shift()(message);
    else queue.push(message);
  });
  lines.on('close', () => {
    ended = true;
    for (const resolve of waiters.splice(0)) resolve(null);
  });
  return {
    // undefined when nothing comes within ms
    nextWithin(ms) {
      let timer;
      const late = new Promise(resolve => { timer = setTimeout(() => resolve(undefined), ms); });
      return Promise.race([this.next(), late]).finally(() => clearTimeout(timer));
    },
    next: () => (queue.length ? Promise.resolve(queue.shift()) : ended ? Promise.resolve(null) : new Promise(resolve => waiters.push(resolve))),
    close: () => lines.close()
  };
}

const writeLine = (output, message) => output.write(`${JSON.stringify(message)}\n`);

export class SyncService {
  constructor({ config, database, logger, control = null, download = null, spawn = spawnProcess, ssh = 'ssh', hostname = os.hostname(), timeout = EXCHANGE_TIMEOUT_MS,
    statfs = folder => fs.promises.statfs(folder), now = Date.now, notify = notifyError }) {
    Object.assign(this, { config, database, logger, control, download, spawn, ssh, hostname, timeout, statfs, now, notify });
  }

  // How many kept items this sync may download: at most DOWNLOADS_PER_SYNC, what sync.downloads_per_hour leaves of
  // the last hour, and none while the inbox's disk has less free than sync.min_free_gb. A rating session starts a sync
  // after every change, so a sync's own cap alone would bring down hundreds an hour.
  async downloadAllowance() {
    const { min_free_gb: minFree = 10, downloads_per_hour: perHour = 30 } = this.settings;
    const { inbox } = this.config.get().paths;
    if (minFree > 0) {
      await fs.ensureDir(inbox);
      const disk = await this.statfs(inbox);
      const free = disk.bavail * disk.bsize;
      const full = free < minFree * 1e9;
      const said = Boolean(this.database.getSetting(HELD_SETTING, false));
      if (full !== said) this.database.setSetting(HELD_SETTING, full);
      if (full) {
        const freeGb = Math.round(free / 1e8) / 10;
        this.held = { reason: 'disk', free_gb: freeGb, min_free_gb: minFree };
        if (!said) {
          this.logger.warn('Sync leaves the kept items for later: the disk is nearly full', { freeGb, minFreeGb: minFree });
          await this.notify(`Sync leaves the kept items for later: ${freeGb} GB free, sync.min_free_gb is ${minFree}`, { logger: this.logger });
        }
        return 0;
      }
      if (said) this.logger.info('Sync downloads kept items again: the disk has room');
    }
    if (!(perHour > 0)) return DOWNLOADS_PER_SYNC;
    const recent = this.recentDownloads();
    return Math.max(0, Math.min(DOWNLOADS_PER_SYNC, perHour - recent.length));
  }

  recentDownloads() {
    const now = this.now();
    return (this.database.getSetting(RECENT_SETTING, []) ?? []).filter(at => now - at < HOUR_MS);
  }

  get settings() {
    return this.config.get().sync ?? {};
  }

  get runtimeDir() {
    return this.config.get().paths.runtime;
  }

  hello() {
    return { type: 'hello', protocol: SYNC_PROTOCOL, host: this.database.syncHost(), name: this.hostname, seen: seenVector(this.database) };
  }

  renumber(peerSeen) {
    const restored = renumberRestored(this.database, peerSeen);
    if (restored) this.logger.warn('This database was restored from a backup: its changes since go out under a new sync id', { was: restored, now: this.database.syncHost() });
    return restored;
  }

  // The other end, on stdin and stdout: answers the client's hello with what it lacks, then applies what it sends
  async serve(input = process.stdin, output = process.stdout) {
    const reader = lineReader(input);
    // One sync at a time here, this machine's own included: the client tries again at its next turn
    const lock = new FileLock(syncLockPath(this.runtimeDir));
    try {
      const hello = await reader.nextWithin(this.timeout);
      if (hello?.type !== 'hello' || hello.protocol !== SYNC_PROTOCOL) {
        writeLine(output, { type: 'error', error: `Sync protocol ${SYNC_PROTOCOL} expected, not ${hello?.protocol ?? 'none'}` });
        return { applied: 0 };
      }
      if (!lock.tryAcquire()) {
        writeLine(output, { type: 'error', error: 'a sync is running there' });
        return { applied: 0 };
      }
      this.renumber(hello.seen);
      const outgoing = entriesAfter(this.database, hello.seen ?? {});
      markSent(this.database, hello.seen, outgoing);
      writeLine(output, { ...this.hello(), entries: outgoing });
      // A client that went quiet (its machine suspended) is given up, so this machine's own syncs get the lock again;
      // it sends its changes at its next sync
      const message = await reader.nextWithin(this.timeout);
      if (message === undefined) {
        this.logger.warn('Sync given up: the other machine went quiet', { peer: hello.name ?? hello.host });
        writeLine(output, { type: 'error', error: 'no changes came in time' });
        return { applied: 0 };
      }
      const entries = message?.type === 'entries' && Array.isArray(message.entries) ? message.entries : [];
      // Stored first, and confirmed at once: the files and playlists follow after, however many there are, so a long
      // first sync never runs past the client's timeout
      const { applied, touched } = applyEntries(this.database, entries);
      writeLine(output, { type: 'done', applied });
      compactSeen(this.database, hello.seen);
      const moved = await this.follow([...touched, ...this.stranded(touched)]);
      this.logger.info('Sync served', { peer: hello.name ?? hello.host, received: applied, moved });
      return { applied, moved };
    } finally {
      lock.release();
      reader.close();
    }
  }

  // One sync with peer (sync.peer by default): the exchange, then downloads, without the sync's lock. Returns { peer, received, sent, moved,
  // downloaded }, and writes it to sync-status.json; a sync already running here makes this one return { busy: true }.
  async run({ peer = this.settings.peer, download = this.settings.download_kept !== false } = {}) {
    if (!peer) throw new Error('No machine to sync with: set sync.peer (or pass --peer)');
    const lock = new FileLock(syncLockPath(this.runtimeDir));
    if (!lock.tryAcquire()) return { busy: true, peer };
    const started = Date.now();
    let result;
    try {
      result = { peer, ...(await this.exchange(peer)) };
      const pending = await this.take(null);
      result.received += pending.applied;
      result.moved += pending.moved;
      result.downloaded = 0;
      const at = new Date().toISOString();
      await this.writeStatus({ ok: true, at, last_ok: at, ms: Date.now() - started, ...result, kept: await this.keptNow() });
      this.logger.info('Synced', result);
    } catch (error) {
      const before = await this.status();
      await this.writeStatus({ ok: false, at: new Date().toISOString(), last_ok: before?.last_ok ?? (before?.ok ? before.at : null), peer, error: error.message, kept: await this.keptNow() });
      throw error;
    } finally {
      lock.release();
    }
    if (download) result.downloaded = (await this.runDownloads()).downloaded;
    return result;
  }

  // Downloads the items kept elsewhere that have no file here, one run at a time ({ busy: true } beside another), and
  // adds what came to the last sync's status. The daemon runs it by itself (`backdrop sync --downloads`).
  async runDownloads() {
    const lock = new FileLock(syncDownloadsLockPath(this.runtimeDir));
    if (!lock.tryAcquire()) return { busy: true, downloaded: 0 };
    try {
      const downloaded = await this.fetchKept();
      const last = await this.status();
      if (last) await this.writeStatus({ ...last, downloaded, kept: this.keptWaiting() });
      if (downloaded) this.logger.info('Sync downloaded kept items', { downloaded });
      return { downloaded };
    } finally {
      lock.release();
    }
  }

  // keptWaiting for an exchange, which looks at no disk: what held the downloads back last still does, as far as it knows
  async keptNow() {
    const kept = this.keptWaiting();
    if (!kept.missing || this.settings.download_kept === false) return kept;
    return { ...kept, held: kept.held ?? (await this.status())?.kept?.held ?? null };
  }

  async exchange(peer) {
    const command = this.settings.command ?? 'backdrop sync --serve';
    const child = this.spawn(this.ssh, [...SSH_OPTIONS, peer, '--', serveCommand(command)], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', chunk => { stderr = `${stderr}${chunk}`.slice(-2000); });
    const exited = new Promise(resolve => child.on('close', code => resolve(code)));
    child.on('error', () => {});
    // A peer that exits after its hello closes the pipe: the write fails with EPIPE, and the missing answer says so
    child.stdin?.on('error', () => {});
    const reader = lineReader(child.stdout);
    const timer = setTimeout(() => child.kill('SIGTERM'), this.timeout);
    const failed = async what => {
      child.kill('SIGTERM');
      const code = await exited;
      const detail = stderr.trim().split('\n').at(-1);
      return new Error(`Sync with ${peer} failed: ${what}${detail ? ` (${detail})` : code ? ` (exit ${code})` : ''}`);
    };
    // Stored as they come, the files and playlists following once the exchange is over: outside the timeout (a first
    // sync moves hundreds of files), and also when the peer then fails, so a stored rating never waits for its file
    let received = { applied: 0, touched: [] };
    let result;
    try {
      writeLine(child.stdin, this.hello());
      const hello = await reader.next();
      if (hello?.type === 'error') throw await failed(hello.error);
      if (hello?.type !== 'hello' || hello.protocol !== SYNC_PROTOCOL) throw await failed(hello ? `protocol ${hello.protocol} there, ${SYNC_PROTOCOL} here` : 'no answer');
      if (hello.host === this.database.syncHost()) throw await failed('it is this database');
      // The peer answered a hello from before the renumbering: this database's old entries come whole at the next sync
      const restored = this.renumber(hello.seen);
      received = applyEntries(this.database, (hello.entries ?? []).filter(entry => !restored || entry?.host !== restored));
      const outgoing = entriesAfter(this.database, hello.seen ?? {});
      markSent(this.database, hello.seen, outgoing);
      writeLine(child.stdin, { type: 'entries', entries: outgoing });
      const done = await reader.next();
      if (done?.type !== 'done') throw await failed('it did not confirm');
      child.stdin.end();
      compactSeen(this.database, hello.seen);
      result = { peer_name: hello.name ?? null, received: received.applied, sent: outgoing.length };
    } finally {
      clearTimeout(timer);
      reader.close();
      child.stdin.end?.();
      if (!result) await this.follow(received.touched).catch(() => 0);
    }
    return { ...result, moved: await this.follow(received.touched) };
  }

  // Applies entries (null: the entries held for items that were missing), then moves the files of the items they changed
  async take(entries) {
    const { applied, touched } = entries === null ? applyPending(this.database) : applyEntries(this.database, entries);
    const moved = await this.follow(entries === null ? [...touched, ...this.stranded(touched)] : touched);
    return { applied, moved };
  }

  // Items rated from the other machine whose file sits in another of the three folders than their status's: a sync
  // stopped between storing a rating and moving the file (killed, timed out) left them. Each sync moves them. Items
  // rated only here are left alone.
  // One query finds the files in another folder than their status's (none, as a rule), and only those are checked
  // for the other machine's ratings, rather than every item the log has ever named.
  stranded(skip = []) {
    const { paths } = this.config.get();
    const folders = [[paths.trash, 'skipped'], [paths.media, 'kept'], [paths.inbox, 'new']].map(([folder, status]) => [path.resolve(folder), status]);
    const seen = new Set(skip.map(item => item.id));
    const host = this.database.syncHost();
    const misplaced = folders.flatMap(([folder, status]) => this.database.db.prepare(`
      SELECT id, path FROM media WHERE path LIKE ? ESCAPE '\\' AND status != ?
    `).all(`${folder.replace(/[\\%_]/g, '\\$&')}/%`, status)
      .filter(media => path.dirname(media.path) === folder)
      .map(media => ({ id: media.id, path: media.path, status })));
    const peerRating = this.database.db.prepare("SELECT 1 FROM ratings WHERE media_id = ? AND origin IS NOT NULL AND origin NOT LIKE ? || ':%' LIMIT 1");
    const peerEntry = this.database.db.prepare("SELECT 1 FROM sync_log WHERE item = ? AND host != ? AND kind IN ('rating', 'undo') LIMIT 1");
    return misplaced.filter(media => {
      if (seen.has(media.id)) return false;
      const item = syncItem(this.database.getMedia(media.id));
      return Boolean(peerRating.get(media.id, host) || (item && peerEntry.get(item, host)));
    });
  }

  // Each changed item's file goes where its status puts it (skipped: the trash, kept: the library, new: the inbox), as a
  // rating here moves it, and the playlists follow. A file outside those three folders stays where it is.
  async follow(touched) {
    const { paths } = this.config.get();
    const folders = { skipped: paths.trash, kept: paths.media, new: paths.inbox };
    const managed = new Set(Object.values(folders).map(folder => path.resolve(folder)));
    let moved = 0;
    for (const before of touched) {
      const media = this.database.getMedia(before.id);
      if (!media?.path || media.status === before.status) continue;
      const from = media.path;
      const folder = path.resolve(path.dirname(from));
      const target = path.join(folders[media.status], path.basename(from));
      if (managed.has(folder) && folder !== path.resolve(folders[media.status])) {
        try {
          await this.moveFile(media, target);
          moved++;
        } catch (error) {
          this.logger.warn('Sync could not move a file', { mediaId: media.id, from, to: target, error: error.message });
          continue;
        }
      }
      await this.playlists(before, this.database.getMedia(media.id));
    }
    return moved;
  }

  // Moves an item's file and saves its path, or does neither: a path that cannot be saved moves the file back. A file
  // already at the target with none where the database says (an earlier sync stopped between the two) is taken as it is.
  async moveFile(media, target) {
    const adopted = !await fs.pathExists(media.path) && await fs.pathExists(target) && !this.database.getMediaByPath(target);
    if (!adopted) await fs.move(media.path, target, { overwrite: false });
    try {
      this.database.updateMedia(media.id, { path: target });
    } catch (error) {
      if (!adopted) {
        await fs.move(target, media.path, { overwrite: false })
          .catch(failure => this.logger.error('Sync could not move a file back', { mediaId: media.id, from: target, to: media.path, error: failure.message }));
      }
      throw error;
    }
  }

  async playlists(before, media) {
    if (!this.control) return;
    try {
      if (media.status === 'skipped') {
        await this.control.removeMedia({ ...media, path: before.path ?? media.path });
        return;
      }
      if (before.path && before.path !== media.path) await this.control.refreshMedia({ ...media, path: before.path });
      await this.control.appendMedia([media.id]);
    } catch (error) {
      this.logger.warn('Sync changed an item but its playlist update failed', { mediaId: media.id, error: error.message });
    }
  }

  // The items whose download failed lately, { id: when }
  failedLately() {
    const now = this.now();
    return Object.fromEntries(Object.entries(this.database.getSetting(FAILED_SETTING, {}) ?? {}).filter(([, at]) => now - at < DOWNLOAD_RETRY_MS));
  }

  keptMissing() {
    return this.database.findMedia({ downloaded: false, status: 'kept' }).filter(media => media.source !== 'local');
  }

  // For the status: the kept items with no file here, how many of them wait a day after a failure, and what holds the
  // others back ({ reason: 'disk', free_gb, min_free_gb }), or null
  keptWaiting() {
    const failed = this.failedLately();
    const missing = this.keptMissing();
    return { missing: missing.length, failed: missing.filter(media => failed[media.id]).length, held: missing.length ? this.held ?? null : null };
  }

  // Items kept on the other machine that have no file here: downloaded, then into the library
  async fetchKept() {
    const now = this.now();
    const failed = this.failedLately();
    this.held = null;
    const kept = this.keptMissing().filter(media => !failed[media.id])
      .sort((a, b) => String(a.status_changed_at).localeCompare(String(b.status_changed_at)) || a.id - b.id);
    if (!kept.length || !this.download) return 0;
    kept.splice(await this.downloadAllowance());
    if (!kept.length) return 0;
    let summary;
    try {
      summary = await (await this.download()).download({ kept: true, ids: kept.map(media => media.id), total: kept.length });
    } catch (error) {
      this.logger.warn('Sync could not download the kept items', { error: error.message });
      return 0;
    }
    const downloaded = (summary.downloaded ?? []).map(item => item.id ?? item);
    // A duplicate is done with: its row went back to new, its rating to the original. An item the run never got to, or
    // that only a rate limit or a lost connection stopped (unreached), is tried again at the next sync.
    const unreached = new Set(summary.unreached ?? []);
    for (const media of kept) if (!unreached.has(media.id) && !downloaded.includes(media.id) && !(summary.duplicates ?? []).includes(media.id)) failed[media.id] = now;
    this.database.setSetting(FAILED_SETTING, failed);
    this.database.setSetting(RECENT_SETTING, [...this.recentDownloads(), ...downloaded.map(() => now)]);
    // Downloaded into the inbox and appended there: moved to the library, the playlists follow from the inbox path
    // and an original a download turned out to duplicate, which the kept rating moved to, from where it was
    await this.follow([...downloaded.map(id => ({ id, path: this.database.getMedia(id)?.path ?? null, status: 'new' })), ...(summary.originals ?? [])]);
    return downloaded.length;
  }

  async writeStatus(status) {
    const file = syncStatusPath(this.runtimeDir);
    await fs.ensureDir(path.dirname(file));
    // By process: an exchange and a run of downloads may write at once
    const partial = `${file}.${process.pid}.tmp`;
    await fs.writeJson(partial, status);
    await fs.rename(partial, file);
  }

  async status() {
    return fs.readJson(syncStatusPath(this.runtimeDir)).catch(() => null);
  }
}
