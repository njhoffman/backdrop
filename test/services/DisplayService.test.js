import { expect } from 'chai';
import { processStart } from '../../src/display/children.js';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { DisplayService } from '../../src/services/DisplayService.js';
import { readState } from '../../src/display/Daemon.js';
import { FakeMpvClient, makeConfig, silentLogger, writeDaemonState } from '../helpers/fakes.js';

// The service returns what changed and never prints; DisplayCommand.test.js covers the same steps through the CLI
describe('DisplayService', () => {
  let dir, db, config, printed;
  const monitor = { name: 'DP-1', width: 1920, height: 1080 };

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-display-service-'));
    config = makeConfig({ 'paths.runtime': dir });
    db = new DatabaseManager();
    db.initialize(':memory:');
    printed = [];
    sinon.stub(console, 'log').callsFake(line => printed.push(line));
    sinon.stub(console, 'error').callsFake(line => printed.push(line));
  });

  afterEach(async () => {
    sinon.restore();
    db.close();
    await fs.remove(dir);
  });

  const make = options => new DisplayService({ config, database: db, logger: silentLogger, ...options });

  it('says what a stop found: orphans, nothing, or a stopped daemon', async () => {
    let orphans = [{ pid: 10, command: 'xwinwrap' }];
    const service = make({ reap: async () => orphans });
    expect(await service.stop()).to.deep.equal({ action: 'reaped', orphans });
    orphans = [];
    expect(await service.stop()).to.deep.equal({ action: 'not-running' });
    expect(printed).to.deep.equal([]);
  });

  describe('stop while the daemon starts (daemon.lock held, no state yet)', () => {
    const lock = () => path.join(dir, 'daemon.lock');
    const hold = () => fs.outputJson(lock(), { pid: process.ppid, start: processStart(process.ppid) });

    it('ends the lock\'s holder and waits for it, leaving its children to it', async () => {
      await hold();
      const reap = sinon.stub().resolves([]);
      const kill = sinon.stub().callsFake(() => { setTimeout(() => fs.removeSync(lock()), 50); });
      expect(await make({ reap, kill }).stop()).to.deep.equal({ action: 'stopped' });
      expect(kill.args).to.deep.equal([[process.ppid, 'SIGTERM']]);
      expect(reap.called).to.equal(false);
    });

    it('says it is stopping when the start outlasts the wait', async () => {
      await hold();
      expect(await make({ kill: () => {}, timeout: 50 }).stop()).to.deep.equal({ action: 'stopping', pid: process.ppid });
    });

    it('refuses to turn off a part or a monitor, signalling nothing', async () => {
      await hold();
      const kill = sinon.stub();
      for (const options of [{ wallpaper: true }, { monitor: 'DP-1' }]) {
        expect((await make({ kill }).stop(options).catch(error => error)).message).to.include('still starting');
      }
      expect(kill.called).to.equal(false);
    });

    it('takes a lock a dead daemon left for none', async () => {
      await fs.outputJson(lock(), { pid: process.ppid, start: 'another process' });
      const kill = sinon.stub();
      expect(await make({ kill, reap: async () => [] }).stop()).to.deep.equal({ action: 'not-running' });
      expect(kill.called).to.equal(false);
    });
  });

  describe('start', () => {
    // A spawned daemon that writes its state after ms, or never (null); exitCode set later by the test
    function daemonAfter(ms) {
      const child = { pid: 4321, exitCode: null, signalCode: null, unref() {} };
      const spawnProcess = () => {
        if (ms !== null) setTimeout(() => writeDaemonState(dir, { pid: process.pid, control: 0, monitors: [monitor] }), ms);
        return child;
      };
      return { child, spawnProcess };
    }

    it('waits for a slow daemon while its process runs', async () => {
      const { spawnProcess } = daemonAfter(400);
      const result = await make({ spawnProcess, timeout: 2000 }).start();
      expect(result.action).to.equal('started');
    });

    it('fails at once when the daemon exits or is killed before it starts', async () => {
      const exiting = daemonAfter(null);
      setTimeout(() => { exiting.child.exitCode = 1; }, 50);
      const began = Date.now();
      let caught;
      try { await make({ spawnProcess: exiting.spawnProcess, timeout: 5000 }).start(); } catch (error) { caught = error; }
      expect(caught.message).to.match(/^Daemon exited \(code 1\) before it started; see /);
      expect(Date.now() - began).to.be.below(2000);
      const killed = daemonAfter(null);
      setTimeout(() => { killed.child.signalCode = 'SIGKILL'; }, 50);
      caught = null;
      try { await make({ spawnProcess: killed.spawnProcess, timeout: 5000 }).start(); } catch (error) { caught = error; }
      expect(caught.message).to.match(/^Daemon was killed \(SIGKILL\) before it started/);
    });

    it('reports a daemon still starting after the wait, rather than a failure', async () => {
      const { spawnProcess } = daemonAfter(null);
      expect(await make({ spawnProcess, timeout: 300 }).start()).to.deep.equal({ action: 'starting', pid: 4321 });
    });

    it('spawns no daemon while another holds the start lock without a state yet', async () => {
      await fs.outputJson(path.join(dir, 'daemon.lock'), { pid: process.ppid, start: processStart(process.ppid) });
      let spawned = false;
      const result = await make({ spawnProcess: () => { spawned = true; } }).start();
      expect(result).to.deep.equal({ action: 'starting', pid: process.ppid });
      expect(spawned).to.equal(false);
    });
  });

  it('reports a running daemon on start without spawning another', async () => {
    const state = { pid: process.pid, control: 0, monitors: [monitor] };
    await writeDaemonState(dir, state);
    const spawnProcess = sinon.stub();
    expect(await make({ spawnProcess }).start()).to.deep.equal({ action: 'running', state });
    expect(spawnProcess.called).to.be.false;
  });

  it('switches the mode, returning what the target plays only when the wallpaper shows', async () => {
    const playing = { monitor, path: '/m/1.mp4', media: null, rating: null };
    const service = make();
    let socket = '/run/DP-1.sock';
    service.control = {
      state: async () => ({ monitors: [monitor] }),
      targetMonitor: async () => ({ ...monitor, socket }),
      switchTo: sinon.stub().callsFake(async (name, change) => ({ ...playing, result: await change() })),
      mode: async () => ({ mode: 'image', counts: { 'DP-1': 3 } })
    };
    const result = await service.mode('image', { monitor: 'DP-1' });
    expect(result).to.include({ mode: 'image', running: true });
    expect(result.playing).to.include({ path: '/m/1.mp4' });

    socket = null;
    expect(await service.mode('video')).to.include({ running: true, playing: null });
    service.control.state = async () => null;
    expect(await service.mode('video')).to.include({ running: false, playing: null });
  });

  it('stores the mode and reloads the other monitors when the target is off or hidden, named or under the pointer', async () => {
    db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png', width: 4000, height: 4000 });
    const client = new FakeMpvClient();
    const service = make();
    service.control.connect = async () => client;
    service.control.exec = async () => 'X=2000\nY=10\n';
    await writeDaemonState(dir, { pid: process.pid, monitors_off: ['B'], monitors: [
      { name: 'A', width: 1920, height: 1080, x: 0, y: 0, socket: path.join(dir, 'A.sock') },
      { name: 'B', width: 1920, height: 1080, x: 1920, y: 0, socket: null }
    ] });
    for (const options of [{ monitor: 'B' }, {}]) {
      db.setSetting('mode', 'video');
      expect(await service.mode('image', options)).to.deep.include({ mode: 'image', running: true, playing: null, counts: { A: 1 } });
      expect(db.getSetting('mode')).to.equal('image');
    }
    expect(await service.mode('image', { monitor: 'C' }).catch(error => error.message)).to.include('Monitor C is not managed');
    expect(await service.control.next('B').catch(error => error.message)).to.equal('backdrop is off on B; turn it on with `backdrop start -m B`');
  });

  it('plays the next and previous items, returning them with the options in effect', async () => {
    const playing = { monitor, path: '/m/2.mp4', media: null, rating: null };
    const service = make();
    service.control = { next: sinon.stub().resolves(playing), prev: sinon.stub().resolves(playing) };
    const next = await service.next({ monitor: 'DP-1' });
    expect(next.playing).to.equal(playing);
    expect(next.options).to.include({ monitor: 'DP-1' });
    expect(service.control.next.firstCall.args[0]).to.equal('DP-1');
    expect((await service.prev({ monitor: 'DP-1' })).playing).to.equal(playing);
  });

  describe('restart', () => {
    it('restarts a daemon on another version with what it had on, the preset chosen under one laid over it, and a stale web server', async () => {
      config.set('visualizer.enabled', true);
      const sent = [];
      const service = make({
        exec: sinon.stub().rejects(new Error('inactive')), kill: sinon.stub(), timeout: 50,
        sendRequest: async (runtime, current, change) => { sent.push(change); return current; }
      });
      const calls = [];
      service.stop = sinon.stub().callsFake(async () => { calls.push('stop'); return { action: 'stopped' }; });
      service.start = sinon.stub().callsFake(async options => { calls.push(['start', options]); return { action: 'started', state: { pid: 78 } }; });
      const spawned = [];
      service.spawnProcess = (file, args) => { spawned.push(args.slice(1)); return { unref() {}, on() {} }; };
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.0', wallpaper: false, visualizer: { enabled: true, preset: 'lyrics-only', chosen: 'ring' } });
      // A web.json from before versions were recorded counts as another version
      await fs.writeJson(path.join(dir, 'web.json'), { pid: process.ppid, port: 7737, token: 't' });

      const result = await service.restart({ ifStale: true, version: '2.94.3' });
      // The wallpaper was off, so the parts are named; the live preset goes to the new daemon, which starts on it
      expect(calls).to.deep.equal(['stop', ['start', { wallpaper: false, visualizer: true, preset: 'ring' }]]);
      expect(sent).to.deep.equal([]);
      expect(result.daemon).to.deep.equal({ from: '2.94.0' });
      expect(service.kill.firstCall.args).to.deep.equal([process.ppid, 'SIGTERM']);
      expect(spawned).to.deep.equal([['web']]);
      // For the new server, so open pages stay connected
      expect(await fs.readJson(path.join(dir, 'web-handoff.json'))).to.include({ token: 't', port: 7737 });
      expect(result.web).to.deep.equal({ from: null });
    });

    it('refuses a mistake in the visualizer section before it stops anything, when the start would name the visualizer', async () => {
      config.set('visualizer.enabled', false);
      config.set('visualizer.instances', { main: { engine: 'no-such-engine' } });
      const kill = sinon.stub();
      const service = make({ exec: sinon.stub().rejects(new Error('inactive')), kill, timeout: 50 });
      service.start = sinon.stub();
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.0', wallpaper: true, visualizer: { enabled: true, preset: null } });
      const error = await service.restart().catch(caught => caught);
      expect(error).to.be.an('error');
      expect(error.message).to.include('no-such-engine');
      expect(kill.args.filter(([, signal]) => signal !== 0)).to.deep.equal([]);
      expect(service.start.called).to.equal(false);
    });

    it('restarts a daemon in the screensaver on the preset the screensaver took over', async () => {
      config.set('visualizer.enabled', true);
      const service = make({ exec: sinon.stub().rejects(new Error('inactive')), kill: sinon.stub(), timeout: 50 });
      service.stop = sinon.stub().resolves({ action: 'stopped' });
      service.start = sinon.stub().resolves({ action: 'started', state: { pid: 78 } });
      await writeDaemonState(dir, { pid: process.pid, version: '3.112.0', visualizer: { enabled: true, preset: 'screensaver', chosen: 'screensaver' },
        screensaver: { active: true, trigger: 'key', since: 1, preset_before: 'testing' } });
      await service.restart({ ifStale: true, version: '3.112.1' });
      expect(service.start.firstCall.args[0]).to.deep.equal({ preset: 'testing' });
    });

    it('restarts a daemon in the screensaver with the visualizer off when it was off before the screensaver', async () => {
      const service = make({ exec: sinon.stub().rejects(new Error('inactive')), kill: sinon.stub(), timeout: 50 });
      service.stop = sinon.stub().resolves({ action: 'stopped' });
      service.start = sinon.stub().resolves({ action: 'started', state: { pid: 78 } });
      await writeDaemonState(dir, { pid: process.pid, version: '3.113.1', wallpaper: true, visualizer: { enabled: true, preset: 'screensaver', chosen: 'screensaver' },
        screensaver: { active: true, trigger: 'key', since: 1, preset_before: null, visualizer_before: false } });
      await service.restart({ ifStale: true, version: '3.113.2' });
      expect(service.start.firstCall.args[0]).to.deep.equal({});
    });

    it('restarts a web server through its systemd unit when that runs it, and starts a plain daemon plainly', async () => {
      // Only the web server's unit is active
      const exec = sinon.stub().callsFake(async (file, args) => {
        if (args.includes('is-active') && args.includes('backdrop.service')) throw new Error('inactive');
        return '';
      });
      const service = make({ exec, kill: sinon.stub(), sendRequest: sinon.stub() });
      service.stop = sinon.stub().resolves({ action: 'stopped' });
      service.start = sinon.stub().resolves({ action: 'started', state: { pid: 78 } });
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.0', wallpaper: true, visualizer: { enabled: false, preset: null } });
      await fs.writeJson(path.join(dir, 'web.json'), { pid: process.ppid, port: 7737, token: 't', version: '2.94.0' });
      await service.restart({ version: '2.94.3' });
      expect(service.start.firstCall.args[0]).to.deep.equal({});
      expect(exec.args).to.deep.equal([['systemctl', ['--user', 'is-active', '--quiet', 'backdrop.service']],
        ['systemctl', ['--user', 'is-active', '--quiet', 'backdrop-web.service']], ['systemctl', ['--user', 'restart', 'backdrop-web.service']]]);
      expect(service.kill.called).to.be.false;
      expect(service.sendRequest.called).to.be.false;
    });

    it('restarts a daemon its systemd unit runs through systemd, then asks it for the parts and preset in force', async () => {
      config.set('visualizer.enabled', true);
      const sent = [];
      const exec = sinon.stub().callsFake(async (file, args) => {
        // The unit's new daemon writes its state, started on the config: wallpaper and visualizer on, no preset
        if (args.includes('restart')) await writeDaemonState(dir, { pid: process.ppid, version: '2.94.3', wallpaper: true, visualizer: { enabled: true, preset: null } });
        return '';
      });
      const service = make({
        exec, kill: sinon.stub(), timeout: 2000,
        sendRequest: async (runtime, current, change) => { sent.push(change); return { ...current, ...('wallpaper' in change ? { wallpaper: change.wallpaper } : {}) }; }
      });
      service.stop = sinon.stub();
      service.start = sinon.stub();
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.0', wallpaper: false, visualizer: { enabled: true, preset: 'ring' } });
      const result = await service.restartDaemon(await readState(dir));
      expect(exec.args.map(([, args]) => args.join(' '))).to.deep.equal(['--user is-active --quiet backdrop.service', '--user restart backdrop.service']);
      // Neither stopped nor started here, so it stays in its unit
      expect(service.stop.called || service.start.called || service.kill.called).to.equal(false);
      expect(sent).to.deep.equal([{ wallpaper: false }, { preset: 'ring' }]);
      expect(result).to.deep.equal({ from: '2.94.0', unit: 'backdrop.service' });
    });

    describe('the systemd unit', () => {
      // The runtime dir the unit's daemon uses, and a systemctl that answers for an enabled unit running pid
      const unitDir = () => path.join('/run/user', String(process.getuid()), 'backdrop');
      const systemctl = ({ pid, enabled = true, onStart } = {}) => sinon.stub().callsFake(async (file, args) => {
        if (args.includes('show')) return `${pid ?? 0}\n`;
        if (args.includes('is-enabled') && !enabled) throw new Error('disabled');
        if (args.includes('start')) await onStart?.();
        return '';
      });

      it('stops the unit\'s daemon through the unit, and a daemon of its own with a signal', async () => {
        await writeDaemonState(dir, { pid: process.pid, monitors: [monitor] });
        const exec = systemctl({ pid: process.pid });
        const service = make({ exec, kill: sinon.stub(), timeout: 2000 });
        sinon.stub(service, 'runtimeDir').get(() => dir);
        service.unitRuntime = () => true;
        setTimeout(() => fs.remove(path.join(dir, 'state.json')), 50);
        expect(await service.stop()).to.deep.equal({ action: 'stopped', unit: 'backdrop.service' });
        expect(exec.args.map(([, args]) => args.join(' '))).to.include('--user stop backdrop.service');
        expect(service.kill.called).to.equal(false);

        // The unit runs another pid: this daemon is not its own
        await writeDaemonState(dir, { pid: process.pid, monitors: [monitor] });
        const other = make({ exec: systemctl({ pid: 1 }), kill: sinon.stub().callsFake(() => fs.remove(path.join(dir, 'state.json'))), timeout: 2000 });
        sinon.stub(other, 'runtimeDir').get(() => dir);
        other.unitRuntime = () => true;
        expect(await other.stop()).to.deep.equal({ action: 'stopped' });
        expect(other.kill.calledWith(process.pid, 'SIGTERM')).to.equal(true);
      });

      it('starts through an enabled unit, then asks the daemon for the parts given, spawning nothing', async () => {
        const sent = [];
        const exec = systemctl({ onStart: () => writeDaemonState(dir, { pid: process.ppid, wallpaper: true, visualizer: { enabled: true, preset: null }, monitors: [monitor] }) });
        const spawnProcess = sinon.stub();
        const service = make({ exec, spawnProcess, timeout: 2000,
          sendRequest: async (runtime, current, change) => { sent.push(change); return { ...current, ...change }; } });
        sinon.stub(service, 'runtimeDir').get(() => dir);
        service.unitRuntime = () => true;
        const result = await service.start({ visualizer: true });
        expect(result).to.include({ action: 'started', unit: 'backdrop.service' });
        expect(spawnProcess.called).to.equal(false);
        expect(sent).to.deep.equal([{ wallpaper: false }]);
      });

      it('leaves the unit alone for another runtime dir, as in the tests', () => {
        expect(make({}).unitRuntime()).to.equal(false);
        expect(unitDir()).to.match(/^\/run\/user\/\d+\/backdrop$/);
      });
    });

    it('starts a daemon from a systemd service in a scope of its own, out of the service\'s cgroup', async () => {
      process.env.INVOCATION_ID = 'test';
      try {
        const child = { pid: 4321, exitCode: null, signalCode: null, unref() {}, on() {} };
        const spawnProcess = sinon.stub().callsFake(() => { setTimeout(() => writeDaemonState(dir, { pid: process.pid, monitors: [monitor] }), 20); return child; });
        await make({ spawnProcess, exec: sinon.stub().rejects(new Error('inactive')), timeout: 2000 }).start();
        expect(spawnProcess.firstCall.args[0]).to.equal('systemd-run');
        expect(spawnProcess.firstCall.args[1].slice(0, 5)).to.deep.equal(['--user', '--scope', '--quiet', '--collect', '--']);
      } finally {
        delete process.env.INVOCATION_ID;
      }
    });

    it('starts the new daemon on the preset in force, or on none, through its command line', async () => {
      const spawned = [];
      const service = make({ kill: sinon.stub(), timeout: 0 });
      service.spawnProcess = (file, args) => { spawned.push(args.slice(1)); return { unref() {}, on() {}, exitCode: null, signalCode: null, pid: 5 }; };
      await service.start({ preset: 'ring' });
      await service.start({ visualizer: true, preset: null });
      expect(spawned).to.deep.equal([['daemon', '--preset', 'ring'], ['daemon', '--no-wallpaper', '--visualizer', '--no-preset']]);
      spawned.length = 0;
      await service.start({ monitorPresets: { 'HDMI-0': 'lyrics-stage' } });
      expect(spawned).to.deep.equal([['daemon', '--monitor-presets', '{"HDMI-0":"lyrics-stage"}']]);
    });

    it('asks the daemon to try given-up wallpapers now, all or one', async () => {
      const sent = [];
      const service = make({ sendRequest: async (runtime, current, change) => { sent.push(change); return current; } });
      expect(await service.retry().catch(error => error.message)).to.include('not running');
      await writeDaemonState(dir, { pid: process.pid, version: '3.111.0', monitors: [{ name: 'DP-0' }] });
      await service.retry();
      await service.retry('DP-0');
      expect(sent).to.deep.equal([{ retry: true }, { retry: 'DP-0' }]);
    });

    it('forgets the items dropped for hanging mpv, with or without a daemon', async () => {
      const sent = [];
      const service = make({ sendRequest: async (runtime, current, change) => { sent.push(change); return current; } });
      const once = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/once.mp4' });
      const twice = db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/twice.mp4' });
      db.recordHang(once);
      db.recordHang(twice);
      db.recordHang(twice);
      // A monitor with no daemon fails before forgetting anything
      expect(await service.retry('DP-0', { hung: true }).catch(error => error.message)).to.include('not running');
      expect(db.hungMedia(2).map(row => row.media_id)).to.deep.equal([twice]);
      expect(await service.retry(null, { hung: true })).to.deep.equal({ state: null, hung: [twice] });
      expect(db.hungMedia()).to.deep.equal([]);
      // A running daemon forgets its own, and may hold ones dropped this run alone (a daemon before 3.118.0)
      await writeDaemonState(dir, { pid: process.pid, version: '3.118.0', monitors: [{ name: 'DP-0' }], dropped: [once] });
      expect((await service.retry(null, { hung: true })).hung).to.deep.equal([once]);
      await service.retry('DP-0', { hung: true });
      expect(sent).to.deep.equal([{ hung_clear: true }, { hung_clear: true, retry: 'DP-0' }]);
    });

    it('turns backdrop off and on for one monitor the daemon shows, and carries the monitors off across a restart', async () => {
      const sent = [];
      const service = make({ exec: sinon.stub().rejects(new Error('inactive')), kill: sinon.stub(), timeout: 50,
        sendRequest: async (runtime, current, change) => { sent.push(change); return current; } });
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.0', wallpaper: true, monitors: [{ name: 'DP-0' }, { name: 'HDMI-0' }], visualizer: { enabled: false } });
      expect((await service.stop({ monitor: 'DP-0' })).action).to.equal('monitor');
      expect((await service.start({ monitor: 'DP-0' })).action).to.equal('monitor');
      expect(sent).to.deep.equal([{ monitor_off: { monitor: 'DP-0', off: true } }, { monitor_off: { monitor: 'DP-0', off: false } }]);
      expect(await service.stop({ monitor: 'DP-9' }).catch(error => error.message)).to.equal('No monitor DP-9; the daemon shows DP-0, HDMI-0');
      expect(await service.stop({ monitor: 'DP-0', wallpaper: true }).catch(error => error.message)).to.include('without --wallpaper or --visualizer');

      service.stop = sinon.stub().resolves({ action: 'stopped' });
      service.start = sinon.stub().resolves({ action: 'started', state: { pid: 78 } });
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.0', wallpaper: true, monitors_off: ['DP-0'], visualizer: { enabled: false } });
      await service.restartDaemon(await readState(dir));
      expect(service.start.firstCall.args[0]).to.deep.equal({ monitorsOff: ['DP-0'] });
    });

    it('starts a new daemon off on the monitors given', async () => {
      const spawned = [];
      const service = make({ kill: sinon.stub(), timeout: 0 });
      service.spawnProcess = (file, args) => { spawned.push(args.slice(1)); return { unref() {}, on() {}, exitCode: null, signalCode: null, pid: 5 }; };
      await service.start({ monitorsOff: ['DP-0', 'HDMI-0'] });
      expect(spawned).to.deep.equal([['daemon', '--monitors-off', 'DP-0,HDMI-0']]);
    });

    it('carries the monitors\' own presets across a restart when they differ from visualizer.monitor_presets', async () => {
      config.set('visualizer.enabled', true);
      config.set('visualizer.monitor_presets', { 'DP-0': 'ring' });
      const service = make({ exec: sinon.stub().rejects(new Error('inactive')), kill: sinon.stub(), timeout: 50, sendRequest: sinon.stub() });
      service.stop = sinon.stub().resolves({ action: 'stopped' });
      service.start = sinon.stub().resolves({ action: 'started', state: { pid: 78 } });
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.0', wallpaper: true, visualizer: { enabled: true, preset: null, monitorPresets: { 'HDMI-0': 'lyrics-stage' } } });
      await service.restartDaemon(await readState(dir));
      expect(service.start.firstCall.args[0]).to.deep.equal({ monitorPresets: { 'HDMI-0': 'lyrics-stage' } });
      // The same as the config: the new daemon starts on it anyway
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.0', wallpaper: true, visualizer: { enabled: true, preset: null, monitorPresets: { 'DP-0': 'ring' } } });
      await service.restartDaemon(await readState(dir));
      expect(service.start.secondCall.args[0]).to.deep.equal({});
    });

    it('asks a daemon its unit restarted for each monitor\'s own preset in force before', async () => {
      config.set('visualizer.enabled', true);
      config.set('visualizer.monitor_presets', { 'DP-0': 'ring' });
      const sent = [];
      const exec = sinon.stub().callsFake(async (file, args) => {
        if (args.includes('restart')) await writeDaemonState(dir, { pid: process.ppid, version: '2.94.3', wallpaper: true, visualizer: { enabled: true, preset: null, monitorPresets: { 'DP-0': 'ring' } } });
        return '';
      });
      const service = make({ exec, kill: sinon.stub(), timeout: 2000, sendRequest: async (runtime, current, change) => { sent.push(change); return current; } });
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.0', wallpaper: true, visualizer: { enabled: true, preset: null, monitorPresets: { 'HDMI-0': 'lyrics-stage' } } });
      await service.restartDaemon(await readState(dir));
      expect(sent).to.deep.equal([{ monitor_preset: { monitor: 'DP-0', preset: null } }, { monitor_preset: { monitor: 'HDMI-0', preset: 'lyrics-stage' } }]);
    });

    it('carries the menu\'s unsaved changes across a restart, as a flag or as requests to the unit\'s daemon', async () => {
      config.set('visualizer.enabled', true);
      const live = { 'lyrics@DP-0': { sleeve: { lyrics_background: '#000000a0' } }, bars: { opacity: 0.4 } };
      const visualizer = { enabled: true, preset: null, live };
      const spawned = [];
      const service = make({ exec: sinon.stub().rejects(new Error('inactive')), kill: sinon.stub(), timeout: 0 });
      service.spawnProcess = (file, args) => { spawned.push(args.slice(1)); return { unref() {}, on() {}, exitCode: null, signalCode: null, pid: 5 }; };
      service.stop = async () => { await fs.remove(path.join(dir, 'state.json')); return { action: 'stopped' }; };
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.0', wallpaper: true, visualizer });
      await service.restartDaemon(await readState(dir));
      expect(spawned).to.deep.equal([['daemon', '--visualizer-live', JSON.stringify(live)]]);

      const sent = [];
      const exec = async (file, args) => {
        if (args.includes('restart')) await writeDaemonState(dir, { pid: process.ppid, version: '2.94.3', wallpaper: true, visualizer: { enabled: true, preset: null, live: {} } });
        return '';
      };
      const unit = make({ exec, kill: sinon.stub(), timeout: 2000, sendRequest: async (runtime, current, change) => { sent.push(change); return current; } });
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.0', wallpaper: true, visualizer });
      await unit.restartDaemon(await readState(dir));
      expect(sent).to.deep.equal(Object.entries(live).map(([instance, changes]) => ({ visualizer_set: { instance, changes } })));
    });

    it('leaves a daemon and web server on this version alone with --if-stale, and says when none runs', async () => {
      const service = make({ kill: sinon.stub() });
      service.stop = sinon.stub();
      expect(await service.restart({ ifStale: true, version: '2.94.3' })).to.deep.equal({ daemon: 'not-running', web: 'not-running' });
      await writeDaemonState(dir, { pid: process.pid, version: '2.94.3' });
      await fs.writeJson(path.join(dir, 'web.json'), { pid: process.ppid, port: 7737, token: 't', version: '2.94.3' });
      expect(await service.restart({ ifStale: true, version: '2.94.3' })).to.deep.equal({ daemon: 'current', web: 'current' });
      expect(service.stop.called).to.be.false;
      expect(service.kill.called).to.be.false;
    });
  });

  describe('playlist', () => {
    const add = (id, name, kind = 'video') => db.addMedia({ kind, source: 'local', source_id: id, width: 1920, height: 1080, path: `/m/${id}`, original_name: name });

    it('refuses an unknown query, a filter that matches nothing, and filters with --clear', async () => {
      add(1, 'ocean.mp4');
      const service = make();
      service.control = { playlist: sinon.stub(), state: async () => null };
      let caught;
      try { await service.playlist({ query: ['nothing searched'] }); } catch (error) { caught = error; }
      expect(caught.message).to.include('No search used the query "nothing searched"');
      try { await service.playlist({ tag: ['forest'] }); } catch (error) { caught = error; }
      expect(caught.message).to.equal('No item to show matches tags forest');
      try { await service.playlist({ tag: ['ocean'], clear: true }); } catch (error) { caught = error; }
      expect(caught.message).to.equal('Give filters or --clear, not both');
      expect(service.control.playlist.called).to.be.false;
    });

    it('sets and clears the filter through the control, and reports it without changing anything', async () => {
      add(1, 'ocean night.mp4');
      add(2, 'forest.mp4');
      const service = make();
      service.control = {
        playlist: sinon.stub().callsFake(async filter => ({ filter, running: true, monitors: { 'DP-1': { count: 1, fallback: false } } })),
        state: async () => ({ monitors: [monitor], dropped: [] })
      };
      expect(await service.playlist({ tag: ['ocean', 'night'] })).to.deep.include({ changed: true, filter: { tag: ['ocean', 'night'] } });
      expect(await service.playlist({ clear: true })).to.deep.include({ changed: true, filter: null });
      // With neither, what is stored, and what each monitor would play
      db.setSetting('playlist_filter', { tag: ['forest'] });
      expect(await service.playlist({})).to.deep.equal({ filter: { tag: ['forest'] }, changed: false, running: true, monitors: { 'DP-1': { count: 1, fallback: false } } });
      db.setSetting('playlist_filter', { tag: ['ocean'] });
      db.addMedia({ kind: 'image', source: 'local', source_id: 3, width: 1920, height: 1080, path: '/m/3', original_name: 'desert.jpg' });
      db.setSetting('mode', 'image');
      expect((await service.playlist({})).monitors).to.deep.equal({ 'DP-1': { count: 1, fallback: true } });
      expect(service.control.playlist.callCount).to.equal(2);
    });

    it('plays a saved playlist by its name, switching to its kind, and refuses one that matches nothing', async () => {
      add(1, 'ocean.mp4');
      const service = make();
      service.control = { playlist: sinon.stub().callsFake(async filter => ({ filter, running: false, monitors: {} })), state: async () => null };
      service.config.set('display.wallpapers', { sea: { kind: 'video', tag: 'ocean' }, sand: { tag: ['desert'] }, tv: { streams: ['https://example.com/a'] } });
      db.setSetting('mode', 'image');
      expect(await service.playlist({ name: 'sea' })).to.deep.include({ filter: { name: 'sea', tag: ['ocean'] }, mode: 'video', changed: true });
      expect(db.getSetting('mode')).to.equal('video');
      // A kind alone is every item of it
      expect(await service.playlist({ name: 'all videos' })).to.deep.include({ filter: null, mode: 'video' });
      const refused = async options => service.playlist(options).then(() => null, error => error.message);
      expect(await refused({ name: 'sand' })).to.equal('No item to show matches "sand": tags desert');
      expect(await refused({ name: 'all images' })).to.equal('No image to show matches');
      expect(await refused({ name: 'tv' })).to.include('plays streams');
      expect(await refused({ name: 'none' })).to.include('No playlist named "none" (sea, sand, all videos');
      expect(await refused({ name: 'sea', tag: ['ocean'] })).to.include('not both');
      expect(db.getSetting('mode')).to.equal('video');
      expect(service.control.playlist.callCount).to.equal(2);
    });

    it('shows the filter and each monitor\'s fallback in the status', async () => {
      add(1, 'ocean.mp4');
      add(2, 'forest.mp4');
      db.setSetting('playlist_filter', { tag: ['ocean'] });
      await writeDaemonState(dir, { pid: process.pid, monitors: [{ ...monitor, socket: null }] });
      const service = make();
      service.control.current = async () => ({});
      const status = await service.status();
      expect(status.playlist).to.deep.equal({ tag: ['ocean'] });
      expect(status.monitors[0]).to.include({ eligible: 1, playlist_fallback: false });
    });
  });

  it('gives the status as data while the daemon is stopped', async () => {
    const status = await make().status();
    expect(status.daemon).to.include({ running: false, pid: null });
    expect(status.monitors).to.deep.equal([]);
    expect(status.mode).to.equal('video');
  });

  it('chooses span, reports the wide items for the monitors, and asks a running daemon to follow', async () => {
    const two = 'Screen 0: minimum 8 x 8\nDP-1 connected primary 2560x1440+0+0\nHDMI-1 connected 2560x1440+2560+0\n';
    db.addMedia({ kind: 'video', source: 'local', source_id: 'w', path: '/m/w.mp4', width: 7680, height: 2160 });
    db.addMedia({ kind: 'video', source: 'local', source_id: 'n', path: '/m/n.mp4', width: 3840, height: 2160 });
    const off = await make({ exec: async () => two }).span();
    expect(off).to.include({ chosen: false, spanning: null, wide: 1, running: false });
    expect(off.monitors).to.deep.equal(['DP-1', 'HDMI-1']);
    expect((await make({ exec: async () => two }).span('toggle')).chosen).to.equal(true);
    expect(db.getSetting('span')).to.equal(true);
    expect((await make({ exec: async () => two }).span('reset')).chosen).to.equal(false);
    expect(db.getSetting('span')).to.equal(null);
    const error = await make().span('sideways').catch(caught => caught);
    expect(error.message).to.include('span takes on, off, toggle, reset');

    await writeDaemonState(dir, { pid: process.pid, monitors: [{ name: 'DP-1', x: 0, y: 0, width: 2560, height: 1440 }, { name: 'HDMI-1', x: 2560, y: 0, width: 2560, height: 1440 }] });
    const sendRequest = sinon.stub().resolves({ span: { x: 0, y: 0, width: 5120, height: 1440, monitors: ['DP-1', 'HDMI-1'] }, monitors: [] });
    const on = await make({ sendRequest }).span('on');
    expect(sendRequest.args[0][2]).to.deep.equal({ span: true });
    expect(on.spanning.width).to.equal(5120);
  });
});
