import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import { PROTOCOL, checkJob } from '../../src/offload/protocol.js';
import { hello, removeStale, runWorker, workerDirs } from '../../src/offload/worker.js';
import { jobsDir, listJobs } from '../../src/offload/jobs.js';
import { RifeTimeoutError } from '../../src/library/smooth.js';
import { fakeSha, makeConfig, silentLogger } from '../helpers/fakes.js';

const KEY = fakeSha(7);
const job = (overrides = {}) => ({
  kind: 'reverse', key: KEY, ext: '.mp4', bytes: 5,
  media: { kind: 'video', duration: 10, fps: 30, width: 1920, height: 1080, speed: 1 }, ...overrides
});

describe('backdrop worker', () => {
  let dir, config, input, output, events;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-worker-'));
    config = makeConfig({ 'paths.worker': path.join(dir, 'worker') });
    input = new PassThrough();
    output = new PassThrough();
    events = [];
    output.on('data', chunk => String(chunk).trim().split('\n').forEach(line => events.push(JSON.parse(line))));
  });

  afterEach(async () => {
    await fs.remove(dir);
  });

  const source = () => path.join(workerDirs(config.get()).input, `${KEY}.mp4`);
  const putSource = (text = 'video') => fs.outputFile(source(), text);
  const send = line => input.write(`${JSON.stringify(line)}\n`);
  const start = options => runWorker({ config: config.get(), input, output, logger: silentLogger, encoders: ['x264'], ...options });

  it('makes a reversed copy in its out folder, says which file, and drops the source', async () => {
    await putSource();
    let given;
    const done = start({
      reverse: async (media, out, options) => {
        given = { media, out, encoders: options.encoders };
        const file = path.join(out, `${media.copyKey}.mp4`);
        await fs.outputFile(file, 'reversed');
        return file;
      }
    });
    send({ protocol: PROTOCOL, job: job() });
    expect(await done).to.equal(0);
    expect(events.map(event => event.event)).to.deep.equal(['started', 'done']);
    expect(events[1].file).to.equal(`${KEY}.mp4`);
    expect(given.media).to.include({ sha256: KEY, copyKey: KEY, path: source(), duration: 10 });
    expect(given.out).to.equal(workerDirs(config.get()).output);
    expect(given.encoders).to.deep.equal(['x264']);
    expect(await fs.pathExists(source())).to.equal(false);
    input.end();
  });

  it('smooths with its own RIFE settings at the size asked for, leaving no size record for the client', async () => {
    config.set('display.smooth_rife', '/opt/rife/rife-ncnn-vulkan');
    config.set('display.smooth_gpu', 0);
    await putSource();
    let given;
    const done = start({
      smooth: async (media, out, options) => {
        given = options;
        const file = path.join(out, `${media.sha256}@0.5.mp4`);
        await fs.outputFile(file, 'smoothed');
        await fs.writeJson(path.join(out, `${media.sha256}@0.5.json`), options.size);
        return file;
      }
    });
    send({ protocol: PROTOCOL, job: job({ kind: 'smooth', size: { width: 1280, height: 720 }, target: 30, media: { ...job().media, speed: 0.5 } }) });
    expect(await done).to.equal(0);
    expect(given).to.include({ rife: '/opt/rife/rife-ncnn-vulkan', gpu: 0, target: 30 });
    expect(given.size).to.deep.equal({ width: 1280, height: 720 });
    expect(await fs.readdir(workerDirs(config.get()).output)).to.deep.equal([`${KEY}@0.5.mp4`]);
    input.end();
  });

  it('stops the job when its client goes away, keeping the source and chunks for the next attempt', async () => {
    await putSource();
    let aborted = false;
    const done = start({
      reverse: (media, out, { signal }) => new Promise(resolve => signal.addEventListener('abort', () => {
        aborted = true;
        resolve(null);
      }))
    });
    send({ protocol: PROTOCOL, job: job() });
    for (let i = 0; i < 50 && !events.length; i++) await new Promise(resolve => setTimeout(resolve, 5));
    input.end();
    expect(await done).to.equal(1);
    expect(aborted).to.equal(true);
    expect(events.map(event => event.event)).to.deep.equal(['started']);
    expect(await fs.pathExists(source())).to.equal(true);
  });

  it('stops the job when no heartbeat comes, and goes on while they do', async () => {
    await putSource();
    let aborted = false;
    let beats = 0;
    const beat = setInterval(() => {
      if (beats++ < 4) send({ ping: true });
    }, 20);
    const started = Date.now();
    const done = start({
      heartbeatMs: 60,
      reverse: (media, out, { signal }) => new Promise(resolve => signal.addEventListener('abort', () => {
        aborted = true;
        resolve(null);
      }))
    });
    send({ protocol: PROTOCOL, job: job() });
    expect(await done).to.equal(1);
    clearInterval(beat);
    expect(aborted).to.equal(true);
    // Told to a client that only slept, which puts the job back
    expect(events.at(-1)).to.include({ event: 'failed', code: 'stopped' });
    // Four beats 20 ms apart kept it going past one timeout
    expect(Date.now() - started).to.be.at.least(100);
    input.end();
  });

  it('refuses another protocol, a bad job and a source that is missing or of another size', async () => {
    const results = [];
    for (const [line, setup] of [
      [{ protocol: PROTOCOL + 1, job: job() }, null],
      [{ protocol: PROTOCOL, job: job({ key: '../../etc/passwd' }) }, null],
      [{ protocol: PROTOCOL, job: job() }, null],
      [{ protocol: PROTOCOL, job: job({ bytes: 99 }) }, () => putSource()]
    ]) {
      input = new PassThrough();
      if (setup) await setup();
      events = [];
      const done = start({ reverse: async () => { throw new Error('not reached'); } });
      send(line);
      results.push([await done, events.at(-1).code]);
      input.end();
    }
    expect(results).to.deep.equal([[1, 'protocol'], [1, 'invalid'], [1, 'input'], [1, 'input']]);
  });

  it('reports a failed encode and a RIFE time-out by code, dropping the source', async () => {
    config.set('display.smooth_rife', 'rife-ncnn-vulkan');
    await putSource();
    const done = start({ smooth: async () => { throw new RifeTimeoutError(60); } });
    send({ protocol: PROTOCOL, job: job({ kind: 'smooth', size: { width: 1280, height: 720 }, target: 30, media: { ...job().media, speed: 0.5 } }) });
    expect(await done).to.equal(1);
    expect(events.at(-1)).to.include({ event: 'failed', code: 'rife-timeout' });
    expect(await fs.pathExists(source())).to.equal(false);
    input.end();
  });

  it('waits its turn while another job holds the worker, saying so once', async () => {
    await putSource();
    let tries = 0;
    const lock = () => ({
      acquire: async ({ onWait }) => {
        onWait({ pid: 42 });
        onWait({ pid: 42 });
        tries++;
        return true;
      },
      release() {}
    });
    const done = start({ lock, reverse: async () => null });
    send({ protocol: PROTOCOL, job: job() });
    await done;
    expect(tries).to.equal(1);
    expect(events.filter(event => event.event === 'waiting')).to.deep.equal([{ event: 'waiting', holder: 42 }]);
    input.end();
  });

  it('answers hello with its protocol, folder, whether it can smooth and takes jobs, and its jobs', async () => {
    const answer = await hello(config.get(), { version: '2.88.0', encoders: ['x264'], exists: () => false });
    expect(answer).to.include({ event: 'hello', protocol: PROTOCOL, version: '2.88.0', dir: path.join(dir, 'worker'), smooth: true, accepting: true });
    expect(answer.jobs).to.deep.equal([]);
    config.set('display.smooth_rife', '/missing/rife');
    expect((await hello(config.get(), { exists: () => false, accepting: false })).smooth).to.equal(false);
    expect((await hello(config.get(), { exists: () => false, accepting: false })).accepting).to.equal(false);
  });

  it('keeps a record of its job while it waits and encodes, and removes it after', async () => {
    await putSource();
    const records = jobsDir(workerDirs(config.get()).dir);
    const seen = [];
    let release;
    const lock = {
      acquire: async ({ onWait }) => {
        onWait({ pid: 42 });
        seen.push(await listJobs(records));
        await new Promise(resolve => { release = resolve; });
        return true;
      },
      release: () => {}
    };
    let times = 1000;
    const done = start({
      lock: () => lock, now: () => times++, client: { name: 'charon', address: '192.168.1.223' },
      reverse: async () => {
        seen.push(await listJobs(records));
        return null;
      }
    });
    send({ protocol: PROTOCOL, job: job({ id: 1458 }) });
    // The worker reads and writes its job records first, which can take a while under a busy full run
    for (const deadline = Date.now() + 5000; !release && Date.now() < deadline;) await new Promise(resolve => setTimeout(resolve, 5));
    release();
    await done;
    expect(seen[0]).to.have.length(1);
    expect(seen[0][0]).to.include({ pid: process.pid, client: 'charon', client_ip: '192.168.1.223', id: 1458, kind: 'reverse', key: KEY, state: 'waiting' });
    expect(seen[1][0]).to.include({ state: 'encoding', id: 1458 });
    expect(seen[1][0].since).to.be.above(seen[0][0].since);
    expect(await listJobs(records)).to.deep.equal([]);
    input.end();
  });

  it('writes how many chunks are made into its record, at most every few seconds but always the last', async () => {
    await putSource();
    const records = jobsDir(workerDirs(config.get()).dir);
    const seen = [];
    let clock = 0;
    const done = start({
      now: () => clock,
      reverse: async (media, out, { onProgress }) => {
        // Settles the record writes queued so far
        const look = async () => { await new Promise(resolve => setTimeout(resolve, 20)); seen.push((await listJobs(records))[0]?.progress ?? null); };
        onProgress({ done: 0, total: 4 });
        await look();
        clock += 1000;
        onProgress({ done: 1, total: 4 });
        await look();
        clock += 3000;
        onProgress({ done: 2, total: 4 });
        await look();
        onProgress({ done: 4, total: 4 });
        await look();
        return null;
      }
    });
    send({ protocol: PROTOCOL, job: job() });
    await done;
    // The second report came within 3 s of the first, so the record kept the first until the next one
    expect(seen).to.deep.equal([{ done: 0, total: 4 }, { done: 0, total: 4 }, { done: 2, total: 4 }, { done: 4, total: 4 }]);
    expect(await listJobs(records)).to.deep.equal([]);
    input.end();
  });

  it('refuses a job while it takes none, leaving the source', async () => {
    await putSource();
    let ran = false;
    const done = start({ accepting: false, reverse: async () => { ran = true; } });
    send({ protocol: PROTOCOL, job: job() });
    expect(await done).to.equal(1);
    expect(ran).to.equal(false);
    expect(events).to.have.length(1);
    expect(events[0]).to.include({ event: 'failed', code: 'refused' });
    expect(await fs.pathExists(source())).to.equal(true);
    input.end();
  });

  it('stops its encode when stopped by hand and tells the client, keeping the source for a later attempt', async () => {
    await putSource();
    const stop = new AbortController();
    let aborted = false;
    const done = start({
      stop: stop.signal,
      reverse: (media, out, { signal }) => new Promise(resolve => {
        signal.addEventListener('abort', () => { aborted = true; resolve(null); });
        stop.abort();
      })
    });
    send({ protocol: PROTOCOL, job: job() });
    expect(await done).to.equal(1);
    expect(aborted).to.equal(true);
    expect(events.map(event => event.event)).to.deep.equal(['started', 'failed']);
    expect(events[1]).to.include({ code: 'stopped' });
    expect(await fs.pathExists(source())).to.equal(true);
    expect(await listJobs(jobsDir(workerDirs(config.get()).dir))).to.deep.equal([]);
    input.end();
  });

  it('ends at once when stopped before a job came', async () => {
    const stop = new AbortController();
    const done = start({ stop: stop.signal });
    stop.abort();
    expect(await done).to.equal(1);
    expect(events).to.deep.equal([]);
    input.end();
  });

  it('clears leftovers a day old, but the job\'s own source', async () => {
    const dirs = workerDirs(config.get());
    // Two days on: everything written now is stale then, but for a file touched in that future
    const later = Date.now() + 2 * 86_400_000;
    for (const file of [path.join(dirs.input, 'a.mp4'), path.join(dirs.output, 'b.reverse.work', 'c00000.mp4'), source()]) {
      await fs.outputFile(file, 'x');
    }
    await fs.outputFile(path.join(dirs.output, 'fresh.mp4'), 'x');
    await fs.utimes(path.join(dirs.output, 'fresh.mp4'), new Date(later), new Date(later));
    await removeStale(dirs, { keep: source(), now: later });
    expect(await fs.readdir(dirs.input)).to.deep.equal([`${KEY}.mp4`]);
    expect(await fs.readdir(dirs.output)).to.deep.equal(['fresh.mp4']);
  });

  it('keeps another client\'s input uploaded just now, though rsync kept its source\'s old mtime', async () => {
    const dirs = workerDirs(config.get());
    const old = new Date(Date.now() - 30 * 86_400_000);
    const other = path.join(dirs.input, 'other-client.mp4');
    await fs.outputFile(other, 'x');
    await fs.utimes(other, old, old);
    await removeStale(dirs, { keep: source() });
    expect(await fs.readdir(dirs.input)).to.include('other-client.mp4');
  });

  it('checks jobs strictly', () => {
    expect(checkJob(job()).key).to.equal(KEY);
    expect(checkJob(job({ key: `${KEY}@0.5.reversed` })).key).to.equal(`${KEY}@0.5.reversed`);
    for (const bad of [{ kind: 'upscale' }, { ext: '.mp4/../x' }, { bytes: 0 }, { media: { kind: 'image', duration: 1 } },
      { kind: 'smooth', key: `${KEY}@0.5.reversed`, size: { width: 2, height: 2 }, target: 30 }, { kind: 'smooth', target: 30 }]) {
      expect(() => checkJob(job(bad)), JSON.stringify(bad)).to.throw();
    }
  });
});
