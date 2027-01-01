import fs from 'fs-extra';
import path from 'path';
import readline from 'readline';
import { defaultEncoders, failureOf, isDiskFull, reverseVideo } from '../library/reverse.js';
import { RifeTimeoutError, smoothVideo, smoothedSizePath } from '../library/smooth.js';
import { processStart } from '../display/children.js';
import { FileLock } from '../utils/fileLock.js';
import { jobsDir, listJobs, removeJob, writeJob } from './jobs.js';
import { HEARTBEAT_TIMEOUT_MS, PROTOCOL, checkJob, inputName } from './protocol.js';

// `backdrop worker`: one encode for a daemon on another machine (src/offload/RemoteEncoder.js). The job comes as the
// first JSON line on input, the source already in <paths.worker>/in (rsynced there by the client); the copy is made
// in <paths.worker>/out, which keeps a stopped job's chunks so the next attempt resumes them. Events go to output as
// JSON lines: waiting (another job holds the worker), started, done { file } or failed { code, error }.
//
// The job stops when input closes or no line arrives for heartbeatMs: a client that went away must never leave an
// encode running here (an endless one filled minerva's memory on 2026-11-15). Jobs run one at a time across
// processes (worker.lock), and the client runs this under a MemoryMax scope.
//
// While it has a job the worker keeps a record in <paths.worker>/jobs (src/offload/jobs.js) for `backdrop status` and
// `backdrop offload` here. With the accept switch off (src/offload/switches.js) it refuses jobs; a stop by hand
// (`backdrop offload stop`, SIGTERM) ends the job like a lost client, but tells the client, which puts it back.

// Leftovers of clients that never came back for their copy, or never sent the job, go after this long
const STALE_MS = 24 * 60 * 60 * 1000;

export function workerDirs(config) {
  const dir = config.paths.worker;
  return { dir, input: path.join(dir, 'in'), output: path.join(dir, 'out') };
}

// What `backdrop worker --hello` answers: whether the client may send jobs, which kinds this machine can do, and the
// jobs its workers have now
// The job record's progress is written at most this often
const PROGRESS_MS = 3000;

export async function hello(config, { version, accepting = true, exists = fs.existsSync, encoders = defaultEncoders(), jobs = null } = {}) {
  const { display } = config;
  return {
    event: 'hello', protocol: PROTOCOL, version, dir: config.paths.worker, encoders, accepting,
    jobs: jobs ?? await listJobs(jobsDir(config.paths.worker)),
    // smooth_rife is a command name or a path; the job fails if it cannot run, so a name is taken on trust
    smooth: Boolean(display.smooth_rife) && (!display.smooth_rife.includes('/') || exists(display.smooth_rife))
  };
}

// Files and work folders in the worker's folders untouched for STALE_MS, but for keep (the job's own input). Judged by
// the later of mtime and ctime: uploads keep their source's (often old) mtime (rsync --times), but their ctime is when
// they arrived, so another client's input waiting for the lock is never taken for stale.
export async function removeStale(dirs, { now = Date.now(), keep = null } = {}) {
  for (const folder of [dirs.input, dirs.output]) {
    for (const name of await fs.readdir(folder).catch(() => [])) {
      const file = path.join(folder, name);
      if (file === keep) continue;
      const stat = await fs.stat(file).catch(() => null);
      if (stat && now - Math.max(stat.mtimeMs, stat.ctimeMs) > STALE_MS) await fs.remove(file).catch(() => {});
    }
  }
}

