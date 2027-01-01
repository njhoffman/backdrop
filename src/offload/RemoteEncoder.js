import { spawn as spawnProcess } from 'child_process';
import fs from 'fs-extra';
import path from 'path';
import readline from 'readline';
import { copyProblem, probeVideo } from '../library/reverse.js';
import { smoothedSizePath } from '../library/smooth.js';
import { HEARTBEAT_MS, PROTOCOL, checkJob, inputName } from './protocol.js';

// The daemon's side of `backdrop worker` (src/offload/worker.js) on the machines in offload.hosts: reversed and
// smoothed copies made there instead of here. A job rsyncs the source to the host, runs the worker over SSH with the
// job on stdin and a heartbeat after it, and rsyncs the copy back into place. Stopping the job (the signal) kills the
// SSH session, which closes the worker's stdin and stops it there; the heartbeat covers a session that dies without
// closing. The first host that answers `--hello` with this protocol is used until a job finds it gone; hosts are
// checked again every CHECK_MS.

export const CHECK_MS = 5 * 60 * 1000;
const HELLO_TIMEOUT_MS = 20_000;
// ssh's own exit status for a connection or authentication failure, as opposed to the remote command's
const SSH_FAILED = 255;
// rsync's exits for a lost connection: ssh's 255, a protocol stream error (12), and timeouts (30, 35)
const CONNECTION_LOST = new Set([SSH_FAILED, 12, 30, 35]);

// How long the SSH session may go on after the worker said the job is over, before it is ended here
export const DONE_GRACE_MS = 30_000;
// Copies made on a host whose download failed, in the folder they are for: { name: { host, file, job, at } }. The next
// attempt fetches one instead of sending the source and encoding again. The host keeps it a day (worker.js STALE_MS).
const FINISHED_FILE = 'offload-finished.json';
const FINISHED_MS = 24 * 60 * 60 * 1000;

// The host cannot be reached or does not answer as a worker: the job goes back to the queue, to run here
export class OffloadUnavailable extends Error {}

const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4'];

