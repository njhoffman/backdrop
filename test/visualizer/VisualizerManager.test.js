import { fileURLToPath } from 'node:url';
import { ProjectmVisualizer } from '../../src/visualizer/ProjectmVisualizer.js';
import { PassThrough } from 'stream';
import { expect } from 'chai';
import { EventEmitter } from 'events';
import { createVisualizer } from '../../src/visualizer/index.js';
import { layerOrder, VisualizerManager, formatGeometry } from '../../src/visualizer/VisualizerManager.js';
import { MAX_PARTIAL_LINE } from '../../src/visualizer/VisualizerManager.js';
import { SLEEVE_COVERS, glavaFramerate } from '../../src/visualizer/settings.js';
import { FakeChild, FakeMpvClient, makeConfig, silentLogger } from '../helpers/fakes.js';
import { notifications } from '../helpers/setup.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

const formatGeometryOf = ({ geometry: { width, height, x, y } }) => `${width}x${height}+${x}+${y}`;

describe('VisualizerManager', () => {
  let config, monitors, screens, spawned, kills, prepared, logs, manager, time, windows, xcalls, above, watchers, compositor;
  let shadowless = [];
  let overlayWindows, connections, overlayChanges;
  const monitor = (name, x = 0) => ({ name, x, y: 0, width: 2560, height: 1440 });
  const entry = (monitorName = 'DP-3', instance = 'main') => manager.entries.get(`${monitorName}\t${instance}`);

  // Records what the manager asks of the audio watcher, and lets a test report sound or silence
  class FakeWatcher {
    constructor(options) {
      Object.assign(this, options);
      this.stopped = false;
      watchers.push(this);
    }

    async start() { return this.initial ?? true; }

    stop() { this.stopped = true; }
  }

  function makeManager(overrides = {}) {
    return new VisualizerManager({
      config, logger: { ...silentLogger, info: (message, meta) => logs.push(['info', message, meta]), error: (message, meta) => logs.push(['error', message, meta]), warn: (message, meta) => logs.push(['warn', message, meta]) },
      monitors, screens,
      exec: async (file, args) => {
        if (file === 'xdotool' && windows.has(args[2])) return `${windows.get(args[2])}\n`;
        throw new Error('exit 1');
      },
      // xwinwrap's window 0x1200001 holds mpv's 0x3600002
      x11: async fn => {
        connections++;
        return fn({
          overlays: async () => {
            if (overlayWindows instanceof Error) throw overlayWindows;
            return overlayWindows;
          },
          setOpacity: async (id, value) => { xcalls.push(['opacity', id, value]); },
          setNoShadow: async id => { shadowless.push(id); },
          topLevel: async id => { xcalls.push(['topLevel', id]); return 0x1200001; },
          stackAbove: async (id, sibling) => { xcalls.push(['stackAbove', id, sibling]); },
          lower: async id => { xcalls.push(['lower', id]); },
          moveResize: async (id, place) => { xcalls.push(['moveResize', id, formatGeometry(place)]); },
          isAbove: async () => above.shift() ?? true,
          hasCompositor: async () => compositor
        });
      },
      onOverlays: name => overlayChanges.push(name),
      audioWatcher: options => new FakeWatcher(options),
      windowAttempts: 2, windowDelay: 0, settleDelay: 0,
      sleevedWatcher: () => ({ start() {}, stop() {} }),
      spawn: (file, args, options) => {
        const child = new FakeChild(2000 + spawned.length);
        child.stderr = new EventEmitter();
        spawned.push({ file, args, options, child });
        return child;
      },
      kill: (pid, signal) => {
        kills.push([pid, signal]);
        const item = spawned.find(spawn => spawn.child.pid === -pid);
        if (item && item.child.exitCode === null) setImmediate(() => item.child.exit(null, signal));
      },
      restartDelay: 0, stopGrace: 20, now: () => time,
      create: (settings, instance, { runtimeDir }) => ({
        settings, instance, runtimeDir,
        prepare: async () => { prepared.push(instance.module); },
        title: target => `backdrop-visualizer-${target.name}-${instance.name}`,
        command: (target, geometry) => ({ file: 'glava', args: [target.name, instance.name, `${geometry.width}x${geometry.height}+${geometry.x}+${geometry.y}`], env: {} })
      }),
      ...overrides
    });
  }

  beforeEach(() => {
    config = makeConfig({ 'visualizer.enabled': true });
    monitors = new Map([['DP-3', monitor('DP-3')]]);
    screens = new Map([['DP-3', { client: new FakeMpvClient({ 'window-id': 0x3600002 }) }]]);
    windows = new Map([['^backdrop-visualizer-DP-3-main$', 0x3400002]]);
    xcalls = [];
    above = [];
    compositor = true;
    overlayWindows = []; connections = 0; overlayChanges = [];
    spawned = []; kills = []; prepared = []; logs = []; watchers = [];
    time = 0;
    manager = makeManager();
  });

  it('starts nothing while disabled, and keeps the wallpaper running on a bad section', async () => {
    config.set('visualizer.enabled', false);
    await manager.configure();
    await manager.sync();
    expect(spawned).to.have.length(0);
    expect(prepared).to.deep.equal([]);
    expect(manager.summary()).to.deep.equal({
      enabled: false, error: null, generation: 1, shot: null, preset: null, chosen: null, presets: ['subtle', 'bars', 'graph', 'radials', 'ring', 'wave', 'wave-mix', 'glow-bars', 'glow-tinted', 'glow-ring', 'halo', 'halo-spectrum', 'halo-drift', 'halo-nova', 'halo-circle-mist', 'halo-scope', 'radial-inferno', 'radial-embers', 'radial-sparks', 'circle-wave', 'bars-bass', 'aurora', 'bars-pulse', 'bars-channels', 'bassline', 'dunes', 'oscilloscope', 'halo-channels', 'halo-comets', 'halo-corner', 'radial-sun', 'duet', 'waterfall', 'spectrogram', 'embers', 'studio', 'edge-bars', 'meters', 'meters-stacked', 'dials-stacked', 'party', 'lyrics', 'lyrics-only', 'lyrics-side', 'lyrics-ticker', 'lyrics-veil', 'lyrics-blend', 'screensaver', 'screensaver-instrumental', 'screensaver-projectm', 'lyrics-stage', 'lyrics-cover', 'lyrics-artist', 'artist-stage', 'artist-fade', 'artist-oval', 'artist-horizon', 'artist-photo', 'artist-portrait', 'artist-medallion', 'artist-ring', 'artist-ghost', 'artist-pane', 'artist-radials', 'artist-swirl', 'lyrics-blurred-swirl', 'lyrics-blurred-swirl-tinted', 'lyrics-blurred-slow', 'lyrics-blurred-sunamu', 'lyrics-blurred-tinted', 'lyrics-blurred-soft', 'lyrics-blurred-soft-tinted', 'lyrics-blurred-soft-tinted-strip', 'lyrics-blurred-offset', 'lyrics-blurred-vivid', 'lyrics-blurred-vivid-strip', 'lyrics-sharp-tinted', 'lyrics-sharp-tinted-strip', 'lyrics-sharp-bright', 'lyrics-sharp-bright-tinted', 'lyrics-sharp-duotone', 'lyrics-sharp-duotone-strip', 'cover-radials', 'lyrics-now', 'lyrics-oval', 'lyrics-frosted', 'lyrics-fade', 'lyrics-record', 'lyrics-depth', 'lyrics-crawl', 'lyrics-neon', 'lyrics-typed', 'lyrics-focus', 'lyrics-focus-pull', 'lyrics-focus-trade', 'lyrics-sharp-over-soft', 'lyrics-bokeh', 'lyrics-focus-rim', 'lyrics-focus-sweep', 'lyrics-develop', 'lyrics-subtitles', 'lyrics-strip-top', 'lyrics-tall'], instances: ['main'], silenced: false, suspended: false, hidesWallpaper: false, hiddenWallpapers: [], monitorPresets: {}, autoMonitorPresets: {}, compositor: null, software: [], musicDim: 0, musicDims: {}, live: {}, sleevedVersion: null, sleevedSocket: null
    });

    config.set('visualizer.enabled', true);
    config.set('visualizer.module', 'spiral');
    await manager.configure();
    await manager.sync();
    expect(spawned).to.have.length(0);
    expect(manager.summary().error).to.include('visualizer.module must be');
    expect(logs.find(log => log[0] === 'error').slice(0, 2)).to.deep.equal(['error', 'Visualizer disabled']);
  });

  it('starts one instance per monitor at its geometry', async () => {
    monitors.set('HDMI-1', monitor('HDMI-1', 2560));
    config.set('visualizer.monitors', ['DP-3']);
    await manager.configure();
    await manager.sync();
    expect(prepared).to.deep.equal(['bars']);
    expect(spawned.map(item => item.args)).to.deep.equal([['DP-3', 'main', '2560x360+0+1080']]);
    expect(spawned[0].options).to.include({ detached: true });
    expect(manager.describe('DP-3')).to.deep.equal([{ instance: 'main', engine: 'glava', module: 'bars', pid: 2000, running: true, geometry: '2560x360+0+1080' }]);
    expect(manager.describe('HDMI-1')).to.deep.equal([]);
  });

  it('gives each instance its opacity and stacks it directly above its wallpaper, checking again after it settles', async () => {
    config.set('visualizer.opacity', 0.6);
    above = [false];
    await manager.configure();
    await manager.sync();
    expect(await entry().placed).to.be.true;
    expect(xcalls).to.deep.equal([
      ['opacity', 0x3400002, 0.6], ['topLevel', 0x3600002], ['stackAbove', 0x3400002, 0x1200001],
      // GLava lowered itself after the first restack, so it is restacked once more
      ['stackAbove', 0x3400002, 0x1200001]
    ]);
    xcalls = [];
    expect(await manager.restack('DP-3')).to.be.true;
    expect(xcalls.filter(call => call[0] === 'stackAbove')).to.have.length(1);
    expect(await manager.restack('HDMI-1')).to.be.false;
  });

  describe('the wallpaper a visualizer is stacked on', () => {
    const on = ({ wid, ...properties }, topLevel) => {
      Object.assign(screens.get('DP-3'), { client: new FakeMpvClient(properties), window: wid });
      return manager.wallpaperWindow('DP-3', { topLevel });
    };

    it('is xwinwrap\'s window before mpv has opened its own in it', async () => {
      expect(await on({ wid: 0x1200001 }, async id => id)).to.equal(0x1200001);
    });

    it('is the one over mpv\'s while xwinwrap\'s is not a window of its own, is gone or is unknown', async () => {
      const tops = { [0x1200001]: 0x900000, [0x3600002]: 0x1200001 };
      expect(await on({ wid: 0x1200001, 'window-id': 0x3600002 }, async id => tops[id])).to.equal(0x1200001);
      expect(await on({ wid: 0x1200001 }, async id => tops[id])).to.equal(null);
      expect(await on({ wid: 0x1200001, 'window-id': 0x3600002 }, async id => {
        if (id === 0x1200001) throw new Error('Bad window');
        return 0x1300001;
      })).to.equal(0x1300001);
      expect(await on({ 'window-id': 0x3600002 }, async id => tops[id])).to.equal(0x1200001);
    });
  });

  it('runs several instances per monitor, stacked above the wallpaper in the section order', async () => {
    config.set('visualizer.instances', [
      { name: 'base' },
      { name: 'ring', module: 'radial', opacity: 1, placement: { anchor: 'center', width: 400, height: 400 } },
      { name: 'side', monitors: ['HDMI-1'] }
    ]);
    windows = new Map([['^backdrop-visualizer-DP-3-base$', 0x3400002], ['^backdrop-visualizer-DP-3-ring$', 0x3800002]]);
    await manager.configure();
    await manager.sync();
    expect(prepared).to.deep.equal(['bars', 'radial', 'bars']);
    expect(spawned.map(item => item.args)).to.deep.equal([['DP-3', 'base', '2560x360+0+1080'], ['DP-3', 'ring', '400x400+1080+520']]);
    expect(await entry('DP-3', 'ring').placed).to.be.true;
    // The base above the wallpaper, the ring above the base
    expect(xcalls.filter(call => call[0] === 'stackAbove').slice(-2)).to.deep.equal([
      ['stackAbove', 0x3400002, 0x1200001], ['stackAbove', 0x3800002, 0x3400002]
    ]);
    expect(xcalls.filter(call => call[0] === 'opacity').slice(-2)).to.deep.equal([['opacity', 0x3400002, 0.8], ['opacity', 0x3800002, 1]]);
    expect(manager.describe('DP-3').map(item => item.instance)).to.deep.equal(['base', 'ring']);
  });

  it('switches presets until the daemon exits, keeping the switch through a reload', async () => {
    config.set('visualizer.presets', { calm: { opacity: 0.3, module: 'wave' } });
    await manager.configure();
    await manager.sync();
    await manager.setPreset('party');
    expect(manager.summary()).to.include({ preset: 'party' });
    expect(spawned.slice(1).map(item => item.args.slice(0, 2))).to.deep.equal([['DP-3', 'base'], ['DP-3', 'ring']]);
    // The single instance was stopped for the preset's two
    expect(kills).to.deep.equal([[-2000, 'SIGTERM']]);
    await manager.reload();
    expect(manager.summary().preset).to.equal('party');
    await manager.setPreset('calm');
    expect(manager.settings.instances[0]).to.include({ module: 'wave', opacity: 0.3 });
    await manager.setPreset('loud');
    expect(manager.summary().error).to.include('visualizer.preset must be one of the presets');
    expect(manager.entries.size).to.equal(0);
  });

  describe('a preset per monitor', () => {
    beforeEach(() => {
      monitors.set('HDMI-1', monitor('HDMI-1', 2560));
      screens.set('HDMI-1', { client: new FakeMpvClient({ 'window-id': 0x3600003 }) });
      config.set('visualizer.presets', { bare: { wallpaper: false, module: 'wave' }, dimmed: { wallpaper_dim: 30, module: 'radial' } });
    });

    it('runs a monitor\'s own preset there alone, until it is cleared, and refuses one there is none of', async () => {
      const told = [];
      manager = makeManager({ onWallpaper: hides => told.push(hides) });
      await manager.configure();
      await manager.sync();
      expect([...manager.entries.keys()].sort()).to.deep.equal(['DP-3\tmain', 'HDMI-1\tmain']);
      await manager.setMonitorPreset('HDMI-1', 'bare');
      expect([...manager.entries.keys()].sort()).to.deep.equal(['DP-3\tmain', 'HDMI-1\tmain@HDMI-1']);
      expect(entry('HDMI-1', 'main@HDMI-1').instance.module).to.equal('wave');
      expect(manager.hidesWallpaperOn('HDMI-1')).to.equal(true);
      expect(manager.hidesWallpaperOn('DP-3')).to.equal(false);
      expect(told).to.deep.equal([['HDMI-1']]);
      expect(manager.summary().monitorPresets).to.deep.equal({ 'HDMI-1': 'bare' });
      expect(await manager.setMonitorPreset('DP-3', 'loud').catch(error => error.message)).to.include('monitor_presets.DP-3');
      await manager.setMonitorPreset('HDMI-1', null);
      expect([...manager.entries.keys()].sort()).to.deep.equal(['DP-3\tmain', 'HDMI-1\tmain']);
      expect(told).to.deep.equal([['HDMI-1'], []]);
      await manager.stop();
    });

    it('keeps a monitor\'s own wallpaper preset with the visualizer off, unlike the one for every monitor', async () => {
      const told = [];
      config.set('visualizer.presets', { still: { visible: false, wallpaper: 'stills' }, stormy: { wallpaper: 'storms' } });
      config.set('visualizer.monitor_presets', { 'HDMI-1': 'still' });
      config.set('visualizer.preset', 'stormy');
      manager = makeManager({ onWallpaperPreset: (preset, monitors) => told.push([preset, monitors]) });
      await manager.configure();
      await manager.sync();
      await manager.setEnabled(false);
      expect(manager.wallpaperPreset).to.equal(null);
      expect(manager.monitorWallpaperPresets).to.deep.equal({ 'HDMI-1': 'stills' });
      expect(told.at(-1)).to.deep.equal([null, { 'HDMI-1': 'stills' }]);
      await manager.stop();
      // Off from the start too
      told.length = 0;
      config.set('visualizer.enabled', false);
      manager = makeManager({ onWallpaperPreset: (preset, monitors) => told.push([preset, monitors]) });
      await manager.configure();
      await manager.sync();
      expect(told.at(-1)).to.deep.equal([null, { 'HDMI-1': 'stills' }]);
      await manager.stop();
    });

    it('starts on visualizer.monitor_presets, and keeps an assignment through a switch of the preset for every monitor', async () => {
      config.set('visualizer.monitor_presets', { 'HDMI-1': 'bare' });
      await manager.configure();
      await manager.sync();
      expect(manager.settings.monitorPresets).to.deep.equal({ 'HDMI-1': 'bare' });
      await manager.setPreset('party');
      expect([...manager.entries.keys()].filter(key => key.startsWith('HDMI-1'))).to.deep.equal(['HDMI-1\tmain@HDMI-1']);
      expect([...manager.entries.keys()].filter(key => key.startsWith('DP-3')).sort()).to.deep.equal(['DP-3\tbase', 'DP-3\tring']);
      await manager.stop();
    });

    it('shows the screensaver\'s look on every monitor while held, and the assignments again after', async () => {
      await manager.configure();
      await manager.sync();
      await manager.setMonitorPreset('HDMI-1', 'bare');
      manager.monitorPresetsHeld = true;
      await manager.setPreset('party');
      await manager.holdMonitorPresets(true);
      expect(manager.settings.monitorPresets).to.deep.equal({});
      expect(manager.summary().monitorPresets).to.deep.equal({ 'HDMI-1': 'bare' });
      // A change while held waits for the end
      await manager.setMonitorPreset('DP-3', 'dimmed');
      expect(manager.settings.monitorPresets).to.deep.equal({});
      await manager.holdMonitorPresets(false);
      expect(manager.settings.monitorPresets).to.deep.equal({ 'HDMI-1': 'bare', 'DP-3': 'dimmed' });
      await manager.stop();
    });

    it('runs the automatic preset\'s own picks for monitors under the ones given by hand, through the screensaver too', async () => {
      await manager.configure();
      await manager.sync();
      await manager.setAutoPresets('party', { 'HDMI-1': 'bare', 'DP-3': 'dimmed' });
      expect(manager.presetOverride).to.equal('party');
      expect(manager.settings.monitorPresets).to.deep.equal({ 'HDMI-1': 'bare', 'DP-3': 'dimmed' });
      expect(manager.summary()).to.deep.include({ monitorPresets: {}, autoMonitorPresets: { 'HDMI-1': 'bare', 'DP-3': 'dimmed' } });
      // A preset given by hand wins on its monitor
      await manager.setMonitorPreset('DP-3', 'bare');
      expect(manager.settings.monitorPresets).to.deep.equal({ 'HDMI-1': 'bare', 'DP-3': 'bare' });
      // The screensaver holds back the hand's, not the automatic preset's
      await manager.holdMonitorPresets(true);
      expect(manager.settings.monitorPresets).to.deep.equal({ 'HDMI-1': 'bare', 'DP-3': 'dimmed' });
      await manager.holdMonitorPresets(false);
      expect(await manager.setAutoPresets('party', { 'HDMI-1': 'loud' }).catch(error => error.message)).to.include('monitor_presets.HDMI-1');
      await manager.setAutoMonitorPresets({});
      expect(manager.settings.monitorPresets).to.deep.equal({ 'DP-3': 'bare' });
      await manager.stop();
    });

    it('stops every instance on a monitor backdrop is off on, through a preset switch, and starts them again after', async () => {
      await manager.configure();
      await manager.sync();
      await manager.setMonitorsOff(['HDMI-1']);
      expect([...manager.entries.keys()]).to.deep.equal(['DP-3\tmain']);
      await manager.setPreset('party');
      expect([...manager.entries.keys()].some(key => key.startsWith('HDMI-1'))).to.equal(false);
      await manager.setMonitorsOff([]);
      expect([...manager.entries.keys()].filter(key => key.startsWith('HDMI-1')).sort()).to.deep.equal(['HDMI-1\tbase', 'HDMI-1\tring']);
      await manager.stop();
    });

    it('dims and silences by each monitor\'s own look', async () => {
      config.set('visualizer.monitor_presets', { 'HDMI-1': 'dimmed' });
      manager = makeManager({ audioWatcher: options => new FakeWatcher(options) });
      await manager.configure();
      expect(watchers).to.have.length(1);
      expect(manager.musicDimOn('HDMI-1')).to.equal(30);
      expect(manager.musicDimOn('DP-3')).to.equal(0);
      expect(manager.summary().musicDims).to.deep.equal({ 'HDMI-1': 30 });
      await manager.stop();
    });
  });

  it('lets a hello waiter go once it times out, and resolves the waiting ones on a hello', async () => {
    const manager = Object.create(VisualizerManager.prototype);
    manager.helloWaiters = [];
    await manager.helloOrTimeout(5);
    await manager.helloOrTimeout(5);
    expect(manager.helloWaiters).to.have.length(0);
    const waiting = manager.helloOrTimeout(10000);
    expect(manager.helloWaiters).to.have.length(1);
    manager.helloWaiters.splice(0).forEach(resolve => resolve());
    await waiting;
  });

  it('places the other windows when one has closed', async () => {
    config.set('visualizer.instances', [{ name: 'gone' }, { name: 'ring', module: 'radial', opacity: 1, placement: { anchor: 'center', width: 400, height: 400 } }]);
    windows = new Map([['^backdrop-visualizer-DP-3-gone$', 0x3400002], ['^backdrop-visualizer-DP-3-ring$', 0x3800002]]);
    const manager = makeManager();
    const { x11 } = manager;
    manager.x11 = fn => x11(x => fn({
      ...x, setOpacity: async (id, value) => {
        if (id === 0x3400002) throw new Error('Failed: Bad window');
        return x.setOpacity(id, value);
      }
    }));
    await manager.configure();
    await manager.sync();
    await Promise.all([...manager.entries.values()].map(item => item.placed));
    expect(xcalls).to.deep.include(['opacity', 0x3800002, 1]);
    expect(xcalls).to.deep.include(['stackAbove', 0x3800002, 0x1200001]);
    expect(logs.some(([, message]) => message === 'Failed to place the visualizer above the wallpaper')).to.equal(false);
    await manager.stop();
  });

  describe('fading between presets', () => {
    const opacities = () => xcalls.filter(call => call[0] === 'opacity').map(call => call[2]);
    const settle = () => new Promise(resolve => setTimeout(resolve, 80));

    it('fades the windows out, switches, and fades the new look\'s in to its opacity', async () => {
      config.set('visualizer.opacity', 0.8);
      config.set('visualizer.fade_ms', 60);
      config.set('visualizer.presets', { calm: { opacity: 0.3, module: 'wave' } });
      manager = makeManager({ fadeStep: 10 });
      await manager.configure();
      await manager.sync();
      xcalls = [];
      await manager.setPreset('calm');
      await settle();
      // Out over three steps to unseen, then in over three to the preset's 0.3 (a placing between steps sets where the
      // fade is, so values may repeat)
      const seen = opacities().filter((value, index, all) => value !== all[index - 1]);
      expect(seen).to.deep.equal([0.533, 0.267, 0, 0.1, 0.2, 0.3]);
      expect(manager.summary().preset).to.equal('calm');
      // No fade is left behind: a later placing shows the opacity itself
      xcalls = [];
      await manager.placeMonitor('DP-3');
      expect(opacities()).to.deep.equal([0.3]);
    });

    it('fades only the monitor whose own preset changes, and brings back one an earlier switch left partway', async () => {
      monitors.set('HDMI-1', monitor('HDMI-1', 2560));
      screens.set('HDMI-1', { client: new FakeMpvClient({ 'window-id': 0x3600003 }) });
      config.set('visualizer.opacity', 0.8);
      config.set('visualizer.fade_ms', 40);
      config.set('visualizer.presets', { bare: { module: 'wave' }, calm: { opacity: 0.3, module: 'wave' } });
      config.set('visualizer.monitor_presets', { 'DP-3': 'bare', 'HDMI-1': 'bare' });
      windows = new Map([['^backdrop-visualizer-DP-3-main@DP-3$', 0x3400002], ['^backdrop-visualizer-HDMI-1-main@HDMI-1$', 0x3500002]]);
      manager = makeManager({ fadeStep: 10 });
      await manager.configure();
      await manager.sync();
      await manager.placeMonitor('DP-3');
      const other = entry('DP-3', 'main@DP-3');
      const levels = window => xcalls.filter(call => call[0] === 'opacity' && call[1] === window).map(call => call[2]);
      expect(other.window).to.equal(0x3400002);
      xcalls = [];
      await manager.setMonitorPreset('HDMI-1', 'calm');
      await settle();
      expect(entry('DP-3', 'main@DP-3')).to.equal(other);
      expect(levels(0x3400002).filter(value => value !== 0.8), 'the other monitor').to.be.empty;
      expect(levels(0x3500002)).to.include(0);
      expect(levels(0x3500002).at(-1)).to.equal(0.3);

      other.fadeLevel = 0.5;
      xcalls = [];
      await manager.setMonitorPreset('HDMI-1', 'bare');
      await settle();
      expect(levels(0x3400002)).to.not.include(0);
      expect(levels(0x3400002).at(-1)).to.equal(0.8);
      expect(other.fadeLevel).to.equal(undefined);
    });

    it('fades in a window that appears after the switch, and cuts without a compositor or with fade_ms 0', async () => {
      config.set('visualizer.fade_ms', 40);
      config.set('visualizer.presets', { two: { instances: [{ name: 'main' }, { name: 'ring', module: 'radial' }] } });
      manager = makeManager({ fadeStep: 10 });
      await manager.configure();
      await manager.sync();
      // ring has no window yet when the switch ends
      await manager.setPreset('two');
      await settle();
      xcalls = [];
      windows.set('^backdrop-visualizer-DP-3-ring$', 0x3800002);
      time = 1000;
      await manager.placeMonitor('DP-3');
      await settle();
      const ring = xcalls.filter(call => call[0] === 'opacity' && call[1] === 0x3800002).map(call => call[2]);
      expect(ring).to.deep.equal([0, 0.4, 0.8]);
      // Past the window after a switch, a new window shows at once
      time = 10000;
      manager.entries.forEach(entry => { if (entry.instance.name === 'ring') entry.fadedIn = false; });
      xcalls = [];
      await manager.placeMonitor('DP-3');
      expect(opacities()).to.deep.equal([0.8, 0.8]);

      // Without a compositor opacity does nothing: no steps
      compositor = false;
      await manager.placeMonitor('DP-3');
      xcalls = [];
      await manager.setPreset(null);
      await settle();
      expect(opacities().filter(value => value !== 0.8)).to.be.empty;
      // fade_ms 0 cuts too
      compositor = true;
      await manager.placeMonitor('DP-3');
      config.set('visualizer.fade_ms', 0);
      await manager.reload();
      xcalls = [];
      await manager.setPreset('two');
      await settle();
      expect(opacities().filter(value => value !== 0.8)).to.be.empty;
    });
  });

  describe('switching presets', () => {
    const bars = { name: 'main', module: 'bars' };
    const ring = { name: 'ring', module: 'radial' };
    const started = () => spawned.map(item => item.args[1]);

    beforeEach(async () => {
      config.set('visualizer.presets', {
        one: { instances: [bars] },
        two: { instances: [bars, ring] },
        other: { instances: [{ ...bars, module: 'wave' }, ring] }
      });
      await manager.configure();
      await manager.setPreset('one');
      spawned.length = 0;
      kills.length = 0;
    });

    it('keeps the instances both presets have running, and starts only the rest', async () => {
      const kept = entry().child;
      const before = manager.generation;
      await manager.setPreset('two');
      expect(started()).to.deep.equal(['ring']);
      expect(kills).to.deep.equal([]);
      expect(entry().child).to.equal(kept);
      expect([...manager.adapters.keys()]).to.deep.equal(['main', 'ring']);
      expect(manager.summary()).to.include({ preset: 'two', generation: before + 1 });
      // And back: only the one the first does not have stops
      await manager.setPreset('one');
      expect(started()).to.deep.equal(['ring']);
      expect(kills.map(([pid]) => pid)).to.deep.equal([-spawned[0].child.pid]);
      expect([...manager.entries.keys()]).to.deep.equal(['DP-3\tmain']);
      expect([...manager.adapters.keys()]).to.deep.equal(['main']);
    });

    it('gives a kept instance the new preset\'s live settings', async () => {
      config.set('visualizer.presets.two.instances', [{ ...bars, opacity: 0.25 }, ring]);
      xcalls = [];
      await manager.setPreset('two');
      expect(started()).to.deep.equal(['ring']);
      expect(entry().instance.opacity).to.equal(0.25);
    });

    it('restarts one of the same name that differs in what is fixed at the start', async () => {
      await manager.setPreset('two');
      spawned.length = 0;
      await manager.setPreset('other');
      expect(started()).to.deep.equal(['main']);
      expect(entry().instance.module).to.equal('wave');
    });

    it('restarts one that gave up or exited', async () => {
      entry().failed = true;
      await manager.setPreset('two');
      expect(started()).to.deep.equal(['main', 'ring']);
    });

    it('restarts nothing for the wallpapers a preset names, or its fade', async () => {
      config.set('visualizer.presets.two.wallpaper', 'some videos');
      config.set('visualizer.presets.two.fade_ms', 10);
      await manager.setPreset('two');
      expect(started()).to.deep.equal(['ring']);
      expect(manager.wallpaperPreset).to.equal('some videos');
    });

    it('restarts everything for a setting they share', async () => {
      config.set('visualizer.presets.two.latency_ms', 99);
      await manager.setPreset('two');
      expect(started()).to.deep.equal(['main', 'ring']);
    });

    it('turns the visualizer off when the new instance cannot be prepared', async () => {
      const make = manager.create;
      manager.create = (settings, instance, options) => ({
        ...make(settings, instance, options),
        ...(instance.name === 'ring' ? { prepare: async () => { throw new Error('too old'); } } : {})
      });
      await manager.setPreset('two');
      expect(manager.error).to.equal('too old');
      expect(manager.entries.size).to.equal(0);
    });
  });

  it('drops one monitor\'s changes, keeping the rest', async () => {
    config.set('visualizer.instances', [{ name: 'low' }]);
    await manager.configure();
    manager.live = { low: { opacity: 0.5 }, 'low@DP-3': { opacity: 0.2 }, 'low@HDMI-9': { opacity: 0.7 } };
    await manager.dropMonitorLive('DP-3', { reload: false });
    expect(manager.live).to.deep.equal({ low: { opacity: 0.5 }, 'low@HDMI-9': { opacity: 0.7 } });
  });

  it('stops and starts one instance the menu hides and shows, restarting no other', async () => {
    config.set('visualizer.instances', [{ name: 'low' }, { name: 'ring', module: 'radial' }]);
    await manager.configure();
    await manager.sync();
    expect(spawned).to.have.length(2);
    await manager.setLive({ instance: 'ring', changes: { visible: false } });
    expect([...manager.entries.keys()]).to.deep.equal(['DP-3\tlow']);
    expect(spawned[0].child.exitCode).to.equal(null);
    await manager.setLive({ instance: 'ring', changes: { visible: true } });
    expect(spawned).to.have.length(3);
    expect(spawned[2].args).to.include('ring');
    await manager.stop();
  });

  it('starts an instance a live change adds, and drops it again on reset', async () => {
    await manager.configure();
    await manager.sync();
    expect(spawned).to.have.length(1);
    await manager.setLive({ instance: 'visualizer-2', changes: { engine: 'glava', module: 'radial', rect: { x: '25%', y: '25%', width: '50%', height: '50%' } } });
    expect([...manager.entries.keys()]).to.deep.equal(['DP-3\tmain', 'DP-3\tvisualizer-2']);
    expect(manager.summary().instances).to.deep.equal(['main', 'visualizer-2']);
    await manager.setLive(null);
    expect([...manager.entries.keys()]).to.deep.equal(['DP-3\tmain']);
    await manager.stop();
  });

  it('follows the audio through the daemon\'s queue, never beside a reload or preset switch', async () => {
    config.set('visualizer.only_while_playing', true);
    let tail = Promise.resolve();
    const enqueue = fn => { const run = tail.then(fn); tail = run.catch(() => {}); return run; };
    manager = makeManager({ enqueue });
    await manager.configure();
    await manager.sync();
    expect(spawned).to.have.length(1);
    await watchers[0].onChange(false);
    expect(manager.entries.size).to.equal(0);
    // A queued job (a reload, say) holds the queue: sound arriving meanwhile starts nothing until it is done
    let release;
    const held = enqueue(() => new Promise(resolve => { release = resolve; }));
    const following = watchers[0].onChange(true);
    await new Promise(setImmediate);
    expect(spawned).to.have.length(1);
    release();
    await held;
    await following;
    expect(spawned).to.have.length(2);
    await manager.stop();
  });

  it('keeps a GLava 1.39 running in silence, hidden while it says it idles, rather than stopping it', async () => {
    config.set('visualizer.only_while_playing', true);
    const status = new EventEmitter();
    const spawn = manager.spawn;
    manager.spawn = (...args) => { const child = spawn(...args); child.stdio = [null, null, null, status]; return child; };
    const base = manager.create;
    manager.create = (...args) => ({ ...base(...args), followsStatus: true, idlesInSilence: true });
    await manager.configure();
    await manager.sync();
    const entry = manager.entries.values().next().value;
    await entry.placed;
    await watchers[0].onChange(false);
    expect(manager.summary().silenced).to.be.true;
    // Not stopped: GLava pauses drawing itself
    expect(manager.entries.size).to.equal(1);
    expect(spawned).to.have.length(1);
    const opacities = () => xcalls.filter(call => call[0] === 'opacity' && call[1] === entry.window).map(call => call[2]);
    status.emit('data', '{"event":"idle","state":"on"}\n');
    await manager.placing.get('DP-3');
    expect(opacities().at(-1)).to.equal(0);
    status.emit('data', '{"event":"idle","state":"off"}\n');
    await manager.placing.get('DP-3');
    expect(opacities().at(-1)).to.equal(entry.instance.opacity);
    // A reload while it idles is forgotten by one before 1.49, which then never says it draws again
    status.emit('data', '{"event":"idle","state":"on"}\n');
    status.emit('data', '{"event":"reload"}\n');
    await manager.placing.get('DP-3');
    expect(opacities().at(-1)).to.equal(entry.instance.opacity);
    status.emit('data', '{"event":"idle","state":"on"}\n');
    entry.adapter.has = feature => feature === 'idleKept';
    status.emit('data', '{"event":"reload","id":"3"}\n');
    await manager.placing.get('DP-3');
    expect(opacities().at(-1)).to.equal(0);
    // Sound again starts nothing new
    await watchers[0].onChange(true);
    expect(spawned).to.have.length(1);
    await manager.stop();
  });

  it('runs only while audio plays, stopping on silence and starting on sound', async () => {
    config.set('visualizer.only_while_playing', true);
    config.set('visualizer.silence_grace', 5);
    await manager.configure();
    await manager.sync();
    expect(watchers).to.have.length(1);
    expect(watchers[0]).to.include({ source: 'auto', grace: 5000 });
    expect(spawned).to.have.length(1);

    await watchers[0].onChange(false);
    expect(manager.summary().silenced).to.be.true;
    expect(manager.entries.size).to.equal(0);
    // Silence is not off: the daemon must not stop for it
    expect(manager.active).to.be.true;
    await watchers[0].onChange(true);
    expect(spawned).to.have.length(2);

    // Turning the visualizer off stops the watching too; a reload with the same source keeps the watcher
    await manager.reload();
    expect(watchers).to.have.length(1);
    await manager.setEnabled(false);
    expect(watchers[0].stopped).to.be.true;
  });

  it('takes each placed window out of the compositor\'s shadows', async () => {
    shadowless = [];
    const manager = makeManager();
    await manager.configure();
    await manager.sync();
    await manager.entries.values().next().value.placed;
    expect(shadowless).to.deep.equal([0x3400002]);
    await manager.stop();
  });

  it('places a window as soon as it is found, not waiting for a slower instance', async () => {
    config.set('visualizer.instances', [{ name: 'fast', module: 'bars' }, { name: 'slow', module: 'wave' }]);
    windows.set('^backdrop-visualizer-DP-3-fast$', 0x3400002);
    const manager = makeManager({ windowAttempts: 200, windowDelay: 5 });
    await manager.configure();
    await manager.sync();
    const [fast, slow] = [...manager.entries.values()];
    await fast.placed;
    expect(xcalls).to.deep.include(['stackAbove', 0x3400002, 0x1200001]);
    expect(slow.window).to.equal(null);

    // The slow one joins above it, in the section's order
    xcalls.length = 0;
    windows.set('^backdrop-visualizer-DP-3-slow$', 0x3400003);
    await slow.placed;
    expect(xcalls.filter(call => call[0] === 'stackAbove')).to.deep.equal([['stackAbove', 0x3400002, 0x1200001], ['stackAbove', 0x3400003, 0x3400002]]);
    await manager.stop();
  });

  it('makes the one-speaker sources before starting instances that follow one, and removes them on stop', async () => {
    const asked = [];
    const channelSources = () => ({
      sync: async (channels, source) => { asked.push([channels, source]); return new Set(channels.filter(channel => channel === 'left')); },
      release: async source => { asked.push(['release', source]); return new Set(); }
    });
    manager = makeManager({ channelSources });
    config.set('visualizer.instances', [
      { name: 'main', module: 'bars' }, { name: 'l', module: 'radial', channel: 'left' }, { name: 'r', module: 'radial', channel: 'right' }
    ]);
    await manager.configure();
    await manager.sync();
    expect(asked[0]).to.deep.equal([['left', 'right'], 'auto']);
    // The right one could not be made: that instance reads the section's source
    expect(manager.adapters.get('l').channelSource).to.equal('backdrop_left');
    expect(manager.adapters.get('r').channelSource).to.equal(null);
    expect(manager.adapters.get('main').channelSource).to.equal(undefined);
    expect(spawned).to.have.length(3);
    await manager.stop();
    expect(asked.at(-1)).to.deep.equal(['release', 'auto']);
  });

  it('makes no one-speaker source for a glava that shows one channel itself (setchannel)', async () => {
    const asked = [];
    const channelSources = () => ({
      sync: async channels => { asked.push(channels); return new Set(channels); },
      release: async () => new Set(),
      clear: async () => {}
    });
    manager = makeManager({ channelSources });
    const base = manager.create;
    manager.create = (settings, instance, options) => ({ ...base(settings, instance, options), setsChannel: instance.name === 'l' });
    config.set('visualizer.instances', [{ name: 'l', module: 'radial', channel: 'left' }, { name: 'r', module: 'radial', channel: 'right' }]);
    await manager.configure();
    await manager.sync();
    expect(asked[0]).to.deep.equal(['right']);
    expect(manager.adapters.get('l').channelSource).to.equal(undefined);
    await manager.stop();
  });

  it('reads the installed glava\'s version on each configure and gives it to the adapters', async () => {
    let reads = 0;
    const given = [];
    manager = makeManager({ glavaVersion: async () => { reads++; return '1.16.1'; } });
    const base = manager.create;
    manager.create = (settings, instance, options) => { given.push(options.glavaVersion()); return base(settings, instance, options); };
    await manager.configure();
    await manager.configure();
    expect(reads).to.equal(2);
    expect(given).to.deep.equal(['1.16.1', '1.16.1']);
    // Not for a look without GLava
    config.set('visualizer.instances', [{ name: 'lyrics', engine: 'sleeve' }]);
    await manager.configure();
    expect(reads).to.equal(2);
  });

  describe('the window id glava prints (--print-window, 1.14)', () => {
    const printing = (overrides = {}) => {
      const built = makeManager({
        spawn: (file, args, options) => {
          const child = new FakeChild(2000 + spawned.length);
          child.stdout = new EventEmitter();
          child.stderr = new EventEmitter();
          spawned.push({ file, args, options, child });
          return child;
        },
        ...overrides
      });
      const base = built.create;
      built.create = (...args) => ({ ...base(...args), printsWindow: true });
      return built;
    };

    it('finds a lavfi window through mpv\'s window-id, taking its top-level window (xwinwrap\'s)', async () => {
      let asked = 0;
      manager = makeManager({ windowAttempts: 5, windowDelay: 5 });
      const base = manager.create;
      manager.create = (...args) => Object.assign(base(...args), { windowOf: async () => (++asked < 3 ? null : 0x5a00003) });
      await manager.configure();
      await manager.sync();
      await entry().placed;
      expect(asked).to.equal(3);
      expect(xcalls).to.deep.include(['topLevel', 0x5a00003]);
      expect(entry().window).to.equal(0x1200001);
      await manager.stop();
    });

    it('places the window glava names, without searching for its title, and keeps the id out of its output', async () => {
      windows.clear();
      manager = printing({ windowAttempts: 100, windowDelay: 10 });
      await manager.configure();
      await manager.sync();
      // The id cut across two reads is still read whole
      spawned[0].child.stdout.emit('data', 'some line\n0x44');
      spawned[0].child.stdout.emit('data', '00002\n');
      expect(await entry().placed).to.be.true;
      expect(entry().window).to.equal(0x4400002);
      expect(xcalls).to.deep.include(['stackAbove', 0x4400002, 0x1200001]);
      expect(entry().output).to.deep.equal(['some line']);
      await manager.stop();
    });

    it('keeps at most MAX_PARTIAL_LINE of a line still without its break', async () => {
      manager = printing({ windowAttempts: 2, windowDelay: 5 });
      await manager.configure();
      await manager.sync();
      await entry().placed;
      for (let i = 0; i < 5; i++) spawned[0].child.stdout.emit('data', 'x'.repeat(MAX_PARTIAL_LINE));
      spawned[0].child.stdout.emit('data', 'end\n');
      expect(entry().output.at(-1)).to.have.length(MAX_PARTIAL_LINE + 'end'.length);
      expect(entry().output.at(-1).endsWith('xend')).to.equal(true);
      await manager.stop();
    });

    it('searches by title as before when nothing is printed in time', async () => {
      manager = printing({ windowAttempts: 2, windowDelay: 5 });
      await manager.configure();
      await manager.sync();
      expect(await entry().placed).to.be.true;
      expect(entry().window).to.equal(0x3400002);
      await manager.stop();
    });
  });

  it('asks for no one-speaker sources when no instance follows one, and clears leftovers once per start', async () => {
    let asked = 0;
    let cleared = 0;
    manager = makeManager({
      channelSources: () => ({
        sync: async () => { asked++; return new Set(); }, release: async () => { asked++; }, clear: async () => { cleared++; }
      })
    });
    await manager.configure();
    await manager.sync();
    await manager.sync();
    await manager.stop();
    expect(asked).to.equal(0);
    expect(cleared).to.equal(1);
  });

  it('makes the one-speaker sources again and restarts their instances when the default output changes', async () => {
    const asked = [];
    let onSink;
    const audioWatcher = options => {
      onSink = options.onSink;
      return { source: options.source, grace: options.grace, start: async () => true, stop: () => {} };
    };
    const channelSources = () => ({
      sync: async channels => { asked.push(channels); return new Set(channels); },
      release: async () => new Set(),
      clear: async () => {}
    });
    manager = makeManager({ channelSources, audioWatcher });
    config.set('visualizer.instances', [{ name: 'main', module: 'bars' }, { name: 'l', module: 'radial', channel: 'left' }]);
    await manager.configure();
    await manager.sync();
    expect(onSink, 'the output is watched for a one-speaker instance alone').to.be.a('function');
    const before = spawned.length;

    await onSink('bluez_output.headphones');
    // Only the one-speaker instance restarts, after its source was made again
    expect(spawned.length - before).to.equal(1);
    expect(asked).to.have.length(2);
    expect(asked[1]).to.deep.equal(['left']);
    await manager.stop();
  });

  describe('a saved change with the menu\'s changes on top', () => {
    const save = async (manager, change) => {
      config.set('visualizer', { ...config.get().visualizer, ...change });
      await manager.refresh();
    };

    it('lets a change to the look in use win', async () => {
      const manager = makeManager();
      await manager.configure();
      await manager.setLive({ instance: 'main', changes: { opacity: 0.3 } });
      await save(manager, { opacity: 0.9 });
      expect(manager.live).to.deep.equal({});
      expect(manager.settings.instances[0].opacity).to.equal(0.9);
      await manager.stop();
    });

    it('sees a change to the active preset itself', async () => {
      config.set('visualizer.presets', { scratch: { opacity: 0.4 } });
      const manager = makeManager();
      await manager.setPreset('scratch');
      await manager.setLive({ instance: 'main', changes: { opacity: 0.3 } });
      await save(manager, { presets: { scratch: { opacity: 0.6 } } });
      expect(manager.live).to.deep.equal({});
      expect(manager.settings.instances[0].opacity).to.equal(0.6);
      await manager.stop();
    });

    it('keeps them through a save that leaves the look alone, such as saving a preset from the menu', async () => {
      const manager = makeManager();
      await manager.configure();
      await manager.setLive({ instance: 'main', changes: { opacity: 0.3 } });
      await save(manager, { presets: { saved: { opacity: 0.3 } } });
      expect(manager.live).to.deep.equal({ main: { opacity: 0.3 } });
      expect(manager.settings.instances[0].opacity).to.equal(0.3);
      await manager.stop();
    });
  });

  it('lists overlays bottom to top as they will be stacked, whichever mapped first', async () => {
    const geometry = { x: 0, y: 0, width: 100, height: 100 };
    overlayWindows = [
      { window: 0x500002, position: 'above', name: 'high', geometry },
      { window: 0x500001, position: 'below', name: 'low', geometry }
    ];
    const manager = makeManager();
    await manager.configure();
    await manager.restack('DP-3', { scan: true });
    expect(manager.overlaysOn('DP-3').map(overlay => overlay.name)).to.deep.equal(['low', 'high']);
    await manager.stop();
  });

  it('tells the daemon the wallpaper preset the look in force names, and none once the visualizer is off', async () => {
    const told = [];
    config.set('visualizer.presets', { stormy: { wallpaper: '3 star videos' } });
    const manager = makeManager({ onWallpaperPreset: name => told.push(name) });
    await manager.configure();
    await manager.setPreset('stormy');
    expect(manager.wallpaperPreset).to.equal('3 star videos');
    await manager.setPreset('ring');
    await manager.setPreset('stormy');
    await manager.setEnabled(false);
    expect(told).to.deep.equal([null, '3 star videos', null, '3 star videos', null]);
    await manager.stop();
  });

  it('tells the daemon while an instance takes its colors from the cover, and wants the wallpaper\'s for it and for any veil', async () => {
    const told = [];
    config.set('visualizer.presets', {
      covered: { instances: [{ name: 'bars', module: 'bars', palette: { source: 'cover' } }] },
      muting: { instances: [{ name: 'lyrics', engine: 'sleeve', sleeve: { background: 'muted@0.5' } }] }
    });
    const manager = makeManager({ onCoverColors: wanted => told.push(wanted) });
    await manager.configure();
    expect(told).to.deep.equal([]);
    await manager.setPreset('covered');
    expect(manager.wantsCoverColors).to.equal(true);
    expect(manager.wantsWallpaperColors('DP-3')).to.equal(true);
    await manager.setPreset('muting');
    expect(manager.wantsWallpaperColors('DP-3')).to.equal(true);
    await manager.setPreset('covered');
    await manager.setEnabled(false);
    expect(told).to.deep.equal([true, false, true, false]);
    await manager.stop();
  });

  describe('a look that hides the wallpaper', () => {
    let told;
    const hiding = () => {
      told = [];
      return makeManager({ onWallpaper: hides => told.push(hides) });
    };

    it('says so only while the visualizer is on, telling the daemon of changes but not the first answer', async () => {
      config.set('visualizer.presets', { bare: { wallpaper: false } });
      const manager = hiding();
      await manager.configure();
      expect(manager.hidesWallpaper).to.equal(false);
      await manager.setPreset('bare');
      expect(manager.hidesWallpaper).to.equal(true);
      expect(told).to.deep.equal([['DP-3']]);
      await manager.setEnabled(false);
      expect(manager.hidesWallpaper).to.equal(false);
      expect(told).to.deep.equal([['DP-3'], []]);
      await manager.stop();
    });

    it('gives up on an instance whose program is not installed, bringing the wallpaper back (no exit event comes)', async () => {
      config.set('visualizer.wallpaper', false);
      const manager = makeManager({
        onWallpaper: hides => told.push(hides),
        spawn: (file, args, options) => {
          const child = new FakeChild(undefined);
          child.stderr = new EventEmitter();
          spawned.push({ file, args, options, child });
          setImmediate(() => child.emit('error', Object.assign(new Error('spawn glava ENOENT'), { code: 'ENOENT' })));
          return child;
        }
      });
      told = [];
      await manager.configure();
      await manager.sync();
      expect(manager.hidesWallpaper).to.equal(true);
      await new Promise(setImmediate);
      expect(manager.hidesWallpaper).to.equal(false);
      expect(told).to.deep.equal([[]]);
      const [described] = manager.describe([...monitors.keys()][0]);
      expect(described).to.include({ running: false, error: 'glava is not installed' });
      expect(spawned).to.have.length(1);
      await manager.stop();
    });

    it('starting on such a preset tells the daemon nothing, since it checks before starting wallpapers', async () => {
      config.set('visualizer.wallpaper', false);
      const manager = hiding();
      await manager.configure();
      expect(manager.hidesWallpaper).to.equal(true);
      expect(told).to.deep.equal([]);
      await manager.stop();
    });

    it('takes the change without restarting anything', async () => {
      config.set('visualizer.presets', { bare: { wallpaper: false } });
      const manager = hiding();
      await manager.configure();
      await manager.sync();
      config.set('visualizer.wallpaper', false);
      await manager.refresh();
      expect(spawned).to.have.length(1);
      expect(told).to.deep.equal([['DP-3']]);
      await manager.stop();
    });

    it('gives the wallpaper back when an instance cannot run, rather than a bare desktop', async () => {
      config.set('visualizer.wallpaper', false);
      config.set('visualizer.engine', 'sleeve');
      told = [];
      const manager = makeManager({ create: createVisualizer, onWallpaper: hides => told.push(hides) });
      await manager.configure();
      await manager.sync();
      const entry = manager.entries.values().next().value;
      spawned[0].child.exit(2, null);
      await entry.exited;
      expect(manager.hidesWallpaper).to.equal(false);
      expect(told).to.deep.equal([[]]);
      await manager.stop();
    });
  });

  it('stops the instances while suspended, staying enabled, and starts them again after', async () => {
    const manager = makeManager();
    await manager.configure();
    await manager.sync();
    expect(manager.entries.size).to.equal(1);

    await manager.setSuspended(true);
    expect(manager.entries.size).to.equal(0);
    expect(manager.active).to.equal(true);
    expect(manager.summary()).to.include({ enabled: true, suspended: true });
    await manager.sync();
    expect(manager.entries.size).to.equal(0);

    await manager.setSuspended(false);
    expect(manager.entries.size).to.equal(1);
    await manager.stop();
  });

  describe('sleeve instances', () => {
    let ctl;
    const lyricsWindow = '^backdrop-visualizer-DP-3-main$';

    function sleeveManager(overrides = {}) {
      ctl = [];
      return makeManager({
        create: createVisualizer,
        exec: async (file, args) => {
          if (file === 'xdotool' && windows.has(args[2])) return `${windows.get(args[2])}\n`;
          if (args[0] === 'ctl') { ctl.push(args.slice(2)); return ''; }
          throw new Error('exit 1');
        },
        helloWait: 20,
        ...overrides
      });
    }

    beforeEach(() => {
      config = makeConfig({ 'visualizer.enabled': true, 'visualizer.engine': 'sleeve', 'paths.runtime': '/nonexistent' });
    });

    it('starts the shell managed, and forgets what sleeved remembers of the page', async () => {
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      await manager.entries.values().next().value.placed;
      expect(spawned[0].file).to.equal('sleeve');
      expect(spawned[0].args.slice(0, 4)).to.deep.equal(['shell', '--managed', '--geometry', '2560x360+0+1080']);
      expect(ctl).to.deep.equal([['--instance', 'DP-3-main', '--reset']]);
      await manager.stop();
    });

    describe('a preset whose page stands elsewhere or takes other colors', () => {
      const page = (extra = {}) => ({ instances: [{ name: 'main', engine: 'sleeve', ...extra }] });
      const colors = { background: '#102030', main: [] };
      const piped = { palette: { source: 'wallpaper' } };
      const settle = () => new Promise(resolve => setTimeout(resolve, 20));

      async function showing(presets, first) {
        config.set('visualizer.presets', presets);
        config.set('visualizer.fade_ms', 0);
        const manager = sleeveManager({
          colorsFor: () => colors,
          exec: async (file, args) => {
            if (file === 'xdotool' && windows.has(args[2])) return `${windows.get(args[2])}\n`;
            if (args[0] === '--version') return '0.94.0\n';
            if (args[0] === 'ctl') { ctl.push(args.slice(2)); return ''; }
            throw new Error('exit 1');
          }
        });
        await manager.configure();
        await manager.setPreset(first);
        await manager.entries.values().next().value.placed;
        await settle();
        spawned.length = 0;
        xcalls = [];
        return manager;
      }

      it('moves the window, starting nothing', async () => {
        const manager = await showing({
          full: page({ placement: { anchor: 'fill' } }), side: page({ placement: { anchor: 'left', width: '50%', height: '100%' } })
        }, 'full');
        await manager.setPreset('side');
        expect(spawned).to.deep.equal([]);
        expect(xcalls).to.deep.include(['moveResize', 0x3400002, '1280x1440+0+0']);
        expect(formatGeometry(manager.entries.values().next().value.geometry)).to.equal('1280x1440+0+0');
        // Back again, and nothing more is moved once it is there
        await manager.setPreset('full');
        expect(xcalls).to.deep.include(['moveResize', 0x3400002, '2560x1440+0+0']);
        xcalls = [];
        await manager.sync();
        expect(xcalls.filter(([call]) => call === 'moveResize')).to.deep.equal([]);
        await manager.stop();
      });

      it('starts it again in the new place while its window is not found', async () => {
        const manager = await showing({
          full: page({ placement: { anchor: 'fill' } }), side: page({ placement: { anchor: 'left', width: '50%', height: '100%' } })
        }, 'full');
        manager.entries.values().next().value.window = null;
        await manager.setPreset('side');
        expect(spawned).to.have.length(1);
        await manager.stop();
      });

      it('goes on when the window cannot be moved', async () => {
        const manager = await showing({
          full: page({ placement: { anchor: 'fill' } }), side: page({ placement: { anchor: 'left', width: '50%', height: '100%' } })
        }, 'full');
        manager.x11 = async () => { throw new Error('Bad window'); };
        await manager.setPreset('side');
        expect(logs.some(([level, message]) => level === 'warn' && message === 'Cannot move the visualizer window')).to.equal(true);
        await manager.stop();
      });

      it('keeps a page told the wallpaper\'s colors for a look with its own background, and takes them up again', async () => {
        const presets = { clear: page(piped), cover: page({ sleeve: { background: 'cover' } }), solid: page({ sleeve: { background: '#112233' } }) };
        const manager = await showing(presets, 'cover');
        await manager.setPreset('clear');
        await settle();
        const entry = manager.entries.values().next().value;
        expect(entry.told).to.equal(true);
        await manager.setPreset('solid');
        await manager.setPreset('cover');
        expect(spawned).to.deep.equal([]);
        await manager.stop();
      });

      it('starts it again for a see-through look that takes no colors', async () => {
        const manager = await showing({ clear: page(piped), bare: page({ sleeve: { background: 'cover@0.5' } }), cover: page({ sleeve: { background: 'cover' } }) }, 'clear');
        await manager.setPreset('cover');
        expect(spawned).to.deep.equal([]);
        await manager.setPreset('bare');
        expect(spawned).to.have.length(1);
        // Started for it, so it was told nothing
        spawned.length = 0;
        await manager.setPreset('cover');
        await manager.setPreset('bare');
        expect(spawned).to.deep.equal([]);
        await manager.stop();
      });
    });

    describe('a preset that leaves out what the page was started with', () => {
      const presets = {
        swirl: { instances: [{ name: 'main', engine: 'sleeve', sleeve: { background: 'cover', lyrics_align: 'center', style: { '--art-size': '512' } } }] },
        plain: { instances: [{ name: 'main', engine: 'sleeve', sleeve: { now: 'full' } }] }
      };

      async function switched(version) {
        config.set('visualizer.presets', presets);
        const manager = sleeveManager({
          exec: async (file, args) => {
            if (args[0] === '--version') return `${version}\n`;
            if (args[0] === 'ctl') { ctl.push(args.slice(2)); return ''; }
            throw new Error('exit 1');
          }
        });
        await manager.configure();
        await manager.setPreset('swirl');
        spawned.length = 0;
        ctl.length = 0;
        await manager.setPreset('plain');
        await new Promise(resolve => setTimeout(resolve, 20));
        return manager;
      }

      it('replaces the start options of a sleeve that can, keeping the page', async () => {
        const manager = await switched('0.94.0');
        expect(spawned).to.deep.equal([]);
        expect(ctl).to.have.length(1);
        expect(ctl[0]).to.include.members(['--replace', '--preset', 'full']).and.not.include('--reset');
        // sleeved forgets on a restart, and a later change of look is whole too
        ctl.length = 0;
        await manager.remindSleeved();
        await manager.setLive({ instance: 'main', changes: { sleeve: { now: 'card' } } });
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(spawned).to.deep.equal([]);
        expect(ctl.map(args => args.includes('--replace'))).to.deep.equal([true, true]);
        expect(ctl[1]).to.include('card');
        await manager.stop();
      });

      it('keeps a hidden page hidden', async () => {
        const manager = await switched('0.94.0');
        ctl.length = 0;
        manager.entries.values().next().value.shown = false;
        await manager.setPreset('swirl');
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(ctl.find(args => args.includes('--replace'))).to.include('--hide');
        await manager.stop();
      });

      it('starts the page again for an older sleeve', async () => {
        const manager = await switched('0.93.0');
        expect(spawned).to.have.length(1);
        expect(ctl.flat()).to.not.include('--replace');
        await manager.stop();
      });
    });

    it('moves its pages and the sleeved watch to the server\'s sleeved and back, leaving other engines running', async () => {
      config.set('visualizer.instances', [{ name: 'main', engine: 'sleeve' }, { name: 'bars', engine: 'glava', module: 'bars' }]);
      const watched = [];
      const raw = [];
      const manager = sleeveManager({
        sleevedWatcher: options => { watched.push(options.socket); return { start() {}, stop() { watched.push('stopped'); } }; },
        // GLava's own adapter wants its shaders installed
        create: (settings, instance, options) => (instance.engine === 'sleeve' ? createVisualizer(settings, instance, options) : {
          instance, prepare: async () => {}, title: target => `${target.name}-${instance.name}`, command: () => ({ file: 'glava', args: [] })
        })
      });
      const exec = manager.exec;
      const options = [];
      manager.exec = async (file, args, given) => {
        if (args[0] === 'ctl') { raw.push(args); options.push(given); }
        return exec(file, args);
      };
      await manager.configure();
      await manager.sync();
      const glava = [...manager.entries.values()].find(entry => entry.instance.name === 'bars').child;
      const route = { url: 'http://127.0.0.1:41000/', socket: '/run/peer-sleeved.sock', page: 'minerva' };
      await manager.setSleevedRoute(route);
      const page = spawned.filter(({ file }) => file === 'sleeve').at(-1);
      expect(page.args.join(' ')).to.include('--url http://127.0.0.1:41000/').and.include('--instance minerva-DP-3-main');
      await new Promise(setImmediate);
      expect(raw.at(-1)).to.deep.equal(['ctl', '--socket', '/run/peer-sleeved.sock', 'display', '--instance', 'minerva-DP-3-main', '--reset']);
      // Bounded, so a sleeved that never replies holds no later change
      expect(options.at(-1)).to.deep.equal({ timeout: 45000 });
      expect(watched).to.deep.equal([undefined, 'stopped', '/run/peer-sleeved.sock']);
      expect([...manager.entries.values()].find(entry => entry.instance.name === 'bars').child).to.equal(glava);

      // The same route again restarts nothing
      const count = spawned.length;
      await manager.setSleevedRoute({ ...route });
      expect(spawned).to.have.length(count);

      await manager.setSleevedRoute(null);
      expect(spawned.at(-1).args).to.not.include('--url');
      expect(watched.at(-1)).to.be.undefined;
      await manager.stop();
    });

    it('sends a new look over sleeve ctl without restarting, and restarts for an option it cannot unset', async () => {
      config.set('visualizer.sleeve', { now: 'full' });
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      await manager.setLive({ instance: 'main', changes: { sleeve: { now: 'minimal', lyrics_align: 'right' } } });
      expect(spawned).to.have.length(1);
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--preset', 'minimal', '--align', 'right']);

      // Started with --now; a reset would go back to it, so only a restart can clear it
      expect(manager.runsWith({ ...manager.settings, instances: manager.settings.instances.map(item => ({ ...item, sleeve: { ...item.sleeve, now: null } })) })).to.equal(false);
      await manager.stop();
    });

    it('resets the page and sends the whole look when a live change it set is undone', async () => {
      config.set('visualizer.sleeve', {});
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      await manager.setLive({ instance: 'main', changes: { sleeve: { now: 'card', lyrics_align: 'right' } } });
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--preset', 'card', '--align', 'right']);
      // The menu's reset: the card and the alignment were never start options, so leaving them out would keep them
      await manager.setLive(null);
      expect(spawned).to.have.length(1);
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--reset']);
      await manager.stop();
    });

    it('switches the cover look over sleeve ctl without restarting, every variable of the new look sent', async () => {
      config.set('visualizer.sleeve', { background: 'cover', cover: 'swirl' });
      const manager = sleeveManager();
      const exec = manager.exec;
      manager.exec = async (file, args) => (args[0] === '--version' ? '0.47.0\n' : exec(file, args));
      await manager.configure();
      await manager.sync();
      expect(spawned[0].args).to.include('--style=--art-animation=sleeve-art-swirl');
      await manager.setLive({ instance: 'main', changes: { sleeve: { cover: 'sharp' } } });
      expect(spawned).to.have.length(1);
      const sent = ctl.at(-1).filter(arg => arg.startsWith('--style='));
      // All but the soft focus, which that sleeve does not know
      expect(sent).to.have.members(Object.entries(SLEEVE_COVERS.sharp).filter(([name]) => !/soft|blend/.test(name)).map(([name, value]) => `--style=${name}=${value}`));
      await manager.stop();
    });

    for (const [version, drawn] of [['0.115.3', false], ['0.116.0', true]]) it(`${drawn ? 'sends' : 'keeps'} a cover's soft focus ${drawn ? 'to' : 'from'} sleeve ${version}`, async () => {
      config.set('visualizer.sleeve', { background: 'cover', cover: 'focus-trade' });
      const manager = sleeveManager();
      const exec = manager.exec;
      manager.exec = async (file, args) => (args[0] === '--version' ? `${version}\n` : exec(file, args));
      await manager.configure();
      await manager.sync();
      if (!drawn) expect(spawned[0].args.filter(arg => /soft|blend/.test(arg))).to.deep.equal([]);
      else expect(spawned[0].args).to.include.members(['--style=--art-soft=0.75', '--style=--art-soft-to=0', '--style=--art-soft-phase=0.5', '--style=--swirl-blend=average']);
      await manager.stop();
    });

    it('moves the areas and background over sleeve ctl, and restarts to drop one set at the start', async () => {
      config.set('visualizer.sleeve', { lyrics_area: '33%x100%+0+0' });
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      await manager.setLive({ instance: 'main', changes: { sleeve: { lyrics_area: '50%x100%+0+0', background: '#10203099' } } });
      expect(spawned).to.have.length(1);
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--lyrics-area', '50%x100%+0+0', '--background', '#10203099']);
      expect(manager.runsWith({ ...manager.settings, instances: manager.settings.instances.map(item => ({ ...item, sleeve: { ...item.sleeve, lyricsArea: null } })) })).to.equal(false);
      await manager.stop();
    });

    it('turns the visualizer off with the reason when sleeve is too old for the settings', async () => {
      config.set('visualizer.sleeve', { background: 'cover' });
      const manager = sleeveManager({ exec: async (file, args) => { if (args[0] === '--version') return '0.33.0\n'; throw new Error('exit 1'); } });
      await manager.configure();
      expect(manager.error).to.include('need sleeve 0.36.0 or later (found 0.33.0)');
      await manager.sync();
      expect(spawned).to.have.length(0);
      await manager.stop();
    });

    it('restarts for what sleeve ctl cannot change', async () => {
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      await manager.setLive({ instance: 'main', changes: { sleeve: { no_sandbox: true } } });
      expect(spawned).to.have.length(2);
      expect(spawned[1].args).to.include('--no-sandbox');
      await manager.stop();
    });

    it('hides for silence rather than stopping, and starts hidden during it', async () => {
      config.set('visualizer.only_while_playing', true);
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      await watchers[0].onChange(false);
      await new Promise(setImmediate);
      expect(spawned).to.have.length(1);
      expect(spawned[0].child.exitCode).to.equal(null);
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--hide']);
      await watchers[0].onChange(true);
      await new Promise(setImmediate);
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--show']);
      await watchers[0].onChange(false);
      await manager.stop();

      const silent = sleeveManager();
      watchers.length = 0;
      await silent.configure();
      silent.audio.playing = false;
      await silent.sync();
      await new Promise(setImmediate);
      expect(ctl[0]).to.deep.equal(['--instance', 'DP-3-main', '--reset', '--hide']);
      await silent.stop();
    });

    it('keeps the lyrics up in silence while sleeved says a song plays, as one on another device does', async () => {
      config.set('visualizer.only_while_playing', true);
      config.set('visualizer.instances', [{ name: 'lyrics', engine: 'sleeve' }, { name: 'bars', engine: 'glava', module: 'bars' }]);
      let sleeved;
      const manager = sleeveManager({
        sleevedWatcher: options => { sleeved = options; return { start() {}, stop() {} }; },
        // GLava's own adapter wants its shaders installed
        create: (settings, instance, options) => (instance.engine === 'sleeve' ? createVisualizer(settings, instance, options) : {
          instance, prepare: async () => {}, title: target => `${target.name}-${instance.name}`, command: () => ({ file: 'glava', args: [] })
        })
      });
      await manager.configure();
      await manager.sync();
      sleeved.onMessage({ type: 'playback', playback: { state: 'playing' } });
      ctl.length = 0;
      await watchers[0].onChange(false);
      await new Promise(setImmediate);
      // The bars stop for the silence; the lyrics stay shown
      expect([...manager.entries.keys()]).to.deep.equal(['DP-3\tlyrics']);
      expect(ctl).to.deep.equal([]);
      sleeved.onMessage({ type: 'playback', playback: { state: 'paused' } });
      await new Promise(setImmediate);
      expect(ctl).to.deep.equal([['--instance', 'DP-3-lyrics', '--hide']]);
      sleeved.onMessage({ type: 'playback', playback: { state: 'playing' } });
      sleeved.onClose();
      await new Promise(setImmediate);
      expect(ctl.slice(1)).to.deep.equal([['--instance', 'DP-3-lyrics', '--show'], ['--instance', 'DP-3-lyrics', '--hide']]);
      // Sound brings the bars back and shows the lyrics whatever sleeved said
      await watchers[0].onChange(true);
      await new Promise(setImmediate);
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-lyrics', '--show']);
      expect(manager.entries.size).to.equal(2);
      await manager.stop();
    });

    describe('preset_elsewhere, for a song on another device', () => {
      let sleeved, manager, queue;
      const song = state => sleeved.onMessage({ type: 'playback', playback: { state } });
      const shown = () => manager.summary().preset;
      // Until the queue stays empty: a switch under the song is queued from a sleeved message or a watcher's change,
      // and one change may queue the next, so a fixed pause lost the race on a loaded machine
      const settled = async () => {
        let seen;
        do {
          seen = queue;
          await seen;
          await pause(1);
        } while (seen !== queue);
      };

      beforeEach(async () => {
        queue = Promise.resolve();
        config.set('visualizer.presets', {
          both: { instances: [{ name: 'lyrics', engine: 'sleeve' }, { name: 'bars', engine: 'glava', module: 'bars' }] },
          roomy: { instances: [{ name: 'lyrics', engine: 'sleeve', placement: { anchor: 'center', width: '90%', height: '90%' } }] },
          bars: { instances: [{ name: 'bars', engine: 'glava', module: 'bars' }] }
        });
        config.set('visualizer.preset', 'both');
        config.set('visualizer.preset_elsewhere', 'roomy');
        config.set('visualizer.fade_ms', 0);
        manager = sleeveManager({
          elsewhereGrace: 40,
          // One at a time, as the daemon's queue
          enqueue: fn => (queue = queue.then(fn)),
          sleevedWatcher: options => { sleeved = options; return { start() {}, stop() {} }; },
          create: (settings, instance, options) => (instance.engine === 'sleeve' ? createVisualizer(settings, instance, options) : {
            instance, prepare: async () => {}, title: target => `${target.name}-${instance.name}`, command: () => ({ file: 'glava', args: [] })
          })
        });
        await manager.configure();
        await manager.sync();
      });

      afterEach(() => manager.stop());

      it('switches while a song plays and the output is silent, and back at once with sound', async () => {
        song('playing');
        await settled();
        expect(shown()).to.equal('both');
        await watchers[0].onChange(false);
        await settled();
        expect(shown()).to.equal('roomy');
        expect([...manager.entries.keys()]).to.deep.equal(['DP-3\tlyrics']);
        // The choice under it stands, for a restart too
        expect(manager.summary().chosen).to.equal('both');
        expect(manager.presetOverride).to.equal(undefined);
        await watchers.at(-1).onChange(true);
        await settled();
        expect(shown()).to.equal('both');
      });

      it('holds between songs, and goes back once none has played for the grace', async () => {
        await watchers[0].onChange(false);
        await settled();
        expect(shown()).to.equal('both');
        song('playing');
        await settled();
        expect(shown()).to.equal('roomy');
        song('paused');
        await settled();
        song('playing');
        await pause(60);
        expect(shown()).to.equal('roomy');
        song('paused');
        await pause(60);
        expect(shown()).to.equal('both');
      });

      it('leaves a look without lyrics alone, and goes under one chosen meanwhile', async () => {
        await manager.setPreset('bars');
        await manager.sync();
        sleeved.onMessage({ type: 'playback', playback: { state: 'playing' } });
        manager.audio.playing = false;
        await manager.followElsewhere();
        expect(shown()).to.equal('bars');
        await manager.setPreset('both');
        await settled();
        song('playing');
        await watchers.at(-1).onChange(false);
        await settled();
        expect(shown()).to.equal('roomy');
        await manager.setPreset('bars');
        expect(shown()).to.equal('bars');
      });

      it('gives way to a preset picked by hand until the song is over', async () => {
        song('playing');
        await watchers[0].onChange(false);
        await settled();
        // The automatic preset's pick goes under it
        await manager.setPreset('both');
        expect(shown()).to.equal('roomy');
        manager.pickedByHand();
        await manager.setPreset('both');
        await settled();
        expect(shown()).to.equal('both');
        await watchers.at(-1).onChange(true);
        await watchers.at(-1).onChange(false);
        await settled();
        expect(shown()).to.equal('roomy');
      });
    });

    it('hands sleeve ctl one change at a time, so the hide at hello cannot land after the show for the song', async () => {
      config.set('visualizer.only_while_playing', true);
      let sleeved;
      const landed = [];
      // The first call is the slowest, as a sleeve ctl process can be
      const delays = [30, 0, 0];
      const manager = sleeveManager({ sleevedWatcher: options => { sleeved = options; return { start() {}, stop() {} }; } });
      await manager.configure();
      await manager.sync();
      await new Promise(setImmediate);
      manager.audio.playing = false;
      const exec = manager.exec;
      manager.exec = async (file, args) => {
        if (args[0] !== 'ctl') return exec(file, args);
        await new Promise(resolve => setTimeout(resolve, delays.shift() ?? 0));
        landed.push(args.at(-1));
        return '';
      };
      sleeved.onHello();
      sleeved.onMessage({ type: 'playback', playback: { state: 'playing' } });
      await new Promise(resolve => setTimeout(resolve, 60));
      expect(landed).to.deep.equal(['--hide', '--show']);
      await manager.stop();
    });

    it('sends sleeved what it forgot when it comes back, and watches only while a sleeve instance can run', async () => {
      config.set('visualizer.sleeve', { now: 'full' });
      let told;
      let stops = 0;
      const manager = sleeveManager({ sleevedWatcher: ({ onHello }) => { told = onHello; return { start() {}, stop() { stops++; } }; } });
      await manager.configure();
      await manager.sync();
      await new Promise(setImmediate);
      await manager.setLive({ instance: 'main', changes: { sleeve: { lyrics_align: 'right' } } });
      ctl.length = 0;
      told();
      await new Promise(setImmediate);
      expect(ctl).to.deep.equal([['--instance', 'DP-3-main', '--preset', 'full', '--align', 'right']]);

      manager.audio.playing = false;
      config.set('visualizer.only_while_playing', true);
      manager.settings.onlyWhilePlaying = true;
      ctl.length = 0;
      told();
      await new Promise(setImmediate);
      expect(ctl[0].at(-1)).to.equal('--hide');
      manager.settings.onlyWhilePlaying = false;
      manager.audio.playing = null;

      await manager.setEnabled(false);
      expect(stops).to.equal(1);
      await manager.stop();
    });

    it('swaps a cover for a color while the system is busy, and back', async () => {
      config.set('visualizer.sleeve', { background: 'cover' });
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      await new Promise(setImmediate);
      ctl.length = 0;
      await manager.setLightened(true);
      await new Promise(setImmediate);
      expect(ctl).to.deep.equal([['--instance', 'DP-3-main', '--background', '#0a0f1a']]);
      await manager.setLightened(true);
      await new Promise(setImmediate);
      expect(ctl).to.have.length(1);
      await manager.setLightened(false);
      await new Promise(setImmediate);
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--background', 'cover']);
      await manager.stop();
    });

    it('keeps the artist\'s picture still while busy too', async () => {
      config.set('visualizer.sleeve', { background: 'artist@0.6' });
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      await new Promise(setImmediate);
      ctl.length = 0;
      await manager.setLightened(true);
      await new Promise(setImmediate);
      expect(ctl).to.deep.equal([['--instance', 'DP-3-main', '--background', '#0a0f1a99']]);
      await manager.setLightened(false);
      await new Promise(setImmediate);
      // A sleeve of unknown version is sent the cover in the artist's place
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--background', 'cover@0.6']);
      await manager.stop();
    });

    it('starts a page still while busy when its picture is behind the lyrics alone, on a sleeve that takes the artist', async () => {
      config.set('visualizer.sleeve', { background: 'artist@0.6', lyrics_background: 'cover' });
      const manager = sleeveManager({
        exec: async (file, args) => {
          if (args[0] === '--version') return '0.110.0\n';
          if (file === 'xdotool' && windows.has(args[2])) return `${windows.get(args[2])}\n`;
          if (args[0] === 'ctl') { ctl.push(args.slice(2)); return ''; }
          throw new Error('exit 1');
        }
      });
      await manager.setLightened(true);
      await manager.configure();
      await manager.sync();
      await new Promise(setImmediate);
      const started = ctl.find(args => args.includes('--reset'));
      expect(started.join(' ')).to.include('--background #0a0f1a99').and.include('--lyrics-background #0a0f1a');
      ctl.length = 0;
      await manager.setLightened(false);
      await new Promise(setImmediate);
      expect(ctl.at(-1).join(' ')).to.include('--background artist@0.6').and.include('--lyrics-background cover');
      await manager.stop();
    });

    describe('drawn without the GPU', () => {
      const software = 'sleeve shell: drawing without the GPU (gpu_compositing: disabled_software)\n';
      let reported;

      async function started(overrides = {}) {
        config.set('visualizer.sleeve', { background: 'cover' });
        reported = 0;
        const manager = sleeveManager({ onSoftware: () => { reported++; }, softwareDelay: 5, ...overrides });
        await manager.configure();
        await manager.sync();
        await tick();
        ctl.length = 0;
        notifications.length = 0;
        return manager;
      }

      it('keeps covers still, notifies once and reports it until sleeve has the GPU again', async () => {
        const manager = await started();
        spawned[0].child.stderr.emit('data', `sleeve shell: managed overlay at 2560x1440+0+0\n${software}`);
          await pause(20);
        expect(ctl).to.deep.equal([['--instance', 'DP-3-main', '--background', '#0a0f1a']]);
        expect(manager.summary().software).to.deep.equal(['DP-3/main']);
        expect(reported).to.equal(1);
        expect(notifications).to.have.length(1);
        expect(notifications[0].at(-1)).to.match(/draws without the GPU/);
        expect(logs.find(([, message]) => message.startsWith('sleeve draws without the GPU'))[2]).to.include({ monitor: 'DP-3', instance: 'main' });

        // The same line again changes nothing; the load going away does not move the covers while the GPU is gone
        spawned[0].child.stderr.emit('data', software);
        await manager.setLightened(true);
        await manager.setLightened(false);
        await tick();
        expect(ctl).to.have.length(1);
        expect(manager.lightened).to.equal(true);

        spawned[0].child.stderr.emit('data', 'sleeve shell: drawing with the GPU again\n');
        await tick();
        expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--background', 'cover']);
        expect(manager.summary().software).to.deep.equal([]);
        expect(reported).to.equal(2);
        expect(notifications).to.have.length(1);
        await manager.stop();
      });

      it('follows it in the daemon\'s queue, so never beside a preset switch', async () => {
        const queued = [];
        let holding = false;
        const manager = await started({ enqueue: fn => (holding ? new Promise(resolve => queued.push(() => resolve(fn()))) : fn()) });
        holding = true;
        spawned[0].child.stderr.emit('data', software);
        await pause(20);
        expect(manager.summary().software).to.deep.equal(['DP-3/main']);
        expect(queued).to.have.length(1);
        expect(ctl).to.deep.equal([]);
        await queued[0]();
        await tick();
        expect(ctl).to.deep.equal([['--instance', 'DP-3-main', '--background', '#0a0f1a']]);
        holding = false;
        await manager.stop();
      });

      it('ignores a page that has the GPU soon after its start, or is gone by then', async () => {
        const manager = await started({ softwareDelay: 30 });
        spawned[0].child.stderr.emit('data', software);
        await tick();
        spawned[0].child.stderr.emit('data', 'sleeve shell: drawing with the GPU again\n');
        await pause(60);
        expect(manager.lightened).to.equal(false);

        spawned[0].child.stderr.emit('data', software);
        config.set('visualizer.enabled', false);
        await manager.reload();
        await pause(60);
        expect(ctl).to.deep.equal([]);
        expect(reported).to.equal(0);
        expect(notifications).to.deep.equal([]);
        expect(logs.filter(([, message]) => /GPU/.test(message))).to.deep.equal([]);
        await manager.stop();
      });

      it('tells a restarted instance again, notifying only once a run', async () => {
        const manager = await started();
        spawned[0].child.stderr.emit('data', software);
          await pause(20);
        spawned[0].child.exit(1, null);
        await pause(5);
        expect(spawned).to.have.length(2);
        // The new shell starts moving until it says so too, then is told to stay still
        ctl.length = 0;
        spawned[1].child.stderr.emit('data', software);
          await pause(20);
        expect(ctl).to.deep.equal([['--instance', 'DP-3-main', '--background', '#0a0f1a']]);
        expect(notifications).to.have.length(1);
        await manager.stop();
      });

      it('lets the covers move again once the instance is gone, and leaves GLava\'s output alone', async () => {
        const manager = await started();
        spawned[0].child.stderr.emit('data', software);
          await pause(20);
        config.set('visualizer.enabled', false);
        await manager.reload();
        expect(manager.lightened).to.equal(false);
        await manager.stop();

        notifications.length = 0;
        const glava = makeManager({ onSoftware: () => { reported++; }, softwareDelay: 5 });
        config.set('visualizer.enabled', true);
        config.set('visualizer.engine', 'glava');
        config.set('visualizer.sleeve', undefined);
        await glava.configure();
        await glava.sync();
        await tick();
        expect(spawned.at(-1).file).to.equal('glava');
        spawned.at(-1).child.stderr.emit('data', software);
          await pause(20);
        expect(glava.lightened).to.equal(false);
        expect(notifications).to.have.length(0);
        await glava.stop();
      });

      it('sends no notification with display.notify off', async () => {
        config.set('display.notify', 'off');
        const manager = await started();
        spawned[0].child.stderr.emit('data', software);
          await pause(20);
        expect(manager.lightened).to.equal(true);
        expect(notifications).to.have.length(0);
        await manager.stop();
      });
    });

    it('works out an auto background from the wallpaper, starting with the default and following each change', async () => {
      config.set('visualizer.sleeve', { background: 'auto' });
      let veil = null;
      const manager = sleeveManager({ veilFor: () => veil });
      await manager.configure();
      await manager.sync();
      expect(manager.wantsWallpaperColors('DP-3')).to.equal(true);
      expect(spawned[0].args.slice(spawned[0].args.indexOf('--background'), spawned[0].args.indexOf('--background') + 2)).to.deep.equal(['--background', '#0a0f1a99']);

      veil = '#20100a80';
      await manager.recolor('DP-3');
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--background', '#20100a80']);
      const sent = ctl.length;
      await manager.recolor('DP-3');
      expect(ctl).to.have.length(sent);

      // Nothing known any more, as with the wallpaper off: it stays as it is
      veil = null;
      await manager.recolor('DP-3');
      expect(ctl).to.have.length(sent);

      // Load does not touch it, and a page sleeved forgot gets it back rather than the word auto
      veil = '#20100a80';
      await manager.setLightened(true);
      expect(ctl).to.have.length(sent);
      expect(manager.shownLook(manager.entries.values().next().value.instance.sleeve, manager.entries.values().next().value).background).to.equal('#20100a80');
      await manager.stop();
    });

    it('evens out the cover with each song, and gives the page its own dim back when that is off', async () => {
      config.set('visualizer.sleeve', { background: 'cover', cover: 'sharp' });
      let percent = 100;
      let brightness = null;
      const wanted = [];
      const manager = sleeveManager({ evenOut: () => percent, coverBrightness: ({ artist }) => (artist ? 0.06 : brightness), onCoverLevels: on => wanted.push(on),
        exec: async (file, args) => {
          if (file === 'xdotool' && windows.has(args[2])) return `${windows.get(args[2])}\n`;
          if (args[0] === 'ctl') { ctl.push(args.slice(2)); return ''; }
          if (args[0] === '--version') return '0.118.0\n';
          throw new Error('exit 1');
        } });
      await manager.configure();
      await manager.sync();
      expect(wanted).to.deep.equal([true]);
      const entry = manager.entries.values().next().value;
      const sent = async () => { await entry.displaying; return ctl.at(-1); };
      brightness = 0.85;
      manager.relevelCovers();
      const dim = entry.coverLevel['--art-dim'];
      expect(Number(dim)).to.be.above(0.5);
      expect((await sent()).join(' ')).to.include(`--art-dim=${dim}`);
      const count = ctl.length;
      manager.relevelCovers();
      await sent();
      expect(ctl).to.have.length(count);
      // A page sleeved forgot gets it too, and so does a change of the look
      expect(manager.shownLook(entry.instance.sleeve, entry).style['--art-dim']).to.equal(dim);
      expect(manager.sleeve.changedLook(entry.instance.sleeve, undefined, entry).style).to.deep.equal({ '--art-dim': dim });
      // The picture of the artist is as bright as it is
      expect(manager.sleeve.changedLook({ ...entry.instance.sleeve, background: 'artist' }, undefined, entry).style).to.deep.equal({ '--art-dim': '0' });
      percent = 0;
      manager.applyLevels();
      expect((await sent()).join(' ')).to.include('--art-dim=0.25');
      expect(wanted).to.deep.equal([true, false]);
      await manager.stop();
    });

    it('hands a veil only to sleeve, since GLava takes its environment there', async () => {
      config.set('visualizer.instances', [
        { name: 'lyrics', engine: 'sleeve', sleeve: { background: 'auto' } },
        { name: 'bars', engine: 'glava', module: 'bars' }
      ]);
      const extra = {};
      const manager = makeManager({
        veilFor: () => '#30201080',
        create: (settings, instance) => ({
          instance,
          prepare: async () => {},
          title: target => `${target.name}-${instance.name}`,
          display: () => ({ file: 'true', args: [] }),
          command: (target, geometry, ...rest) => {
            extra[instance.name] = rest;
            return { file: instance.name, args: [] };
          }
        })
      });
      await manager.configure();
      await manager.sync();
      expect(extra).to.deep.equal({ lyrics: ['#30201080'], bars: [] });
      await manager.stop();
    });

    describe('projectM', () => {
      let commands;
      const projectmManager = () => makeManager({
        windowAttempts: 1, windowDelay: 0, settleDelay: 0,
        exec: async (file, args) => {
          commands.push([file, ...args]);
          return args[0] === 'search' ? '77\n' : '';
        },
        create: (settings, instance) => ({
          instance,
          moves: true,
          search: child => ['search', '--pid', String(child.pid)],
          prepare: async () => {},
          title: target => `pm-${target.name}`,
          command: () => ({ file: 'projectMSDL', args: [] })
        })
      });

      beforeEach(() => {
        commands = [];
        config.set('visualizer.instances', [{ name: 'pm', engine: 'projectm', placement: { anchor: 'fill' } }]);
      });

      it('finds its window by process and moves it where it belongs', async () => {
        const manager = projectmManager();
        await manager.configure();
        await manager.sync();
        await manager.entries.values().next().value.placed;
        const { pid } = spawned[0].child;
        expect(commands).to.deep.include(['xdotool', 'search', '--pid', String(pid)]);
        expect(commands.find(command => command[1] === 'windowmove')).to.deep.equal(['xdotool', 'windowmove', '77', '0', '0']);
        await manager.stop();
      });

      it('stops under load and comes back after', async () => {
        const manager = projectmManager();
        await manager.configure();
        await manager.sync();
        await manager.setLightened(true);
        expect(manager.entries.size).to.equal(0);
        await manager.setLightened(false);
        expect(manager.entries.size).to.equal(1);
        await manager.stop();
      });

      describe('with milkglass', () => {
        let manager;
        let songs;
        let shown;
        let states;
        let status;
        let sent;
        let version;
        const start = async () => {
          songs = [];
          shown = [];
          states = 0;
          sent = [];
          manager = makeManager({
            windowAttempts: 1, windowDelay: 0, settleDelay: 0, onSongs: wanted => songs.push(wanted), onPreset: preset => shown.push(preset), onState: () => { states++; },
            exec: async file => (file === 'milkglass' ? `milkglass ${version}\n` : '')
          });
          // The real adapter (the fakes' create is GLava's)
          manager.create = (settings, instance, options) => new ProjectmVisualizer(settings, instance, options);
          manager.sendCommands = (entry, lines) => { sent.push(...lines); };
          const spawn = manager.spawn;
          manager.spawn = (...args) => {
            const child = spawn(...args);
            status = new PassThrough();
            child.stdio = [null, null, null, status];
            Object.assign(child, { stdin: new PassThrough(), exitCode: null, signalCode: null });
            return child;
          };
          await manager.configure();
          await manager.sync();
        };
        beforeEach(() => { version = '0.1.0'; });

        const say = async event => {
          status.write(`${JSON.stringify(event)}\n`);
          await new Promise(resolve => setImmediate(resolve));
        };

        afterEach(() => manager.stop());

        it('slows down under load instead of stopping', async () => {
          await start();
          await manager.setLightened(true);
          expect(manager.entries.size).to.equal(1);
          await manager.setLightened(false);
          expect(sent).to.deep.equal(['fps 15', 'fps 30']);
          expect(spawned).to.have.length(1);
        });

        it('takes a new frame rate and preset time as it runs', async () => {
          await start();
          await manager.setLive({ instance: 'pm', changes: { projectm: { fps: 20, preset_duration: 90 } } });
          expect(sent).to.deep.equal(['duration 90', 'fps 20']);
          expect(spawned).to.have.length(1);
          // What it is started with starts it again
          await manager.setLive({ instance: 'pm', changes: { projectm: { preset_path: '/elsewhere' } } });
          expect(spawned).to.have.length(2);
        });

        it('says what milkglass found about the preset showing, for the panel', async () => {
          await start();
          const [name] = manager.monitors.keys();
          expect(manager.projectmOn(name)).to.equal(null);
          await say({ event: 'preset', file: '/p/Geiss - Swirl.milk', load_ms: 12, rating: 2, traits: ['calm'], colors: ['#102030', 'red'], numbers: { motion: 0.1 } });
          expect(manager.projectmOn(name)).to.deep.equal({ preset: 'Geiss - Swirl', rating: 2, traits: ['calm'], colors: ['#102030'], numbers: { motion: 0.1 } });
          await say({ event: 'rating', file: '/p/Geiss - Swirl.milk', rating: null });
          // Nothing of the one before is left for one not analyzed
          await say({ event: 'preset', file: '/p/b.milk', load_ms: 12 });
          expect(manager.projectmOn(name)).to.deep.equal({ preset: 'b', rating: null, traits: [], colors: [], numbers: null });
          expect(manager.projectmOn('elsewhere')).to.equal(null);
          // milkglass 0.18 has a short name for each
          await say({ event: 'preset', file: '/p/Geiss - Swirl (Long Mix).milk', name: 'Geiss: Swirl Long' });
          expect([manager.projectmOn(name).preset, manager.describe(name)[0].projectm.preset]).to.deep.equal(['Geiss: Swirl Long', 'Geiss: Swirl Long']);
          await say({ event: 'preset', file: '/p/b.milk', name: 3 });
          expect(manager.projectmOn(name).preset).to.equal('b');
        });

        it('steps through its presets on request and with each song, and says which it shows', async () => {
          await start();
          expect(songs).to.deep.equal([true]);
          manager.nextOnSong();
          expect(manager.projectm({ instance: 'pm', command: 'lock' })).to.equal(true);
          expect(manager.projectm({ instance: 'pm', command: 'dance' })).to.equal(false);
          expect(manager.projectm({ instance: 'pm', command: 'rate', rating: 1, file: '/p/a.milk' })).to.equal(false);
          expect(manager.projectm({ instance: 'other', command: 'next' })).to.equal(false);
          expect(sent).to.deep.equal(['next', 'lock on']);
          const [name] = manager.monitors.keys();
          expect(manager.describe(name)[0].projectm).to.deep.equal({ preset: null, file: null, locked: false });
          await say({ event: 'preset', file: '/p/Geiss - Swirl.milk', load_ms: 12 });
          await say({ event: 'lock', on: true });
          expect(manager.describe(name)[0].projectm).to.deep.equal({ preset: 'Geiss - Swirl', file: '/p/Geiss - Swirl.milk', locked: true });
          expect(states).to.equal(2);
        });

        it('evens out each preset by its numbers, from milkglass 0.13', async () => {
          version = '0.13.0';
          let percent = 100;
          await start();
          manager.evenOut = () => percent;
          sent.length = 0;
          await say({ event: 'preset', file: '/p/a.milk', numbers: { brightness: 0.7, color: 0.5 } });
          // One not analyzed is as drawn again, and a second such needs no word
          await say({ event: 'preset', file: '/p/b.milk' });
          await say({ event: 'preset', file: '/p/c.milk' });
          expect(sent).to.deep.equal(['level 0.5 0.5', 'level off']);
          await say({ event: 'preset', file: '/p/a.milk', numbers: { brightness: 0.7, color: 0.5 } });
          percent = 0;
          manager.applyLevels();
          expect(sent.slice(2)).to.deep.equal(['level 0.5 0.5', 'level off']);
        });

        it('leaves the evening out to milkglass from 0.14, which goes by what it draws', async () => {
          version = '0.14.0';
          await start();
          let percent = 50;
          manager.evenOut = () => percent;
          sent.length = 0;
          await say({ event: 'preset', file: '/p/a.milk', numbers: { brightness: 0.7, color: 0.5 } });
          await say({ event: 'preset', file: '/p/b.milk' });
          percent = 0;
          manager.applyLevels();
          expect(sent).to.deep.equal(['even 0.35 0.25 0.5', 'even off']);
        });

        it('reports each preset it shows, unless projectm.notify is off', async () => {
          config.set('visualizer.instances', [{ name: 'pm', engine: 'projectm', placement: { anchor: 'fill' }, projectm: { preset_path: '/p' } }]);
          await start();
          await say({ event: 'preset', file: '/p/pack/Fractal/Geiss - Swirl.milk', rating: 2, traits: ['calm'], colors: ['#102030', 'red'], image: 'x.jpg' });
          await say({ event: 'preset' });
          expect(shown).to.have.length(1);
          expect(shown[0]).to.deep.include({
            rating: 2, info: { title: 'Swirl', author: 'Geiss', category: 'Fractal' }, traits: ['calm'], colors: ['#102030'], image: null
          });
          expect(shown[0].monitor.name).to.equal([...manager.monitors.keys()][0]);
          await manager.setLive({ instance: 'pm', changes: { projectm: { notify: false } } });
          await say({ event: 'preset', file: '/p/a.milk' });
          expect(shown).to.have.length(1);
          expect(spawned).to.have.length(1);
        });

        it('rates and skips the preset showing, by its file, and takes it back', async () => {
          version = '0.2.0';
          await start();
          const [name] = manager.monitors.keys();
          const shown = () => manager.describe(name)[0].projectm;
          const rate = (rating, file = '/p/a.milk') => manager.projectm({ instance: 'pm', command: 'rate', rating, file });
          const undo = () => manager.projectm({ instance: 'pm', command: 'undo' });
          expect(shown()).to.deep.equal({ preset: null, file: null, locked: false, rating: null, undo: false });
          expect(undo()).to.equal(false);
          await say({ event: 'preset', file: '/p/a.milk', load_ms: 1, rating: 1 });
          expect(rate(3)).to.equal(true);
          await say({ event: 'rating', file: '/p/a.milk', rating: 3 });
          // Another monitor's preset
          await say({ event: 'rating', file: '/p/z.milk', rating: 2 });
          expect(shown()).to.include({ rating: 3, undo: true });
          expect(rate(0)).to.equal(true);
          await say({ event: 'preset', file: '/p/b.milk', load_ms: 1, rating: null });
          await say({ event: 'slow', file: '/p/b.milk', frame_ms: 80 });
          expect([undo(), undo(), undo()]).to.deep.equal([true, true, false]);
          expect(sent).to.deep.equal(['rate 3 /p/a.milk', 'rate 0 /p/a.milk', 'rate 3 /p/a.milk', 'preset /p/a.milk', 'rate 1 /p/a.milk']);
          expect(shown()).to.include({ preset: 'b', rating: null, undo: false });
          // Only a rating, for a file that stays on one line
          expect([rate(4), rate('2'), rate(1, ''), rate(1, '/p/a\nquit'), rate(1, 7)]).to.deep.equal([false, false, false, false, false]);
        });

        it('takes its look and colors live from milkglass 0.3, and hides itself in silence', async () => {
          version = '0.3.0';
          config.set('visualizer.only_while_playing', true);
          await start();
          manager.colorsFor = () => ({ fg: '#112233', fg2: '#445566' });
          manager.sendColors = (entry, colors) => { entry.colors = colors; sent.push(...entry.adapter.colorLines(colors, entry.instance).map(line => line.trim())); };
          const [entry] = manager.entries.values();
          expect(manager.idlesItself(entry.instance)).to.equal(true);
          expect(manager.describe(entry.monitor.name)[0].projectm.looks).to.equal(true);
          await manager.setLive({ instance: 'pm', changes: { projectm: { tint: 0.5, transparency: 0.3 } } });
          expect(sent).to.deep.equal(['transparency 0.3', 'tint #112233 #445566 0.5']);
          sent.length = 0;
          await manager.setLive({ instance: 'pm', changes: { projectm: { tint: 0.7 } } });
          await manager.setLive({ instance: 'pm', changes: { projectm: { tint: 0 } } });
          await manager.setLive({ instance: 'pm', changes: { rect: { x: '25%', y: '25%', width: '50%', height: '50%' } } });
          expect(sent.slice(0, 2)).to.deep.equal(['tint #112233 #445566 0.7', 'tint off']);
          expect(sent[2]).to.match(/^geometry \d+x\d+\+\d+\+\d+$/);
          await say({ event: 'idle', on: true });
          expect([entry.idle, manager.opacityOf(entry)]).to.deep.equal([true, 0]);
          await say({ event: 'idle', on: false });
          expect(manager.opacityOf(entry)).to.equal(0.8);
          expect(spawned).to.have.length(1);
        });

        it('deals presets near the colors, live, from milkglass 0.6', async () => {
          version = '0.6.0';
          await start();
          manager.colorsFor = () => ({ fg: '#112233', fg2: '#445566' });
          manager.sendColors = (entry, colors) => { entry.colors = colors; sent.push(...entry.adapter.colorLines(colors, entry.instance).map(line => line.trim())); };
          await manager.setLive({ instance: 'pm', changes: { projectm: { match_colors: true, traits: ['calm'] } } });
          await manager.setLive({ instance: 'pm', changes: { projectm: { match_colors: false, traits: [], pointer: 'off' } } });
          expect(sent).to.deep.equal(['traits calm', 'colors #112233 #445566', 'traits', 'pointer off', 'colors']);
          expect(manager.describe([...manager.monitors.keys()][0])[0].projectm.deals).to.equal(true);
          expect(spawned).to.have.length(1);
        });

        it('sends the colors again to match them, though a tint has sent them already', async () => {
          version = '0.6.0';
          await start();
          manager.colorsFor = () => ({ fg: '#112233', fg2: '#445566' });
          manager.sendColors = (entry, colors) => { entry.colors = colors; sent.push(...entry.adapter.colorLines(colors, entry.instance).map(line => line.trim())); };
          await manager.setLive({ instance: 'pm', changes: { projectm: { tint: 0.5 } } });
          sent.length = 0;
          await manager.setLive({ instance: 'pm', changes: { projectm: { match_colors: true } } });
          expect(sent).to.include('colors #112233 #445566');
        });

        it('starts again on the preset it showed, but not after it exited over it', async () => {
          version = '0.6.0';
          config.set('visualizer.instances', [{ name: 'pm', engine: 'projectm', placement: { anchor: 'fill' }, projectm: { preset_path: '/p' } }]);
          await start();
          expect(spawned[0].args.join(' ')).to.not.include('--preset=');
          await say({ event: 'preset', file: '/p/a.milk' });
          await say({ event: 'lock', on: true });
          await manager.reload();
          expect(spawned[1].args).to.include.members(['--preset=/p/a.milk', '--lock']);
          // Elsewhere it means nothing
          await manager.setLive({ instance: 'pm', changes: { projectm: { preset_path: '/q' } } });
          expect(spawned[2].args.join(' ')).to.not.include('--preset=');
          await say({ event: 'preset', file: '/q/b.milk' });
          const [entry] = manager.entries.values();
          manager.restartDelay = 0;
          entry.child.exitCode = 1;
          await manager.handleExit(entry, 1, null);
          expect(spawned[3].args.join(' ')).to.not.include('--preset=');
        });

        it('starts on the preset a saved look has and stays on it, until the look goes', async () => {
          version = '0.6.0';
          // Any file there will do
          const file = fileURLToPath(import.meta.url);
          const look = (projectm = {}) => [{ name: 'pm', engine: 'projectm', placement: { anchor: 'fill' }, projectm: { preset_path: '/p', ...projectm } }];
          config.set('visualizer.instances', look({ start: file }));
          await start();
          expect(spawned[0].args).to.include.members([`--preset=${file}`, '--lock']);
          // Started again, it goes on with what was asked for since
          await say({ event: 'preset', file: '/p/a.milk' });
          expect(manager.projectmFiles([...manager.entries.values()][0].monitor.name)).to.deep.equal({ pm: '/p/a.milk' });
          await manager.reload();
          expect(spawned[1].args).to.include('--preset=/p/a.milk').and.not.include('--lock');
          config.set('visualizer.instances', look());
          await manager.reload();
          expect(spawned[2].args.join(' ')).to.not.include('--preset=');
          config.set('visualizer.instances', look({ start: '/p/gone.milk' }));
          await manager.reload();
          expect(spawned[3].args.join(' ')).to.not.include('--preset=');
        });

        it('says when it has no preset to show, until it has one, and reads names cut mid-character', async () => {
          await start();
          const [name] = manager.monitors.keys();
          await say({ event: 'error', message: 'unknown command' });
          expect(manager.describe(name)[0].projectm).to.not.have.property('problem');
          await say({ event: 'error', message: 'no presets to show' });
          expect(manager.describe(name)[0].projectm.problem).to.equal('no presets to show');
          // Until what it deals changes, too: it says so again when that left it with none
          await manager.setLive({ instance: 'pm', changes: { projectm: { fps: 20 } } });
          expect(manager.describe(name)[0].projectm.problem).to.equal('no presets to show');
          await manager.setLive({ instance: 'pm', changes: { projectm: { traits: [] } } });
          expect(manager.describe(name)[0].projectm).to.not.have.property('problem');
          await say({ event: 'error', message: 'no presets to show' });
          expect(manager.describe(name)[0].projectm.problem).to.equal('no presets to show');
          const line = Buffer.from(`${JSON.stringify({ event: 'preset', file: '/p/Grün.milk' })}\n`);
          const cut = line.indexOf(0xc3) + 1;
          status.write(line.subarray(0, cut));
          await new Promise(resolve => setImmediate(resolve));
          status.write(line.subarray(cut));
          await new Promise(resolve => setImmediate(resolve));
          expect(manager.describe(name)[0].projectm).to.include({ preset: 'Grün' });
          expect(manager.describe(name)[0].projectm).to.not.have.property('problem');
        });

        it('asks how it does, and kills one that stops answering', async () => {
          await start();
          const [entry] = manager.entries.values();
          const [name] = manager.monitors.keys();
          const killed = [];
          manager.kill = (pid, signal) => killed.push([pid, signal]);
          for (let check = 0; check < 5; check++) {
            manager.checkFrozen();
            await say({ event: 'stats', fps: 29.5 });
          }
          expect(sent).to.deep.equal(Array(5).fill('stats'));
          expect(manager.describe(name)[0].projectm.fps).to.equal(29.5);
          manager.checkFrozen();
          manager.checkFrozen();
          expect(killed).to.deep.equal([]);
          await say({ event: 'paused', on: true, why: 'covered' });
          manager.checkFrozen();
          expect(killed).to.deep.equal([[-entry.child.pid, 'SIGKILL']]);
        });

        it('draws smaller when asked or under load, from milkglass 0.4', async () => {
          version = '0.4.0';
          await start();
          await manager.setLive({ instance: 'pm', changes: { projectm: { scale: 0.8 } } });
          await manager.setLightened(true);
          await manager.setLive({ instance: 'pm', changes: { projectm: { scale: 0.7 } } });
          await manager.setLightened(false);
          expect(sent).to.deep.equal(['scale 0.8', 'scale 0.5', 'fps 15', 'scale 0.7', 'fps 30']);
          expect(spawned).to.have.length(1);
        });

        it('shows a picked preset, on one monitor or all', async () => {
          await start();
          const [name] = manager.monitors.keys();
          const pick = request => manager.projectm({ instance: 'pm', command: 'preset', ...request });
          expect([pick({ file: '/p/a b.milk', monitor: name }), pick({ file: '/p/c.milk' })]).to.deep.equal([true, true]);
          expect([pick({ file: '/p/a.milk', monitor: 'nope' }), pick({ file: '/p/a\nquit' }), pick({})]).to.deep.equal([false, false, false]);
          expect(sent).to.deep.equal(['preset /p/a b.milk', 'preset /p/c.milk']);
        });

        it('leaves the presets to their time with next_on_song off', async () => {
          config.set('visualizer.instances', [{ name: 'pm', engine: 'projectm', placement: { anchor: 'fill' }, projectm: { next_on_song: false } }]);
          await start();
          expect(songs).to.deep.equal([]);
          manager.nextOnSong();
          expect(sent).to.deep.equal([]);
        });
      });
    });

    it('sends lyric colors from the wallpaper, worked out through the veil, never the word itself', async () => {
      config.set('visualizer.sleeve', { background: 'auto@0.5', style: { '--lyrics-color': 'wallpaper', '--lyrics-sung-color': 'wallpaper', '--lyrics-scale': '1.2' } });
      let colors = null;
      const asked = [];
      const manager = sleeveManager({
        veilFor: () => '#20100a80',
        lyricColorsFor: (monitor, geometry, area, veil) => { asked.push(veil); return colors; },
        exec: async (file, args) => {
          if (args[0] === '--version') return '0.77.0\n';
          if (file === 'xdotool' && windows.has(args[2])) return `${windows.get(args[2])}\n`;
          if (args[0] === 'ctl') { ctl.push(args.slice(2)); return ''; }
          throw new Error('exit 1');
        }
      });
      await manager.configure();
      await manager.sync();
      await new Promise(setImmediate);
      expect(manager.wantsWallpaperColors('DP-3')).to.equal(true);
      // The start options leave the lyric colors to sleeve until they are known; the other names go as before
      expect(spawned[0].args.filter(arg => arg.startsWith('--style'))).to.deep.equal(['--style=--lyrics-scale=1.2']);
      expect(spawned[0].args.join(' ')).to.not.include('wallpaper');
      expect(ctl.flat().join(' ')).to.not.include('wallpaper');

      colors = { text: '#e0d4f0', coming: '#c8c0d8', current: '#d8c4f4', sung: '#b08ee8', word: '#c4a4f8' };
      await manager.recolor('DP-3');
      // Worked out against the veil as shown (auto@0.5 halves its alpha)
      expect(asked.at(-1)).to.equal('#20100a40');
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--style=--lyrics-color=#e0d4f0', '--style=--lyrics-sung-color=#b08ee8']);
      const sent = ctl.length;
      await manager.recolor('DP-3');
      expect(ctl).to.have.length(sent);
      // A page sleeved forgot is reminded with the colors, not the word
      const entry = manager.entries.values().next().value;
      expect(manager.shownLook(entry.instance.sleeve, entry).style).to.deep.equal({ '--lyrics-color': '#e0d4f0', '--lyrics-sung-color': '#b08ee8', '--lyrics-scale': '1.2' });
      await manager.stop();
    });

    it('halves an auto@0.5 veil, from the default on and through each new wallpaper', async () => {
      config.set('visualizer.sleeve', { background: 'auto@0.5' });
      let veil = null;
      const manager = sleeveManager({ veilFor: () => veil });
      await manager.configure();
      await manager.sync();
      expect(spawned[0].args[spawned[0].args.indexOf('--background') + 1]).to.equal('#0a0f1a4d');
      veil = '#20100a80';
      await manager.recolor('DP-3');
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--background', '#20100a40']);
      const entry = manager.entries.values().next().value;
      expect(manager.shownLook(entry.instance.sleeve, entry).background).to.equal('#20100a40');
      await manager.stop();
    });

    it('starts an auto background with what is known', async () => {
      config.set('visualizer.sleeve', { background: 'auto' });
      const manager = sleeveManager({ veilFor: () => '#30201080' });
      await manager.configure();
      await manager.sync();
      expect(spawned[0].args[spawned[0].args.indexOf('--background') + 1]).to.equal('#30201080');
      await manager.stop();
    });

    it('works the veil out for its kind, again when a live change turns auto into muted', async () => {
      config.set('visualizer.sleeve', { background: 'auto' });
      const asked = [];
      const manager = sleeveManager({ veilFor: (monitor, geometry, area, kind) => { asked.push(kind); return kind === 'muted' ? '#0d0d0de6' : '#30201080'; } });
      await manager.configure();
      await manager.sync();
      expect(spawned[0].args[spawned[0].args.indexOf('--background') + 1]).to.equal('#30201080');
      await manager.setLive({ instance: 'main', changes: { sleeve: { background: 'muted' } } });
      expect(asked[0]).to.equal('auto');
      expect(asked.slice(1)).to.include('muted').and.not.include('auto');
      expect(ctl.at(-1)).to.include('#0d0d0de6');
      await manager.stop();
    });

    it('starts its pages again for an older sleeved than the shell here, and only reminds one that takes as much', async () => {
      config.set('visualizer.sleeve', { lyrics_background: 'cover@0.6', style: { '--lyrics-scale': '1.2' } });
      let told;
      const manager = sleeveManager({
        sleevedWatcher: ({ onHello }) => { told = onHello; return { start() {}, stop() {} }; },
        exec: async (file, args) => {
          if (args[0] === '--version') return '0.57.0\n';
          if (file === 'xdotool' && windows.has(args[2])) return `${windows.get(args[2])}\n`;
          if (args[0] === 'ctl') { ctl.push(args.slice(2)); return ''; }
          throw new Error('exit 1');
        }
      });
      await manager.configure();
      await manager.sync();
      await new Promise(setImmediate);
      expect(spawned).to.have.length(1);
      expect(spawned[0].args).to.include('--lyrics-background').and.include('--style=--lyrics-scale=1.2');
      // The same version: what it forgot, nothing restarted
      ctl.length = 0;
      await told('0.57.0');
      expect(spawned).to.have.length(1);
      expect(ctl.at(-1)).to.include('--lyrics-background');
      // The relay's server runs 0.55: the page starts again without what that sleeved would refuse
      await told('0.55.2');
      expect(spawned).to.have.length(2);
      expect(spawned[1].args).to.not.include('--lyrics-background');
      expect(spawned[1].args.join(' ')).to.not.include('--lyrics-scale');
      // Another sleeved forgets the version it said
      await manager.setSleevedRoute({ url: 'http://127.0.0.1:41234/', socket: '/run/peer.sock' });
      expect(manager.sleevedVersion).to.equal(null);
      await manager.stop();
    });

    it('reads sleeve\'s version again after an upgrade, which a new sleeved\'s hello tells, starting its pages under the new gates', async () => {
      config.set('visualizer.sleeve', { lyrics_background: 'cover@0.6' });
      let told;
      let installed = '0.55.2';
      let asked = 0;
      const manager = sleeveManager({
        sleevedWatcher: ({ onHello }) => { told = onHello; return { start() {}, stop() {} }; },
        exec: async (file, args) => {
          if (args[0] === '--version') { asked++; return `${installed}\n`; }
          if (file === 'xdotool' && windows.has(args[2])) return `${windows.get(args[2])}\n`;
          if (args[0] === 'ctl') { ctl.push(args.slice(2)); return ''; }
          throw new Error('exit 1');
        }
      });
      await manager.configure();
      await manager.sync();
      await new Promise(setImmediate);
      expect(spawned[0].args).to.not.include('--lyrics-background');
      await told('0.55.2');
      expect(asked).to.equal(1);
      // The same sleeved again (a reconnect): nothing read
      await told('0.55.2');
      expect(asked).to.equal(1);
      expect(spawned).to.have.length(1);
      // Upgraded: the restarted sleeved says 0.57.0, and the shell is that too
      installed = '0.57.0';
      await told('0.57.0');
      expect(asked).to.equal(2);
      expect(spawned).to.have.length(2);
      expect(spawned[1].args).to.include('--lyrics-background');
      await manager.stop();
    });

    it('starts the pages once under a new sleeved\'s gates when its hello comes during the route change', async () => {
      config.set('visualizer.sleeve', { lyrics_background: 'cover@0.6' });
      let told;
      const manager = sleeveManager({
        helloWait: 1000,
        sleevedWatcher: ({ onHello }) => { told = onHello; return { start() {}, stop() {} }; },
        exec: async (file, args) => {
          if (args[0] === '--version') return '0.57.0\n';
          if (file === 'xdotool' && windows.has(args[2])) return `${windows.get(args[2])}\n`;
          if (args[0] === 'ctl') return '';
          throw new Error('exit 1');
        }
      });
      await manager.configure();
      await manager.sync();
      expect(spawned).to.have.length(1);
      const routed = manager.setSleevedRoute({ url: 'http://127.0.0.1:41234/', socket: '/run/peer.sock' });
      await new Promise(setImmediate);
      // The server's 0.55 says hello while the route change waits: one start, without what it refuses
      await told('0.55.2');
      await routed;
      expect(spawned).to.have.length(2);
      expect(spawned[1].args).to.not.include('--lyrics-background');
      await new Promise(setImmediate);
      expect(spawned).to.have.length(2);
      await manager.stop();
    });

    it('sends page changes over the watch\'s connection to sleeved, and through sleeve ctl while it has none', async () => {
      config.set('visualizer.sleeve', { now: 'minimal' });
      const requests = [];
      const watcher = { ready: true, start() {}, stop() {}, request: async command => { requests.push(command); return {}; } };
      const manager = sleeveManager({ sleevedWatcher: () => watcher });
      await manager.configure();
      await manager.sync();
      await tick();
      expect(ctl).to.deep.equal([]);
      expect(requests.at(-1)).to.deep.include({ type: 'display', instance: 'DP-3-main', reset: true });
      requests.length = 0;
      // Gone between the check and the send: the old way
      const page = [...manager.entries.values()][0];
      watcher.request = async () => { throw Object.assign(new Error('sleeved went away'), { code: 'ENOTCONN' }); };
      await manager.sleeve.display(page, { visible: false });
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--hide']);
      ctl.length = 0;
      // No answer in time: the change may not have landed, so it goes the old way too
      watcher.request = async () => { throw Object.assign(new Error('sleeved did not answer'), { code: 'ETIMEDOUT' }); };
      await manager.sleeve.display(page, { visible: true });
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--show']);
      ctl.length = 0;
      // Refused by sleeved: not tried again
      watcher.request = async () => { throw new Error('unknown instance'); };
      await manager.sleeve.display(page, { visible: false });
      expect(ctl).to.deep.equal([]);
      watcher.ready = false;
      await manager.sleeve.display(page, { visible: true });
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--show']);
      await manager.stop();
    });

    it('runs what sleeved\'s hello restarts through the daemon\'s queue, taking its version at once', async () => {
      let told;
      const queued = [];
      const manager = sleeveManager({
        sleevedWatcher: ({ onHello }) => { told = onHello; return { start() {}, stop() {} }; },
        enqueue: fn => { queued.push(fn); return Promise.resolve(); }
      });
      await manager.configure();
      await manager.sync();
      told('0.80.0');
      expect(manager.sleevedVersion).to.equal('0.80.0');
      expect(queued).to.have.length(1);
      expect(manager.summary().sleevedVersion).to.equal('0.80.0');
      await manager.stop();
    });

    it('stills a cover behind the lyrics under load, as the window\'s, and moves it again after', async () => {
      config.set('visualizer.sleeve', { background: '#10203099', lyrics_background: 'cover@0.6' });
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      const entry = manager.entries.values().next().value;
      // A sleeve of 0.57.0 or later takes it
      entry.adapter.version = '0.57.0';
      await manager.setLightened(true);
      await new Promise(setImmediate);
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--lyrics-background', '#0a0f1a99']);
      expect(manager.shownLook(entry.instance.sleeve, entry)).to.include({ background: '#10203099', lyricsBackground: '#0a0f1a99' });
      await manager.setLightened(false);
      await new Promise(setImmediate);
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--lyrics-background', 'cover@0.6']);
      await manager.stop();
    });

    it('keeps a blended cover see-through, and leaves other backgrounds alone', async () => {
      config.set('visualizer.sleeve', { background: 'cover@0.6' });
      const blended = sleeveManager();
      await blended.configure();
      await blended.sync();
      await blended.setLightened(true);
      await new Promise(setImmediate);
      expect(ctl.at(-1)).to.deep.equal(['--instance', 'DP-3-main', '--background', '#0a0f1a99']);
      await blended.stop();

      config.set('visualizer.sleeve', { background: '#10203099' });
      const colored = sleeveManager();
      await colored.configure();
      await colored.sync();
      await new Promise(setImmediate);
      const sent = ctl.length;
      await colored.setLightened(true);
      await new Promise(setImmediate);
      expect(ctl).to.have.length(sent);
      await colored.stop();
    });

    it('starts on the color while busy, and sleeved is reminded of it', async () => {
      config.set('visualizer.sleeve', { background: 'cover' });
      const manager = sleeveManager();
      await manager.configure();
      await manager.setLightened(true);
      await manager.sync();
      await new Promise(setImmediate);
      expect(ctl[0]).to.deep.equal(['--instance', 'DP-3-main', '--reset', '--background', '#0a0f1a']);
      ctl.length = 0;
      manager.remindSleeved();
      await new Promise(setImmediate);
      expect(ctl[0]).to.include('#0a0f1a');
      await manager.stop();
    });

    it('stops while the load has everything off', async () => {
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      await manager.setSuspended(true);
      expect(manager.entries.size).to.equal(0);
      await manager.stop();
    });

    it('holds a stdin pipe for every sleeve window, so it ends with a killed daemon, writing nothing without pipe', async () => {
      const written = [];
      const manager = sleeveManager({ colorsFor: () => ({ background: '#102030', main: [{ color: '#aabbcc', share: 1 }] }) });
      await manager.configure();
      const spawnStub = manager.spawn;
      manager.spawn = (...args) => {
        const child = spawnStub(...args);
        child.stdin = { write: line => written.push(line), on() {}, destroyed: false };
        return child;
      };
      await manager.sync();
      const entry = manager.entries.values().next().value;
      expect(entry.instance.pipe).to.not.be.ok;
      expect(spawned[0].options.stdio[0]).to.equal('pipe');
      await manager.recolor('DP-3');
      await entry.writing;
      expect(written).to.deep.equal([]);
      await manager.stop();
    });

    it('sends colors as one JSON line, unpaced, and nothing before they are known', async () => {
      config.set('visualizer.palette', { source: 'wallpaper' });
      const colors = { background: '#102030', main: [{ color: '#aabbcc', share: 0.6 }] };
      let known = null;
      const written = [];
      const manager = sleeveManager({ colorsFor: () => known, pipeGap: 60_000 });
      await manager.configure();
      const spawnStub = manager.spawn;
      manager.spawn = (...args) => {
        const child = spawnStub(...args);
        child.stdin = { write: line => written.push(line), on() {}, destroyed: false };
        return child;
      };
      await manager.sync();
      await manager.entries.values().next().value.writing;
      expect(spawned[0].options.stdio[0]).to.equal('pipe');
      expect(written).to.deep.equal([]);

      known = colors;
      await manager.recolor('DP-3');
      expect(written).to.deep.equal([`${JSON.stringify(colors)}\n`]);
      await manager.stop();
    });

    it('stacks from the bottom with no wallpaper, since it does not lower itself', async () => {
      windows.set(lyricsWindow, 0x3400002);
      screens.clear();
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      await manager.entries.values().next().value.placed;
      expect(xcalls).to.deep.include(['lower', 0x3400002]);
      await manager.stop();
    });

    it('does not lower it under a wallpaper whose window is not found', async () => {
      windows.set(lyricsWindow, 0x3400002);
      screens.set('DP-3', { client: new FakeMpvClient() });
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      await manager.entries.values().next().value.placed;
      expect(xcalls.filter(call => call[0] === 'lower')).to.deep.equal([]);
      await manager.stop();
    });

    it('leaves GLava to lower itself with no wallpaper', async () => {
      config = makeConfig({ 'visualizer.enabled': true });
      screens.clear();
      const manager = makeManager();
      await manager.configure();
      await manager.sync();
      await manager.entries.values().next().value.placed;
      expect(xcalls.filter(call => call[0] === 'lower')).to.deep.equal([]);
      await manager.stop();
    });

    it('gives up at once on status 2, which sleeve means as no use retrying', async () => {
      const manager = sleeveManager();
      await manager.configure();
      await manager.sync();
      const entry = manager.entries.values().next().value;
      entry.output.push('run just shell-install');
      spawned[0].child.exit(2, null);
      await entry.exited;
      expect(spawned).to.have.length(1);
      expect(entry.failed).to.equal(true);
      expect(logs.some(([level, message]) => level === 'error' && message.includes('sleeve cannot start'))).to.equal(true);
      await manager.stop();
    });

    it('carries on when sleeved is not running', async () => {
      const failing = Object.assign(new Error('exit 2'), { code: 2 });
      const manager = sleeveManager({ exec: async file => { if (file === 'sleeve') throw failing; throw new Error('exit 1'); } });
      await manager.configure();
      await manager.sync();
      await new Promise(setImmediate);
      expect(manager.entries.size).to.equal(1);
      await manager.stop();
    });

    it('reads sleeve ctl\'s status by its version: 3 for sleeved not running from 0.87.0, where 2 is a usage error', async () => {
      const displayFailures = () => logs.filter(([level, message]) => level === 'warn' && message === 'sleeve ctl display failed');
      for (const [version, code, warned] of [[null, 2, false], ['0.86.0', 2, false], ['0.87.0', 3, false], ['0.87.0', 2, true]]) {
        logs.length = 0;
        const failing = Object.assign(new Error(`exit ${code}`), { code });
        const manager = sleeveManager({ exec: async (file, args) => {
          if (file === 'sleeve' && args[0] === '--version' && version) return `${version}\n`;
          if (file === 'sleeve' && args[0] === 'ctl') throw failing;
          throw new Error('exit 1');
        } });
        await manager.configure();
        await manager.sync();
        const entry = [...manager.entries.values()][0];
        await entry.displaying;
        expect(displayFailures().length > 0, `${version} exit ${code}`).to.equal(warned);
        await manager.stop();
      }
    });
  });

  describe('wallpaper dim while music plays', () => {
    let dims;
    beforeEach(() => {
      dims = [];
      manager = makeManager({ onMusicDim: dim => dims.push(dim) });
    });

    it('watches the audio without only_while_playing and reports the dim, keeping the instances on silence', async () => {
      config.set('visualizer.wallpaper_dim', 30);
      await manager.configure();
      await manager.sync();
      expect(watchers).to.have.length(1);
      expect(manager.musicDim).to.equal(30);
      expect(dims).to.deep.equal([30]);

      await watchers[0].onChange(false);
      expect(dims).to.deep.equal([30, 0]);
      expect(manager.entries.size).to.equal(1);
      expect(manager.summary()).to.include({ silenced: false, musicDim: 0 });
      await watchers[0].onChange(true);
      expect(dims).to.deep.equal([30, 0, 30]);
      expect(spawned).to.have.length(1);
    });

    it('restores the wallpaper when the visualizer turns off or the daemon stops', async () => {
      config.set('visualizer.wallpaper_dim', 30);
      await manager.configure();
      await manager.sync();
      await manager.setEnabled(false);
      expect(dims).to.deep.equal([30, 0]);
      await manager.setEnabled(true);
      expect(dims).to.deep.equal([30, 0, 30]);
      await manager.stop();
      expect(dims).to.deep.equal([30, 0, 30, 0]);
    });

    it('takes a saved wallpaper_dim without restarting GLava, and stops watching when it goes back to 0', async () => {
      await manager.configure();
      await manager.sync();
      expect(watchers).to.have.length(0);
      config.set('visualizer.wallpaper_dim', 25);
      await manager.refresh();
      expect(spawned).to.have.length(1);
      expect(watchers).to.have.length(1);
      expect(dims).to.deep.equal([25]);
      config.set('visualizer.wallpaper_dim', 0);
      await manager.refresh();
      expect(watchers[0].stopped).to.be.true;
      expect(dims).to.deep.equal([25, 0]);
    });
  });

  it('waits for sound before starting when the source is silent at start', async () => {
    config.set('visualizer.only_while_playing', true);
    manager = makeManager({ audioWatcher: options => Object.assign(new FakeWatcher(options), { initial: false }) });
    await manager.configure();
    await manager.sync();
    expect(spawned).to.have.length(0);
    expect(logs.map(log => log[1])).to.include('Audio is silent, visualizer waits for it');
    await watchers[0].onChange(true);
    expect(spawned).to.have.length(1);
  });

  it('leaves an instance at the bottom without a wallpaper, and warns when its window never shows', async () => {
    screens.clear();
    await manager.configure();
    await manager.sync();
    expect(await entry().placed).to.be.true;
    expect(xcalls).to.deep.equal([['opacity', 0x3400002, 0.8]]);

    windows.clear();
    await manager.reload();
    expect(await entry().placed).to.be.false;
    expect(logs.map(log => log[1])).to.include('Visualizer window not found, cannot place it');
  });

  describe('an instance that will not run', () => {
    // A glava that exits 2 for a configuration error (1.17.0)
    const strict = () => {
      const manager = makeManager();
      const base = manager.create;
      manager.create = (...args) => ({ ...base(...args), exitIsConfigError: code => code === 2 });
      return manager;
    };

    it('names the file and line of the first error GLava 1.22 sent on its status pipe', async () => {
      notifications.length = 0;
      const manager = makeManager();
      const base = manager.create;
      manager.create = (...args) => ({ ...base(...args), exitIsConfigError: code => code === 2, followsStatus: true });
      const status = new EventEmitter();
      const spawn = manager.spawn;
      manager.spawn = (...args) => { const child = spawn(...args); child.stdio = [null, null, null, status]; return child; };
      await manager.configure();
      await manager.sync();
      expect(spawned[0].options.stdio).to.have.length(4);
      spawned.at(-1).child.stderr.emit('data', 'shader compile failed\n');
      status.emit('data', [
        '{"event":"error","kind":"shader","file":"bars/1.frag","line":12,"message":"\'BAR_WDTH\' : undeclared identifier"}',
        '{"event":"error","kind":"config","message":"no line known"}',
        '{"event":"exit","status":2}', ''].join('\n'));
      spawned.at(-1).child.exit(2);
      await pause(5);
      expect(manager.describe('DP-3')[0]).to.include({ running: false, error: 'bars/1.frag:12: \'BAR_WDTH\' : undeclared identifier' });
      expect(logs.filter(log => log[0] === 'error').at(-1)[2].errors).to.deep.equal([
        'bars/1.frag:12: \'BAR_WDTH\' : undeclared identifier', 'no line known']);
      expect(notifications[0].at(-1)).to.include('bars/1.frag:12');
      await manager.stop();
    });

    it('takes the window id from GLava 1.22\'s ready event, with no search', async () => {
      const manager = makeManager();
      const base = manager.create;
      manager.create = (...args) => ({ ...base(...args), followsStatus: true, printsWindow: true });
      const status = new EventEmitter();
      const spawn = manager.spawn;
      manager.spawn = (...args) => { const child = spawn(...args); child.stdio = [null, null, null, status]; return child; };
      await manager.configure();
      await manager.sync();
      status.emit('data', '{"event":"audio","state":"opened"}\n{"event":"ready","window":"0x3e00007","x":0,"y":0,"width":2560,"height":1440}\n');
      const entry = manager.entries.values().next().value;
      await entry.placed;
      expect(entry.window).to.equal(0x3e00007);
      await manager.stop();
    });

    it('takes where GLava 1.33 placed itself after a monitor change, and warns when its monitor is gone', async () => {
      const manager = makeManager();
      const base = manager.create;
      manager.create = (...args) => ({ ...base(...args), followsStatus: true, printsWindow: true });
      const status = new EventEmitter();
      const spawn = manager.spawn;
      manager.spawn = (...args) => { const child = spawn(...args); child.stdio = [null, null, null, status]; return child; };
      await manager.configure();
      await manager.sync();
      const entry = manager.entries.values().next().value;
      status.emit('data', '{"event":"placed","monitor":"DP-3","x":0,"y":1000,"width":2560,"height":440}\n{"event":"monitor","state":"missing","name":"DP-3"}\n');
      expect(entry.geometry).to.deep.equal({ x: 0, y: 1000, width: 2560, height: 440 });
      expect(logs.find(log => log[0] === 'warn' && log[1].startsWith('GLava cannot find its monitor'))?.[2]).to.include({ monitor: 'DP-3', state: 'missing' });
      await manager.stop();
    });

    it('places the window above the wallpaper again when GLava 1.39 says its monitor is back, without a warning', async () => {
      const manager = makeManager();
      const base = manager.create;
      manager.create = (...args) => ({ ...base(...args), followsStatus: true, printsWindow: true });
      const status = new EventEmitter();
      const spawn = manager.spawn;
      manager.spawn = (...args) => { const child = spawn(...args); child.stdio = [null, null, null, status]; return child; };
      await manager.configure();
      await manager.sync();
      const entry = manager.entries.values().next().value;
      await entry.placed;
      const placed = [];
      manager.placeMonitor = async name => { placed.push(name); };
      status.emit('data', '{"event":"monitor","state":"present","name":"DP-3"}\n');
      expect(placed).to.deep.equal(['DP-3']);
      expect(logs.some(log => log[0] === 'warn' && log[1].startsWith('GLava cannot find its monitor'))).to.equal(false);
      await manager.stop();
    });

    it('gives up at once on a configuration error, says why in its state, and notifies once until reload', async () => {
      notifications.length = 0;
      const manager = strict();
      await manager.configure();
      await manager.sync();
      spawned.at(-1).child.stderr.emit('data', 'WARNING: no GLX swap control extension\nrequest \'setframerate\' expects an integer, got \'sixty\'\n');
      spawned.at(-1).child.exit(2);
      await pause(5);
      expect(spawned).to.have.length(1);
      expect(logs.filter(log => log[0] === 'error').at(-1)[1]).to.equal('GLava rejects its settings, giving up on it until reload');
      expect(manager.describe('DP-3')[0]).to.include({ running: false, error: 'request \'setframerate\' expects an integer, got \'sixty\'' });
      expect(notifications).to.have.length(1);
      expect(notifications[0].at(-1)).to.match(/Visualizer main stopped \(GLava rejects its settings\): request 'setframerate' expects an integer, got 'sixty'\. Fix it/);

      await manager.reload();
      expect(manager.describe('DP-3')[0]).to.include({ running: true }).and.not.have.property('error');
      spawned.at(-1).child.stderr.emit('data', 'request \'setframerate\' expects an integer, got \'sixty\'\n');
      spawned.at(-1).child.exit(2);
      await pause(5);
      // a reload that changed nothing reports it again
      expect(notifications).to.have.length(2);
      await manager.stop();
    });

    it('restarts on any other status, and reports giving up after repeated exits too', async () => {
      notifications.length = 0;
      const manager = strict();
      await manager.configure();
      await manager.sync();
      for (let exit = 0; exit < 6; exit++) {
        spawned.at(-1).child.stderr.emit('data', 'XOpenDisplay(): could not establish connection to X11 server\n');
        spawned.at(-1).child.exit(1);
        await pause(5);
      }
      expect(spawned).to.have.length(6);
      expect(manager.describe('DP-3')[0]).to.include({ running: false, error: 'XOpenDisplay(): could not establish connection to X11 server' });
      expect(notifications).to.have.length(1);
      expect(notifications[0].at(-1)).to.match(/stopped \(Visualizer keeps exiting\)/);
      await manager.stop();
    });

    it('sends no notification with display.notify off', async () => {
      config.set('display.notify', 'off');
      notifications.length = 0;
      const manager = strict();
      await manager.configure();
      await manager.sync();
      spawned.at(-1).child.exit(2);
      await pause(5);
      expect(manager.describe('DP-3')[0].running).to.be.false;
      expect(notifications).to.have.length(0);
      await manager.stop();
    });
  });

  it('follows monitor changes: moves on a new geometry, stops on removal', async () => {
    await manager.configure();
    await manager.sync();
    monitors.set('DP-3', { ...monitor('DP-3'), width: 1920, height: 1080 });
    await manager.sync();
    expect(kills).to.deep.equal([[-2000, 'SIGTERM']]);
    expect(spawned[1].args[2]).to.equal('1920x270+0+810');
    monitors.clear();
    await manager.sync();
    expect(kills.at(-1)).to.deep.equal([-2001, 'SIGTERM']);
    expect(manager.entries.size).to.equal(0);
    // Exits the manager caused are not restarted
    await tick();
    expect(spawned).to.have.length(2);
  });

  it('restarts an instance that exits, and gives up after five exits in a minute until a later try or a reload', async () => {
    await manager.configure();
    await manager.sync();
    for (let exit = 0; exit < 5; exit++) {
      const { child } = spawned.at(-1);
      child.stderr.emit('data', 'shader error\n');
      child.exit(1);
      await pause(5);
    }
    expect(spawned).to.have.length(6);
    expect(logs.find(log => log[1] === 'Visualizer exited, restarting')[2]).to.include({ code: 1, output: 'shader error', instance: 'main' });
    spawned.at(-1).child.exit(1);
    await pause(5);
    expect(spawned).to.have.length(6);
    expect(logs.filter(log => log[0] !== 'info').at(-1)[1]).to.equal('Visualizer keeps exiting, trying it again later');
    expect(manager.describe('DP-3')[0].running).to.be.false;
    expect(manager.retryFailed('HDMI-9')).to.equal(0);
    expect(manager.retryFailed()).to.equal(1);
    expect(spawned).to.have.length(7);
    expect(manager.describe('DP-3')[0].running).to.be.true;
    expect(manager.retryFailed(), 'none failed').to.equal(0);

    await manager.reload();
    expect(spawned).to.have.length(8);
    expect(manager.describe('DP-3')[0].running).to.be.true;
    expect(manager.summary().generation).to.equal(2);
  });

  it('switches on and off over visualizer.enabled, and places every instance over new wallpapers', async () => {
    config.set('visualizer.enabled', false);
    await manager.configure();
    await manager.sync();
    expect(manager.active).to.be.false;
    await manager.setEnabled(true);
    expect(prepared).to.deep.equal(['bars']);
    expect(spawned).to.have.length(1);
    expect(manager.summary().enabled).to.be.true;
    xcalls = [];
    await manager.restackAll();
    expect(xcalls.some(call => call[0] === 'stackAbove')).to.be.true;
    expect(spawned).to.have.length(1);
    await manager.setEnabled(false);
    expect(manager.entries.size).to.equal(0);
    expect(manager.summary().enabled).to.be.false;
    // The switch outlasts a reload of the section
    config.set('visualizer.enabled', true);
    await manager.reload();
    expect(spawned).to.have.length(1);
  });

  it('stops every instance on shutdown without restarting them', async () => {
    await manager.configure();
    await manager.sync();
    await manager.stop();
    await tick();
    expect(kills).to.deep.equal([[-2000, 'SIGTERM']]);
    expect(spawned).to.have.length(1);
    await manager.sync();
    expect(spawned).to.have.length(1);
  });

  describe('colors from the wallpaper', () => {
    let writes, colors;
    // Children with a stdin that records each write, and the time it came at
    const pipedManager = (extra = {}) => makeManager({
      ...extra,
      pipeGap: 15,
      colorsFor: (target, instance, geometry) => colors?.(target, instance, geometry) ?? null,
      spawn: (file, args, options) => {
        const child = new FakeChild(2000 + spawned.length);
        child.stderr = new EventEmitter();
        // With the child (pids repeat from test to test): a restarted instance's old child can still be writing into the next test
        child.stdin = Object.assign(new EventEmitter(), { destroyed: false, write: line => { writes.push([Date.now(), line, child]); } });
        spawned.push({ file, args, options, child });
        return child;
      }
    });

    beforeEach(() => {
      writes = [];
      colors = null;
      // Jumps: the fade has its own test
      config.set('visualizer.palette', { source: 'wallpaper', transition: 0 });
      config.set('visualizer.bars', { colors: ['#000000', '#33aacc'] });
      manager = pipedManager();
    });

    // Colors go out again once a window is found: waits for that, so no write lands in a later count or test
    const settled = async () => {
      for (const item of manager.entries.values()) {
        await item.placed;
        await item.writing;
      }
    };

    afterEach(settled);

    it('opens stdin and sends the configured colors at once, one line at a time', async () => {
      await manager.configure();
      await manager.sync();
      expect(spawned[0].options.stdio[0]).to.equal('pipe');
      await entry().writing;
      expect(writes.slice(0, 2).map(([, line]) => line)).to.deep.equal(['fg = #000000ff\n', 'fg2 = #33aaccff\n']);
      // Apart, so GLava reads each on its own
      expect(writes[1][0] - writes[0][0]).to.be.at.least(10);
      expect(manager.describe('DP-3')[0].colors).to.deep.equal({ fg: '#000000ff', fg2: '#33aaccff' });
      expect(manager.wantsWallpaperColors('DP-3')).to.equal(true);
      expect(manager.wantsWallpaperColors('HDMI-1')).to.equal(false);
    });

    it('sends the colors again once the window is up, since GLava loses what piled up before it began reading', async () => {
      await manager.configure();
      await manager.sync();
      await settled();
      expect(entry().window).to.exist;
      expect(writes.map(([, line]) => line)).to.deep.equal(['fg = #000000ff\n', 'fg2 = #33aaccff\n', 'fg = #000000ff\n', 'fg2 = #33aaccff\n']);
    });

    it('gives a preset\'s colors to a kept instance at once, whatever its palette.transition', async () => {
      // A palette on the look itself, so the colors change with the preset, the instance kept
      config.set('visualizer.palette', { source: 'wallpaper', transition: 5 });
      config.set('visualizer.fade_ms', 0);
      config.set('visualizer.presets', { one: { opacity: 1 }, two: { opacity: 0.5 } });
      manager = pipedManager();
      colors = () => ({ fg: '#000000ff', fg2: '#202020ff' });
      await manager.configure();
      await manager.setPreset('one');
      await settled();
      spawned.length = 0;
      writes.length = 0;
      colors = () => ({ fg: '#ffffffff', fg2: '#a0a0a0ff' });
      await manager.setPreset('two');
      expect(spawned).to.deep.equal([]);
      expect(writes.map(([, line]) => line)).to.deep.equal(['fg = #ffffffff\n', 'fg2 = #a0a0a0ff\n']);
    });

    it('fades a recolor over palette.transition, a step of every value per line gap, and a newer one cuts it short', async () => {
      // 60 ms at 15 ms a line and two values: 2 steps
      config.set('visualizer.palette', { source: 'wallpaper', transition: 0.06 });
      manager = pipedManager();
      colors = () => ({ fg: '#000000ff', fg2: '#202020ff' });
      await manager.configure();
      await manager.sync();
      await settled();
      writes.length = 0;
      colors = () => ({ fg: '#ffffffff', fg2: '#a0a0a000' });
      await manager.recolor('DP-3');
      expect(writes.map(([, line]) => line)).to.deep.equal(['fg = #808080ff\n', 'fg2 = #60606080\n', 'fg = #ffffffff\n', 'fg2 = #a0a0a000\n']);
      // A second change before the first wrote a step: the first stops, the second fades from what shows (the colors
      // before the first), not from where the first was heading
      writes.length = 0;
      colors = () => ({ fg: '#000000ff', fg2: '#000000ff' });
      const first = manager.recolor('DP-3');
      colors = () => ({ fg: '#ff0000ff', fg2: '#ff0000ff' });
      await manager.recolor('DP-3');
      await first;
      expect(writes.map(([, line]) => line)).to.deep.equal(['fg = #ff8080ff\n', 'fg2 = #d0505080\n', 'fg = #ff0000ff\n', 'fg2 = #ff0000ff\n']);
      // One cut short partway: the next fades from the step it reached
      writes.length = 0;
      colors = () => ({ fg: '#000000ff', fg2: '#000000ff' });
      const partway = manager.recolor('DP-3');
      // Once its first step is written, both values
      for (let waited = 0; writes.length < 2 && waited < 1000; waited += 1) await new Promise(resolve => setTimeout(resolve, 1));
      colors = () => ({ fg: '#0000ffff', fg2: '#0000ffff' });
      await manager.recolor('DP-3');
      await partway;
      expect(writes.map(([, line]) => line)).to.deep.equal(['fg = #800000ff\n', 'fg2 = #800000ff\n', 'fg = #400080ff\n', 'fg2 = #400080ff\n', 'fg = #0000ffff\n', 'fg2 = #0000ffff\n']);
    });

    for (const batches of [false, true]) {
      it(`sends commands between the steps of a fade, in order${batches ? ', for a glava that takes lines together' : ''}`, async () => {
        config.set('visualizer.palette', { source: 'wallpaper', transition: 0.5 });
        manager = pipedManager();
        const base = manager.create;
        manager.create = (...args) => Object.assign(base(...args), { batchesLines: batches });
        manager.fadeStep = 15;
        colors = () => ({ fg: '#000000ff', fg2: '#202020ff' });
        await manager.configure();
        await manager.sync();
        await settled();
        writes.length = 0;
        colors = () => ({ fg: '#ffffffff', fg2: '#a0a0a0ff' });
        const fade = manager.recolor('DP-3');
        const [entry] = [...manager.entries.values()].filter(item => item.monitor.name === 'DP-3');
        await Promise.all([manager.sendCommands(entry, ['reload']), manager.sendCommands(entry, ['framerate 20'])]);
        const lines = () => writes.map(([, line]) => line).join('').trim().split('\n');
        expect(lines().slice(-2)).to.deep.equal(['reload', 'framerate 20']);
        expect(lines().length).to.be.below(10);
        await fade;
        expect(lines().at(-1)).to.equal('fg2 = #a0a0a0ff');
        // With the fade over, commands go through the queue again
        await manager.sendCommands(entry, ['reload']);
        expect(lines().at(-1)).to.equal('reload');
      });
    }

    it('writes no colors and runs no cycle for an instance whose palette GLava draws, only its background', async () => {
      config.set('visualizer.palette', { source: 'cycle' });
      config.set('visualizer.background', '#102030');
      manager = pipedManager();
      const base = manager.create;
      manager.create = (...args) => Object.assign(base(...args), { drawsPalette: true, pipesBackground: true });
      await manager.configure();
      await manager.sync();
      await settled();
      const mine = writes.filter(([, , child]) => child === entry().child).map(([, line]) => line);
      expect(mine.some(line => /^fg2? = /.test(line))).to.be.false;
      expect(mine.some(line => line.startsWith('background = '))).to.be.true;
      expect(manager.cycleTimer ?? null).to.equal(null);
    });

    describe('palette.tint and palette.song_pulse', () => {
      let clock;
      // A local time of day
      const at = (hours, minutes = 0, secondsIn = 0) => { clock = new Date(2026, 11, 5, hours, minutes, secondsIn).getTime(); };
      // This test's own child: an earlier test's can still be writing
      const lines = () => writes.filter(([, , child]) => child === entry().child).map(([, line]) => line);

      it('mixes the tint of the hours over the colors, keeping their alpha, and pipes configured colors for it', async () => {
        config.set('visualizer.palette', { source: 'config', transition: 0, tint: [{ time: '19:00-22:00', tint: 'warm' }, { time: '22:00-06:00', tint: '#0000ff', amount: 0.5 }] });
        at(20, 30);
        manager = pipedManager({ now: () => clock });
        await manager.configure();
        await manager.sync();
        await settled();
        expect(lines().slice(0, 2)).to.deep.equal(['fg = #40230fff\n', 'fg2 = #66a3a8ff\n']);
        at(23);
        expect(manager.pipedColors(entry())).to.deep.equal({ fg: '#000080ff', fg2: '#1a55e6ff' });
        at(12);
        expect(manager.pipedColors(entry())).to.deep.equal({ fg: '#000000ff', fg2: '#33aaccff' });
      });

      it('recolors at the next edge of a tint\'s hours, fading over 30 s, and sets the timer again', async () => {
        config.set('visualizer.palette', { source: 'config', transition: 0, tint: [{ time: '19:00-22:00', tint: 'warm' }] });
        at(18, 59, 30);
        manager = pipedManager({ now: () => clock });
        const timers = [];
        const realSetTimeout = globalThis.setTimeout;
        globalThis.setTimeout = (fn, ms, ...rest) => {
          if (ms > 20000) timers.push({ fn, ms });
          return realSetTimeout(fn, Math.min(ms, 2147483647), ...rest);
        };
        try {
          await manager.configure();
          await manager.sync();
          await settled();
        } finally {
          globalThis.setTimeout = realSetTimeout;
        }
        // 30 s to 19:00, and a margin
        expect(timers.at(-1).ms).to.equal(30500);
        const fades = [];
        manager.recolor = async (name, fade) => { fades.push([name, fade]); };
        at(19, 0, 1);
        timers.at(-1).fn();
        await new Promise(resolve => setImmediate(resolve));
        expect(fades).to.deep.equal([...manager.monitors.keys()].map(name => [name, { seconds: 30 }]));
        // The next edge, 22:00
        expect(manager.tintTimer).to.not.equal(null);
        clearTimeout(manager.tintTimer);
        await manager.stop();
        expect(manager.tintTimer).to.equal(null);
      });

      it('brightens a new song\'s colors by song_pulse and fades back, for the daemon to follow songs', async () => {
        const songs = [];
        config.set('visualizer.palette', { source: 'config', transition: 0, song_pulse: 0.5 });
        manager = pipedManager({ pulseSeconds: 0.06, onSongs: wanted => songs.push(wanted) });
        await manager.configure();
        await manager.sync();
        await settled();
        expect(songs).to.deep.equal([true]);
        expect(manager.wantsSongs).to.equal(true);
        writes.length = 0;
        await manager.pulse();
        // Two steps from half way to white back to the colors
        expect(lines()).to.deep.equal(['fg = #404040ff\n', 'fg2 = #66c0d9ff\n', 'fg = #000000ff\n', 'fg2 = #33aaccff\n']);
        expect(logs.some(([, message]) => message === 'Visualizer song pulse')).to.equal(true);
      });

      it('does not pulse colors that cycle, nor follow songs without song_pulse', async () => {
        const songs = [];
        config.set('visualizer.palette', { source: 'cycle', transition: 0, song_pulse: 0.5 });
        manager = pipedManager({ onSongs: wanted => songs.push(wanted) });
        await manager.configure();
        await manager.sync();
        await settled();
        expect(manager.wantsSongs).to.equal(false);
        expect(songs).to.deep.equal([]);
        manager.stopCycle();
      });
    });

    describe('with the colors bound always (glava 1.35)', () => {
      const own = () => writes.filter(([, , child]) => child === entry().child).map(([, line]) => line);
      const bound = () => {
        const built = pipedManager();
        const base = built.create;
        // fg2 bound for the modules that read it, as GlavaVisualizer.pipedColorNames gives
        built.create = (...args) => ({ ...base(...args), batchesLines: true, bindsColors: true, pipesBackground: true,
          pipedColorNames: instance => (['circle', 'wave', 'vu'].includes(instance.module) ? ['fg'] : ['fg', 'fg2']) });
        return built;
      };

      it('sends the module\'s own colors with none configured, then a first color and a background live, restarting nothing', async () => {
        config.set('visualizer.palette', { source: 'config', transition: 0 });
        config.set('visualizer.bars', {});
        config.set('visualizer.module', 'wave');
        manager = bound();
        await manager.configure();
        await manager.sync();
        await settled();
        expect(spawned[0].options.stdio[0]).to.equal('pipe');
        // wave's one color, no fg2 (wave reads none, so it is not bound), and no background as clear
        expect(own()[0]).to.equal('fg = #b33373ff\nbackground = #00000000\n');
        config.set('visualizer.wave', { color: '#112233' });
        config.set('visualizer.background', '#10203040');
        await manager.refresh();
        await settled();
        expect(spawned).to.have.length(1);
        expect(own().at(-1)).to.equal('fg = #112233ff\nbackground = #10203040\n');
      });

      it('goes from two colors to one without a restart, fg2 following fg', async () => {
        config.set('visualizer.palette', { source: 'config', transition: 0 });
        manager = bound();
        await manager.configure();
        await manager.sync();
        await settled();
        expect(own()[0]).to.equal('fg = #000000ff\nfg2 = #33aaccff\nbackground = #00000000\n');
        config.set('visualizer.bars', { colors: ['#ff0000'] });
        await manager.refresh();
        await settled();
        expect(spawned).to.have.length(1);
        expect(own().at(-1)).to.equal('fg = #ff0000ff\nfg2 = #ff0000ff\nbackground = #00000000\n');
      });
    });

    describe('with a background (glava 1.17.1)', () => {
      let veil;
      const own = () => writes.filter(([, , child]) => child === entry().child).map(([, line]) => line);
      const withBackground = (pipes = true) => {
        const built = makeManager({
          pipeGap: 15, veilFor: () => veil,
          colorsFor: (target, instance, geometry) => colors?.(target, instance, geometry) ?? null,
          spawn: (file, args, options) => {
            const child = new FakeChild(2000 + spawned.length);
            child.stderr = new EventEmitter();
            child.stdin = Object.assign(new EventEmitter(), { destroyed: false, write: line => { writes.push([Date.now(), line, child]); } });
            spawned.push({ file, args, options, child });
            return child;
          }
        });
        const base = built.create;
        built.create = (...args) => {
          const adapter = { ...base(...args), batchesLines: true };
          return Object.defineProperty(adapter, 'pipesBackground', { get: () => pipes && adapter.instance.background !== 'transparent' });
        };
        return built;
      };
      beforeEach(() => { veil = null; });

      it('sends an auto background with the colors, the default veil until the wallpaper is sampled, then its own', async () => {
        config.set('visualizer.background', 'auto@0.5');
        manager = withBackground();
        await manager.configure();
        await manager.sync();
        await settled();
        // #0a0f1a99 at half strength
        expect(own()[0]).to.equal('fg = #000000ff\nfg2 = #33aaccff\nbackground = #0a0f1a4d\n');
        expect(manager.wantsWallpaperColors('DP-3')).to.equal(true);
        veil = '#30201080';
        await manager.recolor('DP-3');
        await settled();
        expect(own().at(-1)).to.equal('fg = #000000ff\nfg2 = #33aaccff\nbackground = #30201040\n');
        expect(manager.describe('DP-3')[0].colors).to.deep.include({ background: '#30201040' });
      });

      it('sends a fixed background alone with a fixed palette, and changes it without a restart', async () => {
        config.set('visualizer.palette', { source: 'config', transition: 0 });
        config.set('visualizer.bars', {});
        config.set('visualizer.defines', { COLOR: '#ffffff' });
        config.set('visualizer.background', '#102030');
        manager = withBackground();
        await manager.configure();
        await manager.sync();
        await settled();
        expect(own()).to.deep.equal(['background = #102030ff\n']);
        expect(manager.wantsWallpaperColors('DP-3')).to.equal(false);
        config.set('visualizer.background', '#40506080');
        await manager.refresh();
        await settled();
        expect(spawned).to.have.length(1);
        expect(own().at(-1)).to.equal('background = #40506080\n');
      });

      it('sends none to a glava that does not show it', async () => {
        config.set('visualizer.background', '#102030');
        manager = withBackground(false);
        await manager.configure();
        await manager.sync();
        await settled();
        expect(own().join('')).to.not.include('background');
      });
    });

    describe('with a glava that takes lines written together (1.12.1)', () => {
      // Only this test's instance: an earlier test's old child may still be finishing a paced write
      const own = () => writes.filter(([, , child]) => child === entry().child);
      const batching = () => {
        const built = pipedManager();
        const base = built.create;
        built.create = (...args) => ({ ...base(...args), batchesLines: true });
        return built;
      };

      it('sends every color in one write, and not again once the window is up', async () => {
        manager = batching();
        await manager.configure();
        await manager.sync();
        await settled();
        expect(entry().window).to.exist;
        expect(own().map(([, line]) => line)).to.deep.equal(['fg = #000000ff\nfg2 = #33aaccff\n']);
      });

      it('fades with every value of a step in one write, a step each fade step', async () => {
        // 80 ms at 40 ms a step: 2 steps
        config.set('visualizer.palette', { source: 'wallpaper', transition: 0.08 });
        manager = batching();
        colors = () => ({ fg: '#000000ff', fg2: '#202020ff' });
        await manager.configure();
        await manager.sync();
        await settled();
        writes.length = 0;
        colors = () => ({ fg: '#ffffffff', fg2: '#a0a0a000' });
        await manager.recolor('DP-3');
        const steps = own();
        expect(steps.map(([, line]) => line)).to.deep.equal(['fg = #808080ff\nfg2 = #60606080\n', 'fg = #ffffffff\nfg2 = #a0a0a000\n']);
        expect(steps[1][0] - steps[0][0]).to.be.at.least(30);
      });

      it('waits for a full pipe to drain, then sends only the newest colors, without a fade', async () => {
        config.set('visualizer.palette', { source: 'wallpaper', transition: 0.08 });
        manager = batching();
        await manager.configure();
        await manager.sync();
        await settled();
        // GLava stops reading (hidden, before 1.16.5): the next write fills the pipe
        const { stdin } = entry().child;
        const record = stdin.write;
        let full = true;
        stdin.write = line => { record(line); return !full; };
        writes.length = 0;
        const send = fg => manager.fadeColors(entry(), { fg, fg2: '#33aaccff' });
        send('#101010ff');
        await new Promise(resolve => setImmediate(resolve));
        expect(entry().blocked).to.exist;
        for (const fg of ['#202020ff', '#303030ff', '#404040ff']) send(fg);
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(own()).to.have.length(1);
        full = false;
        stdin.emit('drain');
        await new Promise(resolve => setTimeout(resolve, 20));
        await entry().writing;
        expect(own().map(([, line]) => line.split('\n')[0])).to.deep.equal(['fg = #080808ff', 'fg = #404040ff']);
        expect(entry().blocked).to.equal(null);
      });

      it('lets callers go on while the pipe is full, so the daemon\'s queue never waits for a hidden GLava', async () => {
        manager = batching();
        await manager.configure();
        await manager.sync();
        await settled();
        const { stdin } = entry().child;
        const record = stdin.write;
        let full = true;
        stdin.write = line => { record(line); return !full; };
        writes.length = 0;
        // The write that fills the pipe, then sends and a fade while it stays full: each resolves at once
        const quick = promise => Promise.race([promise.then(() => true), new Promise(resolve => setTimeout(resolve, 200, false))]);
        expect(await quick(manager.sendColors(entry(), { fg: '#101010ff', fg2: '#33aaccff' }))).to.equal(true);
        expect(entry().blocked).to.exist;
        expect(await quick(manager.sendColors(entry(), { fg: '#202020ff', fg2: '#33aaccff' }))).to.equal(true);
        expect(await quick(manager.fadeColors(entry(), { fg: '#303030ff', fg2: '#33aaccff' }, { seconds: 1 }))).to.equal(true);
        expect(await quick(manager.recolor('DP-3'))).to.equal(true);
        // Drained: the newest colors go out
        full = false;
        stdin.emit('drain');
        await new Promise(resolve => setTimeout(resolve, 20));
        await entry().writing;
        expect(own().at(-1)[1]).to.match(/^fg = /);
        expect(entry().blocked).to.equal(null);
        expect(entry().waiters.size).to.equal(0);
      });

      it('stops waiting when GLava exits with the pipe full', async () => {
        manager = batching();
        await manager.configure();
        await manager.sync();
        await settled();
        const { stdin } = entry().child;
        stdin.write = () => false;
        const writing = manager.sendColors(entry(), { fg: '#101010ff', fg2: '#33aaccff' });
        await new Promise(resolve => setImmediate(resolve));
        stdin.emit('close');
        await writing;
        expect(entry().blocked).to.equal(null);
      });
    });

    it('starts with the wallpaper\'s colors when known, and recolors only what changed', async () => {
      const asked = [];
      colors = (target, instance, geometry) => { asked.push([target.name, instance.name, geometry.height]); return { fg: '#111111ff', fg2: '#222222ff' }; };
      await manager.configure();
      await manager.sync();
      await settled();
      expect(asked).to.deep.equal([['DP-3', 'main', 360]]);
      expect(writes.slice(0, 2).map(([, line]) => line)).to.deep.equal(['fg = #111111ff\n', 'fg2 = #222222ff\n']);
      writes.length = 0;

      await manager.recolor('DP-3');
      expect(writes).to.have.length(0);
      colors = () => ({ fg: '#333333ff', fg2: '#444444ff' });
      await manager.recolor('DP-3');
      expect(writes.map(([, line]) => line)).to.deep.equal(['fg = #333333ff\n', 'fg2 = #444444ff\n']);
      expect(logs.some(log => log[1] === 'Visualizer colors')).to.equal(true);

      // Unknown again (wallpaper off): back to the configured colors
      colors = null;
      await manager.recolor('DP-3');
      expect(writes.slice(2).map(([, line]) => line)).to.deep.equal(['fg = #000000ff\n', 'fg2 = #33aaccff\n']);
    });

    it('drops colors superseded before they are written, and sends them again after a restart', async () => {
      await manager.configure();
      await manager.sync();
      colors = () => ({ fg: '#555555ff', fg2: '#666666ff' });
      await manager.recolor('DP-3');
      // The configured fg went out, then the newer colors replaced the rest of that write
      expect(writes.slice(0, 3).map(([, line]) => line)).to.deep.equal(['fg = #000000ff\n', 'fg = #555555ff\n', 'fg2 = #666666ff\n']);
      await settled();
      writes.length = 0;

      spawned[0].child.exit(1);
      await pause(30);
      await entry().writing;
      expect(spawned).to.have.length(2);
      expect(writes.slice(0, 2).map(([, line]) => line)).to.deep.equal(['fg = #555555ff\n', 'fg2 = #666666ff\n']);
    });

    it('turns the hue of the configured colors by the clock with palette.source: cycle, and stops turning with the instances', async () => {
      config.set('visualizer.palette', { source: 'cycle', cycle: '100s' });
      manager = makeManager({
        pipeGap: 0, cycleStep: 60_000, colorsFor: () => ({ fg: '#ffffffff' }),
        spawn: (file, args, options) => {
          const child = new FakeChild(2000 + spawned.length);
          child.stderr = new EventEmitter();
          child.stdin = Object.assign(new EventEmitter(), { destroyed: false, write: line => { writes.push([Date.now(), line]); } });
          spawned.push({ file, args, options, child });
          return child;
        }
      });
      // The turn counts from the first cycling instance's start, not the clock
      time = 1_234_567;
      await manager.configure();
      await manager.sync();
      await settled();
      // The configured colors at the start of a turn; the wallpaper's are not asked for
      expect(writes.slice(0, 2).map(([, line]) => line)).to.deep.equal(['fg = #000000ff\n', 'fg2 = #33aaccff\n']);
      expect(manager.cycleTimer).to.not.equal(null);
      writes.length = 0;

      // Half a turn later the blue is orange, black stays black
      time = 1_234_567 + 50_000;
      await manager.cycleColors();
      expect(writes.map(([, line]) => line)).to.deep.equal(['fg = #000000ff\n', 'fg2 = #cc5533ff\n']);
      expect(manager.describe('DP-3')[0].colors).to.deep.equal({ fg: '#000000ff', fg2: '#cc5533ff' });
      // recolor (a new wallpaper) leaves a cycling instance to its steps
      writes.length = 0;
      await manager.recolor('DP-3');
      expect(writes).to.have.length(0);

      await manager.stop();
      expect(manager.cycleTimer).to.equal(null);
      expect(manager.cycleStart).to.equal(null);
    });

    it('sends set colors at the start and takes a new one with no restart, sampling nothing with palette.source: config', async () => {
      config.set('visualizer.palette', { source: 'config' });
      await manager.configure();
      await manager.sync();
      expect(spawned[0].options.stdio[0]).to.equal('pipe');
      expect(manager.describe('DP-3')[0]).to.not.have.property('colors');
      expect(manager.wantsWallpaperColors('DP-3')).to.equal(false);
      await manager.entries.values().next().value.writing;
      const started = writes.length;
      expect(started).to.be.greaterThan(0);

      await manager.setLive({ instance: 'main', changes: { bars: { colors: ['#112233', '#445566'] } } });
      await manager.entries.values().next().value.writing;
      expect(spawned).to.have.length(1);
      expect(writes.slice(started).join('')).to.include('fg = #112233ff').and.include('fg2 = #445566ff');
    });

    it('restarts when the number of piped colors changes, since GLava reads them at its start', async () => {
      config.set('visualizer.palette', { source: 'config' });
      await manager.configure();
      await manager.sync();
      await manager.setLive({ instance: 'main', changes: { bars: { colors: '#112233' } } });
      expect(spawned).to.have.length(2);
    });

    it('leaves stdin closed for a module with no colors set', async () => {
      config.set('visualizer.palette', { source: 'config' });
      config.set('visualizer.module', 'radial');
      await manager.configure();
      await manager.sync();
      expect(spawned[0].options.stdio[0]).to.equal('ignore');
      await manager.recolor('DP-3');
      expect(writes).to.deep.equal([]);
    });
  });

  describe('menu changes', () => {
    it('merges each instance\'s changes, restarts with the ones GLava reads at start, and drops them on reset', async () => {
      await manager.configure();
      await manager.sync();
      await entry().placed;
      await manager.setLive({ instance: 'main', changes: { opacity: 0.5 } });
      await manager.setLive({ instance: 'main', changes: { bars: { amplify: 120 } } });
      expect(manager.summary().live).to.deep.equal({ main: { opacity: 0.5, bars: { amplify: 120 } } });
      expect(manager.settings.instances[0]).to.include({ opacity: 0.5 });
      expect(manager.settings.instances[0].defines.AMPLIFY).to.equal(120);
      // Opacity applied to the running window; amplify restarted it
      expect(spawned).to.have.length(2);
      expect(xcalls).to.deep.include(['opacity', 0x3400002, 0.5]);

      await manager.setLive(null);
      expect(manager.summary().live).to.deep.equal({});
      expect(manager.settings.instances[0]).to.include({ opacity: 0.8 });
      expect(spawned).to.have.length(3);
    });

    it('sets opacity on the running window without a restart', async () => {
      await manager.configure();
      await manager.sync();
      await entry().placed;
      xcalls.length = 0;
      await manager.setLive({ instance: 'main', changes: { opacity: 0.3 } });
      expect(spawned).to.have.length(1);
      expect(kills).to.deep.equal([]);
      expect(xcalls).to.deep.equal([['opacity', 0x3400002, 0.3]]);
      expect(entry().instance.opacity).to.equal(0.3);
      // A restart after a crash keeps the new opacity
      expect(entry().adapter.instance.opacity).to.equal(0.3);
    });

    it('picks wallpaper colors again without a restart, and restarts when the color source changes', async () => {
      const picks = [];
      manager = makeManager({ colorsFor: (target, instance) => { picks.push(instance.palette.pick); return { fg: '#112233ff', fg2: '#445566ff' }; }, pipeGap: 0 });
      config.set('visualizer.palette', { source: 'wallpaper', pick: 'vivid' });
      await manager.configure();
      await manager.sync();
      spawned[0].child.stdin = { write: () => {}, on: () => {}, destroyed: false };
      await manager.setLive({ instance: 'main', changes: { palette: { pick: 'complement' } } });
      expect(spawned).to.have.length(1);
      expect(picks.at(-1)).to.equal('complement');

      await manager.setLive({ instance: 'main', changes: { palette: { source: 'config' } } });
      expect(spawned).to.have.length(2);
    });

    it('takes a saved config change live when it can, else reloads', async () => {
      await manager.configure();
      await manager.sync();
      await entry().placed;
      const generation = manager.summary().generation;
      config.set('visualizer.opacity', 0.6);
      await manager.refresh();
      expect(spawned).to.have.length(1);
      expect(manager.summary().generation).to.equal(generation + 1);
      expect(xcalls).to.deep.include(['opacity', 0x3400002, 0.6]);

      config.set('visualizer.module', 'radial');
      await manager.refresh();
      expect(spawned).to.have.length(2);

      config.set('visualizer.module', 'spiral');
      await manager.refresh();
      expect(manager.summary().error).to.include('visualizer.module must be');
    });

    it('drops a preset in force that a saved config renamed, falling back to visualizer.preset rather than going off', async () => {
      config.set('visualizer.presets', { mine: { module: 'radial' } });
      await manager.configure();
      await manager.sync();
      await manager.setPreset('mine');
      await manager.setMonitorPreset('DP-1', 'mine');
      expect(manager.summary().preset).to.equal('mine');
      config.set('visualizer.presets', { renamed: { module: 'radial' } });
      await manager.refresh();
      expect(manager.summary()).to.include({ error: null, enabled: true });
      expect(manager.summary().preset).to.equal(null);
      expect(manager.summary().monitorPresets).to.deep.equal({});
    });

    it('refuses a change that does not check out, leaving the visualizer as it was', async () => {
      await manager.configure();
      await manager.sync();
      const error = await manager.setLive({ instance: 'main', changes: { module: 'spiral' } }).catch(caught => caught);
      expect(error.message).to.include('visualizer.module must be');
      expect(manager.summary()).to.include({ error: null });
      expect(manager.summary().live).to.deep.equal({});
      expect(spawned).to.have.length(1);
    });

    it('keeps the changes over a preset switched later, and records without reloading when asked', async () => {
      await manager.configure();
      await manager.setLive({ instance: 'main', changes: { opacity: 0.3 } }, { reload: false });
      expect(manager.settings.instances[0]).to.include({ opacity: 0.8 });
      await manager.setPreset('subtle');
      expect(manager.settings.instances[0]).to.include({ opacity: 0.3 });
    });
  });

  describe('a glava that reloads in its window (1.26.0)', () => {
    let writes, answer, asked;
    beforeEach(() => {
      writes = []; answer = undefined; asked = [];
      // Colors jump, so a test need not wait for a fade
      config.set('visualizer.palette', { transition: 0 });
      manager = makeManager({
        pipeGap: 0,
        spawn: (file, args, options) => {
          const child = new FakeChild(2000 + spawned.length);
          child.stderr = new EventEmitter();
          child.stdin = Object.assign(new EventEmitter(), { destroyed: false, write: text => { writes.push(text); } });
          spawned.push({ file, args, options, child });
          return child;
        }
      });
      const base = manager.create;
      manager.create = (...args) => ({
        ...base(...args), softReloads: true, placeRequests: (monitor, g) => [`setgeometry ${g.x} ${g.y} ${g.width} ${g.height}`],
        // The lines the adapter would send: a fixed answer, else the module and amplify it changes to
        async reloadLines(next) {
          asked.push([this.instance.module, next.module]);
          if (answer !== undefined) return answer;
          return next.module === this.instance.module ? ['#define AMPLIFY PX(120)', '#reload'] : [`#request mod ${next.module}`, '#reload'];
        }
      });
    });

    const started = async () => {
      await manager.configure();
      await manager.sync();
      await entry().placed;
    };

    // A GLava taking frame rates live (1.39) or not, as GlavaVisualizer gives them
    const rates = live => {
      const base = manager.create;
      manager.create = (...args) => ({
        ...base(...args), liveFramerate: live,
        framerate() { return glavaFramerate(this.settings.glava, this.lowered); },
        framerateLine() { return `#request setframerate ${this.framerate()}`; }
      });
    };
    const rateLines = () => writes.filter(text => text.startsWith('#request setframerate'));

    it('drops a GLava 1.39 to glava.load_framerate under load and back, and takes a new frame rate live', async () => {
      rates(true);
      await started();
      expect(rateLines()).to.deep.equal([]);
      await manager.setLightened(true);
      await entry().writing;
      expect(rateLines()).to.deep.equal(['#request setframerate 20\n']);
      // Still lightened: nothing new to send
      await manager.setLightened(true);
      await manager.setLightened(false);
      await entry().writing;
      expect(rateLines().at(-1)).to.equal('#request setframerate 0\n');
      config.set('visualizer.glava', { framerate: 30, load_framerate: 0 });
      await manager.refresh();
      await entry().writing;
      expect(rateLines()).to.deep.equal(['#request setframerate 20\n', '#request setframerate 0\n', '#request setframerate 30\n']);
      expect(spawned).to.have.length(1);
      // load_framerate 0: no drop under load
      await manager.setLightened(true);
      await entry().writing;
      expect(rateLines()).to.have.length(3);
    });

    it('sends a running GLava 1.39 a new only_while_playing or silence_grace, showing an idle one again when turned off', async () => {
      const base = manager.create;
      manager.create = (...args) => ({
        ...base(...args),
        idleLines() { return this.settings.onlyWhilePlaying ? [`#request setidle ${this.settings.silenceGrace}`, '#request setidlehide true'] : ['#request setidle 3', '#request setidlehide false']; }
      });
      await started();
      const idleWrites = () => writes.filter(text => text.startsWith('#request setidle'));
      config.set('visualizer.only_while_playing', true);
      config.set('visualizer.silence_grace', 6);
      await manager.refresh();
      await entry().writing;
      expect(idleWrites()).to.deep.equal(['#request setidle 6\n#request setidlehide true\n']);
      expect(spawned).to.have.length(1);
      entry().idle = true;
      config.set('visualizer.only_while_playing', false);
      await manager.refresh();
      await entry().writing;
      expect(idleWrites().at(-1)).to.equal('#request setidle 3\n#request setidlehide false\n');
      expect(entry().idle).to.equal(false);
      // Nothing for a change elsewhere
      config.set('visualizer.bars', { amplify: 120 });
      await manager.refresh();
      expect(idleWrites()).to.have.length(2);
    });

    it('leaves an older GLava\'s frame rate under load, and restarts it for a new glava.framerate', async () => {
      rates(false);
      await started();
      await manager.setLightened(true);
      expect(rateLines()).to.deep.equal([]);
      config.set('visualizer.glava', { framerate: 30 });
      await manager.refresh();
      expect(spawned).to.have.length(2);
      // It starts again at the rate for the load now: lowered, the lower of 30 and 20
      await entry().placed;
      expect(entry().framerate).to.equal(20);
    });

    it('opens stdin for it, though it pipes nothing', async () => {
      config.set('visualizer.module', 'radial');
      await started();
      expect(spawned[0].options.stdio[0]).to.equal('pipe');
    });

    it('changes settings and the module over the pipe, with no restart, and runs on with them', async () => {
      await started();
      await manager.setLive({ instance: 'main', changes: { bars: { amplify: 120 } } });
      await entry().writing;
      expect(spawned).to.have.length(1);
      expect(kills).to.deep.equal([]);
      expect(writes.at(-1)).to.equal('#define AMPLIFY PX(120)\n#reload\n');
      expect(asked.at(-1)).to.deep.equal(['bars', 'bars']);

      // Two colors piped, as the bars here pipe two: different colors to pipe would mean a restart
      config.set('visualizer.module', 'radial');
      config.set('visualizer.radial', { colors: ['#112233', '#445566'] });
      await manager.refresh();
      await entry().writing;
      expect(spawned).to.have.length(1);
      // The module first, then its colors
      const reload = writes.indexOf('#request mod radial\n#reload\n');
      expect(reload).to.be.at.least(0);
      expect(writes.indexOf('fg = #112233ff\n')).to.be.above(reload);
      // The adapter runs with what was sent, for the next change and a restart
      expect(entry().adapter.instance.module).to.equal('radial');
      expect(manager.describe('DP-3')[0].module).to.equal('radial');
    });

    it('sends a change of requests or channel on the pipe rather than restarting', async () => {
      await started();
      answer = ['#request setautogain 0.6', '#request setchannel left'];
      config.set('visualizer.requests', ['setautogain 0.6']);
      config.set('visualizer.channel', 'left');
      await manager.refresh();
      await entry().writing;
      expect(spawned).to.have.length(1);
      expect(writes.at(-1)).to.equal('#request setautogain 0.6\n#request setchannel left\n');
    });

    it('restarts when the adapter cannot send a change', async () => {
      await started();
      answer = null;
      await manager.setLive({ instance: 'main', changes: { bars: { amplify: 120 } } });
      expect(spawned).to.have.length(2);
    });

    it('moves and resizes the window with setgeometry rather than a restart', async () => {
      await started();
      answer = [];
      config.set('visualizer.placement', { anchor: 'bottom', height: '50%' });
      await manager.refresh();
      await entry().writing;
      expect(spawned).to.have.length(1);
      expect(writes).to.include('#request setgeometry 0 720 2560 720\n');
      expect(formatGeometryOf(entry())).to.equal('2560x720+0+720');
      expect(manager.describe('DP-3')[0].geometry).to.equal('2560x720+0+720');
    });

    it('restarts one that exited, rather than writing to it', async () => {
      await started();
      answer = [];
      spawned[0].child.exitCode = 1;
      config.set('visualizer.placement', { anchor: 'bottom', height: '50%' });
      await manager.refresh();
      expect(writes.some(text => text.includes('setgeometry'))).to.be.false;
    });

    it('starts an instance given up on again once a change would reload it', async () => {
      await started();
      entry().adapter.exitIsConfigError = code => code === 2;
      spawned[0].child.exit(2, null);
      await tick(); await tick();
      expect(entry().failed).to.be.true;
      await manager.setLive({ instance: 'main', changes: { bars: { amplify: 120 } } });
      expect(spawned).to.have.length(2);
      expect(entry().failed).to.not.be.ok;
    });

    it('restarts one that stopped reading rather than moving it, and sync never waits on the pipe', async () => {
      await started();
      answer = [];
      // Writes that never drain: a glava that is alive but not reading
      spawned[0].child.stdin.write = text => { writes.push(text); return false; };
      void manager.sendCommands(entry(), ['#request setidle 3']);
      // The earlier color writes go first; the commands then fill the pipe
      for (let i = 0; i < 100 && !entry().blocked; i++) await pause(5);
      expect(entry().blocked).to.be.ok;
      const done = await Promise.race([
        (async () => { config.set('visualizer.placement', { anchor: 'bottom', height: '50%' }); await manager.refresh(); return 'done'; })(),
        pause(500).then(() => 'hung')
      ]);
      expect(done).to.equal('done');
      expect(spawned).to.have.length(2);
    });

    it('takes the changed monitor for a moved window, so its colors are sampled there', async () => {
      await started();
      answer = [];
      monitors.set('DP-3', { ...monitor('DP-3'), width: 1920, height: 1080 });
      await manager.sync();
      await entry().writing;
      expect(spawned).to.have.length(1);
      expect(entry().monitor.width).to.equal(1920);
      expect(writes.some(text => text.startsWith('#request setgeometry'))).to.be.true;
    });

    it('reads glava\'s reload events on a pipe of their own, and reports a failed reload without a restart', async () => {
      let failed = 0, confirmed = 0;
      const base = manager.create;
      manager.create = (...args) => ({
        ...base(...args), followsReloads: true, followsStatus: true,
        reloadConfirmed() { confirmed++; },
        reloadFailed() { failed++; return { module: 'bars' }; }
      });
      const status = new EventEmitter();
      const spawn = manager.spawn;
      manager.spawn = (...args) => { const child = spawn(...args); child.stdio = [null, null, null, status]; return child; };
      await started();
      expect(spawned[0].options.stdio).to.have.length(4);
      const errors = [];
      manager.logger = { ...manager.logger, error: (message, context) => errors.push([message, context]) };
      status.emit('data', '{"event":"reload"}\n{"event":"error","kind":"shader","message":"syntax error, unexpected IDENTIFIER"}\n{"event":"rel');
      status.emit('data', 'oad_failed"}\n');
      expect(confirmed).to.equal(1);
      expect(failed).to.equal(1);
      expect(errors).to.have.length(1);
      expect(errors[0][1].errors).to.deep.equal(['syntax error, unexpected IDENTIFIER']);
      expect(entry().reloadFailed.module).to.equal('bars');
      expect(spawned).to.have.length(1);
    });

    it('restarts for a change in what is piped, as before', async () => {
      await started();
      config.set('visualizer.module', 'radial');
      await manager.refresh();
      expect(spawned).to.have.length(2);
      expect(asked).to.deep.equal([]);
    });
  });

  it('checks for a compositor on every placement, logging only when it goes or comes back', async () => {
    compositor = false;
    await manager.configure();
    await manager.sync();
    await entry().placed;
    expect(manager.summary().compositor).to.equal(false);
    await manager.restack('DP-3');
    const warnings = () => logs.filter(log => log[0] === 'warn' && log[1].startsWith('No compositor'));
    expect(warnings()).to.have.length(1);
    compositor = true;
    await manager.restack('DP-3');
    expect(manager.summary().compositor).to.equal(true);
    expect(logs.some(log => log[1] === 'A compositor runs again')).to.equal(true);
  });
  describe('overlays', () => {
    const full = { x: 0, y: 0, width: 2560, height: 1440 };
    const stacked = () => xcalls.filter(call => call[0] === 'stackAbove').map(call => call.slice(1));

    it('stacks overlays marked below under the instances and those marked above over them, on their own monitor only', async () => {
      monitors.set('HDMI-1', monitor('HDMI-1', 2560));
      config.set('visualizer.monitors', ['DP-3']);
      overlayWindows = [
        { window: 0x5000001, name: 'lyrics', position: 'above', geometry: full },
        { window: 0x5000002, name: 'clock', position: 'below', geometry: { x: 100, y: 100, width: 400, height: 200 } },
        // Its center is on HDMI-1
        { window: 0x5000003, name: 'other', position: 'above', geometry: { ...full, x: 2560 } }
      ];
      await manager.configure();
      await manager.sync();
      expect(await entry().placed).to.be.true;
      expect(stacked()).to.deep.equal([[0x5000002, 0x1200001], [0x3400002, 0x5000002], [0x5000001, 0x3400002]]);
      expect(manager.overlaysOn('DP-3').map(overlay => overlay.window)).to.deep.equal([0x5000002, 0x5000001]);
      expect(overlayChanges).to.deep.equal(['DP-3']);
      expect(manager.wantsWallpaperColors('DP-3')).to.be.true;
      expect(logs.find(log => log[1] === 'Overlays found')[2].overlays).to.deep.equal([
        { window: 0x5000002, name: 'clock', position: 'below' }, { window: 0x5000001, name: 'lyrics', position: 'above' }
      ]);

      // Moved from above to below: the next placement swaps it under the instance
      overlayWindows = [{ ...overlayWindows[0], position: 'below' }];
      xcalls = [];
      expect(await manager.restack('DP-3')).to.be.true;
      expect(stacked()).to.deep.equal([[0x5000001, 0x1200001], [0x3400002, 0x5000001]]);
      expect(overlayChanges).to.deep.equal(['DP-3', 'DP-3']);
    });

    it('without instances, looks for overlays only when asked or when it found some at the last look', async () => {
      config.set('visualizer.enabled', false);
      await manager.configure();
      await manager.sync();
      overlayWindows = [{ window: 0x5000001, name: 'lyrics', position: 'above', geometry: full }];
      expect(await manager.restack('DP-3')).to.be.false;
      await manager.restackAll();
      expect(connections).to.equal(0);

      await manager.restackAll({ scan: true });
      expect(connections).to.equal(1);
      expect(stacked()).to.deep.equal([[0x5000001, 0x1200001]]);
      expect(manager.wantsWallpaperColors('DP-3')).to.be.true;

      // Known overlays keep the monitor looked at, until a look finds them gone
      overlayWindows = [];
      expect(await manager.restack('DP-3')).to.be.false;
      expect(connections).to.equal(2);
      expect(logs.some(log => log[1] === 'Overlays gone')).to.be.true;
      expect(await manager.restack('DP-3')).to.be.false;
      expect(connections).to.equal(2);
      expect(manager.wantsWallpaperColors('DP-3')).to.be.false;
    });

    describe('with the X watcher', () => {
      let watcher;
      const watched = () => manager.windows.options.watched;
      const watching = (overrides = {}) => makeManager({
        windowWatcher: options => (watcher = { options, connected: true, started: 0, stopped: false, async start() { this.started++; return true; }, stop() { this.stopped = true; } }),
        watchDebounce: 1, ...overrides
      });

      it('starts with the first configure and stops with the manager', async () => {
        manager = watching();
        await manager.configure();
        await manager.configure();
        expect(watcher.started).to.equal(1);
        await manager.stop();
        expect(watcher.stopped).to.be.true;
      });

      it('leaves windows already in order alone and does not wait to look again, stacking only what is out of order', async () => {
        manager = watching({ settleDelay: 60000, x11: async fn => fn({
          overlays: async () => overlayWindows, setOpacity: async () => {}, setNoShadow: async () => {}, hasCompositor: async () => true,
          topLevel: async () => 0x1200001, isLowest: async () => false, isAbove: async () => above.shift() ?? true,
          stackAbove: async (id, sibling) => { xcalls.push(['stackAbove', id, sibling]); }, lower: async id => { xcalls.push(['lower', id]); }
        }) });
        await manager.configure();
        await manager.sync();
        expect(await entry().placed).to.be.true;
        expect(stacked()).to.deep.equal([]);
        // The wallpaper and the instance are watched from then on
        expect(watched()(0x1200001) && watched()(0x3400002)).to.be.true;
        expect(watched()(0x9999999)).to.be.false;

        above.push(false);
        expect(await manager.restack('DP-3')).to.be.true;
        expect(stacked()).to.deep.equal([[0x3400002, 0x1200001]]);
        await manager.stop();
      });

      it('places every monitor once for changes that come together, looking for overlays where there are no instances', async () => {
        monitors.set('HDMI-1', monitor('HDMI-1', 2560));
        config.set('visualizer.monitors', ['DP-3']);
        manager = watching();
        await manager.configure();
        await manager.sync();
        await entry().placed;
        overlayWindows = [{ window: 0x5000003, name: 'lyrics', position: 'above', geometry: { x: 2560, y: 0, width: 2560, height: 1440 } }];
        const before = connections;
        manager.windows.options.onChange('overlay');
        manager.windows.options.onChange('layer');
        await pause(20);
        // One placement for each monitor, HDMI-1 for its overlay
        expect(connections - before).to.equal(2);
        expect(manager.overlaysOn('HDMI-1').map(overlay => overlay.window)).to.deep.equal([0x5000003]);
        expect(watched()(0x5000003)).to.be.true;
        await manager.stop();
      });

      it('stops following window changes for a while when something keeps moving the windows back', async () => {
        manager = watching();
        await manager.configure();
        await manager.sync();
        await entry().placed;
        const before = connections;
        for (let i = 0; i < 21; i++) {
          manager.windows.options.onChange('layer');
          await pause(5);
        }
        expect(connections - before).to.equal(20);
        expect(logs.some(log => log[0] === 'warn' && log[1].startsWith('Windows keep moving out of order'))).to.be.true;
        manager.windows.options.onChange('layer');
        await pause(5);
        expect(connections - before).to.equal(20);
        time += 30001;
        manager.windows.options.onChange('layer');
        await pause(5);
        expect(connections - before).to.equal(21);
        await manager.stop();
      });
    });

    it('still places the instances when looking for overlays fails', async () => {
      overlayWindows = new Error('BadWindow');
      await manager.configure();
      await manager.sync();
      expect(await entry().placed).to.be.true;
      expect(stacked()).to.deep.equal([[0x3400002, 0x1200001]]);
      expect(logs.find(log => log[1] === 'Failed to look for overlay windows')[2]).to.deep.equal({ monitor: 'DP-3', error: 'BadWindow' });
    });
  });

  it('keeps a page with a veil under the visualizers wherever the list has it, over projectM only for its lyrics', () => {
    const page = (background, lyricsArea = null) => ({ name: 'page', engine: 'sleeve', sleeve: { background, lyricsArea } });
    const [bars, ring, milk] = [{ name: 'bars', engine: 'glava' }, { name: 'ring', engine: 'glava' }, { name: 'milk', engine: 'projectm' }];
    const order = (...list) => layerOrder(list).map(item => item.name);
    expect(order(bars, ring, page('muted', 'none'))).to.deep.equal(['page', 'bars', 'ring']);
    expect(order(bars, page('cover'), ring)).to.deep.equal(['page', 'bars', 'ring']);
    expect(order(milk, bars, page('#00000080', '33%x100%+0+0'))).to.deep.equal(['milk', 'page', 'bars']);
    expect(order(milk, page('auto', 'none'), bars)).to.deep.equal(['page', 'milk', 'bars']);
    // Without a veil the list decides
    expect(order(bars, page('transparent'), ring)).to.deep.equal(['bars', 'page', 'ring']);
    expect(order(bars, page(null))).to.deep.equal(['bars', 'page']);
  });

  it('starts with the unsaved changes of the daemon before, and without ones that no longer go with the config', async () => {
    expect(manager.keepLive({ main: { opacity: 0.3 } })).to.equal(true);
    await manager.configure();
    await manager.sync();
    expect(manager.settings.instances[0].opacity).to.equal(0.3);
    expect(manager.summary().live).to.deep.equal({ main: { opacity: 0.3 } });
    expect(manager.keepLive({ main: { opacity: 7 } })).to.equal(false);
    expect(manager.live).to.deep.equal({ main: { opacity: 0.3 } });
    await manager.stop();
  });

  it('moves a page under the visualizers when its veil is turned on live, and back over them without it', async () => {
    config.set('visualizer.instances', [{ name: 'bars' }, { name: 'lyrics', engine: 'sleeve' }]);
    windows = new Map([['^backdrop-visualizer-DP-3-bars$', 0x3400002], ['^backdrop-visualizer-DP-3-lyrics$', 0x3800002]]);
    await manager.configure();
    await manager.sync();
    await Promise.all([...manager.entries.values()].map(item => item.placed));
    const stacked = async () => {
      await manager.placeMonitor('DP-3');
      return xcalls.filter(call => call[0] === 'stackAbove').slice(-2).map(call => call.slice(1));
    };
    expect(await stacked()).to.deep.equal([[0x3400002, 0x1200001], [0x3800002, 0x3400002]]);
    const placed = [];
    const { placeMonitor } = manager;
    manager.placeMonitor = name => { placed.push(name); return placeMonitor.call(manager, name); };
    await manager.setLive({ instance: 'lyrics', changes: { sleeve: { background: 'muted' } } });
    expect(placed).to.deep.equal(['DP-3']);
    expect(await stacked()).to.deep.equal([[0x3800002, 0x1200001], [0x3400002, 0x3800002]]);
    await manager.setLive({ instance: 'lyrics', changes: { sleeve: { background: 'transparent' } } });
    expect(await stacked()).to.deep.equal([[0x3400002, 0x1200001], [0x3800002, 0x3400002]]);
    await manager.stop();
  });

  it('leaves the sleeve pages running beside a GLava that starts again on the relay\'s source', async () => {
    config.set('visualizer.instances', [{ name: 'bars' }, { name: 'lyrics', engine: 'sleeve' }]);
    await manager.configure();
    await manager.sync();
    await tick();
    const pages = () => [...manager.entries.values()].filter(entry => entry.instance.name === 'lyrics').map(entry => entry.child);
    const bars = () => [...manager.entries.values()].filter(entry => entry.instance.name === 'bars').map(entry => entry.child);
    const [page, bar] = [pages(), bars()];
    await manager.setRelaySource('backdrop_relay.monitor');
    await tick();
    expect(manager.settings.source).to.equal('backdrop_relay.monitor');
    expect(pages()).to.deep.equal(page);
    expect(bars()).to.have.length(bar.length);
    expect(bars()[0]).to.not.equal(bar[0]);
    await manager.stop();
  });

  it('reads the audio relay in place of source: auto, restarting GLava but not a look without it', async () => {
    await manager.configure();
    await manager.sync();
    await tick();
    const started = spawned.length;
    await manager.setRelaySource('backdrop_relay.monitor');
    await tick();
    expect(manager.settings.source).to.equal('backdrop_relay.monitor');
    expect(spawned.length).to.be.above(started);
    expect(logs).to.deep.include(['info', 'Visualizer audio source', { source: 'backdrop_relay.monitor' }]);

    // The same source again changes nothing
    const restarted = spawned.length;
    await manager.setRelaySource('backdrop_relay.monitor');
    expect(spawned).to.have.length(restarted);

    // A source the section names wins over the relay
    config.set('visualizer.source', 'alsa_output.usb.monitor');
    await manager.reload();
    expect(manager.settings.source).to.equal('alsa_output.usb.monitor');
    config.set('visualizer.source', 'auto');

    // projectM records the source too: it restarts on the relay
    config.set('visualizer.engine', 'projectm');
    await manager.setRelaySource(null);
    await tick();
    const projectmStarted = spawned.length;
    await manager.setRelaySource('backdrop_relay.monitor');
    await tick();
    expect(spawned.length).to.be.above(projectmStarted);

    // sleeve reads no source: only the setting moves, nothing restarts
    config.set('visualizer.engine', 'sleeve');
    await manager.setRelaySource(null);
    await tick();
    const sleeveStarted = spawned.length;
    await manager.setRelaySource('backdrop_relay.monitor');
    expect(manager.settings.source).to.equal('backdrop_relay.monitor');
    expect(spawned).to.have.length(sleeveStarted);
  });
});