// Runs one job; resolves to the exit code. reverse and smooth are reverseVideo and smoothVideo, swapped in tests.
export async function runWorker({
  config, input = process.stdin, output = process.stdout, logger,
  reverse = reverseVideo, smooth = smoothVideo, encoders = defaultEncoders(), heartbeatMs = HEARTBEAT_TIMEOUT_MS,
  lock: makeLock = file => new FileLock(file),
  // accepting: whether this machine takes jobs now; stop: aborted by `backdrop offload stop`; client: the SSH client's
  // name and address, for the job's record
  accepting = true, stop = null, client = { name: null, address: null }, now = Date.now, pid = process.pid, start = null,
  progressMs = PROGRESS_MS
}) {
  let answered = false;
  const send = event => {
    if (event.event === 'done' || event.event === 'failed') answered = true;
    output.write(`${JSON.stringify(event)}\n`);
  };
  const fail = (code, error) => {
    send({ event: 'failed', code, error });
    return 1;
  };
  const controller = new AbortController();
  const { signal } = controller;

  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  let timer = null;
  let unheard = false;
  const heard = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      logger?.warn('Worker heard nothing from its client, stopping the job');
      unheard = true;
      controller.abort();
    }, heartbeatMs);
  };
  let first = null;
  let firstSeen;
  const firstLine = new Promise(resolve => { firstSeen = resolve; });
  lines.on('line', line => {
    heard();
    if (first === null) {
      first = line;
      firstSeen(line);
    }
  });
  lines.on('close', () => {
    controller.abort();
    firstSeen(first);
  });
  heard();
  const stopped = () => {
    logger?.info('Worker stopped by hand');
    controller.abort();
    // Still waiting for the job: there is none to wait for
    firstSeen(first);
  };
  if (stop?.aborted) stopped();
  else stop?.addEventListener('abort', stopped, { once: true });

  const dirs = workerDirs(config);
  const records = jobsDir(dirs.dir);
  let lock = null;
  let record = null;
  // The last progress write, waited for before the record is removed so it cannot write it back
  let writing = Promise.resolve();
  try {
    const code = await runJob();
    // Ended by hand: the client hears it, and puts the job back rather than count it as one the host cannot make
    if (stop?.aborted && !answered && first !== null) send({ event: 'failed', code: 'stopped', error: 'stopped on the host (backdrop offload stop)' });
    // A client that was asleep (a laptop's lid) finds this when it wakes, and puts the job back: its chunks are kept here
    else if (unheard && !answered && first !== null) send({ event: 'failed', code: 'stopped', error: `heard nothing from the client for ${Math.round(heartbeatMs / 1000)} s` });
    return code;
  } finally {
    clearTimeout(timer);
    lines.close();
    lock?.release();
    stop?.removeEventListener('abort', stopped);
    await writing;
    if (record) await removeJob(records, pid);
  }

  async function runJob() {
    const line = await firstLine;
    if (line === null) return 1;
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      return fail('invalid', 'the first line is not JSON');
    }
    if (request?.protocol !== PROTOCOL) return fail('protocol', `the worker speaks protocol ${PROTOCOL}, the client ${request?.protocol}`);
    let job;
    try {
      job = checkJob(request.job);
    } catch (error) {
      return fail('invalid', error.message);
    }
    if (!accepting) return fail('refused', 'the host takes no jobs now (backdrop offload accept on, there)');
    const source = path.join(dirs.input, inputName(job));
    const stat = await fs.stat(source).catch(() => null);
    if (!stat || stat.size !== job.bytes) return fail('input', `${inputName(job)} is not in ${dirs.input} at ${job.bytes} bytes`);
    await fs.ensureDir(dirs.output);

    record = {
      pid, start: start ?? processStart(pid), client: client.name, client_ip: client.address, id: job.id ?? null,
      kind: job.kind, key: job.key, media: job.media, size: job.size ?? null, target: job.target ?? null,
      state: 'waiting', since: now(), started_at: now()
    };
    await writeJob(records, record);
    lock = makeLock(path.join(dirs.dir, 'worker.lock'));
    let told = false;
    const got = await lock.acquire({
      shouldStop: () => signal.aborted,
      onWait: holder => {
        if (!told) send({ event: 'waiting', holder: holder?.pid ?? null });
        told = true;
      }
    });
    if (!got || signal.aborted) return 1;
    await removeStale(dirs, { keep: source });
    record = { ...record, state: 'encoding', since: now() };
    await writeJob(records, record);
    send({ event: 'started' });

    // How far along, in the record at most every PROGRESS_MS: { done, total } chunks
    let lastWrite = -Infinity;
    const onProgress = ({ done, total }) => {
      record = { ...record, progress: { done, total } };
      if (now() - lastWrite < progressMs && done !== total) return;
      lastWrite = now();
      const snapshot = record;
      writing = writing.then(() => writeJob(records, snapshot)).catch(error => logger?.debug?.('Job record not written', { error: error.message }));
    };
    const sha256 = job.key.slice(0, 64);
    const media = { id: null, sha256, copyKey: job.key, path: source, ...job.media };
    let made;
    try {
      if (job.kind === 'reverse') {
        made = await reverse(media, dirs.output, { logger, signal, encoders, onProgress });
      } else {
        const { display } = config;
        if (!display.smooth_rife) return fail('unsupported', 'display.smooth_rife is not set on the worker');
        made = await smooth(media, dirs.output, {
          rife: display.smooth_rife, size: job.size, target: job.target, gpu: display.smooth_gpu, logger, signal, encoders, onProgress
        });
      }
    } catch (error) {
      if (signal.aborted) return 1;
      await fs.remove(source).catch(() => {});
      // No fault of the item: the client puts it back and asks this machine again later ('stopped', which every client knows)
      if (isDiskFull(error)) return fail('stopped', 'the disk is full there');
      return fail(error instanceof RifeTimeoutError ? 'rife-timeout' : 'encode', failureOf(error).error);
    }
    // Stopped: the input and the kept chunks stay for the next attempt, and nobody is listening
    if (signal.aborted) return 1;
    await fs.remove(source).catch(() => {});
    if (!made) return fail('encode', 'no copy was made (see the worker\'s log)');
    // The client records the size itself
    if (job.kind === 'smooth') await fs.remove(smoothedSizePath(media, dirs.output)).catch(() => {});
    send({ event: 'done', file: path.basename(made) });
    return 0;
  }
}
