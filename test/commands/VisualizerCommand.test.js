import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { VisualizerCommand } from '../../src/commands/VisualizerCommand.js';
import { rateGlava, readGlavaRatings } from '../../src/visualizer/glavaRatings.js';
import { presetShotPath } from '../../src/visualizer/PresetShots.js';
import { controlPath, statePath } from '../../src/display/Daemon.js';
import { makeConfig, silentLogger, writeDaemonState } from '../helpers/fakes.js';

describe('VisualizerCommand', () => {
  let dir, config, lines, signals, answer;
  const state = (visualizer, extra = {}) => writeDaemonState(dir, {
    pid: process.pid, version: '2.20.0', visualizer,
    monitors: [{ name: 'DP-3', visualizer: { module: 'bars', geometry: '2560x360+0+1080' } }, { name: 'HDMI-1', visualizer: null }],
    ...extra
  });
  const command = () => new VisualizerCommand(config, null, silentLogger, {
    kill: (pid, signal) => { signals.push([pid, signal]); return answer?.(); }, timeout: 200, pollInterval: 5
  });
  const fails = async () => {
    try { await command().run('reload'); } catch (error) { return error.message; }
    return null;
  };

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-vis-'));
    config = makeConfig({ 'paths.runtime': dir, 'visualizer.enabled': true });
    lines = [];
    signals = [];
    answer = null;
    sinon.stub(console, 'log').callsFake(line => lines.push(line));
  });
  afterEach(async () => {
    sinon.restore();
    await fs.remove(dir);
  });

  it('signals the daemon and reports each monitor once the reload shows in its state', async () => {
    await state({ enabled: true, error: null, generation: 1 });
    answer = () => setTimeout(() => state({ enabled: true, error: null, generation: 2 }), 20);
    await command().run('reload');
    expect(signals).to.deep.equal([[process.pid, 'SIGHUP']]);
    expect(lines[0]).to.equal('Reloaded the visualizer');
    expect(lines.slice(1)).to.deep.equal(['  DP-3 main: bars at 2560x360+0+1080', '  HDMI-1 no visualizer']);
  });

  it('imports a gallery preset file into the config, over one of that name only with --replace', async () => {
    const file = path.join(dir, 'night-bars.preset');
    await fs.writeFile(file, '# title: Night\n# shows: dark bars\n-m bars\n-D BAR_WIDTH=PX(12)\n-D COLOR=vec4(d, 0.2, 0.5, 1.0)\n-r setmirror true\n');
    sinon.stub(config, 'fileHas').resolves(false);
    const write = sinon.stub(config, 'setInFile').resolves();
    await command().run('import', file);
    const [keys, preset] = write.firstCall.args;
    expect(keys).to.deep.equal(['visualizer', 'presets', 'night-bars']);
    expect(preset).to.deep.equal({
      description: 'Night: dark bars',
      instances: [{
        name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '30%' },
        bars: { width: 12 }, sound: { mirror: true }, defines: { COLOR: 'vec4(d, 0.2, 0.5, 1.0)' }
      }]
    });
    expect(lines[0]).to.equal('Preset night-bars added');

    await command().run('import', file, { value: 'night' });
    expect(write.secondCall.args[0].at(-1)).to.equal('night');
    const refused = async (...args) => command().run('import', ...args).then(() => null, error => error.message);
    expect(await refused(file, { value: 'aurora' })).to.equal('A preset named aurora exists; --replace writes over it');
    expect(await refused(file, { value: 'two words' })).to.include('A preset name is');
    expect(await refused(undefined)).to.include('import takes a preset file');
    await fs.writeFile(file, '-m bars\n--pipe=fg\n');
    expect(await refused(file)).to.include('Not a preset backdrop can show');
    expect(write.callCount).to.equal(2);
    await fs.writeFile(file, '-m radial\n');
    // The screenshot of the look replaced goes with it; another preset's stays
    config.set('paths.thumbnails', dir);
    const [shot, other] = ['aurora', 'night'].map(name => presetShotPath(dir, name));
    for (const each of [shot, other]) await fs.outputFile(each, 'x');
    await command().run('import', file, { value: 'aurora', replace: true });
    expect([await fs.pathExists(shot), await fs.pathExists(other)]).to.deep.equal([false, true]);
    expect(lines).to.include('Preset aurora replaced');
  });

  it('try: shows a gallery preset file on each GLava visualizer shown, unsaved, and --clear drops the changes', async () => {
    const file = path.join(dir, 'night-bars.preset');
    await fs.writeFile(file, '# title: Night\n-m bars\n-D BAR_WIDTH=PX(12)\n-D COLOR=vec4(d, 0.2, 0.5, 1.0)\n');
    config.set('visualizer.presets', { calm: { module: 'wave' }, party: { instances: [{ name: 'ring', module: 'radial' }] }, words: { visible: false } });
    const write = sinon.stub(config, 'setInFile').resolves();
    const sent = [];
    const warnings = [];
    sinon.stub(console, 'error').callsFake(line => warnings.push(line));
    const visualizer = { enabled: true, preset: 'calm', monitorPresets: { 'HDMI-1': 'party' }, live: {} };
    const build = () => new VisualizerCommand(config, null, silentLogger, {
      glavaPresets: async () => [],
      requester: async (runtime, current, change) => {
        sent.push(change);
        const { instance, changes } = change.visualizer_set ?? {};
        return { ...current, visualizer: { ...current.visualizer, live: instance ? { [instance]: changes } : {} } };
      }
    });
    await state(visualizer);
    await build().run('try', file);
    expect(sent.map(change => change.visualizer_set.instance)).to.deep.equal(['main', 'ring@HDMI-1']);
    for (const { visualizer_set: { changes } } of sent) expect(changes).to.deep.include({ module: 'bars' }).and.to.have.nested.property('bars.width', 12);
    expect(lines[0]).to.equal('Night shows on the desktop, unsaved');
    expect(warnings.join('\n')).to.include('COLOR');
    // With a preset of its own on every monitor, the one for the others is not touched; one that shows nothing is not either
    sent.length = 0;
    await state({ ...visualizer, monitorPresets: { 'HDMI-1': 'party' }, autoMonitorPresets: { 'DP-3': 'words', 'HDMI-1': 'calm' } });
    await build().run('try', file);
    expect(sent.map(change => change.visualizer_set.instance)).to.deep.equal(['ring@HDMI-1']);
    sent.length = 0;
    await build().run('try', undefined, { clear: true });
    expect(sent).to.deep.equal([{ visualizer_reset: true }]);
    expect(write.called).to.equal(false);

    const refused = (...args) => build().run('try', ...args).then(() => null, error => error.message);
    expect(await refused(undefined)).to.include('try takes a preset file');
    expect(await refused(file, { clear: true })).to.include('not both');
    await state({ ...visualizer, preset: 'words', monitorPresets: {} });
    expect(await refused(file)).to.include('No GLava visualizer shows');
    await fs.writeFile(file, '-m bars\n--pipe=fg\n');
    expect(await refused(file)).to.include('Not a preset backdrop can show');
  });

  it('reports the error the daemon found, or that it is off', async () => {
    await state({ enabled: false, error: null, generation: 1 });
    answer = () => state({ enabled: false, error: 'GLava shaders not found in /x (no bars.glsl); set visualizer.glava.shader_dir', generation: 2 });
    expect(await fails()).to.equal('Visualizer off: GLava shaders not found in /x (no bars.glsl); set visualizer.glava.shader_dir');
    answer = () => state({ enabled: false, error: null, generation: 3 });
    await command().run('reload');
    expect(lines.at(-1)).to.include('Visualizer off (visualizer.enabled is false)');
  });

  it('checks the section first, and does not signal a stopped, old or silent daemon', async () => {
    config.set('visualizer.module', 'spiral');
    expect(await fails()).to.include('visualizer.module must be');
    config.set('visualizer.module', 'bars');

    await command().run('reload');
    expect(lines[0]).to.include('Daemon not running');

    await state(undefined, { version: undefined });
    expect(await fails()).to.include('cannot reload the visualizer; restart it');
    expect(signals).to.deep.equal([]);

    await state({ enabled: true, error: null, generation: 4 });
    expect(await fails()).to.include('The daemon did not reload the visualizer');
    expect(await command().run('restart').catch(error => error.message)).to.equal('Unknown action restart; use reload, preset, check, auto, prefer, random, rate, label, veil, shots, projectm, import, try');
  });

  it('refuses a switch or a name the action does not take, before doing anything', async () => {
    const refused = async (...args) => command().run(...args).catch(error => error.message);
    expect(await refused('reload', 'calm')).to.equal('visualizer reload takes no name: calm');
    expect(await refused('check', 'calm')).to.equal('visualizer check takes no name: calm');
    expect(await refused('preset', 'calm', { check: true })).to.equal('--check goes with visualizer reload, not preset');
    expect(await refused('auto', 'on', { monitor: 'DP-1' })).to.equal('--monitor goes with visualizer preset or random or rate or shots, not auto');
    expect(await refused('check', undefined, { next: true })).to.equal('--next goes with visualizer preset, not check');
  });

  describe('projectm', () => {
    const shown = projectm => [{ instance: 'main', running: true, projectm }];
    const daemon = (monitors, where = 'DP-3') => {
      const requests = [];
      const running = { pid: process.pid, control: 0, monitors };
      const visualizer = new VisualizerCommand(config, null, silentLogger, { control: { state: async () => running, targetMonitor: async () => ({ name: where }) } });
      visualizer.send = async (from, request) => { requests.push(request.projectm); return running; };
      return { requests, run: name => visualizer.run('projectm', name), message: name => visualizer.run('projectm', name).catch(error => error.message) };
    };
    const swirl = { preset: 'Swirl', file: '/p/Swirl.milk', locked: false, rating: null, undo: true };

    it('steps and rates the preset on the monitor under the pointer', async () => {
      const { requests, run } = daemon([{ name: 'HDMI-1', visualizers: shown({ ...swirl, preset: 'Other', file: '/p/Other.milk' }) }, { name: 'DP-3', visualizers: shown(swirl) }]);
      for (const name of ['next', 'lock', '2', 'skip', 'unrate', 'undo']) await run(name);
      const { file } = swirl;
      expect(requests).to.deep.equal([
        { instance: 'main', command: 'next' }, { instance: 'main', command: 'lock' }, { instance: 'main', command: 'rate', rating: 2, file },
        { instance: 'main', command: 'rate', rating: 0, file }, { instance: 'main', command: 'rate', rating: null, file }, { instance: 'main', command: 'undo' }
      ]);
      expect(lines).to.deep.equal(['projectM: next', 'projectM: lock', 'Rated Swirl 2', 'Skipped Swirl', 'Took back the rating of Swirl', 'projectM: undo']);
    });

    it('deals slow presets again, with a milkglass that can', async () => {
      const at = projectm => daemon([{ name: 'DP-3', visualizers: shown(projectm) }]);
      const { requests, run } = at({ ...swirl, retries: true });
      await run('retry-slow');
      expect(requests).to.deep.equal([{ instance: 'main', command: 'retry-slow' }]);
      expect(lines).to.deep.equal(['projectM deals its slow presets again']);
      expect(await at(swirl).message('retry-slow')).to.include('needs 0.7.0');
    });

    it('takes the one on another monitor when the pointer\'s has none', async () => {
      const { requests, run } = daemon([{ name: 'DP-3', visualizers: [] }, { name: 'HDMI-1', visualizers: shown(swirl) }]);
      await run('previous');
      expect(requests).to.deep.equal([{ instance: 'main', command: 'previous' }]);
    });

    it('says what is missing', async () => {
      const at = projectm => daemon([{ name: 'DP-3', visualizers: shown(projectm) }]);
      expect(await at(swirl).message('dance')).to.include('projectm takes next, previous');
      expect(await at(swirl).message()).to.include('projectm takes next, previous');
      expect(await at(undefined).message('next')).to.include('it needs milkglass');
      expect(await at({ preset: 'a', file: '/p/a.milk', locked: false }).message('skip')).to.include('needs 0.2.0');
      expect(await at({ ...swirl, file: null }).message('3')).to.include('No projectM preset shows yet');
      expect(await at({ ...swirl, undo: false }).message('undo')).to.include('No projectM rating to take back');
    });
  });

  describe('auto and prefer', () => {
    const settings = new Map();
    const database = { getSetting: (key, fallback) => (settings.has(key) ? settings.get(key) : fallback), setSetting: (key, value) => settings.set(key, value) };
    const commandWithDb = () => new VisualizerCommand(config, database, silentLogger, {
      kill: (pid, signal) => { signals.push([pid, signal]); return answer?.(); }, timeout: 200, pollInterval: 5
    });
    beforeEach(() => settings.clear());

    it('keeps the setting for the next start without a daemon, and says it is off by default', async () => {
      await commandWithDb().run('auto');
      expect(lines.at(-1)).to.equal('Automatic preset off  following the wallpaper');
      await commandWithDb().run('auto', 'on');
      expect(settings.get('visualizer_auto')).to.equal(true);
      await commandWithDb().run('prefer', 'toggle');
      expect(settings.get('visualizer_prefer')).to.equal('cover');
      await commandWithDb().run('auto', 'toggle');
      expect(settings.get('visualizer_auto')).to.equal(false);
    });

    it('asks a running daemon, and reports what it picked and why', async () => {
      await state({ enabled: true, error: null, generation: 1, preset: null }, { control: 0, auto: { enabled: false, prefer: 'wallpaper' } });
      answer = async () => {
        const request = await fs.readJson(controlPath(dir));
        expect(request).to.include({ auto: true });
        setTimeout(() => state({ enabled: true, error: null, generation: 1, preset: 'bars' }, {
          control: signals.length, auto: { enabled: true, prefer: 'wallpaper', preset: 'bars', reason: 'behind windows: the wallpaper with bars, never lyrics', held: null }
        }), 5);
      };
      await commandWithDb().run('auto', 'on');
      expect(lines.slice(-2)).to.deep.equal(['Automatic preset on  following the wallpaper', '  bars (behind windows: the wallpaper with bars, never lyrics)']);
    });

    it('refuses values it does not take', async () => {
      expect(await commandWithDb().run('auto', 'maybe').catch(error => error.message)).to.equal('auto takes on, off, toggle, not maybe');
      expect(await commandWithDb().run('prefer', 'both').catch(error => error.message)).to.equal('prefer takes cover, wallpaper, toggle, not both');
    });
  });

  describe('preset', () => {
    // A daemon that answers a control request by applying the preset it names to its state
    const running = (visualizer = {}) => state({ enabled: true, error: null, generation: 1, preset: null, ...visualizer }, {
      control: 0,
      monitors: [{ name: 'DP-3', visualizers: [{ instance: 'main', module: 'bars', geometry: '2560x360+0+1080' }] }]
    });
    const answering = () => async () => {
      const { preset } = await fs.readJson(controlPath(dir));
      setTimeout(() => state({ enabled: true, error: null, generation: 2, preset }, {
        control: signals.length,
        monitors: [{ name: 'DP-3', visualizers: [{ instance: 'base', module: 'bars', geometry: '2560x360+0+1080' }, { instance: 'ring', module: 'radial', geometry: '1024x864+768+288' }] }]
      }), 5);
    };

    it('lists the presets with the active one marked', async () => {
      config.set('visualizer.presets', { calm: { opacity: 0.3 } });
      await running({ preset: 'ring' });
      await command().run('preset');
      expect(lines.slice(0, 113)).to.deep.equal([
        'Visualizer only (45)', '  subtle', '  bars', '  graph', '  radials', '* ring', '  wave', '  wave-mix', '  glow-bars', '  glow-tinted', '  glow-ring', '  halo', '  halo-spectrum', '  halo-drift', '  halo-nova', '  halo-circle-mist', '  halo-scope', '  radial-inferno', '  radial-embers', '  radial-sparks', '  circle-wave', '  bars-bass', '  aurora', '  bars-pulse', '  bars-channels', '  bassline', '  dunes', '  oscilloscope', '  halo-channels', '  halo-comets', '  halo-corner', '  radial-sun', '  duet', '  waterfall', '  spectrogram', '  embers', '  studio', '  edge-bars', '  meters', '  meters-stacked', '  dials-stacked', '  party', '  screensaver-instrumental  (screensaver only)', '  artist-radials', '  cover-radials', '  calm',
        'With lyrics, panel left (14)', '  artist-portrait', '  artist-swirl', '  lyrics-blurred-sunamu', '  lyrics-blurred-tinted', '  lyrics-blurred-soft', '  lyrics-blurred-soft-tinted', '  lyrics-blurred-offset', '  lyrics-blurred-vivid', '  lyrics-sharp-tinted', '  lyrics-sharp-bright', '  lyrics-sharp-bright-tinted', '  lyrics-sharp-duotone', '  lyrics-now', '  lyrics-record',
        'With lyrics, panel right (2)', '  artist-fade', '  lyrics-fade',
        'With lyrics, left column (8)', '  lyrics-side', '  lyrics-veil', '  screensaver  (screensaver only)', '  screensaver-projectm', '  lyrics-stage', '  lyrics-cover', '  artist-stage', '  artist-photo',
        'With lyrics, song below (22)', '  lyrics-only', '  artist-oval', '  artist-horizon', '  artist-medallion', '  artist-pane', '  lyrics-blurred-soft-tinted-strip', '  lyrics-blurred-vivid-strip', '  lyrics-sharp-tinted-strip', '  lyrics-sharp-duotone-strip', '  lyrics-oval', '  lyrics-frosted', '  lyrics-depth', '  lyrics-neon', '  lyrics-typed', '  lyrics-focus', '  lyrics-focus-pull', '  lyrics-focus-trade', '  lyrics-sharp-over-soft', '  lyrics-bokeh', '  lyrics-focus-rim', '  lyrics-focus-sweep', '  lyrics-develop',
        'With lyrics, song and wave below (4)', '  lyrics-artist', '  lyrics-blurred-swirl', '  lyrics-blurred-swirl-tinted', '  lyrics-blurred-slow',
        'With lyrics, song above (4)', '  lyrics', '  lyrics-blend', '  artist-ghost', '  lyrics-strip-top',
        'With lyrics, card above (2)', '  artist-ring', '  lyrics-tall',
        'With lyrics, lyrics alone (3)', '  lyrics-ticker', '  lyrics-crawl', '  lyrics-subtitles'
      ]);
    });

    it('switches the running daemon to a named, next or configured preset', async () => {
      await running();
      answer = answering();
      await command().run('preset', 'party');
      expect(signals).to.deep.equal([[process.pid, 'SIGUSR1']]);
      expect(lines[0]).to.include('Preset party');
      expect(lines.slice(1)).to.deep.equal(['  DP-3 base: bars at 2560x360+0+1080', '  DP-3 ring: radial at 1024x864+768+288']);

      // party is active now; --next goes to the next one without lyrics
      await command().run('preset', undefined, { next: true });
      expect(await fs.readJson(controlPath(dir))).to.deep.equal({ pid: process.pid, preset: 'artist-radials' });
      await command().run('preset', undefined, { clear: true });
      expect(await fs.readJson(controlPath(dir))).to.deep.equal({ pid: process.pid, preset: null });
      expect(lines.at(-3)).to.include('Preset cleared');
    });

    it('says the daemon stopped when it exits before answering, for a preset or a reload', async () => {
      await running();
      answer = () => setTimeout(() => fs.remove(statePath(dir)), 5);
      const failure = run => run.then(() => 'answered', error => error.message);
      expect(await failure(command().run('preset', 'party'))).to.include('The daemon stopped before it answered');
      await running();
      expect(await failure(command().run('reload'))).to.include('The daemon stopped before it answered');
    });

    it('wraps --next around from the last preset of a group to its first', async () => {
      await running({ preset: 'lyrics-tall' });
      answer = answering();
      await command().run('preset', undefined, { next: true });
      expect((await fs.readJson(controlPath(dir))).preset).to.equal('lyrics');
      await command().run('preset', undefined, { previous: true });
      expect((await fs.readJson(controlPath(dir))).preset).to.equal('lyrics-tall');
      await running({ preset: 'cover-radials' });
      await command().run('preset', undefined, { next: true });
      expect((await fs.readJson(controlPath(dir))).preset).to.equal('subtle');
    });

    it('keeps the screensaver\'s preset for the screensaver: refused by name and skipped by --next while it is off', async () => {
      await running({ preset: 'lyrics-blend' });
      expect(await command().run('preset', 'screensaver').catch(error => error.message))
        .to.equal('screensaver is the screensaver\'s look and shows only in it (backdrop screensaver on)');
      expect(signals).to.deep.equal([]);
      answer = answering();
      await command().run('preset', undefined, { next: true });
      expect((await fs.readJson(controlPath(dir))).preset).to.equal('screensaver-projectm');

      // While the screensaver is on it is a preset like the others
      await state({ enabled: true, error: null, generation: 1, preset: null }, { control: signals.length, screensaver: { active: true }, monitors: [] });
      await command().run('preset', 'screensaver');
      expect((await fs.readJson(controlPath(dir))).preset).to.equal('screensaver');
    });

    it('rejects an unknown preset before signalling, and only advises when the daemon is stopped', async () => {
      await running();
      expect(await command().run('preset', 'loud').catch(error => error.message)).to.include('visualizer.preset must be one of the presets');
      expect(signals).to.deep.equal([]);
      await fs.remove(statePath(dir));
      await command().run('preset', 'wave');
      expect(lines.at(-1)).to.include('Daemon not running; set visualizer.preset');
    });

    it('gives one monitor its own preset, clears it, and lists which monitor has which', async () => {
      await running({ preset: 'bars', monitorPresets: { 'DP-3': 'ring' } });
      await command().run('preset');
      expect(lines.slice(1, 6)).to.deep.equal(['  subtle', '* bars', '  graph', '  radials', '  ring  (DP-3)']);
      answer = async () => {
        const request = await fs.readJson(controlPath(dir));
        setTimeout(() => state({ enabled: true, error: null, generation: 2, preset: 'bars', monitorPresets: { 'DP-3': request.monitor_preset.preset } }, {
          control: signals.length,
          monitors: [{ name: 'DP-3', preset: request.monitor_preset.preset, visualizers: [{ instance: 'lyrics@DP-3', module: 'sleeve', geometry: '2560x1440+0+0' }] }]
        }), 5);
      };
      lines.length = 0;
      await command().run('preset', 'lyrics-stage', { monitor: 'DP-3' });
      expect(await fs.readJson(controlPath(dir))).to.deep.equal({ pid: process.pid, monitor_preset: { monitor: 'DP-3', preset: 'lyrics-stage', picked: true } });
      expect(lines.slice(0, 2)).to.deep.equal(['Preset lyrics-stage on DP-3', '  DP-3 its own preset lyrics-stage']);
      await command().run('preset', undefined, { monitor: 'DP-3', clear: true });
      expect(await fs.readJson(controlPath(dir))).to.deep.equal({ pid: process.pid, monitor_preset: { monitor: 'DP-3', preset: null, picked: true } });
      // --next steps from the monitor's own preset, or the active one without
      await command().run('preset', undefined, { monitor: 'DP-3', next: true });
      expect((await fs.readJson(controlPath(dir))).monitor_preset).to.deep.equal({ monitor: 'DP-3', preset: 'graph', picked: true });
    });

    it('refuses an unknown monitor or preset before signalling, and advises the config key when stopped', async () => {
      await running();
      expect(await command().run('preset', 'ring', { monitor: 'DP-9' }).catch(error => error.message)).to.equal('No monitor DP-9; the daemon shows DP-3');
      expect(await command().run('preset', 'loud', { monitor: 'DP-3' }).catch(error => error.message)).to.include('monitor_presets.DP-3');
      expect(await command().run('preset', 'screensaver', { monitor: 'DP-3' }).catch(error => error.message)).to.include('screensaver');
      expect(signals).to.deep.equal([]);
      await fs.remove(statePath(dir));
      await command().run('preset', 'ring', { monitor: 'DP-3' });
      expect(lines.at(-1)).to.include('set visualizer.monitor_presets');
    });
  });

  describe('check', () => {
    const results = [
      { preset: null, instance: 'main', ok: true },
      { preset: 'broken', instance: 'main', ok: false, code: 1, signal: null, output: ['Shader compilation failed'] },
      { preset: 'bad', instance: null, ok: false, error: 'visualizer.presets.bad.module must be bars' }
    ];
    const checking = (found, compositor = true) => new VisualizerCommand(config, null, silentLogger, {
      kill: (pid, signal) => { signals.push([pid, signal]); return answer?.(); }, timeout: 200, pollInterval: 5,
      check: async () => found, compositor: async () => compositor
    });
    let errors;
    beforeEach(() => {
      errors = [];
      sinon.stub(console, 'error').callsFake(line => errors.push(line));
      process.exitCode = undefined;
    });
    afterEach(() => { process.exitCode = undefined; });

    it('lists each instance with its result and output, and fails the command on any failure', async () => {
      expect(await checking(results, false).run('check')).to.equal(false);
      expect(lines).to.include.members(['  ok      (no preset)  main', '  failed  broken  main: exited with code 1',
        '  failed  bad: visualizer.presets.bad.module must be bars', '  Shader compilation failed']);
      expect(errors.join('\n')).to.include('No compositor runs').and.include('2 of 3 failed');
      expect(process.exitCode).to.equal(1);
    });

    it('passes when all run', async () => {
      expect(await checking([results[0]]).run('check')).to.equal(true);
      expect(lines.at(-1)).to.equal('All 1 ran');
      expect(process.exitCode).to.equal(undefined);
    });

    it('reload --check reloads only when every instance runs', async () => {
      await state({ enabled: true, error: null, generation: 1 });
      const error = await checking(results).run('reload', undefined, { check: true }).catch(caught => caught);
      expect(error.message).to.equal('Not reloaded: fix the visualizers that exited first');
      expect(signals).to.deep.equal([]);

      answer = () => setTimeout(() => state({ enabled: true, error: null, generation: 2 }), 20);
      await checking([results[0]]).run('reload', undefined, { check: true });
      expect(signals).to.deep.equal([[process.pid, 'SIGHUP']]);
    });
  });

  describe('random, label and shots', () => {
    let kept;
    const catalog = { styles: { colors: [{ name: 'gold' }], lettering: [{ name: 'bold' }], words: [{ name: 'sweep' }] } };
    const build = (options = {}) => new VisualizerCommand(config, { getSetting: (key, fallback) => kept ?? fallback, setSetting: (key, value) => { kept = value; } }, silentLogger, {
      glavaPresets: async () => [{ name: 'halo' }], lyricStyles: async () => catalog,
      kill: (pid, signal) => { signals.push([pid, signal]); return answer?.(); }, timeout: 200, pollInterval: 5, ...options
    });
    const refused = (...args) => build().run(...args).then(() => null, error => error.message);
    beforeEach(() => { kept = null; });

    it('random: shows and keeps the modes with no daemon, and refuses what it does not take', async () => {
      await build().run('random', 'styles', { value: '15' });
      expect(kept).to.deep.equal({ presets: 'off', glava: 'off', styles: 15, from: 'shown', monitors: {} });
      await build().run('random', undefined);
      expect(lines.slice(-4)).to.deep.equal(['presets  off', 'from     the group shown', 'glava    off', 'styles   every 15 minutes']);
      await build().run('random', 'presets', { value: 'song', monitor: 'DP-3' });
      expect(kept).to.deep.equal({ presets: 'off', glava: 'off', styles: 'off', from: 'shown', monitors: { 'DP-3': 'song' } });
      await build().run('random', 'presets');
      expect(lines.slice(-2)).to.deep.equal(['presets  off', '         every song on DP-3']);
      await build().run('random', 'presets', { monitor: 'DP-3' });
      expect(lines.at(-1)).to.equal('presets  every song on DP-3');
      expect(await refused('random', 'styles', { value: 'song', monitor: 'DP-3' })).to.match(/^--monitor goes with random presets/);
      expect(await refused('random', 'bars')).to.equal('random takes presets, glava, styles or from, not bars');
      expect(await refused('random', 'styles', { value: '0' })).to.equal('random takes now, off, song or 1 to 1440 minutes, not 0');
      // The names before 3.145.0
      await build().run('random', 'lyrics', { value: '5' });
      expect(kept).to.include({ styles: 5, glava: 'off' });
      await build().run('random', 'gallery', { value: '5' });
      await build().run('random', 'from', { value: 'lyrics' });
      expect(kept).to.deep.equal({ presets: 'off', glava: 5, styles: 'off', from: 'lyrics', monitors: {} });
      await build().run('random', 'from');
      expect(lines.at(-1)).to.equal('from     lyrics presets');
      kept = null;
      await build().run('random', undefined);
      expect(lines.at(-1)).to.equal('styles   off');
      expect(await refused('random', 'from', { value: 'now' })).to.equal('random from takes shown, lyrics, visualizer, all, not now');
      expect(await refused('random', 'presets', { value: 'preset' })).to.match(/^random takes now, off, song or 1/);
      expect(await refused('preset', 'ring', { value: 'x' })).to.equal('visualizer preset takes one name, not x too');
    });

    it('rate: rates the preset in force or a named one, in the list too, and refuses others', async () => {
      await build().run('rate', '3', { value: 'ring' });
      await build().run('rate', '0', { value: 'wave' });
      expect(kept).to.deep.equal({ ring: 3, wave: 0 });
      await build().run('preset');
      expect(lines).to.include('  ring  rated 3').and.include('  wave  rated 0');
      await build().run('rate', 'none', { value: 'ring' });
      expect(kept).to.deep.equal({ wave: 0 });
      expect(await refused('rate', '4')).to.equal('rate takes 0, 1, 2, 3, none, not 4');
      expect(await refused('rate', '2', { value: 'nope' })).to.match(/^No preset nope/);
      expect(await refused('rate', '2')).to.match(/^No preset is in force/);
      expect(await refused('preset', undefined, { next: true, previous: true })).to.match(/^--next and --previous/);
    });

    it('rate: rates styles and GLava\'s presets by their names, and refuses unknown ones', async () => {
      await build().run('rate', '3', { value: 'style:karaoke' });
      await build().run('rate', '0', { value: 'style:gold,-,sweep' });
      expect(kept).to.deep.equal({ 'gold,bold,sweep': 3, 'gold,-,sweep': 0 });
      expect(lines.slice(-2)).to.deep.equal(['Styles karaoke rated 3 of 3', 'Styles gold,-,sweep rated 0, never picked']);
      expect(await refused('rate', '3', { value: 'style:pink,-,-' })).to.match(/^No styles pink/);
      expect(await refused('rate', '3', { value: 'glava:halo' })).to.equal(null);
      expect(readGlavaRatings()).to.deep.equal({ halo: 3 });
      rateGlava('halo', null);
      expect(await refused('rate', '3', { value: 'style:gold' })).to.match(/^No styles gold/);
      expect(await refused('rate', '3', { value: 'glava:no-such' })).to.match(/^GLava's gallery has no preset no-such/);
    });

    it('random: asks the daemon for one monitor, and refuses one it does not show', async () => {
      const monitors = [{ name: 'DP-3' }];
      await state({ enabled: true, error: null, generation: 1 }, { control: 0, monitors });
      answer = async () => setTimeout(() => state({ enabled: true, error: null, generation: 1 }, { control: 1, monitors, random: { monitors: { 'DP-3': 5 } } }), 5);
      await build().run('random', 'presets', { value: '5', monitor: 'DP-3' });
      expect((await fs.readJson(controlPath(dir))).random).to.deep.equal({ what: 'presets', value: 5, monitor: 'DP-3' });
      expect(lines.at(-1)).to.equal('presets  every 5 minutes on DP-3');
      await state({ enabled: true, error: null, generation: 1, monitorPresets: { 'DP-3': 'ring' } }, { monitors, random: { presets: 1 } });
      await build().run('random', 'presets');
      expect(lines.at(-1)).to.match(/^presets  every minute \(waiting: each monitor has a preset of its own/);
      expect(await refused('random', 'presets', { value: '5', monitor: 'DP-9' })).to.match(/^No monitor DP-9; the daemon shows /);
    });

    it('label: shows the setting and writes it to the config file', async () => {
      const written = sinon.stub(config, 'setInFile').resolves();
      await build().run('label');
      expect(lines.at(-1)).to.equal('Info label off');
      await build().run('label', 'always');
      expect(written.calledOnceWith(['display', 'info_label'], 'always')).to.equal(true);
      expect(await refused('label', 'loud')).to.equal('label takes off, change, always, not loud');
    });

    it('veil: shows the setting and writes it to the config file', async () => {
      const written = sinon.stub(config, 'setInFile').resolves();
      config.set('display.veil', 'medium');
      await build().run('veil');
      expect(lines.at(-1)).to.equal('Veil medium');
      await build().run('veil', 'strong');
      expect(lines.at(-1)).to.equal('Veil strong');
      expect(written.calledOnceWith(['display', 'veil'], 'strong')).to.equal(true);
      expect(await refused('veil', 'dark')).to.equal('veil takes off, light, medium, strong, not dark');
    });

    it('shots: says what it will take, each result, and fails when some are missing', async () => {
      const shooter = {
        names: async () => ['ring', 'wave'],
        run: async (names, { onProgress, settle, monitor }) => {
          expect([settle, monitor]).to.deep.equal([10, 'DP-3']);
          const results = [{ name: 'ring', taken: true, reason: null }, { name: 'wave', taken: false, reason: 'DP-3 is covered by Firefox' }];
          results.forEach((result, index) => onProgress({ ...result, index, total: 2, done: true }));
          return results;
        }
      };
      const warn = sinon.stub(console, 'error');
      const before = process.exitCode;
      await build({ shooter }).run('shots', undefined, { settle: '10', monitor: 'DP-3' });
      expect(process.exitCode).to.equal(1);
      process.exitCode = before;
      const said = [...lines, ...warn.args.flat()].join('\n');
      expect(said).to.include('2 presets, about 1 minute').and.to.include('not taken  wave: DP-3 is covered by Firefox').and.to.include('1 of 2 taken');
      expect(await refused('shots', 'ring', { all: true })).to.equal('Give a preset or --all, not both');
      expect(await refused('shots', undefined, { settle: '2' })).to.equal('--settle takes 5 to 300 seconds, not 2');
      await build({ shooter: { names: async () => [] } }).run('shots');
      expect(lines.at(-1)).to.include('Every preset has a screenshot');
    });
  });
});