// A word for a POSIX shell, quoted
export function shellQuote(word) {
  return `'${String(word).replace(/'/g, `'\\''`)}'`;
}

// What ssh runs on the host for the worker: a login shell (so PATH has node, as the user's shell sets it), and with
// memoryMax a systemd scope that kills a job past that much memory instead of letting it swap the host to a halt
export function remoteCommand(workerCommand, { memoryMax = null, hello = false } = {}) {
  const command = `${workerCommand}${hello ? ' --hello' : ''}`;
  const inner = memoryMax && !hello ? `exec systemd-run --user --scope --quiet -p MemoryMax=${memoryMax} -- ${command}` : `exec ${command}`;
  return `bash -lc ${shellQuote(inner)}`;
}

// The job for an item: what the worker needs of it, no paths but the names checkJob allows
export function jobFor(kind, media, { size = null, target = null } = {}) {
  const ext = path.extname(media.path).toLowerCase() || '.mp4';
  const job = {
    kind, key: media.copyKey ?? media.sha256, ext, bytes: fs.statSync(media.path).size, id: Number.isInteger(media.id) ? media.id : null,
    media: { kind: media.kind, duration: media.duration, fps: media.fps ?? null, width: media.width ?? null, height: media.height ?? null, speed: media.speed ?? 1 }
  };
  if (kind === 'smooth') Object.assign(job, { size, target });
  return checkJob(job);
}

export class RemoteEncoder {
  // version: this backdrop's, compared with each host's hello so a host left on another one is reported
  // sending: whether this machine sends jobs at all now (the send switch, src/offload/switches.js)
  constructor({ config, logger, spawn = spawnProcess, now = Date.now, ssh = 'ssh', rsync = 'rsync', probe = probeVideo, version = null, sending = () => true, doneGrace = DONE_GRACE_MS }) {
    this.doneGrace = doneGrace;
    this.sending = sending;
    // What the last check heard from each host it asked: [{ name, available, accepting, smooth, version, jobs, reason }]
    this.seen = [];
    this.config = config;
    this.version = version;
    this.probe = probe;
    this.logger = logger;
    this.spawn = spawn;
    this.now = now;
    this.ssh = ssh;
    this.rsync = rsync;
    // The host jobs go to: { name, dir, smooth, version }, or null
    this.host = null;
    this.checkedAt = null;
    this.checking = null;
  }

  get settings() {
    return this.config.get().offload ?? {};
  }

  get hosts() {
    return this.settings.hosts ?? [];
  }

  // Whether reversals go to a host now, and smoothing (which needs RIFE there)
  get available() {
    return Boolean(this.host);
  }

  get canSmooth() {
    return Boolean(this.host?.smooth);
  }

  // For state.json: the host and whether it smooths, or null
  summary() {
    return this.host ? {
      host: this.host.name, smooth: this.host.smooth, version: this.host.version,
      // Whether the host runs another backdrop than this daemon
      stale: Boolean(this.version && this.host.version !== this.version)
    } : null;
  }

  // For state.json (offload_status): whether jobs are sent, when the hosts were last asked, and what each answered,
  // with the jobs its workers had then
  hostsSummary() {
    return { send: this.sending(), checked_at: this.checkedAt, hosts: this.seen };
  }

  // Runs file with args, resolving { code, stdout, stderr }; signal kills it
  exec(file, args, { signal, timeout = null } = {}) {
    return new Promise(resolve => {
      const child = this.spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', chunk => { stdout += chunk; });
      child.stderr?.on('data', chunk => { stderr += chunk; });
      const kill = () => child.kill('SIGTERM');
      signal?.addEventListener('abort', kill, { once: true });
      const timer = timeout ? setTimeout(kill, timeout) : null;
      child.on('error', error => {
        clearTimeout(timer);
        resolve({ code: -1, stdout, stderr: error.message });
      });
      child.on('close', code => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', kill);
        resolve({ code: code ?? -1, stdout, stderr });
      });
    });
  }

  // Asks each host in turn and keeps the first that answers as a worker of this protocol; resolves to the host or null
  async check() {
    if (this.checking) return this.checking;
    this.checking = (async () => {
      const before = this.host?.name ?? null;
      let found = null;
      const seen = [];
      // Switched off (`backdrop offload send off`): no host is asked, and the queues encode here
      const hosts = this.sending() ? this.hosts : [];
      for (const name of hosts) {
        const result = await this.exec(this.ssh, [...SSH_OPTIONS, name, '--', remoteCommand(this.settings.worker_command ?? 'backdrop worker', { hello: true })], { timeout: HELLO_TIMEOUT_MS });
        let answer = null;
        try {
          answer = JSON.parse(result.stdout.trim().split('\n').at(-1));
        } catch {
          // Not a worker, or none at all
        }
        const worker = answer?.event === 'hello' && answer.protocol === PROTOCOL && typeof answer.dir === 'string' && answer.dir.startsWith('/');
        // Workers before 3.17.0 say nothing of accepting, and always take jobs
        const accepting = answer?.accepting !== false;
        const entry = {
          name, available: worker && accepting, accepting: answer?.event === 'hello' ? accepting : null,
          smooth: Boolean(answer?.smooth), version: answer?.version ?? null, jobs: Array.isArray(answer?.jobs) ? answer.jobs : null, reason: null
        };
        seen.push(entry);
        if (entry.available) {
          found = { name, dir: answer.dir, smooth: Boolean(answer.smooth), version: answer.version ?? null };
          break;
        }
        const why = answer?.event === 'hello'
          ? (worker ? 'it takes no jobs now (backdrop offload accept on, there)' : `it speaks protocol ${answer.protocol}, this daemon ${PROTOCOL}`)
          : (result.stderr.trim().split('\n').at(-1) || `exit ${result.code}`);
        entry.reason = why;
        if (before === name || this.checkedAt === null) this.logger.info('Offload host not available', { host: name, reason: why });
      }
      // A host on another backdrop still works while the protocol matches, but runs that version's encoder settings;
      // said once per host and version
      const differs = found && this.version && found.version !== this.version;
      const key = differs ? `${found.name}\t${found.version}` : null;
      if (differs && key !== this.warnedVersion) {
        this.logger.warn('Offload host runs another backdrop version; deploy there', { host: found.name, version: found.version, here: this.version });
      }
      this.warnedVersion = key;
      this.seen = seen;
      this.host = found;
      this.checkedAt = this.now();
      if ((found?.name ?? null) !== before) {
        if (found) this.logger.info('Encoding on another machine', { host: found.name, smooth: found.smooth, version: found.version });
        else if (before) this.logger.info('Encoding here again: no offload host answers', { was: before });
      }
      return found;
    })().finally(() => { this.checking = null; });
    return this.checking;
  }

  // A job found the host gone: here until the next check finds one
  lost(host, reason) {
    if (this.host?.name !== host.name) return;
    this.logger.warn('Offload host lost, encoding here until it answers again', { host: host.name, reason });
    this.host = null;
    const entry = this.seen.find(seen => seen.name === host.name);
    if (entry) Object.assign(entry, { available: false, reason });
  }

  // The reversed copy of media (or of a smoothed copy, with copyKey) made on the host and placed at target; resolves
  // to target, or null when the host could not make it. Throws OffloadUnavailable when the host is gone.
  reverse(media, target, { signal } = {}) {
    return this.run(jobFor('reverse', media), media, target, { signal });
  }

  // The smoothed copy at size, placed at target with its size recorded beside it
  async smooth(media, target, { size, fps, signal } = {}) {
    const made = await this.run(jobFor('smooth', media, { size, target: fps }), media, target, { signal });
    if (made) await fs.writeJson(smoothedSizePath(media, path.dirname(target)), { width: size.width, height: size.height });
    return made;
  }

  // The file on host of a copy for target made by this same job and never fetched, or null
  async finishedCopy(host, job, target) {
    const entry = (await this.readFinished(target))[path.basename(target)];
    return entry?.host === host.name && JSON.stringify(entry.job) === JSON.stringify(job) ? entry.file : null;
  }

  async readFinished(target) {
    const all = await fs.readJson(path.join(path.dirname(target), FINISHED_FILE)).catch(() => null);
    return Object.fromEntries(Object.entries(all ?? {}).filter(([, entry]) => this.now() - entry?.at < FINISHED_MS));
  }

  // Records the copy waiting on a host for target, or (null) that none does
  async noteFinished(target, entry) {
    const all = await this.readFinished(target);
    const name = path.basename(target);
    if (!entry && !(name in all)) return;
    if (entry) all[name] = { ...entry, at: this.now() };
    else delete all[name];
    const file = path.join(path.dirname(target), FINISHED_FILE);
    try {
      if (!Object.keys(all).length) return void await fs.remove(file);
      await fs.writeJson(`${file}.tmp`, all);
      await fs.rename(`${file}.tmp`, file);
    } catch (error) {
      this.logger.warn('Offload record not written', { file, error: error.message });
    }
  }

  async run(job, media, target, { signal } = {}) {
    const host = this.host;
    if (!host) throw new OffloadUnavailable('no offload host');
    await fs.ensureDir(path.dirname(target));
    const remote = (folder, name) => `${host.name}:${path.posix.join(host.dir, folder, name)}`;
    const rsync = [this.rsync, ['--times', '--partial', '--mkpath', '--protect-args', '-e', `${this.ssh} ${SSH_OPTIONS.join(' ')}`]];
    const started = this.now();
    const fetched = { host, job, media, target, started, signal, rsync, remote };
    const waiting = await this.finishedCopy(host, job, target);
    if (waiting) {
      const made = await this.fetch({ ...fetched, file: waiting });
      if (made || signal?.aborted) return made;
      // Gone from the host, or not playable: made again
      await this.noteFinished(target, null);
    }

    const upload = await this.exec(rsync[0], [...rsync[1], '--', media.path, remote('in', inputName(job))], { signal });
    if (signal?.aborted) return null;
    if (upload.code !== 0) {
      const error = upload.stderr.trim().split('\n').at(-1) || `exit ${upload.code}`;
      // A source moved mid-upload (a rating, rsync's 23 or 24) is this item's trouble, not the host's: null has its queue
      // look where the file is now. Anything else (the connection, a full disk there) drops the host until its next
      // check, since the item would only be sent again at once, over and over.
      if (!CONNECTION_LOST.has(upload.code) && !await fs.pathExists(media.path)) {
        this.logger.info('Offload upload failed: the file moved meanwhile', { host: host.name, mediaId: media.id, error });
        return null;
      }
      this.lost(host, `upload failed: ${error}`);
      throw new OffloadUnavailable(`upload to ${host.name} failed`);
    }

    const outcome = await this.work(host, job, { signal });
    if (signal?.aborted) return null;
    if (outcome.unavailable) {
      this.lost(host, outcome.error);
      throw new OffloadUnavailable(outcome.error);
    }
    if (!outcome.file) {
      this.logger.warn('Offload job failed', { host: host.name, kind: job.kind, mediaId: media.id, code: outcome.code, error: outcome.error });
      return null;
    }

    await this.noteFinished(target, { host: host.name, file: outcome.file, job });
    return this.fetch({ ...fetched, file: outcome.file });
  }

  // Brings a copy the host made into place at target; null when it could not be had, its record kept (run) unless the
  // host has it no more
  async fetch({ host, job, media, target, started, signal, rsync, remote, file }) {
    // Fetched beside the copy under a temporary name (cleared by the queues' removeStale* on start), then renamed
    const partial = `${target}.remote.tmp`;
    const download = await this.exec(rsync[0], [...rsync[1], '--remove-source-files', '--', remote('out', file), partial], { signal });
    if (signal?.aborted || download.code !== 0) {
      await fs.remove(partial).catch(() => {});
      if (signal?.aborted) return null;
      const error = download.stderr.trim().split('\n').at(-1) || `exit ${download.code}`;
      // The connection went: the item is not at fault, so it goes back to the queue rather than counting as failed
      if (CONNECTION_LOST.has(download.code)) {
        this.lost(host, `download failed: ${error}`);
        throw new OffloadUnavailable(`download from ${host.name} failed`);
      }
      this.logger.warn('Offload copy could not be fetched', { host: host.name, file, error });
      return null;
    }
    // The host deletes what it has sent
    await this.noteFinished(target, null);
    // A host on an older version does not check what it makes, so a copy is probed here before it replaces anything
    let problem;
    try {
      problem = copyProblem(await this.probe(partial));
    } catch (error) {
      problem = error.message.split('\n')[0];
    }
    if (problem) {
      await fs.remove(partial).catch(() => {});
      this.logger.warn('Offload copy cannot be played', { host: host.name, kind: job.kind, mediaId: media.id, problem });
      return null;
    }
    await fs.rename(partial, target);
    this.logger.info(job.kind === 'reverse' ? 'Reversed video on another machine' : 'Smoothed video on another machine', {
      host: host.name, mediaId: media.id, seconds: Math.round((this.now() - started) / 100) / 10
    });
    return target;
  }

  // Runs the worker for job: { file } when it made the copy, { code, error } when it could not, { unavailable, error }
  // when the host did not run it at all
  work(host, job, { signal } = {}) {
    const { worker_command: command = 'backdrop worker', memory_max: memoryMax = null } = this.settings;
    return new Promise(resolve => {
      const child = this.spawn(this.ssh, [...SSH_OPTIONS, host.name, '--', remoteCommand(command, { memoryMax })], { stdio: ['pipe', 'pipe', 'pipe'] });
      let result = null;
      let started = false;
      let ending = null;
      let stderr = '';
      const write = line => {
        if (child.stdin?.writable) child.stdin.write(`${JSON.stringify(line)}\n`);
      };
      write({ protocol: PROTOCOL, job });
      const beat = setInterval(() => write({ ping: true }), HEARTBEAT_MS);
      const stop = () => child.kill('SIGTERM');
      signal?.addEventListener('abort', stop, { once: true });
      child.stdin?.on('error', () => {});
      child.stderr?.on('data', chunk => { stderr = `${stderr}${chunk}`.slice(-4000); });
      const lines = child.stdout ? readline.createInterface({ input: child.stdout, crlfDelay: Infinity }) : null;
      lines?.on('line', line => {
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          return;
        }
        if (event.event === 'started') started = true;
        else if (event.event === 'waiting') this.logger.info('Offload host busy, the job waits there', { host: host.name, holder: event.holder });
        else if (event.event === 'done' && typeof event.file === 'string' && /^[\w@.-]+$/.test(event.file)) result = { file: event.file };
        // Refused (the host was switched off since the check) or stopped there by hand: the host is dropped until it
        // answers again and the job goes back to the queue
        else if (event.event === 'failed' && ['refused', 'stopped'].includes(event.code)) result = { unavailable: true, error: event.error };
        else if (event.event === 'failed') result = { code: event.code, error: event.error };
        // The job is over: no more heartbeats, and the closed stdin lets the worker exit
        if (result) {
          clearInterval(beat);
          child.stdin?.end();
          // A worker or session that hangs after it would hold this encode's slot for good
          ending ??= setTimeout(() => {
            this.logger.warn('Offload session did not end after its job, ending it', { host: host.name });
            stop();
            finish(null);
          }, this.doneGrace);
        }
      });
      const finish = code => {
        clearInterval(beat);
        clearTimeout(ending);
        signal?.removeEventListener('abort', stop);
        lines?.close();
        if (result) return resolve(result);
        const last = stderr.trim().split('\n').at(-1) || `exit ${code}`;
        // Nothing answered (the connection, or the worker itself, never ran), or the connection went mid-job (ssh's 255
        // after started: Wi-Fi gone, the host rebooted): not the item's fault, so it is put back rather than failed
        if (code === SSH_FAILED || (!started && (code === 127 || code === -1))) return resolve({ unavailable: true, error: last });
        resolve({ code: 'exit', error: last });
      };
      child.on('error', error => finish(-1, error));
      child.on('close', code => finish(code ?? -1));
    });
  }
}
