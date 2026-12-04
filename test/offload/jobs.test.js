import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { listJobs, removeJob, resolveHost, sshClient, stopJobs, writeJob } from '../../src/offload/jobs.js';
import { ACCEPT_SETTING, offloadSwitches, setPaused, setSwitch } from '../../src/offload/switches.js';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';

describe('offload job records', () => {
  let dir;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-jobs-'));
  });

  afterEach(async () => {
    await fs.remove(dir);
  });

  // pid 10 and 11 run with start times s10 and s11; 12 is gone
  const readStart = pid => ({ 10: 's10', 11: 's11' })[pid] ?? null;

  it('lists the live jobs oldest first, removing the records of processes gone or restarted', async () => {
    await writeJob(dir, { pid: 11, start: 's11', kind: 'reverse', started_at: 20 });
    await writeJob(dir, { pid: 10, start: 's10', kind: 'smooth', started_at: 10 });
    await writeJob(dir, { pid: 12, start: 's12', started_at: 5 });
    // The pid runs, but another process than the one that wrote it
    await writeJob(dir, { pid: 13, start: 'old', started_at: 1 });
    await fs.writeFile(path.join(dir, 'notes.txt'), 'not a job');
    const jobs = await listJobs(dir, { readStart });
    expect(jobs.map(job => job.pid)).to.deep.equal([10, 11]);
    expect((await fs.readdir(dir)).sort()).to.deep.equal(['10.json', '11.json', 'notes.txt']);
    await removeJob(dir, 10);
    expect((await listJobs(dir, { readStart })).map(job => job.pid)).to.deep.equal([11]);
  });

  it('lists nothing for a missing folder', async () => {
    expect(await listJobs(path.join(dir, 'missing'))).to.deep.equal([]);
  });

  it('stops each live job with SIGTERM, skipping one gone meanwhile', async () => {
    await writeJob(dir, { pid: 10, start: 's10' });
    await writeJob(dir, { pid: 11, start: 's11' });
    const kills = [];
    const kill = (pid, signal) => {
      if (pid === 11) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      kills.push([pid, signal]);
    };
    const stopped = await stopJobs(dir, { kill, readStart });
    expect(kills).to.deep.equal([[10, 'SIGTERM']]);
    expect(stopped.map(job => job.pid)).to.deep.equal([10]);
  });

  it('reads the SSH client from the environment and names it', async () => {
    expect(sshClient({ SSH_CONNECTION: '192.168.1.223 38472 192.168.1.187 22' })).to.equal('192.168.1.223');
    expect(sshClient({ SSH_CLIENT: '10.0.0.2 5000 22' })).to.equal('10.0.0.2');
    expect(sshClient({})).to.equal(null);
    const exec = async (file, args) => {
      expect([file, args[0]]).to.deep.equal(['getent', 'hosts']);
      if (args[1] === '10.0.0.9') throw new Error('exit 2');
      return { stdout: `${args[1]}       charon.lan charon\n` };
    };
    expect(await resolveHost('192.168.1.223', { exec })).to.equal('charon');
    expect(await resolveHost('10.0.0.9', { exec })).to.equal('10.0.0.9');
    expect(await resolveHost(null, { exec })).to.equal(null);
  });
});

describe('offload switches', () => {
  let db;

  beforeEach(() => {
    db = new DatabaseManager();
    db.initialize(':memory:');
  });

  afterEach(() => db.close());

  it('follow the config until set by hand, and go back to it with default', () => {
    const config = { offload: { accept: false, send: true } };
    expect(offloadSwitches(db, config)).to.deep.equal({ accept: { on: false, set: false }, send: { on: true, set: false }, paused: false });
    setSwitch(db, ACCEPT_SETTING, 'on');
    expect(offloadSwitches(db, config).accept).to.deep.equal({ on: true, set: true });
    setSwitch(db, ACCEPT_SETTING, 'default');
    expect(offloadSwitches(db, config).accept).to.deep.equal({ on: false, set: false });
    // Missing keys (an older config in memory) count as on
    expect(offloadSwitches(db, {}).send).to.deep.equal({ on: true, set: false });
    expect(() => setSwitch(db, ACCEPT_SETTING, 'maybe')).to.throw('on, off, default');
  });

  it('keep a pause until resumed', () => {
    setPaused(db, true);
    expect(offloadSwitches(db, {}).paused).to.equal(true);
    setPaused(db, false);
    expect(offloadSwitches(db, {}).paused).to.equal(false);
  });
});
