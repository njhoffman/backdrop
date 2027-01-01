import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { ringUnread, scaledDefines, settingBindings, shaderDefines, GlavaVisualizer, applyDefines, glavaVersion, glavaAtLeast, readGlavaVersion, referenceDefines } from '../../src/visualizer/GlavaVisualizer.js';
import { createVisualizer } from '../../src/visualizer/index.js';
import { visualizerSettings } from '../../src/visualizer/settings.js';

describe('GlavaVisualizer', () => {
  let dir, shaders;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-glava-'));
    shaders = path.join(dir, 'shaders');
    await fs.outputFile(path.join(shaders, 'rc.glsl'), '#request mod bars\n');
    await fs.outputFile(path.join(shaders, 'bars.glsl'), '/* width */\n#define BAR_WIDTH 5\n  #define AMPLIFY 300\n#define FLIP 0\n');
    await fs.outputFile(path.join(shaders, 'bars', '1.frag'), 'void main() {}\n');
  });
  afterEach(async () => { await fs.remove(dir); });

  const settings = section => visualizerSettings({ enabled: true, glava: { shader_dir: shaders }, ...section });
  const glava = (section, options) => {
    const normalized = settings(section);
    return new GlavaVisualizer(normalized, normalized.instances[0], options);
  };

  it('replaces the defines a module file has and appends the rest', () => {
    expect(applyDefines('#define A 1\n  #define B 2\n#define AB 3', { B: 5, C: '"x"' }))
      .to.equal('#define A 1\n  #define B 5\n#define AB 3\n\n/* Added by backdrop */\n#define C "x"');
    expect(applyDefines('#define A 1', {})).to.equal('#define A 1');
  });

  it('builds a config root linking the installed shaders, with the module file rewritten', async () => {
    const root = path.join(dir, 'run', 'visualizer', 'main');
    await fs.outputFile(path.join(root, 'stale'), 'old');
    const normalized = settings({ bars: { width: 9 }, reference_height: null });
    const visualizer = createVisualizer(normalized, normalized.instances[0], { runtimeDir: path.join(dir, 'run') });
    expect(visualizer).to.be.instanceOf(GlavaVisualizer);
    await visualizer.prepare();
    expect(await fs.pathExists(path.join(root, 'stale'))).to.be.false;
    expect(await fs.readlink(path.join(root, 'glava', 'rc.glsl'))).to.equal(path.join(shaders, 'rc.glsl'));
    expect(await fs.readlink(path.join(root, 'glava', 'bars'))).to.equal(path.join(shaders, 'bars'));
    const bars = await fs.readFile(path.join(root, 'glava', 'bars.glsl'), 'utf8');
    expect(bars).to.include('#define BAR_WIDTH 9\n  #define AMPLIFY 200\n#define FLIP 0').and.include('#define USE_ALPHA 1');
    expect((await fs.lstat(path.join(root, 'glava', 'bars.glsl'))).isSymbolicLink()).to.be.false;
  });

  it('scales the installed shader\'s own sizes where the config leaves them unset', async () => {
    await fs.outputFile(path.join(shaders, 'wave.glsl'), '#define MIN_THICKNESS 1\n#define MAX_THICKNESS 6\n#define AMPLIFY 500\n');
    const root = path.join(dir, 'root');
    await glava({ module: 'wave', placement: { anchor: 'fill' }, wave: { max_thickness: 4 } }, { root }).prepare();
    const wave = await fs.readFile(path.join(root, 'glava', 'wave.glsl'), 'utf8');
    expect(wave).to.equal('#define MIN_THICKNESS (1.0 * float(screen.y) / 1440.0)\n#define MAX_THICKNESS (4.0 * float(screen.y) / 1440.0)\n'
      + '#define AMPLIFY (500.0 * float(screen.y) / 1440.0)\n');
  });

  it('finds the shaders with shader_dir auto in the first directory that has the module', async () => {
    const local = path.join(dir, 'local');
    await fs.outputFile(path.join(local, 'rc.glsl'), '#request mod bars\n');
    await fs.outputFile(path.join(local, 'bars.glsl'), '#define BAR_WIDTH 7\n');
    const normalized = visualizerSettings({ enabled: true, glava: { shader_dir: 'auto' } });
    const make = shaderDirs => new GlavaVisualizer(normalized, normalized.instances[0], { root: path.join(dir, 'root'), shaderDirs });
    expect(await make([path.join(dir, 'none'), local, shaders]).shaderDir()).to.equal(local);
    expect(await make([path.join(dir, 'none'), shaders]).shaderDir()).to.equal(shaders);
    let caught;
    try { await make([path.join(dir, 'none'), path.join(dir, 'also')]).prepare(); } catch (err) { caught = err; }
    expect(caught.message).to.equal(`GLava shaders not found in ${path.join(dir, 'none')}, ${path.join(dir, 'also')} (no bars.glsl); set visualizer.glava.shader_dir`);
  });

  it('fails clearly when the shaders are not where shader_dir says', async () => {
    let caught;
    try {
      await glava({ module: 'wave' }, { root: path.join(dir, 'root') }).prepare();
    } catch (error) { caught = error; }
    expect(caught.message).to.equal(`GLava shaders not found in ${shaders} (no wave.glsl); set visualizer.glava.shader_dir`);
  });

  it('launches an unmanaged, click-through, transparent window at the geometry, with its own config root', () => {
    const visualizer = glava({ audio: 'fifo', source: '/tmp/mpd.fifo', requests: ['setframerate 60'], glava: { shader_dir: shaders, args: ['-v'] } },
      { root: '/run/bd/visualizer' });
    const { file, args, env } = visualizer.command({ name: 'DP-3' }, { x: 1920, y: 1080, width: 2560, height: 360 },
      { PATH: '/bin', XDG_CONFIG_HOME: '/home/u/.config' });
    expect(file).to.equal('glava');
    expect(args.slice(0, 2)).to.deep.equal(['--audio=fifo', '--force-mod=bars']);
    const requests = args.filter((arg, index) => args[index - 1] === '-r');
    expect(requests).to.include.members([
      'setopacity "native"', 'setxwintype "!-"', 'setclickthrough true', 'setbg 00000000',
      'setgeometry 1920 1080 2560 360', 'settitle "backdrop-visualizer-DP-3-main"', 'setsource "/tmp/mpd.fifo"'
    ]);
    // User requests come after backdrop's, so they win
    expect(requests.at(-1)).to.equal('setframerate 60');
    // A one-speaker instance reads the remap source the manager made
    visualizer.channelSource = 'backdrop_left';
    const own = visualizer.command({ name: 'DP-3' }, { x: 0, y: 0, width: 10, height: 10 }, {}).args;
    expect(own).to.include('setsource "backdrop_left"');
    expect(args.at(-1)).to.equal('-v');
    expect(env).to.deep.equal({ PATH: '/bin', XDG_CONFIG_HOME: '/run/bd/visualizer', PULSE_COOKIE: '/home/u/.config/pulse/cookie', PULSE_LATENCY_MSEC: '30' });
    expect(visualizer.command({ name: 'DP-3' }, { x: 0, y: 0, width: 1, height: 1 }, { PULSE_COOKIE: '/c' }).env.PULSE_COOKIE).to.equal('/c');
  });

  it('asks for the configured capture latency, over one in the environment, or leaves it alone', () => {
    const latency = (section, env = {}) => glava(section, { root: '/r' }).command({ name: 'DP-3' }, { x: 0, y: 0, width: 1, height: 1 }, env).env.PULSE_LATENCY_MSEC;
    expect(latency({ latency_ms: 50 })).to.equal('50');
    expect(latency({ latency_ms: 50 }, { PULSE_LATENCY_MSEC: '10' })).to.equal('50');
    expect(latency({ latency_ms: null })).to.equal(undefined);
    expect(latency({ latency_ms: 0 }, { PULSE_LATENCY_MSEC: '10' })).to.equal('10');
  });

  it('reads the piped colors from stdin when there are any', () => {
    const args = section => glava(section, { root: '/r' }).command({ name: 'DP-3' }, { x: 0, y: 0, width: 1, height: 1 }, {}).args;
    expect(args({ module: 'radial' }).filter(arg => arg.startsWith('--pipe'))).to.deep.equal([]);
    expect(args({}).filter(arg => arg.startsWith('--pipe'))).to.deep.equal(['--pipe=fg:vec4']);
    expect(args({ palette: { source: 'wallpaper' }, bars: { colors: ['#000000', '#ffffff'] } }).filter(arg => arg.startsWith('--pipe')))
      .to.deep.equal(['--pipe=fg:vec4', '--pipe=fg2:vec4']);
  });

  describe('with the glava fork\'s features', () => {
    const monitor = { name: 'DP-3' };
    const geometry = { x: 0, y: 1080, width: 2560, height: 360 };
    const env = { HOME: '/home/u', XDG_CONFIG_HOME: '/home/u/.config' };
    const fork = (version, section = {}) => {
      const normalized = visualizerSettings({ enabled: true, glava: { shader_dir: 'auto' }, placement: { anchor: 'bottom', height: '25%' }, ...section });
      return new GlavaVisualizer(normalized, normalized.instances[0], { root: path.join(dir, 'root'), shaderDirs: [shaders], glavaVersion: () => version });
    };
    const requests = args => args.flatMap((arg, i) => (arg === '-r' ? [args[i + 1]] : []));
    const defines = args => Object.fromEntries(args.flatMap((arg, i) => (arg === '-D' ? [args[i + 1].split(/=(.*)/s).slice(0, 2)] : [])));

    it('reads the version glava prints, and compares versions with their patch', async () => {
      expect(glavaVersion('GLava (glava) v1.16.0-10-gf5d2cc4 (stable, unix/fhs)')).to.equal('1.16.0');
      expect(glavaVersion('GLava (glava) v1.6.3')).to.equal('1.6.3');
      expect(glavaVersion('nothing')).to.equal(null);
      expect(await readGlavaVersion(async () => 'GLava (glava) v1.16.1 (stable, unix/fhs)\n')).to.equal('1.16.1');
      expect(await readGlavaVersion(async () => { throw new Error('ENOENT'); })).to.equal(null);
      expect(glavaAtLeast('1.12.1', [1, 12, 1])).to.be.true;
      expect(glavaAtLeast('1.12.0', [1, 12, 1])).to.be.false;
      expect(glavaAtLeast('2.0.0', [1, 16, 0])).to.be.true;
      expect(glavaAtLeast('1.6.3', [1, 12, 1])).to.be.false;
      expect(glavaAtLeast(null, [1, 0, 0])).to.be.false;
    });

    it('keeps today\'s way with an unknown or upstream glava', async () => {
      for (const version of [null, '1.6.3', '1.12.0']) {
        const visualizer = fork(version, { channel: 'left', bars: { width: 9 } });
        await visualizer.prepare();
        visualizer.channelSource = 'backdrop_left';
        const { args, env: childEnv } = visualizer.command(monitor, geometry, env);
        expect(args).to.not.include.members(['--config-dir', '--print-window', '-D']);
        expect(requests(args).some(request => /^set(channel|latency|reference)/.test(request))).to.be.false;
        expect(requests(args)).to.include('setsource "backdrop_left"');
        expect(childEnv).to.include({ XDG_CONFIG_HOME: path.join(dir, 'root'), PULSE_LATENCY_MSEC: '30' });
        expect(await fs.readlink(path.join(dir, 'root', 'glava', 'rc.glsl'))).to.equal(path.join(shaders, 'rc.glsl'));
        expect(visualizer.batchesLines || visualizer.printsWindow || visualizer.setsChannel).to.be.false;
        expect(visualizer.checkCommand(monitor, geometry, env)).to.equal(null);
      }
    });

    it('with 1.16 gives an empty config dir, the defines as -D with sizes in PX, setreference, setlatency and setchannel', async () => {
      const visualizer = fork('1.16.1', { channel: 'right', bars: { width: 9 }, defines: { GAP_RAW: 3 } });
      await fs.outputFile(path.join(dir, 'root', 'stale'), 'old');
      await visualizer.prepare();
      expect(await fs.readdir(path.join(dir, 'root'))).to.deep.equal(['glava']);
      expect(await fs.readdir(path.join(dir, 'root', 'glava'))).to.deep.equal([]);
      visualizer.channelSource = 'backdrop_right';
      const { args, env: childEnv } = visualizer.command(monitor, geometry, env);
      expect(args.slice(args.indexOf('--config-dir'), args.indexOf('--config-dir') + 2)).to.deep.equal(['--config-dir', path.join(dir, 'root', 'glava')]);
      expect(args).to.include('--print-window');
      const given = defines(args);
      // The config's sizes scale as the module's own do; the rest as written, and USE_ALPHA, which the fork's bars lack, not at all
      expect(given).to.include({ BAR_WIDTH: 'PX(9)', AMPLIFY: 'PX(200)', FLIP: '0', GAP_RAW: '3' });
      expect(given).to.not.have.property('USE_ALPHA');
      // The window is a quarter of a 1440-high reference monitor; the channel shown by glava, from the section's source
      expect(requests(args)).to.include.members(['setreference 360', 'setlatency 30', 'setchannel right', 'setsource "auto"']);
      expect(childEnv).to.deep.equal(env);
      expect(visualizer.batchesLines && visualizer.printsWindow && visualizer.setsChannel).to.be.true;

      const check = visualizer.checkCommand(monitor, geometry, env);
      expect(check.args[0]).to.equal('--check');
      expect(check.args).to.not.include('--print-window');
    });

    it('pipes a background set for it from glava 1.17.1, where it shows behind the module', () => {
      const at = (version, background) => {
        const normalized = visualizerSettings({ enabled: true, ...(background ? { background } : {}) });
        return new GlavaVisualizer(normalized, normalized.instances[0], { root: path.join(dir, 'root'), glavaVersion: () => version });
      };
      expect(at('1.17.1', 'auto').pipesBackground).to.be.true;
      expect(at('1.17.1', 'auto').command(monitor, geometry, env).args).to.include('--pipe=background:vec4');
      expect(at('1.17.0', 'auto').pipesBackground).to.be.false;
      expect(at('1.17.0', 'auto').command(monitor, geometry, env).args).to.not.include('--pipe=background:vec4');
      expect(at('1.17.1', null).pipesBackground).to.be.false;
    });

    it('takes exit status 2 for a configuration error from glava 1.17.0, and restarts an older glava whatever its status', () => {
      const normalized = visualizerSettings({ enabled: true });
      const at = version => new GlavaVisualizer(normalized, normalized.instances[0], { root: path.join(dir, 'root'), glavaVersion: () => version });
      expect(at('1.17.0').exitIsConfigError(2)).to.be.true;
      expect(at('1.17.0').exitIsConfigError(1)).to.be.false;
      expect(at('1.16.7').exitIsConfigError(2)).to.be.false;
      expect(at(null).exitIsConfigError(2)).to.be.false;
    });

    it('keeps the config root for a shader_dir of its own, and scales its sizes itself, since those shaders may be older', async () => {
      const normalized = visualizerSettings({ enabled: true, glava: { shader_dir: shaders }, placement: { anchor: 'bottom', height: '25%' }, bars: { width: 9 } });
      const visualizer = new GlavaVisualizer(normalized, normalized.instances[0], { root: path.join(dir, 'root'), glavaVersion: () => '1.16.1' });
      await visualizer.prepare();
      const { args, env: childEnv } = visualizer.command(monitor, geometry, env);
      expect(args).to.not.include('--config-dir');
      expect(childEnv.XDG_CONFIG_HOME).to.equal(path.join(dir, 'root'));
      expect(requests(args).some(request => request.startsWith('setreference'))).to.be.false;
      expect(await fs.readFile(path.join(dir, 'root', 'glava', 'bars.glsl'), 'utf8')).to.include('#define BAR_WIDTH (9.0 * float(screen.y) / 360.0)');
    });

    it('scales in pixels without a reference height, and leaves latency to the environment when unset', async () => {
      const visualizer = fork('1.16.1', { reference_height: null, latency_ms: null, bars: { width: 9 } });
      await visualizer.prepare();
      const { args, env: childEnv } = visualizer.command(monitor, geometry, env);
      expect(requests(args).some(request => /^set(reference|latency)/.test(request))).to.be.false;
      expect(defines(args)).to.include({ BAR_WIDTH: '9' });
      expect(childEnv).to.not.have.property('PULSE_LATENCY_MSEC');
    });

    it('binds fg, fg2 and background always from glava 1.35, leaving backdrop\'s color define out', () => {
      const bars = fork('1.35.0', { bars: { colors: ['#112233'] } });
      const args = bars.command(monitor, geometry, env).args;
      expect(args).to.include.members(['--pipe=fg:vec4', '--pipe=fg2:vec4', '--pipe=background:vec4']);
      expect(bars.defineValues()).to.not.have.property('COLOR');
      expect(bars.bindsColors).to.equal(true);
      // A module that configures no colors binds them too, for a first color sent live
      // fg2 only for a module that reads it: wave, circle and vu read fg alone, and glava 1.37 warns of an unread binding
      const wave = fork('1.35.0', { module: 'wave' });
      const waveArgs = wave.command(monitor, geometry, env).args;
      expect(waveArgs).to.include.members(['--pipe=fg:vec4', '--pipe=background:vec4']);
      expect(waveArgs).to.not.include('--pipe=fg2:vec4');
      expect(wave.defineValues()).to.not.have.property('BASE_COLOR');
      // Before 1.35, and with a palette GLava draws, as before
      const old = fork('1.34.0', { bars: { colors: ['#112233'] } });
      expect(old.defineValues()).to.have.property('COLOR');
      expect(old.command(monitor, geometry, env).args).to.not.include('--pipe=fg2:vec4');
      const drawn = fork('1.35.0', { palette: { mode: 'cycle' }, bars: { colors: ['#112233', '#445566'] } });
      expect(drawn.bindsColors).to.equal(false);
      expect(drawn.command(monitor, geometry, env).args).to.not.include('--pipe=fg:vec4');
    });

    it('places the window by its monitor in percent from glava 1.33, and in pixels before or without a monitor size', () => {
      const dp = { name: 'DP-2', x: 2560, y: 0, width: 1920, height: 1080 };
      const box = { x: 2560, y: 810, width: 1920, height: 270 };
      expect(fork('1.33.0').placeRequests(dp, box)).to.deep.equal(['setmonitor "DP-2"', 'setgeometry 0% 75% 100% 25%']);
      expect(fork('1.33.0').placeRequests(dp, { x: 2660, y: 0, width: 300, height: 1080 })[1]).to.equal('setgeometry 5.2083% 0% 15.625% 100%');
      expect(fork('1.32.0').placeRequests(dp, box)).to.deep.equal(['setgeometry 2560 810 1920 270']);
      expect(fork('1.33.0').placeRequests({ name: 'check' }, { x: 0, y: 0, width: 1, height: 1 })).to.deep.equal(['setgeometry 0 0 1 1']);
      const args = fork('1.33.0').command(dp, box, env).args;
      expect(args).to.include('setmonitor "DP-2"');
      expect(args).to.not.include('setgeometry 2560 810 1920 270');
    });

    it('draws graph and wave vertically from glava 1.34, and bars in any', () => {
      expect(fork('1.33.0', { module: 'graph', graph: { vertical: true } }).defineValues()).to.not.have.property('MIRROR_YX');
      expect(fork('1.34.0', { module: 'graph', graph: { vertical: true } }).defineValues()).to.include({ MIRROR_YX: 1 });
      expect(fork('1.33.0', { bars: { vertical: true } }).defineValues()).to.include({ MIRROR_YX: 1 });
    });

    it('writes each later module setting only for the glava that brought it', () => {
      const shared = { beat_flash: 0.5, drift: 'palette', bloom_color: '#00ffff' };
      const vu = { module: 'vu', vu: { ...shared, layout: 'stack', peak_needle: true, red_zone: '#ff0000', led_off: 0.25, keep_stereo: true } };
      expect(fork('1.40.0', vu).defineValues()).to.include({ BEAT_FLASH: '0.5', DRIFT_STOPS: 1, BLOOM_COLOR: '#00ffff', LAYOUT: 'STACK', PEAK_NEEDLE: 1, RED_ZONE: '#ff0000', LED_OFF: '0.25', DISABLE_MONO: 1 });
      // 1.34: vu's own colors and LED brightness stay, 1.36's layout, peak needle, tint and stereo go
      const old = fork('1.34.0', vu).defineValues();
      expect(old).to.include({ BEAT_FLASH: '0.5', DRIFT_STOPS: 1, RED_ZONE: '#ff0000', LED_OFF: '0.25' });
      expect(old).to.not.have.any.keys('LAYOUT', 'PEAK_NEEDLE', 'BLOOM_COLOR', 'DISABLE_MONO');
      expect(fork('1.26.0', { module: 'radial', radial: { beat_flash: 0.5, bass_pulse: 10 } }).defineValues()).to.not.have.any.keys('BEAT_FLASH', 'BASS_PULSE');
      expect(fork('1.38.0', { module: 'circle', circle: { inner: '#10203080' } }).defineValues()).to.not.have.property('INNER');
      expect(fork('1.39.0', { module: 'circle', circle: { inner: '#10203080' } }).defineValues()).to.include({ INNER: '@bg:#10203080' });
      expect(fork('1.35.0', { module: 'wave', wave: { draws: 'mix' } }).defineValues()).to.not.have.property('CHANNEL');
      expect(fork('1.36.0', { module: 'wave', wave: { draws: 'mix' } }).defineValues()).to.include({ CHANNEL: 'MIX' });
      // bars have had their outline color and stereo halves from the start
      expect(fork('1.26.0', { bars: { keep_stereo: true, outline_color: '#ff0000' } }).defineValues()).to.include({ DISABLE_MONO: 1, BAR_OUTLINE: '@bg:#ff0000' });
      expect(fork('1.40.0', { bars: { bloom: 50, bloom_color: 'none' } }).defineValues()).to.include({ BLOOM_COLOR: 'vec4(0.0)' });
    });

    it('gates circle\'s bass pulse and offsets on glava 1.36, halo\'s fit on 1.44, and swaps the channels in any', () => {
      const circle = { module: 'circle', circle: { bass_pulse: 10, offset_x: 0.1, offset_y: -0.1, flip: true } };
      expect(fork('1.35.0', circle).defineValues()).to.not.have.any.keys('BASS_PULSE', 'CENTER_OFFSET_X', 'CENTER_OFFSET_Y');
      expect(fork('1.35.0', circle).defineValues()).to.include({ INVERT: 1 });
      expect(fork('1.36.0', circle).defineValues()).to.include.all.keys('BASS_PULSE', 'CENTER_OFFSET_X', 'CENTER_OFFSET_Y');
      // radial's offsets are its own from the start
      expect(fork('1.30.0', { module: 'radial', radial: { offset_x: 0.1, flip: true } }).defineValues()).to.include({ INVERT: 1 }).and.to.have.property('CENTER_OFFSET_X');
      expect(fork('1.43.0', { module: 'halo', halo: { fit: false } }).defineValues()).to.not.have.property('FIT');
      expect(fork('1.44.0', { module: 'halo', halo: { fit: false } }).defineValues()).to.include({ FIT: 0 });
      expect(fork('1.26.0', { bars: { swap_channels: true, flip: true } }).defineValues()).to.include({ INVERT: 1, FLIP: 1 });
    });

    it('writes the channel colors, the wave\'s brighten and the frequency limits only for a glava that has them', () => {
      const channels = { palette: { mode: 'channels', colors: ['#111111', '#222222'] } };
      expect(fork('1.55.0', channels).drawsPalette).to.be.false;
      expect(fork('1.56.0', channels).defineValues()).to.include({ COLOR_MODE: 'CHANNELS' });
      const wave = { module: 'wave', wave: { brighten: 0 } };
      expect(fork('1.53.0', wave).defineValues()).to.not.have.property('BRIGHTEN');
      expect(fork('1.54.0', wave).defineValues()).to.have.property('BRIGHTEN');
      const range = { bars: { low_hz: 30, high_hz: 250 } };
      expect(fork('1.56.0', range).defineValues()).to.not.have.any.keys('SAMPLE_LOW_HZ', 'SAMPLE_HIGH_HZ');
      expect(fork('1.57.0', range).defineValues()).to.include({ SAMPLE_LOW_HZ: 30, SAMPLE_HIGH_HZ: 250 });
    });

    it('starts with the requests for autogain (from glava 1.31) and the sound after the instance\'s own', () => {
      const section = { requests: ['setgravitystep 3'], autogain: { level: 0.6, attack: 0.2 }, sound: { gravity_step: 1.2, mirror: true } };
      const requests = version => fork(version, section).command(monitor, geometry, env).args.filter((arg, i, all) => all[i - 1] === '-r');
      expect(requests('1.31.0').slice(-5)).to.deep.equal(['setgravitystep 3', 'setautogain 0.6', 'setautogainattack 0.2', 'setgravitystep 1.2', 'setmirror true']);
      expect(requests('1.30.0')).to.not.include('setautogain 0.6');
    });

    it('writes halo\'s motion and smoke settings from glava 1.43 only', () => {
      const section = { module: 'halo', halo: { rise: 'inward', particle_shape: 'streak', smoke_speed: 0.4, smoke_scale: 60, smoke: 20 } };
      const names = ['RISE', 'PARTICLE_SHAPE', 'SMOKE_SPEED', 'SMOKE_SCALE'];
      expect(fork('1.43.0', section).defineValues()).to.include.all.keys(names);
      const old = fork('1.42.1', section).defineValues();
      expect(old).to.include({ SMOKE: 20 });
      expect(old).to.not.have.any.keys(names);
    });

    it('writes the ring\'s effects from glava 1.46 only, halo keeping what it had before', () => {
      const ring = { center: 'orb', beat_ring: 50, bass_swell: 0.5, spread: 90, particle_size: 4, smoke: 30 };
      const radial = { module: 'radial', radial: { ...ring, particles: 4, particle_shape: 'streak' } };
      const names = ['CENTER', 'BEAT_RING', 'BASS_SWELL', 'SPREAD', 'PARTICLE_SIZE', 'SMOKE', 'PARTICLES', 'PARTICLE_SHAPE'];
      expect(fork('1.46.0', radial).defineValues()).to.include.all.keys(names);
      expect(fork('1.45.0', radial).defineValues()).to.not.have.any.keys(names);
      const halo = fork('1.45.0', { module: 'halo', halo: ring }).defineValues();
      expect(halo).to.include.all.keys(['SPREAD', 'PARTICLE_SIZE', 'SMOKE']);
      expect(halo).to.not.have.any.keys(['CENTER', 'BEAT_RING', 'BASS_SWELL']);
    });

    it('binds only what the ring\'s effects that are on read', () => {
      const off = ringUnread({ CENTER: 'NONE', BEAT_RING: '0', PARTICLES: '0', SMOKE: '0' });
      expect(off).to.have.members(['CENTER_OPACITY', 'CENTER_AMPLIFY', 'SPREAD', 'PARTICLE_LIFT', 'PARTICLE_SIZE', 'PARTICLE_LIFE', 'PARTICLE_GAIN', 'BEAT_SWELL', 'SMOKE_SPEED', 'SMOKE_SCALE']);
      expect(ringUnread({ CENTER: 'SPARKS' })).to.have.members(['CENTER_AMPLIFY', 'SPREAD', 'PARTICLE_LIFT', 'SMOKE_SPEED', 'SMOKE_SCALE']);
      expect(ringUnread({ CENTER: 'WAVE', PARTICLES: 4, SMOKE: 60 })).to.deep.equal([]);
      const radial = fork('1.46.0', { module: 'radial', radial: { center: 'orb' } });
      radial.moduleDefaults = new Map([['radial', { CENTER: 'NONE', PARTICLES: '0', SMOKE: '0', BEAT_RING: '0' }]]);
      radial.bindingsOf = () => Object.fromEntries(['CENTER_OPACITY', 'CENTER_AMPLIFY', 'SPREAD', 'BASS_SWELL'].map(name => [name, { name: name.toLowerCase(), number: () => null }]));
      expect(radial.pipedBindings({ CENTER: 'ORB' })).to.deep.equal(['center_opacity', 'bass_swell']);
    });

    it('leaves halo\'s palette to its bindings and binds its glow, which it has on by default', async () => {
      const halo = fork('1.42.0', { module: 'halo', halo: { colors: ['#33aacc', '#a0e0ff'], smoke: 20 } });
      expect(halo.defineValues()).to.include({ SMOKE: 20 }).and.not.have.property('PALETTE');
      expect(halo.pipedColorNames()).to.deep.equal(['fg', 'fg2']);
      // glava's own halo: BLOOM 40 by default, so its glow's settings are bound
      halo.bloomDefaults = new Map([['halo', '40']]);
      halo.bindingsOf = () => ({ BLOOM_RADIUS: { name: 'bloom_radius' }, BLOOM_REACT: { name: 'bloom_react' }, SPREAD: { name: 'spread' } });
      expect(halo.pipedBindings({})).to.include.members(['bloom_radius', 'bloom_react', 'spread']);
    });

    it('glows with bloom from glava 1.34, leaving it out for an older one, its radius scaled as a size', () => {
      const section = { module: 'radial', radial: { bloom: 40, bloom_radius: 20, bloom_react: 70 } };
      const old = defines(fork('1.33.0', section).command(monitor, geometry, env).args);
      expect(Object.keys(old).filter(name => name.startsWith('BLOOM'))).to.deep.equal([]);
      const glowing = fork('1.34.0', section).defineValues();
      expect(glowing).to.include({ BLOOM: 40, BLOOM_REACT: 70 });
      expect(String(glowing.BLOOM_RADIUS)).to.match(/20/);
    });

    describe('in the running window (1.26.0, reloadRequests)', () => {
      const instanceOf = section => visualizerSettings({ enabled: true, glava: { shader_dir: 'auto' }, placement: { anchor: 'bottom', height: '25%' }, ...section }).instances[0];

      it('reads pipe commands from stdin, a bare --pipe when nothing else is piped, only with -D defines', () => {
        // radial with its own colors pipes nothing else
        const unpiped = { module: 'radial' };
        expect(fork('1.26.0', unpiped).softReloads).to.be.true;
        expect(fork('1.26.0', unpiped).command(monitor, geometry, env).args).to.include('--pipe=backdrop:float').and.not.include('--pipe');
        // From 1.33 the bare --pipe works on NVIDIA, without a binding of its own; a module with piped settings binds them instead
        const bare = fork('1.33.0', unpiped);
        const args = bare.command(monitor, geometry, env).args;
        expect(args.filter(arg => arg.startsWith('--pipe'))).to.satisfy(list => list.includes('--pipe') || list.every(arg => arg.startsWith('--pipe=') && !arg.startsWith('--pipe=backdrop')));
        expect(args).to.not.include('--pipe=backdrop:float');
        expect(fork('1.25.0', unpiped).softReloads).to.be.false;
        expect(fork('1.25.0', unpiped).command(monitor, geometry, env).args).to.not.include('--pipe');
        const piped = fork('1.26.0').command(monitor, geometry, env).args.filter(arg => arg.startsWith('--pipe'));
        expect(piped).to.deep.equal(['--pipe=fg:vec4']);
        // A shader_dir of its own takes the settings in a file of the config root
        const normalized = visualizerSettings({ enabled: true, glava: { shader_dir: shaders } });
        expect(new GlavaVisualizer(normalized, normalized.instances[0], { root: dir, glavaVersion: () => '1.26.0' }).softReloads).to.be.false;
      });

      it('sends changed defines, one dropped back to the module\'s default, then #reload; nothing for no change', async () => {
        await fs.outputFile(path.join(shaders, 'bars.glsl'), '#define BAR_WIDTH PX(@bar_width:5)\n#define SPIN 4\n');
        const visualizer = fork('1.26.0', { bars: { width: 9 }, defines: { SPIN: 7 } });
        expect(await visualizer.reloadLines(instanceOf({ bars: { width: 9 }, defines: { SPIN: 7 } }))).to.deep.equal([]);
        // Not started, so nothing is bound: the size goes as a define, in its binding (settingBindings)
        expect(await visualizer.reloadLines(instanceOf({ bars: { width: 12 } }))).to.deep.equal(['#define SPIN 4', '#define BAR_WIDTH PX(@bar_width:12)', '#reload']);
      });

      it('sends changed requests and the channel on the pipe: some at once, some at the reload, the rest a restart', async () => {
        await fs.outputFile(path.join(shaders, 'bars.glsl'), '#define BAR_WIDTH PX(@bar_width:5)\n');
        const visualizer = fork('1.31.0', { requests: ['setgravitystep 4'] });
        // at once, with no reload
        expect(await visualizer.reloadLines(instanceOf({ requests: ['setgravitystep 4', 'setautogain 0.6'], channel: 'left' })))
          .to.deep.equal(['#request setautogain 0.6', '#request setchannel left']);
        // at the next reload
        visualizer.instance = instanceOf({ requests: ['setgravitystep 4'] });
        expect(await visualizer.reloadLines(instanceOf({ requests: ['setgravitystep 1.2', 'setmirror true'] })))
          .to.deep.equal(['#request setgravitystep 1.2', '#request setmirror true', '#reload']);
        // one that makes a new window, or a raw one dropped, restarts
        visualizer.instance = instanceOf({ requests: ['setgravitystep 4'] });
        expect(await visualizer.reloadLines(instanceOf({ requests: ['setgravitystep 4', 'setsamplerate 44100'] }))).to.equal(null);
        expect(await visualizer.reloadLines(instanceOf({}))).to.equal(null);
        // a typed option dropped goes back to glava's own value
        visualizer.instance = { ...instanceOf({}), autogain: { level: 0.6 } };
        expect(await visualizer.reloadLines(instanceOf({}))).to.deep.equal(['#request setautogain 0']);
      });

      it('leaves gradient unbound for a palette mode that colors whole bars, which never reads it', async () => {
        await fs.outputFile(path.join(shaders, 'bars.glsl'), '#define BAR_WIDTH PX(@bar_width:5)\n#define GRADIENT PX(@gradient:80)\n');
        const bound = async mode => {
          const visualizer = fork('1.49.1', { palette: { source: 'config', mode }, bars: { colors: ['#112233', '#445566'] } });
          await visualizer.prepare();
          return visualizer.command(monitor, geometry, env).args.filter(arg => arg.endsWith(':float'));
        };
        expect(await bound('spectrum')).to.not.include('--pipe=gradient:float');
        expect(await bound('height')).to.include('--pipe=gradient:float');
      });

      it('starts glava 1.21 with each numeric setting bound, and changes a bound one by a pipe line with no reload', async () => {
        await fs.outputFile(path.join(shaders, 'bars.glsl'), [
          '#define BAR_WIDTH PX(@bar_width:5)', '#define AMPLIFY PX(@amplify:300)', '#define GAIN @gain:2', '#define SPIN 4',
          '#define COLOR @fg:#ffffff', '#define ROTATE @rotate:(PI / 2)', ''].join('\n'));
        const visualizer = fork('1.26.0', { bars: { width: 9 }, defines: { SPIN: 7, AMPLIFY: 400 } });
        expect(visualizer.pipesSettings).to.be.true;
        await visualizer.prepare();
        const { args } = visualizer.command(monitor, geometry, env);
        // A size scaled as PX(n) goes in its binding; a bare amplify for a PX binding would start scaling, so it stays
        expect(defines(args)).to.include({ BAR_WIDTH: 'PX(@bar_width:9)', AMPLIFY: '400', SPIN: '7' });
        const bound = args.filter(arg => arg.endsWith(':float'));
        expect(bound).to.have.members(['--pipe=bar_width:float', '--pipe=gain:float']);
        visualizer.defineArgs({ hold: visualizer.stateOn() });
        expect(await visualizer.reloadLines(instanceOf({ bars: { width: 12 }, defines: { SPIN: 7, AMPLIFY: 400 } }))).to.deep.equal(['bar_width = 12']);
        expect(await visualizer.reloadLines(instanceOf({ bars: { width: 14 }, defines: { SPIN: 3, AMPLIFY: 400, GAIN: 5 } })))
          .to.deep.equal(['bar_width = 14', 'gain = 5', '#define SPIN 3', '#reload']);
        // Before 1.21 a binding drew 0 until its value came: nothing bound
        const older = fork('1.20.0', { bars: { width: 9 } });
        expect(older.pipesSettings).to.be.false;
      });

      it('binds the glow\'s radius and react only while the glow is on, since glava compiles its stage out at BLOOM 0', async () => {
        await fs.outputFile(path.join(shaders, 'bars.glsl'), [
          '#define BAR_WIDTH PX(@bar_width:5)', '#define BLOOM 0', '#define BLOOM_RADIUS PX(@bloom_radius:14)', '#define BLOOM_REACT @bloom_react:60', ''].join('\n'));
        const bound = async section => {
          const visualizer = fork('1.38.0', section);
          await visualizer.prepare();
          return { visualizer, args: visualizer.command(monitor, geometry, env).args.filter(arg => arg.endsWith(':float')) };
        };
        expect((await bound({})).args).to.deep.equal(['--pipe=bar_width:float']);
        expect((await bound({ bars: { bloom: 40 } })).args).to.have.members(['--pipe=bar_width:float', '--pipe=bloom_radius:float', '--pipe=bloom_react:float']);
        // Turned on from off: a reload with the define, the radius going with it as a define, not a pipe line
        const { visualizer } = await bound({});
        visualizer.defineArgs({ hold: visualizer.stateOn() });
        const lines = await visualizer.reloadLines(instanceOf({ bars: { bloom: 40, bloom_radius: 20 } }));
        expect(lines.at(-1)).to.equal('#reload');
        expect(lines).to.include('#define BLOOM 40').and.include('#define BLOOM_RADIUS PX(@bloom_radius:20.0)');
      });

      it('starts at glava.framerate, or under load at load_framerate, and takes a change live only from 1.39', () => {
        const requested = visualizer => requests(visualizer.command(monitor, geometry, env).args);
        expect(requested(fork('1.39.0')).some(request => request.startsWith('setframerate'))).to.equal(false);
        const set = fork('1.39.0', { glava: { shader_dir: 'auto', framerate: 50 } });
        expect(requested(set)).to.include('setframerate 50');
        set.lowered = true;
        expect(requested(set)).to.include('setframerate 20');
        expect(set.framerateLine()).to.equal('#request setframerate 20');
        expect(set.liveFramerate).to.equal(true);
        expect(fork('1.38.0').liveFramerate).to.equal(false);
      });

      it('with only_while_playing has glava 1.39 pause itself after silence_grace, hidden, and gives the lines for a change', () => {
        const requested = visualizer => requests(visualizer.command(monitor, geometry, env).args);
        const idling = fork('1.39.0', { only_while_playing: true, silence_grace: 8 });
        expect(idling.idlesInSilence).to.equal(true);
        expect(requested(idling)).to.include.members(['setidle 8', 'setidlehide true']);
        // silence_grace 0 still pauses, after a second: setidle 0 would never pause
        expect(requested(fork('1.39.0', { only_while_playing: true, silence_grace: 0 }))).to.include('setidle 1');
        // Turned off: glava's own defaults back, over the pipe
        const off = fork('1.39.0');
        expect(off.idlesInSilence).to.equal(false);
        expect(requested(off).some(request => request.startsWith('setidle'))).to.equal(false);
        expect(off.idleLines()).to.deep.equal(['#request setidle 3', '#request setidlehide false']);
        // An older glava is stopped in silence, as before
        const older = fork('1.38.0', { only_while_playing: true });
        expect(older.idlesInSilence).to.equal(false);
        expect(older.idleLines()).to.deep.equal([]);
        expect(requested(older).some(request => request.startsWith('setidle'))).to.equal(false);
      });

      it('reads a module\'s numeric bindings, each in its own form', () => {
        const bindings = settingBindings('#define A PX(@a:5)\n#define B @b:-1.5\n#define C @fg:#fff\n#define D @d:(PI / 2)\n#define E PX(@e:3\n#define F 7\n');
        expect(Object.keys(bindings)).to.deep.equal(['A', 'B']);
        expect(bindings.A.number('PX(12)')).to.equal('12');
        expect(bindings.A.number('12')).to.equal(null);
        expect(bindings.B.number('2.5')).to.equal('2.5');
        expect(bindings.B.number('PX(2)')).to.equal(null);
        expect(bindings.A.wrap('7')).to.equal('PX(@a:7)');
      });

      it('restarts for a dropped define the module\'s file lacks, set in another file', async () => {
        const visualizer = fork('1.26.0', { defines: { GAP_RAW: 3 } });
        expect(await visualizer.reloadLines(instanceOf({}))).to.equal(null);
      });

      it('switches the module, leaving the old module\'s defines that the new one lacks', async () => {
        await fs.outputFile(path.join(shaders, 'radial.glsl'), '#define C_RADIUS 128\n');
        const lines = await fork('1.26.0', { bars: { width: 9 } }).reloadLines(instanceOf({ module: 'radial' }));
        expect(lines[0]).to.equal('#request mod radial');
        expect(lines.at(-1)).to.equal('#reload');
        expect(lines.some(line => line.includes('BAR_WIDTH'))).to.be.false;
      });

      it('resets a define an earlier module left set, on coming back to the module', async () => {
        await fs.outputFile(path.join(shaders, 'bars.glsl'), '#define BAR_WIDTH PX(5)\n#define INVERT 0\n');
        await fs.outputFile(path.join(shaders, 'radial.glsl'), '#define C_RADIUS 128\n');
        const visualizer = fork('1.26.0', { defines: { INVERT: 1 } });
        visualizer.command(monitor, geometry, env);
        const radial = instanceOf({ module: 'radial' });
        // radial has no INVERT: it stays set in GLava, which only warns
        expect((await visualizer.reloadLines(radial)).some(line => line.includes('INVERT'))).to.be.false;
        visualizer.instance = radial;
        expect(await visualizer.reloadLines(instanceOf({}))).to.include('#define INVERT 0');
      });

      it('sends nothing for a piped color\'s default alone, or a number written as a string', async () => {
        const piped = fork('1.26.0', { palette: { source: 'wallpaper' } });
        piped.command(monitor, geometry, env);
        expect(await piped.reloadLines(instanceOf({ palette: { source: 'wallpaper' }, bars: { colors: '#ff0000' } }))).to.deep.equal([]);
        const typed = fork('1.26.0', { defines: { SPIN: 7 } });
        typed.command(monitor, geometry, env);
        expect(await typed.reloadLines(instanceOf({ defines: { SPIN: '7' } }))).to.deep.equal([]);
      });

      it('restarts for a line longer than glava\'s pipe reads, and a check leaves what GLava holds alone', async () => {
        const visualizer = fork('1.26.0');
        visualizer.command(monitor, geometry, env);
        expect(await visualizer.reloadLines(instanceOf({ defines: { LONG: `(${'1.0 + '.repeat(25)}1.0)` } }))).to.equal(null);
        const held = visualizer.stateOn().held;
        fork('1.26.0').checkCommand(monitor, geometry, env);
        visualizer.instance = instanceOf({ defines: { SPIN: 3 } });
        visualizer.checkCommand(monitor, geometry, env);
        expect(visualizer.stateOn().held).to.equal(held);
      });

      it('follows glava 1.22 through its status pipe in place of --print-window, and checks strictly', async () => {
        const args = version => fork(version).command(monitor, geometry, env).args;
        expect(args('1.22.0')).to.include('--status-fd=3').and.not.include('--print-window');
        expect(args('1.21.0')).to.include('--print-window').and.not.include('--status-fd=3');
        expect(fork('1.22.0').checkCommand(monitor, geometry, env).args.slice(0, 2)).to.deep.equal(['--check', '--strict']);
        expect(fork('1.21.0').checkCommand(monitor, geometry, env).args).to.not.include('--strict');
      });

      it('lets glava 1.24 draw the palette: palette.mode over the configured colors, and cycle as HUE', async () => {
        await fs.outputFile(path.join(shaders, 'bars.glsl'), '#define COLOR @fg:palette_color(d / GRADIENT, p, v / GRADIENT)\n');
        const moded = { bars: { colors: ['#ff0000', '#00ff00', '#0000ff'] }, palette: { mode: 'spectrum', period: 45 } };
        const visualizer = fork('1.24.0', moded);
        const { args } = visualizer.command(monitor, geometry, env);
        expect(defines(args)).to.include({ COLOR_MODE: 'SPECTRUM', PALETTE_PERIOD: '45.0', PALETTE: '#ff0000, #00ff00, #0000ff' });
        // The module's own COLOR reads the palette: neither defined nor piped
        expect(defines(args)).to.not.have.property('COLOR');
        expect(args.filter(arg => arg.startsWith('--pipe=fg'))).to.deep.equal([]);
        expect(visualizer.drawsPalette).to.be.true;
        // Older: the colors piped as before, two of them
        const older = fork('1.23.0', moded);
        expect(older.drawsPalette).to.be.false;
        expect(defines(older.command(monitor, geometry, env).args).COLOR).to.match(/^mix\(@fg:#ff0000 , @fg2:#00ff00 /);
        // cycle: GLava turns the hue over palette.cycle, unless a tint or a pulse needs the colors piped
        const cycling = fork('1.24.0', { palette: { source: 'cycle', cycle: '2m' } });
        expect(defines(cycling.command(monitor, geometry, env).args)).to.include({ COLOR_MODE: 'HUE', PALETTE_PERIOD: '120.0' });
        expect(fork('1.24.0', { palette: { source: 'cycle', song_pulse: 0.3 } }).drawsPalette).to.be.false;
        // A mode yields to another source, a tint or a pulse
        expect(fork('1.24.0', { palette: { mode: 'level', source: 'wallpaper' } }).drawsPalette).to.be.false;
        expect(fork('1.24.0', { palette: { mode: 'level', song_pulse: 0.2 } }).drawsPalette).to.be.false;
        // drift from 1.31
        expect(fork('1.30.0', { palette: { mode: 'drift' } }).drawsPalette).to.be.false;
        expect(fork('1.31.0', { palette: { mode: 'drift' } }).drawsPalette).to.be.true;
        // flow and pulse from 1.48, with the palette's own colors over the module's
        for (const mode of ['flow', 'pulse']) {
          const styled = { bars: { colors: ['#ff0000', '#00ff00'] }, palette: { mode, colors: ['#111111', '#222222', '#333333'] } };
          expect(fork('1.47.0', styled).drawsPalette).to.be.false;
          expect(defines(fork('1.48.0', styled).command(monitor, geometry, env).args)).to.include({ COLOR_MODE: mode.toUpperCase(), PALETTE: '#111111, #222222, #333333' });
        }
      });

      it('binds no colors where the user\'s own #define sets them, whatever the palette\'s source', () => {
        for (const source of ['config', 'cycle']) {
          const own = { palette: { source }, defines: { COLOR: '#ff0000' } };
          expect(fork('1.35.0', own).bindsColors, source).to.be.false;
          expect(fork('1.35.0', { palette: { source } }).bindsColors, source).to.equal(source === 'config');
        }
        for (const source of ['wallpaper', 'cover']) {
          const visualizer = fork('1.35.0', { palette: { source } });
          expect(visualizer.bindsColors, source).to.be.true;
          // As a preset's instance has it under a define of the section's
          expect(visualizer.bindsColorsFor({ ...visualizer.instance, pipe: null, pipeDefine: null, defines: { COLOR: '#ff0000' } }), source).to.be.false;
        }
      });

      it('keeps what a binding changed through a reload that failed, so setting it back sends it', async () => {
        for (const waiting of [false, true]) {
          const visualizer = fork('1.49.0', { defines: { SPIN: 1, GAIN: 200 } });
          const binding = { name: 'gain', number: value => (/^[\d.]+$/.test(value) ? String(value) : null), wrap: value => `@gain:${value}` };
          visualizer.bindingsOf = () => ({ GAIN: binding });
          visualizer.loadBindings = async () => {};
          visualizer.command(monitor, geometry, env);
          visualizer.stateOn().started = ['gain'];
          const change = async (spin, gain) => {
            const next = instanceOf({ defines: { SPIN: spin, GAIN: gain } });
            const lines = await visualizer.reloadLines(next);
            visualizer.instance = next;
            return lines;
          };
          // The gain before or after the define that fails
          if (waiting) {
            await change('bad', 200);
            expect(await change('bad', 250)).to.deep.equal(['gain = 250']);
          } else {
            expect(await change(1, 250)).to.deep.equal(['gain = 250']);
            await change('bad', 250);
          }
          visualizer.reloadFailed();
          expect(visualizer.stateOn().held.SPIN).to.equal('1');
          expect(await change(1, 200)).to.deep.equal(['gain = 200']);
        }
      });

      it('knows the live requests GLava kept through a reload that failed', async () => {
        const visualizer = fork('1.49.0', { defines: { SPIN: 1 }, requests: ['setidle 5'] });
        visualizer.command(monitor, geometry, env);
        const change = async (spin, idle, more = {}) => {
          const next = instanceOf({ defines: { SPIN: spin }, requests: [`setidle ${idle}`], ...more });
          const lines = await visualizer.reloadLines(next);
          visualizer.instance = next;
          return lines;
        };
        await change('bad', 5);
        expect(await change('bad', 9, { channel: 'left' })).to.deep.equal(['#request setidle 9', '#request setchannel left']);
        visualizer.reloadFailed();
        expect(await change(1, 5)).to.deep.equal(['#request setidle 5', '#request setchannel both']);
        expect(await change(1, 5)).to.deep.equal([]);
      });

      it('goes back to glava\'s default once for a typed option it kept through a reload that failed', async () => {
        const visualizer = fork('1.49.0', { defines: { SPIN: 1 } });
        visualizer.command(monitor, geometry, env);
        const change = async (spin, autogain) => {
          const next = instanceOf({ defines: { SPIN: spin }, ...(autogain === undefined ? {} : { autogain: { level: autogain } }) });
          const lines = await visualizer.reloadLines(next);
          visualizer.instance = next;
          return lines;
        };
        await change('bad');
        const on = await change('bad', 0.5);
        expect(on.every(line => line.startsWith('#request setautogain')) && on.length > 0).to.equal(true);
        visualizer.reloadFailed();
        expect(await change(1)).to.include('#request setautogain 0');
        expect(await change(1)).to.deep.equal([]);
      });

      it('asks glava 1.29 for its reload events, and goes back to what GLava runs when one fails', async () => {
        await fs.outputFile(path.join(shaders, 'radial.glsl'), '#define C_RADIUS 128\n');
        // Its events from 1.22 (followsStatus), reload undo from 1.29
        expect(fork('1.21.0').command(monitor, geometry, env).args).to.not.include('--status-fd=3');
        expect(fork('1.28.0').followsReloads).to.be.false;
        const visualizer = fork('1.29.0', { defines: { SPIN: 1 } });
        expect(visualizer.followsReloads).to.be.true;
        const args = visualizer.command(monitor, geometry, env).args;
        expect(args).to.include('--status-fd=3');
        expect(visualizer.checkCommand(monitor, geometry, env).args).to.not.include('--status-fd=3');
        const good = instanceOf({ defines: { SPIN: 2 } });
        expect(await visualizer.reloadLines(good)).to.deep.equal(['#define SPIN 2', '#reload']);
        visualizer.instance = good;
        visualizer.reloadConfirmed();
        const bad = instanceOf({ module: 'radial', defines: { SPIN: 'abc' } });
        expect(await visualizer.reloadLines(bad)).to.include('#define SPIN abc');
        visualizer.instance = bad;
        // GLava undid it: back to bars with SPIN 2, so the same settings are sent again on the next change
        expect(visualizer.reloadFailed().module).to.equal('bars');
        expect(visualizer.stateOn().held.SPIN).to.equal('2');
        const again = await visualizer.reloadLines(bad);
        expect(again).to.include('#request mod radial');
        expect(again).to.include('#define SPIN abc');
      });

      it('works each monitor\'s lines out from what its own GLava holds, after one of them started again', async () => {
        const visualizer = fork('1.49.0', { defines: { SPIN: 1 } });
        const [left, right] = ['DP-1', 'HDMI-1'].map(name => ({ ...monitor, name }));
        visualizer.command(left, geometry, env);
        visualizer.command(right, geometry, env);
        const change = async defines => {
          const next = instanceOf({ defines });
          const lines = [await visualizer.reloadLines(next, 'DP-1'), await visualizer.reloadLines(next, 'HDMI-1')];
          visualizer.instance = next;
          return lines;
        };
        await change({ SPIN: 2, GAIN: 5 });
        visualizer.reloadConfirmed(1, 'DP-1');
        // Started again with GAIN among its own: only the other was sent it, and drops it by name
        visualizer.command(right, geometry, env);
        const [kept, again] = await change({ SPIN: 3, GAIN: 6 });
        expect(kept.slice(0, -1)).to.deep.equal(again.slice(0, -1));
        // The one that failed goes back to what it confirmed, the other to what it started with
        visualizer.reloadFailed('DP-1');
        expect(visualizer.stateOn('DP-1').held).to.include({ SPIN: '2', GAIN: '5' });
        expect(visualizer.stateOn('HDMI-1').held).to.include({ SPIN: '3', GAIN: '6' });
        visualizer.reloadFailed('HDMI-1');
        expect(visualizer.stateOn('HDMI-1').held).to.include({ SPIN: '2', GAIN: '5' });
        await fs.outputFile(path.join(shaders, 'bars.glsl'), '#define SPIN 4\n#define GAIN 1\n');
        const [named, started] = await change({ SPIN: 2 });
        expect(named).to.include('#undef GAIN');
        expect(started).to.include('#define GAIN 1');
      });

      it('names each reload for glava 1.49, and takes one event as all sent before it for an older one', async () => {
        const change = async (visualizer, spin) => {
          const next = instanceOf({ defines: { SPIN: spin } });
          const lines = await visualizer.reloadLines(next);
          visualizer.instance = next;
          return lines;
        };
        const named = fork('1.49.0', { defines: { SPIN: 1 } });
        named.command(monitor, geometry, env);
        expect((await change(named, 2)).at(-1)).to.equal('#reload 1');
        expect((await change(named, 3)).at(-1)).to.equal('#reload 2');
        expect((await change(named, 4)).at(-1)).to.equal('#reload 3');
        // Both in one frame: one event, for the last; another monitor's says it again
        named.reloadConfirmed(2);
        named.reloadConfirmed(2);
        named.reloadFailed();
        expect(named.stateOn().held.SPIN).to.equal('3');

        const older = fork('1.48.0', { defines: { SPIN: 1 } });
        older.command(monitor, geometry, env);
        await change(older, 2);
        await change(older, 3);
        older.reloadConfirmed();
        await change(older, 4);
        older.reloadFailed();
        expect(older.stateOn().held.SPIN).to.equal('3');
      });

      it('drops a define sent since the start with glava 1.49, and takes its longer lines', async () => {
        const visualizer = fork('1.49.0');
        visualizer.command(monitor, geometry, env);
        const long = 'x'.repeat(200);
        const odd = instanceOf({ defines: { ODD: long } });
        expect(await visualizer.reloadLines(odd)).to.include(`#define ODD ${long}`);
        visualizer.instance = odd;
        expect(await visualizer.reloadLines(instanceOf())).to.deep.equal(['#undef ODD', '#reload 2']);
        expect(visualizer.stateOn().held).to.not.have.property('ODD');
        const older = fork('1.48.0');
        older.command(monitor, geometry, env);
        expect(await older.reloadLines(odd)).to.equal(null);
      });

      it('gives a resized window its new reference height', async () => {
        const lines = await fork('1.26.0').reloadLines(instanceOf({ placement: { anchor: 'bottom', height: '50%' } }));
        expect(lines).to.deep.equal(['#request setreference 720', '#reload']);
      });
    });

    it('writes PX only around plain numbers among the scaled sizes', () => {
      expect(referenceDefines({ A: 4, B: '2.5', C: '(1 + 2)', D: 7 }, { scaled: ['A', 'B', 'C'] })).to.deep.equal({ A: 'PX(4)', B: 'PX(2.5)', C: '(1 + 2)', D: 7 });
    });
  });

  describe('sizes for the monitor', () => {
    const { layout } = visualizerSettings({ placement: { anchor: 'bottom', width: '100%', height: '25%' } }).instances[0];

    it('writes them against the window\'s height on a monitor of the reference height', () => {
      const defines = scaledDefines({ AMPLIFY: 300, COLOR: '#fff' }, { scaled: ['AMPLIFY'], layout }, 1440);
      expect(defines).to.deep.equal({ AMPLIFY: '(300.0 * float(screen.y) / 360.0)', COLOR: '#fff' });
    });

    it('takes sizes already written as floats', () => {
      const defines = scaledDefines({ C_RADIUS: '150.0', BAR_WIDTH: '4.5' }, { scaled: ['C_RADIUS', 'BAR_WIDTH'], layout }, 1440);
      expect(defines).to.deep.equal({ C_RADIUS: '(150.0 * float(screen.y) / 360.0)', BAR_WIDTH: '(4.5 * float(screen.y) / 360.0)' });
    });

    it('scales a size the config leaves unset from the shader\'s default, and leaves other values alone', () => {
      const source = '#define GRADIENT 95\n  #define C_LINE 2.5\n#define ROTATE (PI / 2)\n#define COLOR @fg:#fff';
      expect(shaderDefines(source)).to.deep.equal({ GRADIENT: '95', C_LINE: '2.5', ROTATE: '(PI / 2)', COLOR: '@fg:#fff' });
      const defines = scaledDefines({ C_RADIUS: '150.0' }, { scaled: ['C_RADIUS', 'C_LINE', 'GRADIENT', 'ROTATE', 'NBARS'], layout }, 1440, source);
      expect(defines).to.deep.equal({
        C_RADIUS: '(150.0 * float(screen.y) / 360.0)', C_LINE: '(2.5 * float(screen.y) / 360.0)', GRADIENT: '(95.0 * float(screen.y) / 360.0)'
      });
    });

    it('leaves them alone with no reference height', () => {
      const defines = { AMPLIFY: 300 };
      expect(scaledDefines(defines, { scaled: ['AMPLIFY'], layout }, null)).to.equal(defines);
    });
  });
});
