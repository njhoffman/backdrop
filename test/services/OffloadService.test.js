import { execFileSync } from 'child_process';
import { expect } from 'chai';
import sinon from 'sinon';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { OffloadCommand, describeJob } from '../../src/commands/OffloadCommand.js';
import { jobsDir, writeJob } from '../../src/offload/jobs.js';
import { OffloadService, backdropCommand } from '../../src/services/OffloadService.js';
import { setJsonOutput, stripAnsi } from '../../src/utils/output.js';
import { makeConfig, writeDaemonState } from '../helpers/fakes.js';

describe('OffloadService', () => {
  let dir, db, config, requests, kills;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-offload-'));
    db = new DatabaseManager();
    db.initialize(':memory:');
    config = makeConfig({ 'paths.worker': path.join(dir, 'worker'), 'paths.runtime': path.join(dir, 'run') });
    requests = [];
    kills = [];
  });

  afterEach(async () => {
    db.close();
    await fs.remove(dir);
  });

  const readStart = pid => (pid === 4242 ? 's' : null);
  const make = (options = {}) => new OffloadService({
    config, database: db, readStart, hostname: () => 'minerva', kill: (pid, signal) => kills.push([pid, signal]),
    sendRequest: async (runtimeDir, state, request) => { requests.push(request); return state; }, ...options
  });
  const job = { pid: 4242, start: 's', client: 'charon', id: 1458, kind: 'smooth', key: 'a'.repeat(64), media: { speed: 0.5 }, size: { width: 1920, height: 1080 }, state: 'encoding', since: 0, started_at: 0 };

  it('reports the workers here and the switches, with no daemon running', async () => {
    await writeJob(jobsDir(config.get().paths.worker), job);
    const status = await make().status();
    expect(status).to.include({ machine: 'minerva', paused: false, host: null, checked_at: null, queues: null });
    expect(status.workers).to.deep.equal([job]);
    expect(status.daemon).to.deep.equal({ running: false, pid: null });
  });

  it('reports the hosts the daemon asked and its queues', async () => {
    config.set('offload.hosts', ['minerva']);
    await fs.ensureDir(config.get().paths.runtime);
    await writeDaemonState(config.get().paths.runtime, {
      pid: process.pid, monitors: [], offload: { host: 'minerva', smooth: true },
      offload_status: { send: true, paused: false, checked_at: 5, hosts: [{ name: 'minerva', available: true, jobs: [] }] },
      smoothing: { encoding: 3, waiting: 2, host: 'minerva' }, bounce: { encoding: null, waiting: 0, host: 'minerva' }
    });
    const status = await make().status();
    expect(status.daemon.running).to.equal(true);
    expect(status.host).to.deep.equal({ host: 'minerva', smooth: true });
    expect(status.checked_at).to.equal(5);
    expect(status.hosts).to.have.length(1);
    expect(status.queues.smoothing).to.deep.equal({ encoding: 3, waiting: 2, host: 'minerva' });
  });

  it('sets the switches, telling a running daemon of send, pause and resume', async () => {
    const service = make();
    expect((await service.accept('off')).accept).to.deep.equal({ on: false, set: true });
    expect(requests).to.deep.equal([]);
    await fs.ensureDir(config.get().paths.runtime);
    await writeDaemonState(config.get().paths.runtime, { pid: process.pid, monitors: [] });
    expect((await service.send('off')).send).to.deep.equal({ on: false, set: true });
    expect((await service.pause()).paused).to.equal(true);
    expect((await service.resume()).paused).to.equal(false);
    expect(requests).to.deep.equal([{ offload: true }, { offload: true }, { offload: true }]);
    expect((await service.send('default')).send).to.deep.equal({ on: true, set: false });
  });

  it('stops the workers here', async () => {
    await writeJob(jobsDir(config.get().paths.worker), job);
    const result = await make().stop();
    expect(kills).to.deep.equal([[4242, 'SIGTERM']]);
    expect(result.stopped.map(stopped => stopped.pid)).to.deep.equal([4242]);
  });

  it('runs an action on another machine over SSH through its backdrop', async () => {
    const calls = [];
    const exec = async (file, args) => {
      calls.push([file, args]);
      return { code: 0, stdout: JSON.stringify({ machine: 'minerva', stopped: [] }), stderr: '' };
    };
    config.set('offload.worker_command', '~/.local/bin/backdrop worker');
    const answer = await make({ exec }).remote('minerva', 'accept', 'off');
    expect(answer).to.deep.equal({ machine: 'minerva', stopped: [] });
    const [file, args] = calls[0];
    expect(file).to.equal('ssh');
    expect(args.slice(args.indexOf('--') - 1)).to.deep.equal(['minerva', '--', `bash -lc 'exec ~/.local/bin/backdrop '\\''offload'\\'' '\\''accept'\\'' '\\''off'\\'' '\\''--json'\\'''`]);
    // What the remote shell runs: the tilde expands, and a command of several words stays several words
    const inner = args.at(-1).replace(/^bash -lc /, '');
    expect(execFileSync('bash', ['-c', `printf '%s\\n' ${inner}`], { encoding: 'utf8' })).to.equal(`exec ~/.local/bin/backdrop 'offload' 'accept' 'off' '--json'\n`);
    config.set('offload.worker_command', 'node /opt/backdrop/src/index.js worker');
    await make({ exec }).remote('minerva', 'status');
    expect(calls[1][1].at(-1)).to.include(`exec node /opt/backdrop/src/index.js '\\''offload'\\''`);
    const failing = async () => ({ code: 1, stdout: '', stderr: 'error: offload accept takes on, off or default\n' });
    let error = null;
    await make({ exec: failing }).remote('minerva', 'status').catch(caught => { error = caught; });
    expect(error.message).to.equal('minerva: error: offload accept takes on, off or default');
    await make({ exec }).remote('-oProxyCommand=x', 'status').catch(caught => { error = caught; });
    expect(error.message).to.include('Not an SSH destination');
  });

  it('finds the backdrop command in offload.worker_command', () => {
    expect(backdropCommand({ worker_command: 'backdrop worker' })).to.equal('backdrop');
    expect(backdropCommand({ worker_command: 'node /opt/backdrop/src/index.js  worker' })).to.equal('node /opt/backdrop/src/index.js');
    expect(() => backdropCommand({ worker_command: 'my-wrapper' })).to.throw('does not end in "worker"');
  });

  describe('backdrop offload', () => {
    let lines;

    beforeEach(() => {
      lines = [];
      sinon.stub(console, 'log').callsFake(line => lines.push(stripAnsi(String(line))));
      sinon.stub(console, 'error');
    });

    afterEach(() => {
      sinon.restore();
      setJsonOutput(false);
    });

    it('prints the workers, the switches and the hosts', async () => {
      await writeJob(jobsDir(config.get().paths.worker), job);
      await new OffloadCommand(config, db, null, { service: make() }).run('status', undefined, {});
      expect(lines).to.deep.equal([
        'Machine: minerva',
        'Workers: smoothing #1458 for charon since 18:00 (0.5x to 1920x1080, pid 4242)'.replace('18:00', new Date(0).toTimeString().slice(0, 5)),
        'Takes jobs: on'
      ]);
    });

    it('names the switch set and what a stop did', async () => {
      const command = new OffloadCommand(config, db, null, { service: make() });
      await command.run('accept', 'off', {});
      expect(lines.at(-1)).to.include('minerva refuses jobs from other machines');
      await command.run('status', undefined, {});
      expect(lines.at(-1)).to.equal('Takes jobs: off (set by hand; offload.accept is on, backdrop offload accept default)');
      await command.run('stop', undefined, {});
      expect(lines.at(-1)).to.include('No worker runs');
      let error = null;
      await command.run('accept', undefined, {}).catch(caught => { error = caught; });
      expect(error.message).to.equal('offload accept takes on, off or default');
      await command.run('pause', 'now', {}).catch(caught => { error = caught; });
      expect(error.message).to.equal('offload pause takes no value');
    });

    it('prints JSON for --json, from the host named with --host', async () => {
      const service = make({ exec: async () => ({ code: 0, stdout: '{"machine":"charon"}', stderr: '' }) });
      await new OffloadCommand(config, db, null, { service }).run('status', undefined, { json: true, host: 'charon' });
      expect(JSON.parse(lines.join('\n'))).to.deep.equal({ machine: 'charon' });
    });

    it('says how many chunks an encoding job has made', () => {
      const text = stripAnsi(describeJob({ ...job, state: 'encoding', progress: { done: 12, total: 40 } }));
      expect(text).to.match(/ since \d\d:\d\d, 12 of 40 chunks \(30%\) \(/);
      expect(stripAnsi(describeJob({ ...job, state: 'waiting', progress: { done: 3, total: 40 } }))).to.not.include('chunks');
    });

    it('describes a job waiting for the one before it, and one without an id', () => {
      const text = stripAnsi(describeJob({ ...job, id: null, kind: 'reverse', key: `${'b'.repeat(64)}@0.5.reversed`, state: 'waiting', client: null, client_ip: '10.0.0.2' }));
      expect(text).to.match(/^reversing a smoothed copy of bbbbbbbb for 10\.0\.0\.2, waiting for the job before it, since \d\d:\d\d \(pid 4242\)$/);
    });
  });
});
