import { expect } from 'chai';
import { SLEEVE_COVERS, animationInfo, glavaFramerate, applyLive, liveTarget, lookOn, lookOfInstance, coverShown, instanceLook, layoutFor, lookAsPreset, lookInstances, lookWallpaper, presetInfo, presetKind, presetSummary, presetsOf, resolveGeometry, visualizerSettings, enginesOf, resolveArea } from '../../src/visualizer/settings.js';
import { BUILTIN_PRESETS } from '../../src/visualizer/presets.js';
import { makeConfig } from '../helpers/fakes.js';

describe('visualizer settings', () => {
  describe('a preset per monitor', () => {
    const composed = (section = {}, options = {}) => visualizerSettings(section, { preset: 'bars', monitorPresets: { 'HDMI-0': 'lyrics-stage' }, ...options });

    it('takes the monitor out of the main look and runs its own preset\'s instances there alone', () => {
      const settings = composed();
      const bars = settings.instances.find(instance => instance.name === 'bars');
      expect(layoutFor(bars, 'HDMI-0')).to.equal(null);
      expect(layoutFor(bars, 'DP-0')).to.not.equal(null);
      const own = settings.instances.filter(instance => instance.monitor === 'HDMI-0');
      expect(own.map(instance => instance.name)).to.deep.equal(['lyrics@HDMI-0', 'bars@HDMI-0', 'ring@HDMI-0']);
      for (const instance of own) {
        expect(layoutFor(instance, 'HDMI-0')).to.not.equal(null);
        expect(layoutFor(instance, 'DP-0')).to.equal(null);
      }
      expect(settings.monitorPresets).to.deep.equal({ 'HDMI-0': 'lyrics-stage' });
    });

    it('decides the wallpaper, silence and music dim per monitor', () => {
      const settings = composed({ wallpaper_dim: 20 });
      expect(lookOn(settings, 'HDMI-0')).to.include({ preset: 'lyrics-stage', wallpaper: false, onlyWhilePlaying: true, wallpaperDim: 20 });
      expect(lookOn(settings, 'DP-0')).to.include({ preset: 'bars', wallpaper: true, onlyWhilePlaying: false });
      const lyrics = settings.instances.find(instance => instance.name === 'lyrics@HDMI-0');
      expect(lookOfInstance(settings, lyrics).preset).to.equal('lyrics-stage');
      expect(lookOfInstance(settings, settings.instances[0]).preset).to.equal('bars');
    });

    it('takes visualizer.monitor_presets unless the daemon gives its own, and none leaves the look as it was', () => {
      expect(visualizerSettings({ monitor_presets: { 'DP-0': 'ring' } }).monitorPresets).to.deep.equal({ 'DP-0': 'ring' });
      expect(visualizerSettings({ monitor_presets: { 'DP-0': 'ring' } }, { monitorPresets: {} }).monitorPresets).to.deep.equal({});
      const plain = visualizerSettings({}, { preset: 'bars' });
      expect(plain.monitorLooks).to.deep.equal({});
      expect(plain.instances[0].monitors).to.not.have.property('except');
    });

    it('refuses a preset that does not exist, or a monitor name with @', () => {
      expect(() => visualizerSettings({}, { monitorPresets: { 'DP-0': 'nope' } })).to.throw('monitor_presets.DP-0');
      expect(() => visualizerSettings({}, { monitorPresets: { 'a@b': 'ring' } })).to.throw('without @');
      expect(() => visualizerSettings({ monitor_presets: ['ring'] })).to.throw('mapping of monitor names');
      expect(() => visualizerSettings({ presets: { mine: { monitor_presets: {} } } })).to.throw('left out of a preset');
    });

    it('lays the menu\'s changes of a monitor\'s instance on that monitor alone', () => {
      expect(liveTarget('bars@HDMI-0')).to.deep.equal({ name: 'bars', monitor: 'HDMI-0' });
      expect(liveTarget('@look')).to.deep.equal({ name: '@look', monitor: null });
      expect(liveTarget('@look@HDMI-0')).to.deep.equal({ name: '@look', monitor: 'HDMI-0' });
      const settings = composed({}, { live: { 'bars@HDMI-0': { opacity: 0.3 }, bars: { opacity: 0.6 } } });
      expect(settings.instances.find(instance => instance.name === 'bars@HDMI-0').opacity).to.equal(0.3);
      expect(settings.instances.find(instance => instance.name === 'bars').opacity).to.equal(0.6);
    });
  });

  const monitor = { name: 'DP-3', x: 1920, y: 0, width: 2560, height: 1440 };
  // The single instance a section without instances describes
  const main = section => visualizerSettings(section).instances[0];
  const geometry = (section, target = monitor) => resolveGeometry(target, layoutFor(main({ enabled: true, ...section }), target.name));

  it('accepts the default section, disabled, with the bars options as GLava defines', () => {
    const settings = visualizerSettings(makeConfig().get().visualizer);
    expect(settings).to.include({ enabled: false, engine: 'glava', audio: 'pulseaudio', source: 'auto', onlyWhilePlaying: false, silenceGrace: 10, preset: null });
    expect(settings.instances.map(instance => instance.name)).to.deep.equal(['main']);
    expect(settings.instances[0]).to.include({ module: 'bars', opacity: 0.8 });
    expect(settings.instances[0].defines).to.deep.equal({
      BAR_WIDTH: 20, BAR_GAP: 1, BAR_OUTLINE_WIDTH: 0, AMPLIFY: 200, GRADIENT: 80,
      COLOR: 'mix(@fg:#000000 , @fg2:#33aacc , clamp(d / GRADIENT, 0, 1))', DIRECTION: 0, FLIP: 0, USE_ALPHA: 1
    });
    expect(settings.glava).to.deep.equal({ shaderDir: 'auto', args: [], framerate: 0, loadFramerate: 20 });
    expect(layoutFor(settings.instances[0], 'DP-3')).to.equal(settings.instances[0].layout);
  });

  it('applies typed bars options only to bars, and raw defines over them', () => {
    const bars = main({ bars: { colors: '#33AACC80', direction: 'outward', flip: true }, defines: { BAR_GAP: 3, C_LINE: true } });
    expect(bars.defines).to.include({ COLOR: '@fg:#33aacc80', DIRECTION: 1, FLIP: 1, BAR_GAP: 3, C_LINE: 1 });
    expect(main({ module: 'radial', defines: { C_RADIUS: 128 } }).defines).to.deep.equal({ C_RADIUS: 128 });
  });

  it('writes only the typed options given for the other modules, as their GLava defines', () => {
    expect(main({ module: 'graph', graph: { amplify: 250, colors: ['#802A2A', '#4f4f92'], direction: 'outward', outline: true, outline_color: '#262626' } }).defines)
      .to.deep.equal({ VSCALE: 250, COLOR: 'mix(@fg:#802a2a , @fg2:#4f4f92 , clamp(pos / GRADIENT, 0, 1))', DIRECTION: -1, DRAW_OUTLINE: 1, OUTLINE: '@bg:#262626' });
    expect(main({ module: 'radial', radial: { radius: 100, line: 2.5, bars: 120, width: 4, rotate: 90, offset_y: -10 } }).defines)
      .to.deep.equal({ C_RADIUS: '100.0', C_LINE: '2.5', NBARS: 120, BAR_WIDTH: '4.0', ROTATE: '(90.0 * PI / 180.0)', CENTER_OFFSET_Y: '-10.0' });
    expect(main({ module: 'circle', circle: { color: '#33aacc', fill: true } }).defines).to.deep.equal({ OUTLINE: '@fg:#33aacc', C_FILL: 1 });
    expect(main({ module: 'wave', wave: { color: '#b33373', max_thickness: 5 }, defines: { AMPLIFY: 450 } }).defines)
      .to.deep.equal({ BASE_COLOR: '@fg:#b33373', MAX_THICKNESS: '5.0', AMPLIFY: 450 });
    expect(main({ module: 'wave' }).defines).to.deep.equal({});
  });

  it('checks every module section and rejects unknown options, so typos show', () => {
    const fails = (section, message) => expect(() => visualizerSettings(section)).to.throw(message);
    fails({ bars: { colour: '#000000' } }, 'visualizer.bars.colour must be one of the bars options (width, gap, outline');
    fails({ module: 'radial', radial: { width: 0 } }, 'visualizer.radial.width must be a number above 0');
    fails({ module: 'graph', graph: { direction: 'up' } }, 'visualizer.graph.direction must be inward, outward');
    // The section of a module not in use is checked too
    fails({ module: 'bars', circle: { radius: -1 } }, 'visualizer.circle.radius must be a number from 0');
    fails({ module: 'wave', wave: 'big' }, 'visualizer.wave must be a mapping');
  });

  it('takes a GLava background: transparent by default, a color as #rrggbbaa, or a veil from the wallpaper', () => {
    // wave pipes no colors of its own unless set, so the pipe is there for the background alone
    const background = section => visualizerSettings({ enabled: true, module: 'wave', ...section }).instances[0];
    expect(background({})).to.include({ background: 'transparent', pipe: null });
    expect(background({ background: '#10A030' })).to.deep.include({ background: '#10a030ff', pipe: {} });
    expect(background({ background: 'muted@0.5' }).background).to.equal('muted@0.5');
    // beside the colors the wallpaper fills, not one of them
    expect(background({ background: 'auto', palette: { source: 'wallpaper' } }).pipe).to.have.keys('fg');
    const fails = (value, message) => expect(() => visualizerSettings({ background: value })).to.throw(message);
    fails('cover', 'visualizer.background must be transparent, a veil from the wallpaper (auto, muted, neutral, rich, complement, adaptive, deep, gentle, with a strength such as auto@0.5), #rrggbb or #rrggbbaa');
    fails('auto@2', 'visualizer.background must be');
  });

  it('names the key of a bad value', () => {
    const fails = (section, message) => expect(() => visualizerSettings(section)).to.throw(message);
    fails({ module: 'spiral' }, 'visualizer.module must be bars, graph, radial, circle, wave, vu, halo, waterfall, not "spiral"');
    fails({ enabled: 'yes' }, 'visualizer.enabled must be true or false');
    fails({ opacity: 1.5 }, 'visualizer.opacity must be a number from 0 to 1');
    fails({ opacity: '80%' }, 'visualizer.opacity must be a number from 0 to 1');
    fails({ bars: { width: 0 } }, 'visualizer.bars.width must be an integer from 1');
    fails({ bars: { colors: ['#000', '#fff'] } }, 'visualizer.bars.colors[0] must be a color');
    fails({ bars: { colors: [] } }, 'visualizer.bars.colors must be one color, two for a gradient, up to 8 for palette.mode');
    fails({ placement: { height: '120%' } }, 'visualizer.placement.height must be pixels or a percentage');
    fails({ placement: { anchor: 'middle' } }, 'visualizer.placement.anchor must be bottom, top');
    fails({ rect: { x: 0, y: 0, width: 10 } }, 'visualizer.rect.height must be set when rect is used');
    fails({ defines: { bar_width: 3 } }, 'visualizer.defines.bar_width must be an upper-case GLSL name');
    fails({ requests: 'setframerate 60' }, 'visualizer.requests must be a list of strings');
    fails({ source: 'a "quoted" sink' }, 'visualizer.source must be a device');
    fails({ monitors: { 'DP-3': 'yes' } }, 'visualizer.monitors.DP-3 must be true, false or a mapping');
    fails({ visualisation: true }, 'visualizer.visualisation must be one of the visualizer settings');
    fails({ silence_grace: -1 }, 'visualizer.silence_grace must be a number from 0 to 86400');
    // A fade held in the daemon's queue, and a wait past what a timer can hold, are refused
    fails({ fade_ms: 40000 }, 'visualizer.fade_ms must be a number from 0 to 10000');
    fails({ silence_grace: 3e6 }, 'visualizer.silence_grace must be a number from 0 to 86400');
    fails({ auto: { song_grace: 3e6 } }, 'visualizer.auto.song_grace must be a number from 0 to 86400');
    fails({ preset_elsewhere: 'nope' }, 'visualizer.preset_elsewhere must be one of the presets');
    fails({ preset_elsewhere: 'lyrics-only', audio: 'fifo' }, 'visualizer.preset_elsewhere must be null with audio: fifo');
    fails({ presets: { calm: { preset_elsewhere: 'bars' } } }, 'visualizer.presets.calm.preset_elsewhere must be left out of a preset');
    fails({ only_while_playing: true, audio: 'fifo' }, 'visualizer.only_while_playing must be false with audio: fifo');
    fails({ wallpaper_dim: 101 }, 'visualizer.wallpaper_dim must be an integer from 0 to 100');
    fails({ glava: { framerate: 30.5 } }, 'visualizer.glava.framerate must be an integer from 0 to 1000');
    fails({ glava: { load_framerate: -1 } }, 'visualizer.glava.load_framerate must be an integer from 0 to 1000');
    fails({ wallpaper_dim: 20, audio: 'fifo' }, 'visualizer.wallpaper_dim must be 0 with audio: fifo');
  });

  it('builds each instance from the shared settings and its own, in list order', () => {
    const settings = visualizerSettings({
      opacity: 0.5, placement: { anchor: 'bottom', height: '20%' }, bars: { width: 10 }, audio: 'fifo',
      instances: [
        { name: 'base' },
        { name: 'ring', module: 'radial', opacity: 1, placement: { anchor: 'center' }, radial: { bars: 90 } },
        { name: 'side', bars: { gap: 4 }, monitors: ['HDMI-1'] }
      ]
    });
    expect(settings.audio).to.equal('fifo');
    expect(settings.instances.map(item => [item.name, item.module, item.opacity])).to.deep.equal([
      ['base', 'bars', 0.5], ['ring', 'radial', 1], ['side', 'bars', 0.5]
    ]);
    // Mappings merge with the shared ones: the ring keeps the shared height, the side bars keep width 10
    expect(settings.instances[1].layout.placement).to.deep.include({ anchor: 'center', height: { percent: 20 } });
    expect(settings.instances[1].defines).to.deep.equal({ NBARS: 90 });
    expect(settings.instances[2].defines).to.include({ BAR_WIDTH: 10, BAR_GAP: 4 });
    expect(layoutFor(settings.instances[2], 'DP-3')).to.be.null;
  });

  it('names an instance in its errors and rejects shared settings, bad names and duplicates', () => {
    const fails = (instances, message) => expect(() => visualizerSettings({ instances })).to.throw(message);
    fails([{ name: 'ring', module: 'radial', radial: { width: 0 } }], 'visualizer.instances.ring.radial.width must be a number above 0');
    fails([{ name: 'ring', audio: 'fifo' }], 'visualizer.instances.ring.audio must be one of the visualizer instance settings');
    fails([{ module: 'bars' }], 'visualizer.instances[0].name must be a name of letters');
    fails([{ name: 'a' }, { name: 'a' }], 'visualizer.instances[1].name must be unique');
    fails([], 'visualizer.instances must be a list of visualizers');
  });

  it('lays the active preset over the section, from the command line first, and checks every preset', () => {
    const section = { enabled: true, opacity: 0.7, presets: { calm: { opacity: 0.3, module: 'wave' }, ring: { opacity: 0.2 } }, preset: 'calm' };
    let settings = visualizerSettings(section);
    expect(settings.preset).to.equal('calm');
    expect(settings.instances[0]).to.include({ module: 'wave', opacity: 0.3 });
    expect(settings.presets).to.deep.equal(['subtle', 'bars', 'graph', 'radials', 'ring', 'wave', 'wave-mix', 'glow-bars', 'glow-tinted', 'glow-ring', 'halo', 'halo-spectrum', 'halo-drift', 'halo-nova', 'halo-circle-mist', 'halo-scope', 'radial-inferno', 'radial-embers', 'radial-sparks', 'circle-wave', 'bars-bass', 'aurora', 'bars-pulse', 'bars-channels', 'bassline', 'dunes', 'oscilloscope', 'halo-channels', 'halo-comets', 'halo-corner', 'radial-sun', 'duet', 'waterfall', 'spectrogram', 'embers', 'studio', 'edge-bars', 'meters', 'meters-stacked', 'dials-stacked', 'party', 'lyrics', 'lyrics-only', 'lyrics-side', 'lyrics-ticker', 'lyrics-veil', 'lyrics-blend', 'screensaver', 'screensaver-instrumental', 'screensaver-projectm', 'lyrics-stage', 'lyrics-cover', 'lyrics-artist', 'artist-stage', 'artist-fade', 'artist-oval', 'artist-horizon', 'artist-photo', 'artist-portrait', 'artist-medallion', 'artist-ring', 'artist-ghost', 'artist-pane', 'artist-radials', 'artist-swirl', 'lyrics-blurred-swirl', 'lyrics-blurred-swirl-tinted', 'lyrics-blurred-slow', 'lyrics-blurred-sunamu', 'lyrics-blurred-tinted', 'lyrics-blurred-soft', 'lyrics-blurred-soft-tinted', 'lyrics-blurred-soft-tinted-strip', 'lyrics-blurred-offset', 'lyrics-blurred-vivid', 'lyrics-blurred-vivid-strip', 'lyrics-sharp-tinted', 'lyrics-sharp-tinted-strip', 'lyrics-sharp-bright', 'lyrics-sharp-bright-tinted', 'lyrics-sharp-duotone', 'lyrics-sharp-duotone-strip', 'cover-radials', 'lyrics-now', 'lyrics-oval', 'lyrics-frosted', 'lyrics-fade', 'lyrics-record', 'lyrics-depth', 'lyrics-crawl', 'lyrics-neon', 'lyrics-typed', 'lyrics-focus', 'lyrics-focus-pull', 'lyrics-focus-trade', 'lyrics-sharp-over-soft', 'lyrics-bokeh', 'lyrics-focus-rim', 'lyrics-focus-sweep', 'lyrics-develop', 'lyrics-subtitles', 'lyrics-strip-top', 'lyrics-tall', 'calm']);
    // Built-in presets bring their own instances; the section's ring replaces the built-in one
    settings = visualizerSettings(section, { preset: 'party' });
    expect(settings.instances.map(item => [item.name, item.module, item.opacity])).to.deep.equal([['base', 'bars', 0.7], ['ring', 'radial', 0.7]]);
    expect(visualizerSettings(section, { preset: 'ring' }).instances[0]).to.include({ name: 'main', opacity: 0.2 });
    expect(visualizerSettings(section, { preset: null }).preset).to.be.null;

    const fails = (value, message, options) => expect(() => visualizerSettings(value, options)).to.throw(message);
    fails(section, 'visualizer.preset must be one of the presets (subtle, bars, graph, radials, ring, wave, wave-mix, glow-bars, glow-tinted, glow-ring, halo, halo-spectrum, halo-drift, halo-nova, halo-circle-mist, halo-scope, radial-inferno, radial-embers, radial-sparks, circle-wave, bars-bass, aurora, bars-pulse, bars-channels, bassline, dunes, oscilloscope, halo-channels, halo-comets, halo-corner, radial-sun, duet, waterfall, spectrogram, embers, studio, edge-bars, meters, meters-stacked, dials-stacked, party, lyrics, lyrics-only, lyrics-side, lyrics-ticker, lyrics-veil, lyrics-blend, screensaver, screensaver-instrumental, screensaver-projectm, lyrics-stage, lyrics-cover, lyrics-artist, artist-stage, artist-fade, artist-oval, artist-horizon, artist-photo, artist-portrait, artist-medallion, artist-ring, artist-ghost, artist-pane, artist-radials, artist-swirl, lyrics-blurred-swirl, lyrics-blurred-swirl-tinted, lyrics-blurred-slow, lyrics-blurred-sunamu, lyrics-blurred-tinted, lyrics-blurred-soft, lyrics-blurred-soft-tinted, lyrics-blurred-soft-tinted-strip, lyrics-blurred-offset, lyrics-blurred-vivid, lyrics-blurred-vivid-strip, lyrics-sharp-tinted, lyrics-sharp-tinted-strip, lyrics-sharp-bright, lyrics-sharp-bright-tinted, lyrics-sharp-duotone, lyrics-sharp-duotone-strip, cover-radials, lyrics-now, lyrics-oval, lyrics-frosted, lyrics-fade, lyrics-record, lyrics-depth, lyrics-crawl, lyrics-neon, lyrics-typed, lyrics-focus, lyrics-focus-pull, lyrics-focus-trade, lyrics-sharp-over-soft, lyrics-bokeh, lyrics-focus-rim, lyrics-focus-sweep, lyrics-develop, lyrics-subtitles, lyrics-strip-top, lyrics-tall, calm), not "loud"', { preset: 'loud' });
    fails({ presets: { bad: { bars: { width: 0 } } } }, 'visualizer.presets.bad.bars.width must be an integer from 1');
    fails({ presets: { bad: { enabled: true } } }, 'visualizer.presets.bad.enabled must be left out of a preset');
  });

  it('places the box on the monitor by anchor, size and margin, in root coordinates', () => {
    expect(geometry({})).to.deep.equal({ x: 1920, y: 1080, width: 2560, height: 360 });
    expect(geometry({ placement: { anchor: 'top', height: 200, width: '50%' } })).to.deep.equal({ x: 2560, y: 0, width: 1280, height: 200 });
    expect(geometry({ placement: { anchor: 'left', width: '25%', height: '100%', margin: 20 } }))
      .to.deep.equal({ x: 1940, y: 20, width: 630, height: 1400 });
    expect(geometry({ placement: { anchor: 'right', width: 400, height: 400 } })).to.deep.equal({ x: 4080, y: 520, width: 400, height: 400 });
    expect(geometry({ placement: { anchor: 'center', width: 400, height: 400 } })).to.deep.equal({ x: 3000, y: 520, width: 400, height: 400 });
    expect(geometry({ placement: { anchor: 'fill', margin: '10%' } })).to.deep.equal({ x: 2176, y: 144, width: 2048, height: 1152 });
    // Sizes larger than the monitor are clamped to it
    expect(geometry({ placement: { height: 5000 } })).to.deep.equal({ x: 1920, y: 0, width: 2560, height: 1440 });
  });

  it('uses a rect over the placement, kept on the monitor', () => {
    expect(geometry({ rect: { x: '50%', y: 100, width: '50%', height: 300 } })).to.deep.equal({ x: 3200, y: 100, width: 1280, height: 300 });
    expect(geometry({ rect: { x: 2500, y: 0, width: 200, height: 10 } })).to.deep.equal({ x: 4280, y: 0, width: 200, height: 10 });
  });

  it('runs on all monitors, a list, or a mapping with per-monitor layouts', () => {
    const list = main({ enabled: true, monitors: ['DP-3'] });
    expect(layoutFor(list, 'DP-3')).to.equal(list.layout);
    expect(layoutFor(list, 'HDMI-1')).to.be.null;
    const map = main({ enabled: true, monitors: { 'DP-3': { placement: { anchor: 'top' } }, 'HDMI-1': true, 'DP-1': false } });
    expect(layoutFor(map, 'DP-3').placement.anchor).to.equal('top');
    expect(layoutFor(map, 'HDMI-1')).to.equal(map.layout);
    expect(layoutFor(map, 'DP-1')).to.be.null;
    expect(geometry({ monitors: { 'DP-3': { rect: { x: 0, y: 0, width: 100, height: 100 } } } })).to.deep.equal({ x: 1920, y: 0, width: 100, height: 100 });
  });

  describe('palette', () => {
    it('reads a palette mode and period for the configured colors, up to eight of them', () => {
      const moded = main({ module: 'bars', bars: { colors: ['#ff0000', '#00FF00', '#0000ff'] }, palette: { mode: 'spectrum', period: '90s' } });
      expect(moded.palette).to.include({ mode: 'spectrum', period: 90 });
      expect(moded.paletteColors).to.deep.equal(['#ff0000', '#00ff00', '#0000ff']);
      expect(main({ module: 'bars' }).paletteColors).to.equal(null);
      expect(() => main({ palette: { mode: 'plaid' } })).to.throw('palette.mode');
      // Kept beside other sources, where it does nothing (presets lay their own sources over the section's palette)
      expect(main({ palette: { mode: 'hue', source: 'wallpaper' } }).palette.mode).to.equal('hue');
      expect(() => main({ palette: { period: 0 } })).to.throw('palette.period');
      expect(() => main({ palette: { colors: [] } })).to.throw('palette.colors');
      expect(() => main({ palette: { colors: '#ffffff' } })).to.throw('palette.colors');
      expect(() => main({ palette: { colors: ['red'] } })).to.throw('palette.colors[0]');
      expect(() => main({ bars: { colors: Array(9).fill('#ffffff') } })).to.throw('up to 8 for palette.mode');
    });

    it('reads tints by the hour (warm, cool or a color, 0.25 unless set) and a song pulse, piping colors for them', () => {
      const tinted = main({ module: 'radial', palette: { tint: [{ time: '19:00-22:00', tint: 'warm' }, { time: '22:00-06:00', tint: '#0000FF', amount: 0.5 }], song_pulse: 0.3 } });
      expect(tinted.palette.tint).to.deep.equal([{ time: '19:00-22:00', color: '#ff8c3aff', amount: 0.25 }, { time: '22:00-06:00', color: '#0000ffff', amount: 0.5 }]);
      expect(tinted.palette.songPulse).to.equal(0.3);
      // radial's color is piped only for them: the configured one, which they change
      expect(tinted.pipe).to.not.equal(null);
      expect(main({ module: 'radial' }).pipe).to.equal(null);
      expect(main({ module: 'radial', palette: { song_pulse: 0.2 } }).pipe).to.not.equal(null);
    });

    it('rejects a tint without a time range, an unknown tint, an amount past 1 and a pulse past 1', () => {
      const fails = (palette, message) => expect(() => main({ palette })).to.throw(message);
      fails({ tint: { time: '19:00-22:00', tint: 'warm' } }, 'visualizer.palette.tint must be a list');
      fails({ tint: [{ time: 'evening', tint: 'warm' }] }, 'visualizer.palette.tint[0].time must be a range of the day');
      fails({ tint: [{ time: '19:00-22:00', tint: 'sepia' }] }, 'visualizer.palette.tint[0].tint must be warm, cool or a color');
      fails({ tint: [{ time: '19:00-22:00', tint: 'cool', amount: 2 }] }, 'visualizer.palette.tint[0].amount must be a number from 0 to 1');
      fails({ tint: [{ time: '19:00-22:00', tint: 'cool', hue: 3 }] }, 'hue');
      fails({ song_pulse: 1.5 }, 'visualizer.palette.song_pulse must be a number from 0 to 1');
    });

    it('pipes the configured colors with source: cycle, turning them every cycle (5 minutes unless set)', () => {
      const cycling = main({ palette: { source: 'cycle', cycle: '2m' }, bars: { colors: ['#000000', '#33aacc'] } });
      expect(cycling.palette).to.include({ source: 'cycle', cycle: 120 });
      expect(cycling.pipe).to.deep.equal({ fg: '#000000ff', fg2: '#33aaccff' });
      expect(main({ palette: { source: 'cycle' } }).palette.cycle).to.equal(300);
      expect(() => main({ palette: { source: 'cycle', cycle: 'soon' } })).to.throw('visualizer.palette.cycle must be a time such as 90s, 5m or 1h');
      // A raw define of the color wins: the instance keeps it and does not cycle, rather than failing a preset
      const raw = main({ palette: { source: 'cycle' }, module: 'radial', defines: { COLOR: '#ff0000' } });
      expect(raw.pipe).to.equal(null);
      expect(raw.defines.COLOR).to.equal('#ff0000');
    });

    it('turns the screensaver preset\'s ring and bars together, starting from blue', () => {
      const { instances } = visualizerSettings({}, { preset: 'screensaver' });
      const [bars, ring] = ['bars', 'ring'].map(name => instances.find(instance => instance.name === name));
      expect([bars.palette, ring.palette].map(({ source, cycle }) => ({ source, cycle }))).to.deep.equal([{ source: 'cycle', cycle: 90 }, { source: 'cycle', cycle: 90 }]);
      expect(bars.pipe).to.deep.equal({ fg: '#000000ff', fg2: '#33aaccff' });
      expect(ring.pipe).to.deep.equal({ fg: '#33aaccff', fg2: '#a0e0ffff' });
    });

    it('pipes colors that are set, so they change with no restart', () => {
      const instance = main({});
      expect(instance.palette).to.deep.equal({ source: 'config', pick: 'vivid', minContrast: 3, cycle: 300, transition: 1.5, tint: [], songPulse: 0, mode: null, colors: null, period: 30 });
      expect(instance).to.deep.include({ pipe: { fg: '#33aaccff' }, pipeDefine: 'COLOR' });
      expect(instance.defines.COLOR).to.equal('@fg:#33aacc');
      expect(main({ module: 'wave', wave: { color: '#123456' } })).to.deep.include({ pipe: { fg: '#123456ff' }, pipeDefine: 'BASE_COLOR' });
    });

    it('leaves a module with no colors set to its shader, and a raw define in it', () => {
      expect(main({ module: 'radial' })).to.include({ pipe: null, pipeDefine: null });
      expect(main({ module: 'radial' }).defines).to.not.have.property('COLOR');
      const raw = main({ defines: { COLOR: '#ff0000' } });
      expect(raw.pipe).to.equal(null);
      expect(raw.defines.COLOR).to.equal('#ff0000');
    });

    it('still refuses a raw define for colors from the wallpaper', () => {
      expect(() => main({ palette: { source: 'wallpaper' }, defines: { COLOR: '#ff0000' } })).to.throw('left out with palette.source: wallpaper');
    });

    it('pipes the foreground color with source: wallpaper, sending the configured colors first', () => {
      const gradient = main({ palette: { source: 'wallpaper', pick: 'complement', min_contrast: 4.5 }, bars: { colors: ['#000000', '#33aacc80'] } });
      expect(gradient.palette).to.deep.equal({ source: 'wallpaper', pick: 'complement', minContrast: 4.5, cycle: 300, transition: 1.5, tint: [], songPulse: 0, mode: null, colors: null, period: 30 });
      // A space before each comma: GLava reads a default up to whitespace
      expect(gradient.defines.COLOR).to.equal('mix(@fg:#000000 , @fg2:#33aacc80 , clamp(d / GRADIENT, 0, 1))');
      expect(gradient.pipe).to.deep.equal({ fg: '#000000ff', fg2: '#33aacc80' });

      const single = main({ palette: { source: 'wallpaper' } });
      expect(single.defines.COLOR).to.equal('@fg:#33aacc');
      expect(single.pipe).to.deep.equal({ fg: '#33aaccff' });
    });

    it('pipes each module\'s own foreground, with GLava\'s colors when none is set', () => {
      const piped = (module, options = {}) => main({ module, palette: { source: 'wallpaper' }, ...options });
      expect(piped('graph').defines.COLOR).to.equal('mix(@fg:#802a2a , @fg2:#4f4f92 , clamp(pos / GRADIENT, 0, 1))');
      expect(piped('radial', { radial: { colors: '#ff0000' } }).pipe).to.deep.equal({ fg: '#ff0000ff' });
      expect(piped('circle').defines.OUTLINE).to.equal('@fg:#333333');
      expect(piped('wave', { wave: { color: '#123456' } })).to.deep.include({ pipe: { fg: '#123456ff' } });
      expect(piped('wave').defines.BASE_COLOR).to.equal('@fg:#b33373');
    });

    it('applies per instance and in presets', () => {
      const settings = visualizerSettings({
        palette: { source: 'wallpaper' },
        instances: [{ name: 'low' }, { name: 'top', palette: { source: 'config' } }],
        presets: { plain: { palette: { source: 'config' } } }
      });
      expect(settings.instances.map(instance => instance.palette.source)).to.deep.equal(['wallpaper', 'config']);
      const plain = visualizerSettings({ palette: { source: 'wallpaper' }, presets: { plain: { palette: { source: 'config' } } } }, { preset: 'plain' });
      expect(plain.instances[0].palette.source).to.equal('config');
    });

    it('rejects bad values, and a raw define of the color it pipes', () => {
      expect(() => main({ palette: { source: 'album' } })).to.throw('visualizer.palette.source must be config, wallpaper, cover, cycle, not "album"');
      expect(() => main({ palette: { pick: 'loud' } })).to.throw('visualizer.palette.pick must be vivid, dominant, complement');
      expect(() => main({ palette: { min_contrast: 30 } })).to.throw('visualizer.palette.min_contrast must be a contrast ratio from 1 to 21');
      expect(() => main({ palette: { colour: 1 } })).to.throw('visualizer.palette.colour must be one of the palette settings');
      expect(() => main({ palette: { transition: 60 } })).to.throw('visualizer.palette.transition must be a time from 0 to 30s');
      expect(() => main({ palette: { transition: 'soon' } })).to.throw('visualizer.palette.transition must be a time from 0 to 30s');
      expect(main({ palette: { transition: '2s' } }).palette.transition).to.equal(2);
      expect(main({ palette: { transition: 0 } }).palette.transition).to.equal(0);
      expect(() => main({ palette: { source: 'wallpaper' }, defines: { COLOR: '#ff0000' } }))
        .to.throw('visualizer.defines.COLOR must be left out with palette.source: wallpaper (set bars.colors instead)');
      // Without the wallpaper source a raw COLOR stays allowed, and in a preset whose instances take the wallpaper's
      // colors (lyrics-veil) it wins there, rather than making the section an error
      expect(main({ defines: { COLOR: '#ff0000' } }).defines.COLOR).to.equal('#ff0000');
      const veilBars = visualizerSettings({ defines: { COLOR: '#ff0000' }, preset: 'lyrics-veil' }).instances.find(item => item.name === 'bars');
      expect(veilBars).to.include({ pipe: null });
      expect(veilBars.defines.COLOR).to.equal('#ff0000');
    });
  });

  describe('menu changes (live)', () => {
    const section = {
      opacity: 0.8, bars: { amplify: 300, colors: ['#000000', '#33aacc'] },
      presets: { faint: { opacity: 0.4 }, duo: { instances: [{ name: 'low' }, { name: 'ring', module: 'radial' }] } }
    };

    it('lays changes over the section without instances, after the preset', () => {
      const live = { main: { opacity: 0.5, bars: { amplify: 120 } } };
      const settings = visualizerSettings(section, { live });
      expect(settings.instances[0]).to.include({ opacity: 0.5 });
      expect(settings.instances[0].defines.AMPLIFY).to.equal(120);
      // Colors the change left alone stay
      expect(settings.instances[0].defines.COLOR).to.equal('mix(@fg:#000000 , @fg2:#33aacc , clamp(d / GRADIENT, 0, 1))');
      expect(visualizerSettings(section, { preset: 'faint', live: { main: { module: 'wave' } } }).instances[0]).to.include({ opacity: 0.4, module: 'wave' });
    });

    it('lays changes over the named instances, and checks them', () => {
      const settings = visualizerSettings(section, { preset: 'duo', live: { ring: { opacity: 0.3 } } });
      expect(settings.instances.map(item => [item.name, item.module, item.opacity])).to.deep.equal([['low', 'bars', 0.8], ['ring', 'radial', 0.3]]);
      expect(() => visualizerSettings(section, { live: { main: { opacity: 3 } } })).to.throw('visualizer.opacity must be a number from 0 to 1');
      expect(() => applyLive({}, { main: { enabled: true } })).to.throw('visualizer.live.main.enabled must be one of the visualizer instance settings');
      expect(applyLive({ a: 1 }, {})).to.deep.equal({ a: 1 });
    });

    it('checks the later module settings by kind', () => {
      expect(() => visualizerSettings({ module: 'vu', vu: { layout: 'diagonal' } })).to.throw(/vu.layout must be auto, side, stack/);
      expect(() => visualizerSettings({ module: 'wave', wave: { draws: 'both' } })).to.throw(/wave.draws/);
      expect(() => visualizerSettings({ bars: { beat_flash: 2 } })).to.throw(/bars.beat_flash must be a number from 0 to 1/);
      expect(() => visualizerSettings({ module: 'circle', circle: { inner: 'blue' } })).to.throw(/circle.inner must be a color/);
      expect(() => visualizerSettings({ module: 'graph', graph: { bloom_color: 'red' } })).to.throw(/graph.bloom_color/);
      expect(() => visualizerSettings({ module: 'radial', radial: { bar_alias: 0 } })).to.throw(/radial.bar_alias/);
      // bass pulse is pixels, scaled with the window
      expect(visualizerSettings({ module: 'circle', circle: { bass_pulse: 8 } }).instances[0].scaled).to.include('BASS_PULSE');
    });

    it('takes halo\'s options, its colors as its palette, and its glow on by default', () => {
      const [item] = visualizerSettings({ module: 'halo', halo: { radius: 140, spread: 200, particle_life: 2, sectors: 48, smoke: 30, smoke_color: '#808080', colors: ['#33aacc', '#a0e0ff', '#ffffff'] } }).instances;
      expect(item.defines).to.include({ C_RADIUS: '140.0', SPREAD: '200.0', PARTICLE_LIFE: '2.0', SECTORS: 48, SMOKE: 30, SMOKE_COLOR: '#808080' });
      // The colors are the palette, the first two bound as fg and fg2, and piped
      expect(item.defines.PALETTE).to.equal('@fg:#33aacc , @fg2:#a0e0ff , #ffffff');
      expect(item.pipe).to.deep.equal({ fg: '#33aaccff', fg2: '#a0e0ffff' });
      expect(item.scaled).to.include.members(['C_RADIUS', 'SPREAD', 'PARTICLE_SIZE']);
      expect(() => visualizerSettings({ module: 'halo', halo: { smoke: 120 } })).to.throw(/halo.smoke/);
      expect(() => visualizerSettings({ module: 'halo', halo: { sectors: 2.5 } })).to.throw(/halo.sectors/);
      expect(instanceLook({ module: 'halo' })).to.include({ bloom: 40, amplify: undefined });
      expect(instanceLook({ module: 'halo', halo: { bloom: 0 } })).to.include({ bloom: 0 });
    });

    it('takes the waterfall\'s options, its colors as its palette and its speed scaled', () => {
      const waterfall = { colors: ['#112233', '#445566', '#778899'], scroll: 90, flip: true, vertical: true, direction: 'high_first', draws: 'left', gain: 2, floor: 10, fade: 0 };
      const [item] = visualizerSettings({ module: 'waterfall', waterfall }).instances;
      expect(item.defines).to.include({ SCROLL_SPEED: '90.0', FLIP: 1, MIRROR_YX: 1, DIRECTION: 1, CHANNEL: 'LEFT', GAIN: '2.0', LEVEL_FLOOR: 10, FADE: 0 });
      expect(item.defines.PALETTE).to.equal('@fg:#112233 , @fg2:#445566 , #778899');
      expect(item.scaled).to.include('SCROLL_SPEED');
      expect(() => visualizerSettings({ module: 'waterfall', waterfall: { fade: 101 } })).to.throw(/waterfall.fade/);
      expect(() => visualizerSettings({ module: 'waterfall', waterfall: { draws: 'both' } })).to.throw(/waterfall.draws/);
    });

    it('takes frequency limits where the spectrum is drawn, and the wave\'s brighten', () => {
      for (const module of ['bars', 'graph', 'radial', 'circle', 'halo', 'waterfall']) {
        expect(visualizerSettings({ module, [module]: { low_hz: 30, high_hz: 250 } }).instances[0].defines, module).to.include({ SAMPLE_LOW_HZ: 30, SAMPLE_HIGH_HZ: 250 });
      }
      for (const module of ['wave', 'vu']) expect(() => visualizerSettings({ module, [module]: { low_hz: 30 } }), module).to.throw(`${module}.low_hz`);
      expect(() => visualizerSettings({ bars: { high_hz: -1 } })).to.throw(/bars.high_hz/);
      expect(visualizerSettings({ module: 'wave', wave: { brighten: 0 } }).instances[0].defines).to.include({ BRIGHTEN: '0.0' });
    });

    it('takes glava 1.46\'s ring effects and bass swell, in the modules that have them', () => {
      const ring = { center: 'minibars', center_color: '#112233', center_opacity: 0.5, center_amplify: 2, beat_ring: 80, bass_swell: 1.5 };
      const DEFINES = { CENTER: 'MINIBARS', CENTER_COLOR: '#112233', CENTER_OPACITY: '0.5', CENTER_AMPLIFY: '2.0', BEAT_RING: 80, BASS_SWELL: '1.5' };
      for (const module of ['halo', 'radial', 'circle']) expect(visualizerSettings({ module, [module]: ring }).instances[0].defines, module).to.include(DEFINES);
      for (const module of ['bars', 'graph', 'wave']) expect(visualizerSettings({ module, [module]: { bass_swell: 1 } }).instances[0].defines, module).to.include({ BASS_SWELL: '1.0' });
      const [radial] = visualizerSettings({ module: 'radial', radial: { particles: 0, sectors: 48, particle_lift: 1, particle_gain: 12, particle_color: '#ff0000', smoke: 40, spread: 90 } }).instances;
      expect(radial.defines).to.include({ PARTICLES: 0, SECTORS: 48, PARTICLE_LIFT: '1.0', PARTICLE_GAIN: '12.0', PARTICLE_COLOR: '#ff0000', SMOKE: 40, SPREAD: '90.0' });
      const [halo] = visualizerSettings({ module: 'halo', halo: { ring_amplify: 110 } }).instances;
      expect(halo.defines).to.include({ RING_AMPLIFY: '110.0' });
      expect(halo.scaled).to.include('RING_AMPLIFY');
      for (const [module, key, value] of [['radial', 'center', 'star'], ['radial', 'particles', 5], ['circle', 'beat_ring', 101], ['halo', 'center_opacity', 2], ['vu', 'bass_swell', 1], ['bars', 'center', 'orb']]) {
        expect(() => visualizerSettings({ module, [module]: { [key]: value } }), key).to.throw(`${module}.${key}`);
      }
      for (const preset of ['halo-nova', 'halo-circle-mist', 'halo-scope', 'radial-inferno', 'radial-embers', 'radial-sparks', 'circle-wave', 'bars-bass']) {
        expect(() => visualizerSettings({}, { preset }), preset).to.not.throw();
      }
    });

    it('takes autogain and how glava follows the sound as instance options', () => {
      const [item] = visualizerSettings({ autogain: { level: 0.5, release: 8 }, sound: { gravity_step: 1.2, avg_frames: 10, mirror: true } }).instances;
      expect(item.autogain).to.deep.equal({ level: 0.5, release: 8 });
      expect(item.sound).to.deep.equal({ gravityStep: 1.2, avgFrames: 10, mirror: true });
      expect(visualizerSettings({ autogain: {} }).instances[0].autogain).to.deep.equal({ level: 0.6 });
      expect(visualizerSettings({}).instances[0]).to.include({ autogain: null, sound: null });
      for (const [key, value] of [['autogain', { level: 2 }], ['autogain', { gain: 1 }], ['sound', { avg_frames: 0 }], ['sound', { smooth_factor: 3 }], ['sound', { mirror: 'yes' }]]) {
        expect(() => visualizerSettings({ [key]: value }), JSON.stringify(value)).to.throw(key);
      }
    });

    it('takes halo\'s motion and smoke options', () => {
      const [item] = visualizerSettings({ module: 'halo', halo: { rise: 'inward', particle_shape: 'streak', smoke_speed: 0, smoke_scale: 60 } }).instances;
      expect(item.defines).to.include({ RISE: 'INWARD', PARTICLE_SHAPE: 'STREAK', SMOKE_SPEED: '0.0', SMOKE_SCALE: '60.0' });
      expect(item.scaled).to.include('SMOKE_SCALE');
      for (const halo of [{ rise: 'up' }, { particle_shape: 'star' }, { smoke_speed: -1 }, { smoke_scale: 0 }]) {
        expect(() => visualizerSettings({ module: 'halo', halo })).to.throw(`halo.${Object.keys(halo)[0]}`);
      }
      for (const preset of ['halo-spectrum', 'halo-drift']) expect(() => visualizerSettings({}, { preset }), preset).to.not.throw();
    });

    it('keeps meters side by side and offers them stacked, with glava\'s gallery looks', () => {
      expect(BUILTIN_PRESETS.meters.instances[0].vu.layout).to.equal('side');
      expect(BUILTIN_PRESETS['meters-stacked'].instances[0].vu.layout).to.equal('stack');
      for (const name of ['meters', 'meters-stacked', 'dials-stacked', 'glow-tinted', 'wave-mix']) {
        expect(() => visualizerSettings({}, { preset: name }), name).to.not.throw();
      }
    });

    it('describes an instance as the menu shows it', () => {
      expect(instanceLook(section)).to.deep.equal({
        module: 'bars', visible: true, autogain: {}, sound: {}, opacity: 0.8, anchor: 'bottom', rect: null, palette: { source: 'config', pick: 'vivid', min_contrast: 3 },
        amplify: 300, bloom: 0, vertical: false, settings: { amplify: 300, colors: ['#000000', '#33aacc'] }, others: {}, colors: ['#000000', '#33aacc'], colorOption: 'colors'
      });
      const ring = instanceLook(section, { preset: 'duo', live: { ring: { placement: { anchor: 'center' }, palette: { source: 'wallpaper' } } } }, 'ring');
      expect(ring).to.include({ module: 'radial', anchor: 'center', amplify: 300 });
      expect(ring.palette.source).to.equal('wallpaper');
      expect(ring.colors).to.deep.equal(['#cc3333', '#cca0a0']);
      expect(instanceLook({ module: 'wave' })).to.include({ amplify: 500, colorOption: 'color' });
      expect(instanceLook(section, { live: { main: { visible: false } } })).to.include({ visible: false });
    });

    it('takes visible per instance, and nothing but true or false', () => {
      const shown = visualizerSettings({ instances: [{ name: 'a' }, { name: 'b', visible: false }, { name: 'c', engine: 'sleeve', visible: false }] });
      expect(shown.instances.map(item => item.visible)).to.deep.equal([true, false, false]);
      expect(() => visualizerSettings({ instances: [{ name: 'a', visible: 'no' }] })).to.throw('visualizer.instances.a.visible must be');
    });

    it('runs the built-in looks with lyrics only while sound plays, except with audio: fifo', () => {
      expect(visualizerSettings({}, { preset: 'lyrics-stage' }).onlyWhilePlaying).to.equal(true);
      expect(visualizerSettings({}, { preset: 'ring' }).onlyWhilePlaying).to.equal(false);
      expect(visualizerSettings({ audio: 'fifo' }, { preset: 'lyrics-stage' }).onlyWhilePlaying).to.equal(false);
      // A preset of the user's own says for itself
      expect(visualizerSettings({ presets: { 'lyrics-stage': { instances: [{ name: 'l', engine: 'sleeve' }] } } }, { preset: 'lyrics-stage' }).onlyWhilePlaying).to.equal(false);
    });

    it('gives projectM its frame rate and preset time, and no module or colors', () => {
      const section = { instances: [{ name: 'milk', engine: 'projectm', projectm: { fps: 24 } }] };
      expect(instanceLook(section, {}, 'milk')).to.deep.equal({
        engine: 'projectm', module: 'projectm', visible: true, projectm: { fps: 24, preset_duration: 30, min_rating: 0, transparency: 0, tint: 0, blend: 3, folders: [], traits: ['-flashing'], playlist: null, match_colors: false, pointer: 'ripple', scale: 1, preset_path: null }, opacity: 1, anchor: 'bottom', rect: null,
        palette: { source: 'config', pick: 'vivid', min_contrast: 3 }, colors: [], colorOption: null
      });
    });

    it('adds an instance for a live change naming one the look lacks with its engine, and only then', () => {
      const added = { engine: 'glava', module: 'radial', rect: { x: '25%', y: '25%', width: '50%', height: '50%' } };
      const settings = visualizerSettings({ module: 'bars' }, { live: { main: { opacity: 0.5 }, 'visualizer-2': added } });
      expect(settings.instances.map(item => [item.name, item.module, item.opacity])).to.deep.equal([['main', 'bars', 0.5], ['visualizer-2', 'radial', 0.8]]);
      // A change for a missing name without an engine (kept from a preset switched away from) adds nothing
      expect(visualizerSettings({}, { preset: 'ring', live: { bars: { opacity: 0.3 } } }).instances.map(item => item.name)).to.deep.equal(['ring']);
      expect(lookInstances({}, { preset: 'ring', live: { 'visualizer-2': added, lyrics: { engine: 'sleeve' } } })).to.deep.equal([
        { name: 'ring', engine: 'glava', module: 'radial', visible: true, added: false },
        { name: 'visualizer-2', engine: 'glava', module: 'radial', visible: true, added: true },
        { name: 'lyrics', engine: 'sleeve', module: 'sleeve', visible: true, added: true }
      ]);
    });

    it('unsets a key a live change sets to null, and saves without it', () => {
      const section = { instances: [{ name: 'b', module: 'bars', rect: { x: 0, y: 0, width: '50%', height: '50%' } }, { name: 'l', engine: 'sleeve', sleeve: { lyrics_area: '33%x100%+0+0' } }] };
      const live = { b: { rect: null, placement: { anchor: 'top' } }, l: { sleeve: { lyrics_area: null } } };
      const settings = visualizerSettings(section, { live });
      expect(settings.instances[0].layout.rect).to.equal(null);
      expect(settings.instances[1].sleeve.lyricsArea).to.equal(null);
      expect(lookAsPreset(section, { live }).instances).to.deep.equal([
        { name: 'b', module: 'bars', placement: { anchor: 'top' } }, { name: 'l', engine: 'sleeve', sleeve: {} }
      ]);
    });

    it('saves added instances with the look, leaving out ones disabled again', () => {
      const live = { 'visualizer-2': { engine: 'glava', module: 'wave', visible: true }, projectm: { engine: 'projectm', visible: false } };
      expect(lookAsPreset({ opacity: 0.5 }, { live }).instances).to.deep.equal([{ name: 'main' }, { name: 'visualizer-2', engine: 'glava', module: 'wave', visible: true }]);
      expect(lookAsPreset({ opacity: 0.5 }, { live: { projectm: live.projectm } })).to.deep.equal({});
      expect(lookAsPreset({}, { preset: 'ring', live }).instances.map(item => item.name)).to.deep.equal(['ring', 'visualizer-2']);
    });

    it('takes the look\'s wallpaper as a live change of the whole look, saved with the preset', () => {
      const live = { '@look': { wallpaper: '3 star videos' } };
      expect(visualizerSettings({}, { preset: 'ring', live })).to.include({ wallpaper: true, wallpaperPreset: '3 star videos' });
      expect(lookWallpaper({}, { preset: 'ring', live })).to.equal('3 star videos');
      expect(lookWallpaper({}, { preset: 'lyrics-stage' })).to.equal(false);
      expect(lookWallpaper({})).to.equal(true);
      expect(lookAsPreset({}, { preset: 'ring', live }).wallpaper).to.equal('3 star videos');
      expect(lookAsPreset({ opacity: 0.4 }, { live: { '@look': { wallpaper: false } } })).to.deep.equal({ wallpaper: false });
      expect(() => visualizerSettings({}, { live: { '@look': { opacity: 0.2 } } })).to.throw(/live.@look.opacity/);
      // Not an instance to add
      expect(lookInstances({}, { live })).to.have.length(1);
    });

    it('turns the active preset and the changes into one preset to save', () => {
      expect(lookAsPreset(section, { preset: 'faint', live: { main: { bars: { amplify: 100 } } } })).to.deep.equal({ opacity: 0.4, bars: { amplify: 100 } });
      expect(lookAsPreset(section, { live: {} })).to.deep.equal({});
      expect(lookAsPreset(section, { preset: 'duo', live: { ring: { opacity: 0.3 } } })).to.deep.equal({
        instances: [{ name: 'low' }, { name: 'ring', module: 'radial', opacity: 0.3 }]
      });
    });
  });

  it('takes bloom in every module, a percent strength and reaction and a radius in pixels', () => {
    const bars = visualizerSettings({ enabled: true, bars: { bloom: 30, bloom_radius: 12 } }).instances[0];
    expect(bars.defines).to.include({ BLOOM: 30, BLOOM_RADIUS: '12.0' });
    const wave = visualizerSettings({ enabled: true, module: 'wave', wave: { bloom: 0, bloom_react: 100 } }).instances[0];
    expect(wave.defines).to.include({ BLOOM: 0, BLOOM_REACT: 100 });
    expect(() => visualizerSettings({ enabled: true, bars: { bloom: 150 } })).to.throw('bars.bloom must be an integer from 0 to 100');
  });

  it('takes glava 1.34\'s vu meters: a style, levels in dBFS, sizes scaled and its needle color piped', () => {
    const vu = visualizerSettings({ enabled: true, module: 'vu', vu: { style: 'needle', reference: -14, peak_lamp: -2, needle_width: 3, segments: 30 } }).instances[0];
    expect(vu.defines).to.include({ STYLE: 'NEEDLE', VU_REFERENCE: '-14.0', PEAK_LAMP: '-2.0', NEEDLE_WIDTH: '3.0', SEGMENTS: 30 });
    expect(vu.scaled).to.include.members(['METER_GAP', 'SEGMENT_GAP', 'SCALE_WIDTH', 'NEEDLE_WIDTH']);
    expect(() => visualizerSettings({ enabled: true, module: 'vu', vu: { style: 'analog' } })).to.throw('visualizer.vu.style must be needle, leds');
    expect(visualizerSettings({ enabled: true, module: 'vu', palette: { source: 'wallpaper' } }).instances[0].pipeDefine).to.equal('NEEDLE_COLOR');
  });

  it('draws bars, graph and wave down the window with vertical (MIRROR_YX), set only when given', () => {
    expect(visualizerSettings({ enabled: true, bars: { vertical: true, flip: true } }).instances[0].defines).to.include({ MIRROR_YX: 1, FLIP: 1 });
    expect(visualizerSettings({ enabled: true }).instances[0].defines).to.not.have.property('MIRROR_YX');
    expect(visualizerSettings({ enabled: true, module: 'graph', graph: { vertical: true } }).instances[0].defines).to.include({ MIRROR_YX: 1 });
    expect(visualizerSettings({ enabled: true, module: 'wave', wave: { vertical: false } }).instances[0].defines).to.include({ MIRROR_YX: 0 });
    expect(() => visualizerSettings({ enabled: true, module: 'circle', circle: { vertical: true } })).to.throw('circle.vertical');
  });

  describe('engine lavfi', () => {
    it('takes its bars, frame rate, render scale and one color, with mpv and xwinwrap by default', () => {
      const [bars] = visualizerSettings({ instances: [{ name: 'bars', engine: 'lavfi', palette: { source: 'config' } }] }).instances;
      expect(bars).to.include({ engine: 'lavfi', module: 'lavfi', pipe: null });
      expect(bars.lavfi).to.deep.equal({ bars: 48, fps: 60, renderScale: 0.5, color: '#33aacc', command: 'mpv', xwinwrap: 'xwinwrap', args: [] });
      expect(bars.paletteColors).to.deep.equal(['#33aacc']);
      const [own] = visualizerSettings({ instances: [{ name: 'b', engine: 'lavfi', lavfi: { bars: 64, render_scale: 0.25, color: '#FF8800' } }] }).instances;
      expect(own.lavfi).to.include({ bars: 64, renderScale: 0.25, color: '#ff8800' });
    });

    it('refuses colors that change, which FFmpeg takes only at its start, and settings it does not have', () => {
      const lavfi = extra => () => visualizerSettings({ instances: [{ name: 'b', engine: 'lavfi', ...extra }] });
      expect(lavfi({ palette: { source: 'wallpaper' } })).to.throw('palette.source must be config for engine lavfi');
      expect(lavfi({ palette: { song_pulse: 0.3 } })).to.throw('without tint or song_pulse for engine lavfi');
      expect(lavfi({ lavfi: { render_scale: 0 } })).to.throw('lavfi.render_scale');
      expect(lavfi({ lavfi: { mode: 'dots' } })).to.throw('lavfi');
    });
  });

  describe('engines', () => {
    it('chooses the engine per instance, inheriting the section\'s', () => {
      const { instances } = visualizerSettings({ engine: 'sleeve', instances: [{ name: 'lyrics' }, { name: 'bars', engine: 'glava', module: 'wave' }] });
      expect(instances.map(item => [item.name, item.engine, item.module])).to.deep.equal([['lyrics', 'sleeve', 'lyrics'], ['bars', 'glava', 'wave']]);
    });

    it('checks GLava\'s settings only on GLava instances', () => {
      expect(() => visualizerSettings({ engine: 'sleeve', module: 'nope' })).to.not.throw();
      expect(() => visualizerSettings({ module: 'nope' })).to.throw('visualizer.module');
    });

    it('takes the sung words\' style, ease, color and glow (sleeve 0.67.0 to 0.69.0), and refuses other values', () => {
      const [item] = visualizerSettings({ engine: 'sleeve', sleeve: {
        lyrics_words: 'pop', lyrics_word_ease: 'ease-out', style: { '--lyrics-sung-color': '#ffd166', '--lyrics-sung-glow': '6px' }
      } }).instances;
      expect(item.sleeve).to.include({ lyricsWords: 'pop', lyricsWordEase: 'ease-out' });
      expect(item.sleeve.style).to.deep.equal({ '--lyrics-sung-color': '#ffd166', '--lyrics-sung-glow': '6px' });
      expect(() => visualizerSettings({ engine: 'sleeve', sleeve: { lyrics_words: 'shimmer' } })).to.throw('lyrics_words');
      expect(() => visualizerSettings({ engine: 'sleeve', sleeve: { lyrics_word_ease: 'bounce' } })).to.throw('lyrics_word_ease');
    });

    it('takes the word effects (sleeve 0.77.0) as a list or words, in sleeve\'s order and each once, and the word\'s looks', () => {
      const effects = given => visualizerSettings({ engine: 'sleeve', sleeve: { lyrics_word_effects: given } }).instances[0].sleeve.lyricsWordEffects;
      expect(effects('trail pulse')).to.equal('pulse trail');
      expect(effects(['wave', 'pulse', 'wave'])).to.equal('pulse wave');
      expect(effects('spotlight, rise')).to.equal('spotlight rise');
      expect(effects('none')).to.equal('none');
      expect(effects([])).to.equal('none');
      for (const value of ['sparkle', 'none pulse', 3, { pulse: true }]) {
        expect(() => effects(value), JSON.stringify(value)).to.throw('lyrics_word_effects must be none or any of pulse, ripple');
      }
      const style = { '--lyrics-current-color': '#ffd166', '--lyrics-word-color': '135deg #a18cd1 #fbc2eb', '--lyrics-word-glow': '12px',
        '--lyrics-word-scale': '1.1', '--lyrics-word-lift': '0.05em', '--lyrics-pulse-glow': '14px', '--lyrics-swell-size': '0.2' };
      expect(visualizerSettings({ engine: 'sleeve', sleeve: { style } }).instances[0].sleeve.style).to.deep.equal(style);
    });

    it('takes the sleeve settings, leaving unset ones out', () => {
      const [item] = visualizerSettings({ engine: 'sleeve', sleeve: { now: 'full', lyrics_align: 'center', no_sandbox: true, command: '/opt/sleeve' } }).instances;
      expect(item.sleeve).to.deep.equal({
        now: 'full', nowPosition: null, lyricsAlign: 'center', lyricsDirection: null, lyricsWords: null, lyricsWordEase: null, lyricsWordEffects: null, lyricsArea: null, nowArea: null, background: null, lyricsBackground: null, cover: null, style: null, mapBelow: null, noSandbox: true, command: '/opt/sleeve'
      });
    });

    it('rejects sleeve settings that make no sense, naming the key', () => {
      expect(() => visualizerSettings({ engine: 'sleeve', sleeve: { now: 'huge' } })).to.throw('visualizer.sleeve.now must be');
      const row = { lyrics_direction: 'horizontal', style: { '--lyrics-row-gap': '4em', '--lyrics-fade-side': '20%' } };
      expect(visualizerSettings({ engine: 'sleeve', sleeve: row }).instances[0].sleeve).to.deep.include({ lyricsDirection: 'horizontal', style: row.style });
      expect(() => visualizerSettings({ engine: 'sleeve', sleeve: { lyrics_direction: 'sideways' } })).to.throw('visualizer.sleeve.lyrics_direction must be');
      expect(() => visualizerSettings({ engine: 'sleeve', sleeve: { now_position: 'middle' } })).to.throw('visualizer.sleeve.now_position must be');
      // sleeve 0.53.0's card and strip layouts, and its center position
      expect(visualizerSettings({ engine: 'sleeve', sleeve: { now: 'card', now_position: 'center' } }).instances[0].sleeve).to.include({ now: 'card', nowPosition: 'center' });
      expect(visualizerSettings({ engine: 'sleeve', sleeve: { now: 'strip' } }).instances[0].sleeve.now).to.equal('strip');
      expect(() => visualizerSettings({ engine: 'sleeve', sleeve: { color: 'red' } })).to.throw('visualizer.sleeve');
    });

    it('takes a lyrics background (sleeve 0.57.0), and the lyric text\'s and that background\'s style names', () => {
      const sleeve = given => visualizerSettings({ engine: 'sleeve', sleeve: given }).instances[0].sleeve;
      for (const value of ['none', '#000000', '#10203080', 'cover', 'cover@0.5', 'artist', 'artist@0.5']) expect(sleeve({ lyrics_background: value }).lyricsBackground).to.equal(value);
      expect(sleeve({ lyrics_background: 'transparent' }).lyricsBackground).to.equal('none');
      for (const value of ['auto', 'cover@2', 'artist@1.5', 'red', 3]) {
        expect(() => sleeve({ lyrics_background: value }), String(value)).to.throw('visualizer.sleeve.lyrics_background must be none, #rrggbb');
      }
      const style = { '--lyrics-scale': '1.4', '--lyrics-color': '#ffd8a8', '--lyrics-current-glow': '8px', '--lyrics-background-radius': '24px', '--lyrics-art-blur': '0' };
      expect(sleeve({ style }).style).to.deep.equal(style);
      expect(() => sleeve({ style: { '--lyrics-veil': '#000' } })).to.throw('visualizer.sleeve.style');
      // sleeve works it out from the cover since 0.50.0, and refuses it
      expect(() => sleeve({ style: { '--swirl-tint-color': '#000' } })).to.throw('visualizer.sleeve.style');
      expect(() => sleeve({ style: { '--lyrics-size': '2' } })).to.throw('visualizer.sleeve.style');
    });

    it('takes wallpaper colors with nothing piped to wait for', () => {
      const [item] = visualizerSettings({ engine: 'sleeve', palette: { source: 'wallpaper' } }).instances;
      expect(item.pipe).to.deep.equal({});
      expect(item.defines).to.deep.equal({});
    });

    it('shows a sleeve instance\'s options in the menu\'s view, with what it starts from', () => {
      const look = instanceLook({ engine: 'sleeve', sleeve: { now: 'full' } });
      expect(look).to.include({ engine: 'sleeve' });
      expect(look.sleeve).to.deep.equal({ now: 'full', now_position: 'top-left', lyrics_align: 'left', cover: null });
      expect(coverShown(look)).to.equal(false);
      for (const background of ['cover', 'cover@0.6', 'artist', 'artist@0.35']) expect(coverShown(instanceLook({ engine: 'sleeve', sleeve: { background } })), background).to.equal(true);
      for (const background of ['auto', 'auto@0.5', 'transparent', '#000000']) expect(coverShown(instanceLook({ engine: 'sleeve', sleeve: { background } })), background).to.equal(false);
      expect(coverShown(instanceLook({ module: 'bars' }))).to.equal(false);
    });

    it('reports the engines in use, through the chosen preset', () => {
      expect([...enginesOf({})]).to.deep.equal(['glava']);
      expect([...enginesOf({ engine: 'sleeve' })]).to.deep.equal(['sleeve']);
      expect([...enginesOf({ preset: 'lyrics' })]).to.have.members(['glava', 'sleeve']);
      expect([...enginesOf('nonsense')]).to.deep.equal([]);
    });

    describe('the lyrics presets', () => {
      const lyrics = name => {
        const { instances } = visualizerSettings({ preset: name });
        return { instances, sleeve: instances.find(item => item.engine === 'sleeve') };
      };

      it('all run sleeve, solid, checking out', () => {
        for (const name of ['lyrics', 'lyrics-only', 'lyrics-side', 'lyrics-ticker', 'lyrics-veil', 'lyrics-blend', 'lyrics-stage', 'lyrics-cover', 'lyrics-artist', 'artist-stage', 'artist-fade', 'artist-oval', 'artist-horizon', 'artist-photo', 'artist-portrait', 'artist-medallion', 'artist-ring', 'artist-ghost', 'artist-pane', 'artist-radials', 'artist-swirl', 'lyrics-blurred-swirl', 'lyrics-blurred-swirl-tinted', 'lyrics-blurred-slow', 'lyrics-blurred-sunamu', 'lyrics-blurred-tinted', 'lyrics-blurred-soft', 'lyrics-blurred-soft-tinted', 'lyrics-blurred-soft-tinted-strip', 'lyrics-blurred-offset', 'lyrics-blurred-vivid', 'lyrics-blurred-vivid-strip', 'lyrics-sharp-tinted', 'lyrics-sharp-tinted-strip', 'lyrics-sharp-bright', 'lyrics-sharp-bright-tinted', 'lyrics-sharp-duotone', 'lyrics-sharp-duotone-strip', 'cover-radials', 'lyrics-now', 'lyrics-oval', 'lyrics-frosted', 'lyrics-fade', 'lyrics-record', 'lyrics-depth', 'lyrics-crawl', 'lyrics-neon', 'lyrics-typed', 'lyrics-focus', 'lyrics-focus-pull', 'lyrics-focus-trade', 'lyrics-sharp-over-soft', 'lyrics-bokeh', 'lyrics-focus-rim', 'lyrics-focus-sweep', 'lyrics-develop', 'lyrics-subtitles', 'lyrics-strip-top', 'lyrics-tall']) {
          expect(lyrics(name).sleeve, name).to.include({ engine: 'sleeve', opacity: 1 });
        }
      });

      it('put sleeve lowest when it covers the monitor, so the visualizers show above it', () => {
        for (const name of ['lyrics-veil', 'lyrics-blend', 'lyrics-stage', 'lyrics-cover', 'lyrics-artist', 'artist-stage', 'artist-fade', 'artist-oval', 'artist-horizon', 'artist-photo', 'artist-portrait', 'artist-medallion', 'artist-ring', 'artist-ghost', 'artist-pane', 'artist-radials', 'artist-swirl', 'lyrics-blurred-swirl', 'lyrics-blurred-swirl-tinted', 'lyrics-blurred-slow', 'lyrics-blurred-sunamu', 'lyrics-blurred-tinted', 'lyrics-blurred-soft', 'lyrics-blurred-soft-tinted', 'lyrics-blurred-soft-tinted-strip', 'lyrics-blurred-offset', 'lyrics-blurred-vivid', 'lyrics-blurred-vivid-strip', 'lyrics-sharp-tinted', 'lyrics-sharp-tinted-strip', 'lyrics-sharp-bright', 'lyrics-sharp-bright-tinted', 'lyrics-sharp-duotone', 'lyrics-sharp-duotone-strip', 'cover-radials', 'lyrics-now', 'lyrics-oval', 'lyrics-frosted', 'lyrics-fade', 'lyrics-record', 'lyrics-depth', 'lyrics-crawl', 'lyrics-neon', 'lyrics-typed', 'lyrics-focus', 'lyrics-focus-pull', 'lyrics-focus-trade', 'lyrics-sharp-over-soft', 'lyrics-bokeh', 'lyrics-focus-rim', 'lyrics-focus-sweep', 'lyrics-develop', 'lyrics-subtitles', 'lyrics-strip-top', 'lyrics-tall']) {
          const { instances, sleeve } = lyrics(name);
          expect(instances[0], name).to.equal(sleeve);
          expect(sleeve.layout.placement.anchor, name).to.equal('fill');
        }
      });

      it('show no lyrics in the looks for a song without them, whose rings they would cross', () => {
        for (const name of ['radials', 'screensaver-instrumental', 'cover-radials', 'artist-radials']) expect(lyrics(name).sleeve.sleeve.lyricsArea, name).to.equal('none');
      });

      it('take wallpaper colors only where the wallpaper shows through', () => {
        for (const name of ['lyrics', 'lyrics-only', 'lyrics-side', 'lyrics-ticker', 'lyrics-veil', 'lyrics-blend', 'lyrics-fade', 'lyrics-depth', 'lyrics-typed', 'artist-fade', 'artist-oval', 'artist-horizon', 'artist-photo', 'artist-portrait', 'artist-medallion', 'artist-ring', 'artist-ghost', 'artist-radials']) expect(lyrics(name).sleeve.palette.source, name).to.equal('wallpaper');
        for (const name of ['lyrics-stage', 'lyrics-cover', 'lyrics-artist', 'artist-stage', 'artist-pane', 'artist-swirl', 'lyrics-blurred-swirl', 'lyrics-blurred-swirl-tinted', 'lyrics-blurred-slow', 'lyrics-blurred-sunamu', 'lyrics-blurred-tinted', 'lyrics-blurred-soft', 'lyrics-blurred-soft-tinted', 'lyrics-blurred-soft-tinted-strip', 'lyrics-blurred-offset', 'lyrics-blurred-vivid', 'lyrics-blurred-vivid-strip', 'lyrics-sharp-tinted', 'lyrics-sharp-tinted-strip', 'lyrics-sharp-bright', 'lyrics-sharp-bright-tinted', 'lyrics-sharp-duotone', 'lyrics-sharp-duotone-strip', 'cover-radials', 'lyrics-now', 'lyrics-oval', 'lyrics-frosted', 'lyrics-record', 'lyrics-crawl', 'lyrics-neon', 'lyrics-focus', 'lyrics-focus-pull', 'lyrics-focus-trade', 'lyrics-sharp-over-soft', 'lyrics-bokeh', 'lyrics-focus-rim', 'lyrics-focus-sweep', 'lyrics-develop', 'lyrics-tall']) expect(lyrics(name).sleeve.palette.source, name).to.equal('config');
      });

      it('leave the left third to the lyrics where the visualizers sit beside them', () => {
        const sides = ['lyrics-veil', 'screensaver', 'lyrics-stage'];
        expect(lyrics('lyrics-stage').sleeve.sleeve.lyricsArea).to.equal('33%x100%+0+0');
        // The veil looks hold a now-playing card above their lyrics, in the same third
        for (const name of ['lyrics-veil', 'screensaver']) {
          expect(lyrics(name).sleeve.sleeve, name).to.include({ now: 'full', nowArea: '33%x18%+0+0', lyricsArea: '33%x82%+0+18%' });
        }
        // the instrumental look keeps the card and shows no lyrics
        expect(lyrics('screensaver-instrumental').sleeve.sleeve).to.include({ now: 'full', nowArea: '33%x18%+0+0', lyricsArea: 'none' });
        // With no text to read over it, the instrumental look's veil is half as strong
        expect(lyrics('screensaver').sleeve.sleeve.background).to.equal('transparent');
        expect(lyrics('screensaver-instrumental').sleeve.sleeve.background).to.equal('transparent');
        const beside = { name: 'DP-3', x: 0, y: 0, width: 3000, height: 1000 };
        for (const name of sides) {
          const { instances } = lyrics(name);
          const placed = instance => resolveGeometry(beside, instances.find(item => item.name === instance).layout);
          expect(placed('ring'), name).to.deep.equal({ x: 990, y: 0, width: 2010, height: 750 });
          expect(placed('bars'), name).to.deep.equal({ x: 990, y: 750, width: 2010, height: 250 });
        }
      });

      it('show the cover sharp in lyrics-stage, whole in lyrics-cover, and Sunamu\'s swirl in lyrics-blurred-swirl, over sleeve\'s style', () => {
        expect(lyrics('lyrics-stage').sleeve.sleeve).to.include({ background: 'cover' });
        expect(lyrics('lyrics-stage').sleeve.sleeve.style).to.include({ '--art-animation': 'none', '--art-size': '512', '--art-blur': '0' });
        // The whole cover beside the lyrics, over the user's look until one is picked, and kept over a picked one
        expect(lyrics('lyrics-cover').sleeve.sleeve).to.include({ background: 'cover', lyricsArea: '40%x100%+0+0', cover: null });
        expect(lyrics('lyrics-cover').sleeve.sleeve.style).to.include({ '--art-fit': 'contain' });
        const picked = visualizerSettings({}, { preset: 'lyrics-cover', live: { lyrics: { sleeve: { cover: 'swirl' } } } }).instances.find(item => item.engine === 'sleeve');
        expect(picked.sleeve.style).to.include({ '--art-animation': 'sleeve-art-swirl', '--art-fit': 'contain' });
        expect(lyrics('lyrics-cover').instances).to.have.length(1);
        expect(lyrics('lyrics-blurred-swirl').sleeve.sleeve).to.include({ background: 'cover', lyricsAlign: 'center' });
        expect(lyrics('lyrics-blurred-swirl').sleeve.sleeve).to.include({ cover: 'swirl' });
        expect(lyrics('lyrics-blurred-swirl').sleeve.sleeve.style).to.include({ '--art-animation': 'sleeve-art-swirl' });
        expect(lyrics('lyrics-blurred-swirl').instances.map(item => item.name)).to.deep.equal(['lyrics', 'wave']);
        for (const name of ['lyrics-stage', 'lyrics-cover', 'lyrics-artist', 'artist-stage', 'lyrics-blurred-swirl']) expect(visualizerSettings({ preset: name }).wallpaper, name).to.equal(false);
      });

      it('put the artist in one part of the screen with the wallpaper round it, and the portrait in the middle of its ring', () => {
        for (const name of ['artist-fade', 'artist-oval', 'artist-horizon']) expect(lyrics(name).sleeve.sleeve, name).to.include({ background: 'transparent', lyricsBackground: 'artist' });
        for (const name of ['artist-portrait', 'artist-medallion', 'artist-ring', 'artist-radials', 'artist-swirl']) expect(lyrics(name).sleeve.sleeve.style, name).to.include({ '--now-art': 'artist' });
        for (const name of ['artist-pane', 'artist-swirl']) expect(visualizerSettings({ preset: name }).wallpaper, name).to.equal(false);
        for (const name of ['artist-fade', 'artist-photo', 'artist-ring', 'artist-ghost']) expect(visualizerSettings({ preset: name }).wallpaper, name).to.equal(true);
        // Both in pixels, so they meet on any monitor: the portrait's middle is its margin and half its width down
        const { instances, sleeve } = lyrics('artist-ring');
        const middle = parseInt(sleeve.sleeve.style['--now-margin'], 10) + 220 * Number(sleeve.sleeve.style['--now-scale']) / 2;
        for (const [width, height] of [[2560, 1440], [1920, 1080]]) {
          const ring = resolveGeometry({ name: 'DP-3', x: 0, y: 0, width, height }, instances.find(item => item.name === 'ring').layout);
          expect([ring.x + ring.width / 2, ring.y + ring.height / 2]).to.deep.equal([width / 2, middle]);
        }
      });

      it('keep the panel\'s size beside the look\'s own style in the container and lettering presets', () => {
        expect(lyrics('lyrics-oval').sleeve.sleeve.style).to.include({ '--now-scale': '3', '--lyrics-background-shape': 'ellipse' });
        expect(lyrics('lyrics-record').sleeve.sleeve.style).to.include({ '--now-scale': '3', '--now-cover-spin': '8s' });
        expect(lyrics('lyrics-neon').sleeve.sleeve.lyricsWordEffects).to.equal('trail flicker');
        // Only those drawing over the wallpaper leave it on
        for (const name of ['lyrics-fade', 'lyrics-depth', 'lyrics-typed']) expect(visualizerSettings({ preset: name }).wallpaper, name).to.equal(true);
        for (const name of ['lyrics-oval', 'lyrics-frosted', 'lyrics-record', 'lyrics-crawl', 'lyrics-neon', 'lyrics-focus', 'lyrics-focus-pull', 'lyrics-focus-trade', 'lyrics-sharp-over-soft', 'lyrics-bokeh', 'lyrics-focus-rim', 'lyrics-focus-sweep', 'lyrics-develop', 'lyrics-tall']) expect(visualizerSettings({ preset: name }).wallpaper, name).to.equal(false);
      });

      it('show a row of lyrics in a band with a veil of its own in lyrics-ticker', () => {
        const { instances, sleeve } = lyrics('lyrics-ticker');
        expect(instances).to.have.length(1);
        expect(sleeve.sleeve).to.include({ now: 'lyrics', lyricsDirection: 'horizontal', lyricsAlign: 'center', lyricsArea: null, background: 'transparent' });
        expect(resolveGeometry({ name: 'DP-3', x: 0, y: 0, width: 2000, height: 1000 }, sleeve.layout)).to.deep.equal({ x: 0, y: 880, width: 2000, height: 120 });
      });

      // A line naming the song where the lyrics fill the middle or the cover stands beside them, a card where a corner
      // or column has room, the largest in lyrics-now; sized for a large screen by sleeve 0.49.0's --now-scale
      it('show a now-playing panel fitted to each layout', () => {
        const panels = {
          lyrics: ['minimal', 'top-center', '3'], 'lyrics-only': ['full', 'bottom-center', '2'], 'lyrics-side': ['full', 'bottom-left', '2'],
          'lyrics-veil': ['full', 'top-left', '1.8'], 'lyrics-blend': ['strip', 'top-center', '3'], 'lyrics-stage': ['full', 'bottom-left', '2'],
          'lyrics-cover': ['strip', 'bottom-center', '3'], 'lyrics-blurred-swirl': ['strip', 'bottom-center', '3'], 'lyrics-now': ['card', 'center-left', '3'],
          'lyrics-sharp-duotone': ['full', 'center-left', '3'], 'lyrics-sharp-duotone-strip': ['strip', 'bottom-center', '3']
        };
        for (const [name, [now, position, scale]] of Object.entries(panels)) {
          const { sleeve } = lyrics(name).sleeve;
          expect(sleeve, name).to.include({ now });
          if (name !== 'lyrics-veil') expect(sleeve.nowPosition, name).to.equal(position);
          expect(sleeve.style['--now-scale'], name).to.equal(scale);
        }
        // The caption stands under the cover, in the free space beside the lyrics; lyrics-now's card takes 40%
        expect(lyrics('lyrics-cover').sleeve.sleeve).to.include({ nowArea: '60%x100%+40%+0' });
        expect(lyrics('lyrics-now').sleeve.sleeve).to.include({ nowArea: '40%x75%+0+0', lyricsArea: '60%x75%+40%+0' });
        // A strip variant is its full preset with the strip across the whole bottom and the lyrics centered between
        for (const base of ['lyrics-blurred-soft-tinted', 'lyrics-blurred-vivid', 'lyrics-sharp-tinted', 'lyrics-sharp-duotone']) {
          const full = lyrics(base).sleeve.sleeve;
          const strip = lyrics(`${base}-strip`).sleeve.sleeve;
          expect(strip, base).to.include({ nowArea: '100%x100%+0+0', lyricsArea: '60%x86%+20%+0', lyricsAlign: 'center' });
          expect(strip.style, base).to.deep.equal(full.style);
        }
      });

      // Sunamu's background through sleeve's CSS port of it, as Sunamu's Background.css draws it (lyrics-blurred-sunamu, the
      // reference), with Sunamu's tint (lyrics-blurred-tinted), and as the custom theme on charon does with that tint (lyrics-sharp-tinted:
      // no filter on the copies, the whole at half opacity, turning at a constant speed as every sharp look does)
      it('draw Sunamu\'s background as Sunamu did, tinted, and sharp as the custom theme does', () => {
        const original = lyrics('lyrics-blurred-sunamu').sleeve.sleeve;
        const blurred = lyrics('lyrics-blurred-tinted').sleeve.sleeve;
        const sharp = lyrics('lyrics-sharp-tinted').sleeve.sleeve;
        for (const look of [original, blurred, sharp]) {
          expect(look).to.include({ background: 'cover', now: 'full', nowArea: '40%x100%+0+0', lyricsArea: '60%x100%+40%+0' });
          expect(look.style).to.include({ '--art-animation': 'sleeve-art-swirl-css', '--swirl-size': '2', '--swirl-period': '60', '--swirl-delay': '10' });
        }
        expect(original.style).to.include({ '--swirl-blur': '180px', '--swirl-brightness': '0.5', '--art-saturation': '1.5', '--art-opacity': '1', '--swirl-timing': 'ease-in-out', '--swirl-tint': 'none' });
        expect(blurred.style).to.deep.equal({ ...original.style, '--swirl-tint': 'cover' });
        expect(sharp.style).to.include({ '--swirl-blur': '0px', '--swirl-brightness': '1', '--art-saturation': '1', '--art-opacity': '0.5', '--swirl-timing': 'linear', '--swirl-tint': 'cover' });
        for (const name of ['lyrics-blurred-sunamu', 'lyrics-blurred-tinted', 'lyrics-sharp-tinted']) {
          expect(visualizerSettings({ preset: name }).wallpaper, name).to.equal(false);
          expect(lyrics(name).instances, name).to.have.length(1);
        }
      });

      // Each variation is its base look changed only where it says; the sharp ones turn at a constant speed
      it('vary Sunamu\'s background one setting at a time, and lyrics-blurred-swirl\'s pace', () => {
        const style = name => lyrics(name).sleeve.sleeve.style;
        const original = style('lyrics-blurred-sunamu');
        const sharp = { ...style('lyrics-sharp-tinted'), '--swirl-tint': 'none' };
        expect(style('lyrics-blurred-soft')).to.deep.equal({ ...original, '--swirl-blur': '50px', '--swirl-brightness': '0.75', '--art-saturation': '1.25', '--art-opacity': '0.75' });
        expect(style('lyrics-blurred-offset')).to.deep.equal({ ...original, '--swirl-delay': '30' });
        expect(style('lyrics-blurred-vivid')).to.deep.equal({ ...original, '--art-saturation': '2.5' });
        expect(style('lyrics-sharp-bright')).to.deep.equal({ ...sharp, '--swirl-brightness': '1.4' });
        expect(style('lyrics-sharp-duotone')).to.deep.equal({ ...sharp, '--swirl-tint': '#4a6a9a' });
        expect(style('lyrics-blurred-slow')).to.deep.equal({ ...style('lyrics-blurred-swirl'), '--swirl-period': '60' });
        // Tinted twins of the ones that could use it, each its base with the cover's tint
        for (const name of ['lyrics-blurred-swirl', 'lyrics-blurred-soft', 'lyrics-sharp-bright']) {
          expect(style(`${name}-tinted`), name).to.deep.equal({ ...style(name), '--swirl-tint': 'cover' });
        }
        expect(lyrics('lyrics-blurred-slow').instances.map(item => item.name)).to.deep.equal(['lyrics', 'wave']);
      });

      // What the menu's i and the web page show of a look: how its cover moves, from the style it sends, and its notes
      it('describe how each swirl moves, and carry the notes from the long look', () => {
        const info = presetInfo({});
        expect(info['lyrics-sharp-tinted'].animation).to.equal('CSS swirl (Sunamu\'s, full-resolution cover): layers 2x the screen, brightness 1, saturation 1, opacity 0.5, blur 0px, a turn every 60 s at a constant speed, the second copy 10 s behind, tinted by the cover\'s dark vibrant');
        expect(info['lyrics-blurred-swirl'].animation).to.match(/^Shader swirl \(cover drawn at 160 px, blurred 2, .*a turn every 35 s eased/);
        expect(info.ring.animation).to.equal(null);
        expect(info.ring.details).to.deep.equal([]);
        for (const name of ['lyrics-blurred-swirl', 'lyrics-blurred-slow', 'lyrics-blurred-sunamu', 'lyrics-blurred-tinted', 'lyrics-sharp-tinted', 'lyrics-blurred-soft', 'lyrics-blurred-offset', 'lyrics-blurred-vivid', 'lyrics-sharp-bright', 'lyrics-sharp-duotone']) {
          expect(info[name].details.join(' '), name).to.match(/Seen over 80 s/);
        }
        // A preset's own notes are text, and are not laid over the section
        expect(() => visualizerSettings({ presets: { mine: { details: 'one line' } } })).to.throw('visualizer.presets.mine.details must be a list of lines of text');
        expect(presetsOf({ presets: { mine: { details: ['a note'], opacity: 0.5 } } }).mine).to.deep.equal({ opacity: 0.5 });
      });

      it('give the screensaver the veil look with only its colors turning', () => {
        const uncolored = name => lyrics(name).instances.map(({ palette, pipe, pipeDefine, defines, paletteColors, ...rest }) => rest);
        expect(uncolored('screensaver')).to.deep.equal(uncolored('lyrics-veil'));
        const ring = name => lyrics(name).instances.find(item => item.name === 'ring');
        expect(ring('screensaver').palette.source).to.equal('cycle');
        // lyrics-veil's ring and bars follow the wallpaper themselves, as its veil does, whatever the section's palette
        expect(ring('lyrics-veil').palette.source).to.equal('wallpaper');
        expect(lyrics('lyrics-veil').instances.find(item => item.name === 'bars').palette.source).to.equal('wallpaper');
        expect(ring('screensaver').defines).to.include({ C_RADIUS: ring('lyrics-veil').defines.C_RADIUS, AMPLIFY: ring('lyrics-veil').defines.AMPLIFY });
      });
    });

    it('takes projectm settings, and refuses unknown ones', () => {
      const projectm = visualizerSettings({ instances: [{ name: 'p', engine: 'projectm', projectm: { fps: 20, preset_duration: 60, args: ['--beatSensitivity=1'] } }] }).instances[0];
      expect(projectm).to.include({ engine: 'projectm', module: 'projectm', opacity: 1, pipe: null });
      expect(projectm.projectm).to.deep.equal({ fps: 20, presetDuration: 60, presetPath: null, start: null, args: ['--beatSensitivity=1'], command: null, nextOnSong: true, minRating: 0, transparency: 0, tint: 0, blend: 3, folders: [], traits: ['-flashing'], playlist: null, matchColors: false, pointer: 'ripple', scale: 1, notify: true });
      expect(() => visualizerSettings({ instances: [{ name: 'p', engine: 'projectm', projectm: { scale: 0 } }] })).to.throw('scale');
      // A tint is of the wallpaper's colors, or the cover's when the palette is from there
      const tinted = (projectm, palette) => visualizerSettings({ instances: [{ name: 'p', engine: 'projectm', projectm, ...(palette ? { palette } : {}) }] }).instances[0];
      expect(tinted({ tint: 0.5 })).to.deep.include({ pipe: { fg: '', fg2: '' } });
      expect([tinted({ tint: 0.5 }), tinted({ tint: 0.5 }, { source: 'cover' }), tinted({}, { source: 'cover' })].map(item => item.palette.source)).to.deep.equal(['wallpaper', 'cover', 'config']);
      expect(() => tinted({ tint: 2 })).to.throw('tint');
      expect(tinted({ match_colors: true })).to.deep.include({ pipe: { fg: '', fg2: '' } });
      expect(tinted({ traits: ['calm', '-flashing'] }).projectm.traits).to.deep.equal(['calm', '-flashing']);
      expect(tinted({ traits: [] }).projectm.traits).to.deep.equal([]);
      expect(() => tinted({ traits: ['loud'] })).to.throw('traits');
      expect([{ playlist: 'Dark blues' }, { playlist: '' }].map(raw => tinted(raw).projectm.playlist)).to.deep.equal(['Dark blues', null]);
      for (const playlist of ['a/b', '.a', 'a\nb', 3]) expect(() => tinted({ playlist })).to.throw('playlist');
      expect(() => tinted({ pointer: 'glow' })).to.throw('pointer');
      expect(() => tinted({ folders: ['a|b'] })).to.throw('folders');
      expect(() => visualizerSettings({ instances: [{ name: 'p', engine: 'projectm', projectm: { min_rating: 4 } }] })).to.throw('min_rating');
      expect(visualizerSettings({ instances: [{ name: 'p', engine: 'projectm' }] }).instances[0].projectm.fps).to.equal(30);
      expect(() => visualizerSettings({ instances: [{ name: 'p', engine: 'projectm', projectm: { loud: 1 } }] })).to.throw('loud');
    });

    it('marks the pixel sizes that follow the window, except raw defines', () => {
      expect(visualizerSettings({}).referenceHeight).to.equal(1440);
      expect(visualizerSettings({ reference_height: null }).referenceHeight).to.equal(null);
      expect(visualizerSettings({}).latencyMs).to.equal(30);
      expect(visualizerSettings({ latency_ms: 0 }).latencyMs).to.equal(null);
      expect(visualizerSettings({ latency_ms: null }).latencyMs).to.equal(null);
      expect(() => visualizerSettings({ latency_ms: -5 })).to.throw(/visualizer.latency_ms/);
      expect(() => visualizerSettings({ instances: [{ name: 'a', latency_ms: 50 }] })).to.throw(/latency_ms/);
      const [item] = visualizerSettings({ module: 'radial', radial: { radius: 100, amplify: 200 }, defines: { AMPLIFY: 90 } }).instances;
      expect(item.scaled).to.deep.equal(['C_RADIUS', 'BASS_PULSE', 'C_LINE', 'BAR_WIDTH', 'GRADIENT', 'SPREAD', 'PARTICLE_SIZE', 'SMOKE_SCALE', 'BLOOM_RADIUS']);
      expect(visualizerSettings({}).instances[0].scaled).to.deep.equal(['BAR_WIDTH', 'BAR_GAP', 'AMPLIFY', 'GRADIENT', 'BLOOM_RADIUS']);
      expect(visualizerSettings({ module: 'wave' }).instances[0].scaled).to.deep.equal(['MIN_THICKNESS', 'MAX_THICKNESS', 'AMPLIFY', 'BLOOM_RADIUS']);
      expect(visualizerSettings({ module: 'graph', defines: { VSCALE: 200 } }).instances[0].scaled).to.deep.equal(['GRADIENT', 'BLOOM_RADIUS']);
    });

    it('ships a preset with lyrics above the bars', () => {
      const { instances } = visualizerSettings({ preset: 'lyrics' });
      expect(instances.map(item => item.engine)).to.deep.equal(['glava', 'sleeve']);
    });
  });

  // visualizer.auto: the automatic preset's own rules, tried before the built-in ones
  it('checks the automatic preset\'s rules against the presets there are', () => {
    expect(() => visualizerSettings({ auto: { rules: [{ when: { view: 'fullscreen', image: 'grayscale' }, preset: 'lyrics-sharp-duotone' }] } })).to.not.throw();
    expect(() => visualizerSettings({ auto: { rules: [{ preset: 'nope' }] } })).to.throw('visualizer.auto.rules.0: preset must be one of the presets, or a list of them, not "nope"');
    expect(() => visualizerSettings({ auto: { rules: 'all' } })).to.throw('visualizer.auto.rules must be a list of rules');
    expect(() => visualizerSettings({ auto: { other: 1 } })).to.throw('visualizer.auto.other must be one of the automatic preset settings');
    // Seconds a pick waits between songs
    expect(() => visualizerSettings({ auto: { song_grace: 0 } })).to.not.throw();
    expect(() => visualizerSettings({ auto: { song_grace: 12.5 } })).to.not.throw();
    for (const value of [-1, '10', null]) expect(() => visualizerSettings({ auto: { song_grace: value } }), String(value)).to.throw('visualizer.auto.song_grace must be a number from 0');
    // Not something a preset can set
    expect(() => visualizerSettings({ presets: { mine: { auto: {} } } })).to.throw('visualizer.presets.mine.auto must be left out of a preset');
  });

  describe('preset descriptions', () => {
    it('gives every built-in preset a description', () => {
      for (const [name, info] of Object.entries(presetInfo({}))) expect(info.description, name).to.be.a('string').and.not.empty;
    });

    it('takes a description out of the settings a preset lays over the section, checking it is text', () => {
      const section = { presets: { dusk: { description: 'Dim bars', opacity: 0.3 } } };
      expect(presetsOf(section).dusk).to.deep.equal({ opacity: 0.3 });
      expect(visualizerSettings(section, { preset: 'dusk' }).instances[0].opacity).to.equal(0.3);
      expect(presetInfo(section).dusk).to.deep.equal({ description: 'Dim bars', details: [], summary: 'bars (bottom)', animation: null });
      expect(() => visualizerSettings({ presets: { dusk: { description: 3 } } })).to.throw('visualizer.presets.dusk.description must be a line of text');
      // A blank one counts as none
      expect(presetInfo({ presets: { dusk: { description: ' ' } } }).dusk.description).to.equal(null);
    });

    it('sums a preset up from its instances, counting repeats, for one without a description', () => {
      expect(['party', 'radials', 'cover-radials', 'screensaver-instrumental', 'lyrics', 'artist-stage', 'screensaver-projectm'].map(name => presetKind({}, name)))
        .to.deep.equal(['visualizer', 'visualizer', 'visualizer', 'visualizer', 'lyrics', 'lyrics', 'lyrics']);
      const mine = { page: { engine: 'sleeve' }, hidden: { instances: [{ name: 'a', engine: 'sleeve', visible: false }] }, blank: { visible: false } };
      expect(Object.keys(mine).map(name => presetKind({ presets: mine }, name))).to.deep.equal(['lyrics', 'visualizer', 'visualizer']);
      expect(presetSummary({}, 'party')).to.equal('bars (bottom) · radial (center)');
      expect(presetSummary({}, 'screensaver-instrumental')).to.equal('lyrics (full screen) · bars (bottom bar) · radial (own area) ×2');
      expect(presetSummary({}, 'lyrics-stage')).to.equal('lyrics (full screen) · bars (below beside lyrics) · radial (beside lyrics) · no wallpaper');
      // A preset without instances takes the section's placement and module
      expect(presetSummary({ module: 'wave', placement: { anchor: 'top' }, presets: { calm: { opacity: 0.2 } } }, 'calm')).to.equal('wave (top)');
      expect(presetSummary({ module: 'radial' }, null)).to.equal('radial (bottom)');
      expect(presetSummary({}, 'missing')).to.equal(null);
    });

    it('keeps descriptions out of what the presets lay over the section', () => {
      for (const name of Object.keys(BUILTIN_PRESETS)) expect(presetsOf({})[name]).to.not.have.property('description');
    });
  });

  describe('screenshots', () => {
    it('is on unless the section turns it off, and no preset can set it', () => {
      expect(visualizerSettings({}).screenshots).to.equal(true);
      expect(visualizerSettings({ screenshots: false }).screenshots).to.equal(false);
      expect(() => visualizerSettings({ screenshots: 'yes' })).to.throw('visualizer.screenshots must be true or false');
      expect(() => visualizerSettings({ presets: { calm: { screenshots: false } } })).to.throw('visualizer.presets.calm.screenshots must be left out of a preset');
    });
  });

  describe('sleeve as the wallpaper layer', () => {
    const sleeve = values => visualizerSettings({ engine: 'sleeve', sleeve: values }).instances[0].sleeve;

    it('takes areas in pixels or percent, and every background', () => {
      expect(sleeve({ lyrics_area: '33%x100%+0+0', now_area: '800x600+10+20' })).to.include({ lyricsArea: '33%x100%+0+0', nowArea: '800x600+10+20', mapBelow: null, background: null });
      for (const background of ['transparent', '#102030', '#10203099', 'cover', 'cover@0.6', 'cover@1']) expect(sleeve({ background }).background).to.equal(background);
      // The veils a page once worked out itself: display.veil is in the background, under every window
      for (const background of ['auto', 'auto@0.5', 'muted', 'deep@1']) expect(sleeve({ background }).background).to.equal('transparent');
      expect(sleeve({ map_below: false }).mapBelow).to.equal(false);
    });

    it('rejects an area sleeve would refuse, naming the key', () => {
      for (const value of ['33%', '0x100+0+0', '100x0%+0+0', '101%x100%+0+0', 'axb+0+0', 33]) {
        expect(() => sleeve({ lyrics_area: value }), String(value)).to.throw('visualizer.sleeve.lyrics_area must be an area');
      }
      expect(() => sleeve({ now_area: 'left' })).to.throw('visualizer.sleeve.now_area must be an area');
      // none leaves the lyrics out (sleeve 0.54.0); a panel always has an area
      expect(sleeve({ lyrics_area: ' none ' }).lyricsArea).to.equal('none');
      expect(() => sleeve({ now_area: 'none' })).to.throw('visualizer.sleeve.now_area must be an area');
    });

    it('takes sleeve\'s stylesheet variables, numbers as their text, and refuses what sleeve would', () => {
      expect(sleeve({}).style).to.equal(null);
      expect(sleeve({ style: { '--art-size': 512, '--swirl-timing': 'cubic-bezier(0.4, 0, 0.6, 1)', '--lyrics-scrim': 'auto' } }).style)
        .to.deep.equal({ '--art-size': '512', '--swirl-timing': 'cubic-bezier(0.4, 0, 0.6, 1)', '--lyrics-scrim': 'auto' });
      expect(() => sleeve({ style: 'big' })).to.throw('visualizer.sleeve.style must be a mapping');
      // The panel's size and margin (sleeve 0.49.0), and no other --now-* name
      expect(sleeve({ style: { '--now-scale': 2.5, '--now-margin': '48px' } }).style).to.deep.equal({ '--now-scale': '2.5', '--now-margin': '48px' });
      // An opacity for each part (sleeve 0.78.0)
      const parts = ['--lyrics-opacity', '--lyrics-current-opacity', '--lyrics-coming-opacity', '--lyrics-past-opacity', '--lyrics-glow-opacity',
        '--lyrics-background-opacity', '--background-opacity', '--now-opacity', '--now-cover-opacity', '--now-text-opacity',
        // And the soft backings (sleeve 0.79.0)
        '--lyrics-background-shape', '--lyrics-background-blur', '--lyrics-halo', '--lyrics-halo-size',
        // And the now panel's styling (sleeve 0.80.0)
        '--now-text-scale', '--now-cover-scale', '--now-color', '--now-color-dim', '--now-glow', '--now-weight', '--now-title-weight',
        '--now-background', '--now-background-padding', '--now-background-radius', '--now-background-edge', '--now-background-shape',
        // And the fade on a song change (sleeve 0.81.0)
        '--song-fade', '--now-halo', '--now-halo-size',
        // And the containers, lettering and later opacities (sleeve 0.100.0), and the blend (0.101.0)
        '--lyrics-background-mask', '--now-background-inner-shadow', '--now-background-blur', '--lyrics-mask-edge', '--lyrics-rest-blur', '--lyrics-tilt',
        '--lyrics-word-opacity', '--now-track-opacity', '--art-fit-opacity', '--art-vignette', '--now-cover-spin', '--lyrics-background-blend'];
      expect(Object.keys(sleeve({ style: Object.fromEntries(parts.map(name => [name, '40%'])) }).style)).to.deep.equal(parts);
      for (const name of ['--now-preset', '--now-area', '--lyrics-scrim-alpha', '--art-layer-opacity', 'art-size', '--now-background-blend', '--now-panel-opacity']) {
        expect(() => sleeve({ style: { [name]: '1' } }), name).to.throw(`visualizer.sleeve.style.${name} must be a variable sleeve takes`);
      }
      for (const value of ['url(x)', '0; color: red', '"0"', 'a/b', true, null]) {
        expect(() => sleeve({ style: { '--art-blur': value } }), String(value)).to.throw('visualizer.sleeve.style.--art-blur must be');
      }
    });

    it('takes a cover look by name as its whole set of variables, with style laid over it', () => {
      expect(sleeve({ cover: 'sharp' })).to.include({ cover: 'sharp' });
      expect(sleeve({ cover: 'sharp' }).style).to.deep.equal(SLEEVE_COVERS.sharp);
      expect(sleeve({ cover: 'swirl', style: { '--art-dim': 0.1, '--swirl-period': 30 } }).style)
        .to.deep.equal({ ...SLEEVE_COVERS.swirl, '--art-dim': '0.1', '--swirl-period': '30' });
      expect(sleeve({ cover: null }).style).to.equal(null);
      // Every look sets the same names, so a switch leaves nothing of the one before
      const names = Object.values(SLEEVE_COVERS).map(style => Object.keys(style).sort().join());
      expect(new Set(names).size).to.equal(1);
      // A look of sharp and soft copies says so where the menu and the web page describe it
      const animated = (cover, style = {}) => animationInfo({ presets: { mine: { engine: 'sleeve', sleeve: { background: 'cover', cover, style } } } }, 'mine');
      expect(animated('focus-pull')).to.match(/; focus: from 80% soft to 0%, and back every 40 s$/);
      expect(animated('focus-trade')).to.match(/and back every 40 s, the copies in turn, copies mixed by average$/);
      expect(animated('sharp-over-soft')).to.match(/; focus: one copy 70% soft, the other 0%, copies mixed by overlay$/);
      expect(animated('develop')).to.match(/slowly warping; focus: from 100% soft to 0%, once a song over 15 s$/);
      expect(animated('focus-sweep')).to.match(/a sharp band crossing every 30 s, 80% soft elsewhere$/);
      expect(animated('swirl')).to.not.include('focus');
      expect(() => sleeve({ cover: 'spin' })).to.throw('visualizer.sleeve.cover must be blurred, flow, swirl, sharp, slow-swirl');
    });

    it('rejects a background sleeve would refuse', () => {
      for (const value of ['red', '#123', '#1020304', 'cover@2', 'cover@', 'artist@1.5', 'artists', 'auto@1.5', 'auto@', 7]) {
        expect(() => sleeve({ background: value }), String(value)).to.throw('visualizer.sleeve.background must be');
      }
    });

    it('resolves an area inside a window, in root coordinates', () => {
      const window = { x: 2560, y: 100, width: 1000, height: 500 };
      expect(resolveArea('33%x100%+0+0', window)).to.deep.equal({ x: 2560, y: 100, width: 330, height: 500 });
      expect(resolveArea('67%x100%+33%+0', window)).to.deep.equal({ x: 2890, y: 100, width: 670, height: 500 });
      expect(resolveArea('200x100+10+20', window)).to.deep.equal({ x: 2570, y: 120, width: 200, height: 100 });
      expect(resolveArea('none', window)).to.deep.equal(window);
    });

    it('clips an area partly outside the window, as sleeve does', () => {
      const window = { x: 0, y: 0, width: 1000, height: 500 };
      expect(resolveArea('800x100+500+0', window)).to.deep.equal({ x: 500, y: 0, width: 500, height: 100 });
      expect(resolveArea('100x100+5000+5000', window)).to.deep.equal({ x: 999, y: 499, width: 1, height: 1 });
    });
  });

  describe('wallpaper', () => {
    it('is on unless the section or the preset says otherwise', () => {
      expect(visualizerSettings({}).wallpaper).to.equal(true);
      expect(visualizerSettings({ wallpaper: false }).wallpaper).to.equal(false);
      expect(visualizerSettings({ preset: 'lyrics-stage' }).wallpaper).to.equal(false);
      expect(visualizerSettings({ preset: 'lyrics-now' }).wallpaper).to.equal(false);
      expect(visualizerSettings({ preset: 'lyrics-veil' }).wallpaper).to.equal(true);
      expect(() => visualizerSettings({ wallpaper: 5 })).to.throw('visualizer.wallpaper must be true or false');
      // A wallpaper preset's name shows the wallpaper and names its playlist
      expect(visualizerSettings({ wallpaper: '3 star videos' })).to.include({ wallpaper: true, wallpaperPreset: '3 star videos' });
      expect(visualizerSettings({}).wallpaperPreset).to.equal(null);
      expect(() => visualizerSettings({ wallpaper: '  ' })).to.throw('visualizer.wallpaper must be true, false or a wallpaper preset name');
    });
  });

  it('runs GLava at the configured frame rate, under load at the lower of it and load_framerate, which 0 turns off', () => {
    expect(glavaFramerate({ framerate: 0, loadFramerate: 20 })).to.equal(0);
    expect(glavaFramerate({ framerate: 0, loadFramerate: 20 }, true)).to.equal(20);
    expect(glavaFramerate({ framerate: 60, loadFramerate: 20 }, true)).to.equal(20);
    expect(glavaFramerate({ framerate: 15, loadFramerate: 20 }, true)).to.equal(15);
    expect(glavaFramerate({ framerate: 60, loadFramerate: 0 }, true)).to.equal(60);
    expect(glavaFramerate({ framerate: 0, loadFramerate: 0 }, true)).to.equal(0);
  });
});
