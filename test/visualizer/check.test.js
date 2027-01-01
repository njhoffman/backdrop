import path from 'path';
import { expect } from 'chai';
import { EventEmitter } from 'events';
import fs from 'fs-extra';
import os from 'os';
import { checkVisualizer as check, compositorRuns } from '../../src/visualizer/check.js';
import { FakeChild } from '../helpers/fakes.js';

// All at once, since these children never end before their grace is over
const checkVisualizer = (section, options) => check(section, { atOnce: Infinity, ...options });

describe('visualizer check', function () {
  // Most prepare every built-in preset, which a busy machine takes over two seconds for
  this.timeout(15_000);
  let spawned, prepared, kills, written;
  // Children that exit at once with code 1 when their args include "broken", and print a line first
  const spawn = (file, args, options) => {
    const child = new FakeChild(3000 + spawned.length);
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { write: line => { written.push([child.pid, line]); }, on() {} };
    spawned.push({ file, args, options, child });
    if (args.some(arg => String(arg).includes('broken'))) {
      setImmediate(() => {
        child.stderr.emit('data', 'Shader compilation failed\n"1.frag":84(31): error: syntax error\n  \n');
        child.exit(1);
      });
    }
    return child;
  };
  const create = (settings, instance, { runtimeDir }) => ({
    prepare: async () => { prepared.push([instance.name, runtimeDir]); },
    command: (monitor, geometry) => ({ file: 'glava', args: [instance.name, instance.defines.BAR_WIDTH, `${geometry.width}x${geometry.height}`, ...Object.keys(instance.pipe ?? {})], env: {} })
  });
  const kill = (pid, signal) => {
    kills.push([pid, signal]);
    spawned.find(item => item.child.pid === -pid)?.child.exit(null, signal);
  };

  beforeEach(() => { spawned = []; prepared = []; kills = []; written = []; });

  it('holds a stdin pipe for each sleeve window, which sleeve ends its window by when the check dies', async () => {
    const section = { enabled: true, instances: [{ name: 'bars' }, { name: 'lyrics', engine: 'sleeve' }] };
    await checkVisualizer(section, { spawn, create, kill, hasSleeve: async () => true, runMs: 20, stopGrace: 20 });
    const stdin = name => spawned.find(item => item.args[0] === name && !item.args.includes('broken'))?.options.stdio[0];
    expect(stdin('lyrics')).to.equal('pipe');
  });

  it('looks for a projectM by its own command, and for either program without one', async () => {
    const asked = [];
    const check = projectm => checkVisualizer({ enabled: true, instances: [{ name: 'milk', engine: 'projectm', ...(projectm ? { projectm } : {}) }] }, {
      spawn, create, kill, hasSleeve: async () => false, runMs: 20, stopGrace: 20, hasProjectm: async command => { asked.push(command); return false; }
    });
    expect((await check({ command: '/opt/milkglass' }))[0]).to.include({ instance: 'milk', ok: false, error: '/opt/milkglass is not installed' });
    expect(asked[0]).to.equal('/opt/milkglass');
    expect((await check())[0].error).to.equal('neither milkglass nor projectMSDL is installed');
    // The real lookup, by path with nothing on PATH
    const { PATH } = process.env;
    try {
      process.env.PATH = '/nonexistent';
      const [result] = await checkVisualizer({ enabled: true, instances: [{ name: 'milk', engine: 'projectm', projectm: { command: '/bin/sh' } }] }, {
        spawn, create, kill, runMs: 20, stopGrace: 20, glavaVersion: async () => null
      });
      expect(result).to.include({ instance: 'milk', ok: true });
    } finally {
      process.env.PATH = PATH;
    }
  });

  it('stops what it started and removes its directory when killed', async () => {
    const signals = new EventEmitter();
    const killed = [];
    const died = [];
    const spawnOne = () => {
      const child = new EventEmitter();
      Object.assign(child, { pid: 4242, exitCode: null, signalCode: null, stdin: { write() {}, on() {} }, stdout: new EventEmitter(), stderr: new EventEmitter() });
      return child;
    };
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-check-'));
    const running = checkVisualizer({ enabled: true }, {
      spawn: spawnOne, tmpRoot, runMs: 150, stopGrace: 1, signals,
      create: () => ({ prepare: async () => {}, command: () => ({ file: 'x', args: [] }) }),
      kill: (pid, signal) => killed.push([pid, signal]),
      die: signal => died.push(signal)
    });
    await new Promise(resolve => setTimeout(resolve, 50));
    signals.emit('SIGTERM');
    expect(killed[0]).to.deep.equal([-4242, 'SIGTERM']);
    expect(died).to.deep.equal(['SIGTERM']);
    expect(await fs.readdir(tmpRoot)).to.deep.equal([]);
    expect(signals.listenerCount('SIGTERM')).to.equal(0);
    await running;
    await fs.remove(tmpRoot);
  });

  it('runs every instance of the section and each preset at 1x1, then stops them', async () => {
    // A glava without vu (1.34) skips the built-in meters
    const results = await checkVisualizer({ enabled: true }, { spawn, create, kill, hasSleeve: async () => false, runMs: 20, stopGrace: 20, glavaVersion: async () => '1.33.0' });
    expect(results.map(result => [result.preset, result.instance, result.ok])).to.deep.equal([
      [null, 'main', true], ['subtle', 'main', true], ['bars', 'bars', true], ['graph', 'graph', true], ['ring', 'ring', true], ['wave', 'wave', true], ['wave-mix', 'wave', true], ['glow-bars', 'bars', true], ['glow-tinted', 'bars', true], ['glow-ring', 'ring', true], ['radial-inferno', 'ring', true], ['radial-embers', 'ring', true], ['radial-sparks', 'ring', true], ['circle-wave', 'circle', true], ['bars-bass', 'bars', true], ['aurora', 'bars', true], ['bars-pulse', 'bars', true], ['bars-channels', 'bars', true], ['bassline', 'bars', true], ['dunes', 'graph', true], ['oscilloscope', 'wave', true], ['radial-sun', 'ring', true], ['duet', 'left', true], ['duet', 'right', true], ['edge-bars', 'left', true], ['edge-bars', 'right', true], ['party', 'base', true], ['party', 'ring', true]
    ]);
    expect(spawned.every(item => item.args[2] === '1x1' && item.options.detached)).to.equal(true);
    // Each target prepares in its own directory, so instances of the same name do not share one
    expect(new Set(prepared.map(([, dir]) => dir)).size).to.equal(25);
    expect(kills.filter(([, signal]) => signal === 'SIGTERM')).to.have.length(28);
  });

  it('runs a few instances at a time, so a config of many presets leaves the X server connections', async () => {
    let running = 0;
    let most = 0;
    const counted = (...args) => {
      const child = spawn(...args);
      most = Math.max(most, ++running);
      child.on('exit', () => { running--; });
      return child;
    };
    const ending = (pid, signal) => {
      kill(pid, signal);
      const { child } = spawned.find(item => item.child.pid === -pid);
      if (child.exitCode === null) child.exit(0);
    };
    const results = await checkVisualizer({ enabled: true }, { spawn: counted, create, kill: ending, hasSleeve: async () => false, runMs: 5, stopGrace: 20, atOnce: 4, glavaVersion: async () => '1.33.0' });
    expect(results.filter(result => result.ok)).to.have.length(28);
    expect(spawned).to.have.length(28);
    expect(most).to.equal(4);
  });

  it('checks each preset of the config although a monitor is given another of them', async () => {
    const options = { spawn, create, kill, hasSleeve: async () => false, runMs: 20, stopGrace: 20, glavaVersion: async () => '1.33.0' };
    const presets = { still: { opacity: 0.4 }, calm: { opacity: 0.3 } };
    const results = await checkVisualizer({ presets, monitor_presets: { 'DP-1': 'still' } }, options);
    expect(results.filter(result => !result.ok)).to.deep.equal([]);
    expect(results.map(result => result.preset)).to.include.members([null, 'still', 'calm']);
    // A monitor given a preset there is none of still says so, once
    const unknown = (await checkVisualizer({ presets, monitor_presets: { 'DP-1': 'gone' } }, options)).filter(result => !result.ok);
    expect(unknown.map(result => result.preset)).to.deep.equal([null]);
    expect(unknown[0].error).to.include('visualizer.monitor_presets.DP-1 must be one of the presets');
  });

  it('runs the built-in meters with a glava that has vu (1.34)', async () => {
    const results = await checkVisualizer({ enabled: true }, { spawn, create, kill, hasSleeve: async () => false, runMs: 20, stopGrace: 20, glavaVersion: async () => '1.34.0' });
    const ran = results.map(result => [result.preset, result.instance]);
    expect(ran).to.deep.include.members([['meters', 'meters'], ['meters-stacked', 'meters'], ['dials-stacked', 'dials']]);
  });

  it('runs the presets with the waterfall only with a glava that has it (1.58)', async () => {
    const ran = async version => (await checkVisualizer({ enabled: true }, { spawn, create, kill, hasSleeve: async () => false, runMs: 20, stopGrace: 20, glavaVersion: async () => version })).map(result => result.preset);
    expect(await ran('1.57.1')).to.not.include.members(['waterfall', 'spectrogram', 'embers', 'studio']);
    expect(await ran('1.58.0')).to.include.members(['waterfall', 'spectrogram', 'embers', 'studio']);
  });

  it('reports instances that exit with their output, and presets that do not check out', async () => {
    const section = {
      presets: { broken: { bars: { width: 7 }, defines: { BAR_WIDTH: 'broken(' } }, bad: { module: 'spiral' } }
    };
    const results = await checkVisualizer(section, { spawn, create, kill, hasSleeve: async () => false, runMs: 20, stopGrace: 20, glavaVersion: () => '1.33.0' });
    const broken = results.find(result => result.preset === 'broken');
    expect(broken).to.deep.include({ instance: 'main', ok: false, code: 1, signal: null });
    expect(broken.output).to.deep.equal(['Shader compilation failed', '"1.frag":84(31): error: syntax error']);
    expect(results.find(result => result.preset === 'bad')).to.deep.include({ instance: null, ok: false });
    expect(results.find(result => result.preset === 'bad').error).to.include('visualizer.presets.bad.module must be');
    expect(results.filter(result => result.ok)).to.have.length(28);
  });

  it('with glava --check (1.13), takes its exit status at once, with no window and no wait, and the version it read', async () => {
    const versions = [];
    // --check exits by itself: 1 for the broken define (the spawn above), else 0 at once
    const checking = (file, args, options) => {
      const child = spawn(file, args, options);
      if (!args.some(arg => String(arg).includes('broken'))) setImmediate(() => child.exit(0));
      return child;
    };
    const withCheck = (settings, instance, options) => {
      versions.push(options.glavaVersion());
      const adapter = create(settings, instance, options);
      return { ...adapter, checkCommand: (...target) => { const command = adapter.command(...target); return { ...command, args: ['--check', ...command.args] }; } };
    };
    const section = { presets: { broken: { bars: { width: 7 }, defines: { BAR_WIDTH: 'broken(' } } }, palette: { source: 'wallpaper' } };
    const started = Date.now();
    const results = await checkVisualizer(section, {
      spawn: checking, create: withCheck, kill, hasSleeve: async () => false, runMs: 60000, stopGrace: 20, glavaVersion: async () => '1.16.1'
    });
    expect(Date.now() - started).to.be.below(5000);
    expect(results.find(result => result.preset === 'broken')).to.deep.include({ ok: false, code: 1 });
    expect(results.filter(result => result.preset !== 'broken').every(result => result.ok)).to.be.true;
    expect(spawned.every(item => item.args[0] === '--check')).to.be.true;
    // Nothing is piped to a compile
    expect(written).to.deep.equal([]);
    expect(kills).to.deep.equal([]);
    expect(new Set(versions)).to.deep.equal(new Set(['1.16.1']));
  });

  it('counts a --check that does not finish in time as failed', async () => {
    const withCheck = (settings, instance, options) => {
      const adapter = create(settings, instance, options);
      return { ...adapter, checkCommand: (...target) => ({ ...adapter.command(...target), args: ['--check'] }) };
    };
    const results = await checkVisualizer({}, { spawn, create: withCheck, kill, hasSleeve: async () => false, hasProjectm: async () => false, runMs: 60000, stopGrace: 20, checkMs: 20, glavaVersion: async () => '1.16.1' });
    expect(results[0]).to.deep.include({ ok: false, error: 'glava --check did not finish within 0.02 s' });
    expect(kills.some(([, signal]) => signal === 'SIGTERM')).to.be.true;
  });

  it('sends piped colors, so GLava draws, and cleans up its directory', async () => {
    const before = (await fs.readdir(os.tmpdir())).filter(name => name.startsWith('bd-vcheck-')).length;
    const results = await checkVisualizer({ palette: { source: 'wallpaper' } }, { spawn, create, kill, hasSleeve: async () => false, runMs: 250, stopGrace: 20 });
    expect(results.every(result => result.ok)).to.equal(true);
    expect(written.filter(([pid]) => pid === 3000).map(([, line]) => line)).to.deep.equal(['fg = #33aaccff\n']);
    expect((await fs.readdir(os.tmpdir())).filter(name => name.startsWith('bd-vcheck-')).length).to.equal(before);
  });

  it('reports a program that is not installed rather than waiting for it (a real spawn: no exit event, only close)', async () => {
    const { spawn: realSpawn } = await import('child_process');
    const absent = (settings, instance) => ({ prepare: async () => {}, command: () => ({ file: 'backdrop-no-such-program', args: [instance.name], env: process.env }) });
    const results = await Promise.race([
      checkVisualizer({}, { spawn: realSpawn, create: absent, kill, hasSleeve: async () => false, runMs: 20, stopGrace: 20, glavaVersion: () => '1.33.0' }),
      new Promise(resolve => setTimeout(() => resolve('hung'), 10_000))
    ]);
    expect(results).to.not.equal('hung');
    expect(results[0]).to.deep.include({ ok: false, error: 'backdrop-no-such-program is not installed' });
  });

  it('reports a missing engine and an X display it cannot reach', async () => {
    const missing = (file, args, options) => {
      const child = spawn(file, args, options);
      setImmediate(() => { child.emit('error', Object.assign(new Error('spawn glava ENOENT'), { code: 'ENOENT' })); child.exit(-2); });
      return child;
    };
    const [first] = await checkVisualizer({}, { spawn: missing, create, kill, runMs: 20, stopGrace: 20 });
    expect(first).to.deep.include({ ok: false, error: 'glava is not installed' });
    expect(await compositorRuns(async () => { throw new Error('no display'); })).to.equal(null);
    expect(await compositorRuns(async fn => fn({ hasCompositor: async () => true }))).to.equal(true);
  });

  it('checks a built-in sleeve preset only with sleeve installed, and always one the section asks for', async () => {
    const options = { spawn, create, kill, runMs: 20, stopGrace: 20 };
    const presets = async (section, hasSleeve) => (await checkVisualizer(section, { ...options, hasSleeve })).map(result => result.preset);
    expect(await presets({ enabled: true }, async () => false)).to.not.include('lyrics');
    expect(await presets({ enabled: true }, async () => true)).to.include('lyrics');
    const own = { presets: { lyrics: { instances: [{ name: 'mine', engine: 'sleeve' }] } } };
    expect(await presets(own, async () => false)).to.include('lyrics');
  });
});
