import { expect } from 'chai';
import sinon from 'sinon';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import YAML from 'yaml';
import { ConfigManager } from '../../src/config/ConfigManager.js';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { EncodesCommand } from '../../src/commands/EncodesCommand.js';
import { EncodesService, encodeKinds } from '../../src/services/EncodesService.js';
import { setPaused } from '../../src/offload/switches.js';
import { setJsonOutput, stripAnsi } from '../../src/utils/output.js';
import { silentLogger } from '../helpers/fakes.js';

describe('EncodesService', () => {
  let dir, file, db, config, requests, state;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-encodes-'));
    file = path.join(dir, 'config.yaml');
    await fs.writeFile(file, ['# quiet machine', 'display:', '  smooth: true', '  smooth_idle_load: 0.25', ''].join('\n'));
    config = new ConfigManager(file);
    await config.loadConfig();
    config.set('paths.runtime', path.join(dir, 'run'));
    db = new DatabaseManager();
    db.initialize(':memory:');
    requests = [];
    state = null;
  });

  afterEach(async () => {
    db.close();
    await fs.remove(dir);
  });

  const make = () => new EncodesService({
    config, database: db, logger: silentLogger, read: async () => state,
    sendRequest: async (runtimeDir, current, request) => {
      requests.push(request);
      const forced = kind => request.force[kind] ?? false;
      return { ...current, bounce: { ...current.bounce, forced: forced('bounce') }, smoothing: { ...current.smoothing, forced: forced('smooth') } };
    }
  });
  const running = () => ({
    pid: 4242, load: { level: 'normal' },
    bounce: { waiting: 2, encoding: null, forced: false, host: null, gate: { open: false, idle_load: 0.25, load: { one: 1, five: 0.9 }, low_since: null } },
    smoothing: { waiting: 5, encoding: 7, forced: false, host: null, gate: { open: true, idle_load: 0.25 } }
  });
  const inFile = async () => YAML.parse(await fs.readFile(file, 'utf8')).display;

  it('names the kinds of bounce, smooth and all, and refuses anything else', () => {
    expect(encodeKinds('all')).to.deep.equal(['bounce', 'smooth']);
    expect(encodeKinds('smooth')).to.deep.equal(['smooth']);
    expect(() => encodeKinds('video')).to.throw('Expected bounce, smooth or all');
  });

  it('reports the criteria with their defaults, and no queues with no daemon running', async () => {
    const status = await make().status();
    expect(status.daemon).to.deep.equal({ running: false, pid: null });
    expect(status.bounce).to.deep.include({ criteria: { idle_load: null, idle_minutes: 10, stop_load: 0.75 }, queue: null });
    expect(status.smooth).to.deep.include({ enabled: true, criteria: { idle_load: 0.25, idle_minutes: 10, stop_load: 0.75 } });
  });

  it('reports the queues of the running daemon', async () => {
    state = running();
    const status = await make().status();
    expect(status.bounce.queue).to.include({ waiting: 2, forced: false });
    expect(status.smooth.queue).to.include({ waiting: 5, encoding: 7 });
    expect(status.load).to.deep.equal({ level: 'normal' });
  });

  describe('gate', () => {
    it('writes the criteria into the config, keeping its comments', async () => {
      const status = await make().gate('smooth', { idleLoad: '0.5', idleMinutes: '3', stopLoad: '1.5' });
      expect(await inFile()).to.include({ smooth_idle_load: 0.5, smooth_idle_minutes: 3, smooth_stop_load: 1.5 });
      expect(await fs.readFile(file, 'utf8')).to.include('# quiet machine');
      expect(status.smooth.criteria).to.deep.equal({ idle_load: 0.5, idle_minutes: 3, stop_load: 1.5 });
    });

    it('sets both kinds with all, and none for no wait', async () => {
      await make().gate('all', { idleLoad: 'none' });
      expect(await inFile()).to.include({ bounce_idle_load: null, smooth_idle_load: null });
    });

    it('removes a key with default, so its default applies again', async () => {
      const status = await make().gate('smooth', { idleLoad: 'default' });
      expect(await inFile()).to.not.have.property('smooth_idle_load');
      expect(status.smooth.criteria.idle_load).to.equal(0.25);
    });

    it('writes nothing when a value is refused', async () => {
      const before = await fs.readFile(file, 'utf8');
      for (const options of [{ idleLoad: 'busy' }, { idleMinutes: '-5' }, { stopLoad: '0' }, { idleMinutes: '', stopLoad: '1' }]) {
        let error;
        await make().gate('all', options).catch(caught => { error = caught; });
        expect(error, JSON.stringify(options)).to.be.an('error');
      }
      expect(await fs.readFile(file, 'utf8')).to.equal(before);
    });

    it('needs a criterion', async () => {
      let error;
      await make().gate('bounce', {}).catch(caught => { error = caught; });
      expect(error.message).to.include('--idle-load');
    });
  });

  describe('force', () => {
    it('asks the running daemon to force the queues named', async () => {
      state = running();
      const status = await make().force('all');
      expect(requests).to.deep.equal([{ force: { bounce: true, smooth: true } }]);
      expect(status.bounce.queue.forced).to.equal(true);
      await make().force('smooth', 'off');
      expect(requests[1]).to.deep.equal({ force: { smooth: false } });
    });

    it('passes --count on, and refuses one that is not a whole number or goes with off', async () => {
      state = running();
      await make().force('smooth', 'on', { count: '3' });
      expect(requests).to.deep.equal([{ force: { smooth: true, count: 3 } }]);
      for (const [value, count] of [['on', '0'], ['on', '1.5'], ['on', 'two'], ['off', '2']]) {
        let error;
        await make().force('smooth', value, { count }).catch(caught => { error = caught; });
        expect(error, `${value} ${count}`).to.be.an('error');
      }
      expect(requests).to.have.length(1);
    });

    it('needs the daemon running, and on or off', async () => {
      let error;
      await make().force('bounce').catch(caught => { error = caught; });
      expect(error.message).to.include('not running');
      state = running();
      error = null;
      await make().force('bounce', 'maybe').catch(caught => { error = caught; });
      expect(error.message).to.include('on or off');
      expect(requests).to.deep.equal([]);
    });
  });

  describe('EncodesCommand', () => {
    let lines;

    beforeEach(() => {
      lines = [];
      sinon.stub(console, 'log').callsFake(line => lines.push(stripAnsi(String(line))));
      sinon.stub(console, 'error').callsFake(line => lines.push(stripAnsi(String(line))));
    });

    afterEach(() => {
      sinon.restore();
      setJsonOutput(false);
    });

    const command = () => new EncodesCommand(config, db, silentLogger, { service: make() });

    it('shows what waits, why, and when each queue starts', async () => {
      state = running();
      await command().run('status');
      const text = lines.join('\n');
      expect(text).to.match(/Reversing: 2 videos wait waiting for an idle machine \(load 0\.90 a CPU\)/);
      expect(text).to.include('starts whatever the load');
      expect(text).to.match(/Smoothing: #7 now; 5 videos wait/);
      expect(text).to.include('after 10 min with the 5-minute load under 0.25 a CPU; stops over 0.75');
    });

    it('names a pause and a held load level as the reason', async () => {
      state = running();
      state.load.level = 'image';
      await command().run('status');
      expect(lines.join('\n')).to.include('held: load level image');
      lines.length = 0;
      setPaused(db, true);
      await command().run('status');
      expect(lines.join('\n')).to.include('paused (backdrop offload resume)');
    });

    it('reports a force, and one with nothing waiting', async () => {
      state = running();
      await command().run('force', 'smooth');
      expect(lines.join('\n')).to.include('Smoothing runs whatever the load until the queue is empty');
      lines.length = 0;
      state.bounce.waiting = 0;
      const service = make();
      service.sendRequest = async (runtimeDir, current) => current;
      await new EncodesCommand(config, db, silentLogger, { service }).run('force', 'bounce');
      expect(lines.join('\n')).to.include('Reversing: nothing waits, so nothing was forced');
    });

    it('says how many jobs a counted force has left', async () => {
      state = running();
      state.smoothing.forced = true;
      state.smoothing.force_left = 2;
      await command().run('status');
      expect(lines.join('\n')).to.include('forced (for 2 more jobs or until the queue is empty;');
    });

    it('warns when stop_load is not above idle_load', async () => {
      await command().run('gate', 'smooth', undefined, { stopLoad: '0.2' });
      expect(lines.join('\n')).to.include('stop_load 0.2 is not above idle_load 0.25');
    });

    it('prints JSON with --json', async () => {
      await command().run('status', undefined, undefined, { json: true });
      expect(JSON.parse(lines.join('\n')).smooth.criteria.idle_load).to.equal(0.25);
    });

    it('checks its arguments', async () => {
      for (const args of [['status', 'bounce'], ['force'], ['gate', 'bounce', 'on'], ['gate', 'bounce', undefined, { count: '2', stopLoad: '1' }]]) {
        let error;
        await command().run(...args).catch(caught => { error = caught; });
        expect(error, args.join(' ')).to.be.an('error');
      }
    });
  });
});
