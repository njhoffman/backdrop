import { expect } from 'chai';
import sinon from 'sinon';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { InfoLabel } from '../../src/display/daemon/InfoLabel.js';
import { LabelWindows, labelImage, labelSizes, renderLabel, shuffleIcon, textArguments } from '../../src/display/labelWindow.js';
import { veilName } from '../../src/visualizer/selectedLooks.js';
import { lyricLookChanges, lyricLooks } from '../../src/visualizer/lyricLooks.js';
import { instanceLook, lookInstances } from '../../src/visualizer/settings.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';
import { canRun } from '../helpers/require.js';

const exec = promisify(execFile);
const runnable = canRun('label', ['Xvfb', 'xvfb-run', 'xwininfo', 'xprop', 'ffmpeg']);
const MONITORS = [{ name: 'DP-1', x: 0, y: 0, width: 2560, height: 1440 }, { name: 'DP-2', x: 2560, y: 0, width: 1920, height: 1080 }];

describe('InfoLabel', () => {
  let daemon, label, calls, clock;
  const said = () => calls.splice(0);
  beforeEach(() => {
    calls = [];
    daemon = {
      config: makeConfig({ 'display.info_label': 'change', 'display.info_label_seconds': 8, 'display.info_label_stats': false }), logger: silentLogger, stopping: false, monitorsOff: new Set(),
      monitors: new Map(MONITORS.map(monitor => [monitor.name, monitor])),
      visualizers: { active: true, live: {}, settings: { preset: 'lyrics', monitorPresets: {} }, restack: async name => calls.push(['restack', name]) }
    };
    label = new InfoLabel(daemon, {
      windows: { show: async monitor => calls.push(['show', monitor.name]), hide: async (name, { fade = false } = {}) => calls.push(['hide', name, fade]), close: async () => calls.push(['close']) },
      render: async lines => { calls.push(['lines', ...lines.map(line => line.map(part => (part && typeof part === 'object' ? Object.entries(part).flat().join(' ') : part)).join(' '))]); return {}; }, glavaVersion: async () => '1.49.1', gallery: async () => []
    });
  });
  afterEach(() => {
    clock?.restore();
    clock = null;
    sinon.restore();
  });

  it('shows nothing while off, and only what changed for some seconds with change', async () => {
    daemon.config.set('display.info_label', 'off');
    await label.update();
    expect(said()).to.deep.equal([]);
    daemon.config.set('display.info_label', 'change');
    label.mode = 'change';
    await label.update();
    expect(said(), 'the looks it starts with').to.deep.equal([]);
    clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    daemon.visualizers.settings = { preset: 'ring', monitorPresets: {} };
    await label.update();
    expect(said()).to.deep.equal([['lines', 'preset ring'], ['show', 'DP-1'], ['restack', 'DP-1'], ['lines', 'preset ring'], ['show', 'DP-2'], ['restack', 'DP-2']]);
    await label.update();
    expect(said()).to.deep.equal([]);
    await clock.tickAsync(8000);
    expect(said()).to.deep.equal([['hide', 'DP-1', true], ['hide', 'DP-2', true]]);
  });

  it('always names every look selected, a line each, per monitor, and none where backdrop is off', async () => {
    daemon.config.set('display.info_label', 'always');
    daemon.visualizers.settings.monitorPresets = { 'DP-2': 'ring' };
    const section = { ...daemon.config.get().visualizer, lyric_looks: { neon: { style: { '--lyrics-color': '#ff4fd8' } } } };
    daemon.config.set('visualizer', section);
    daemon.visualizers.live = { lyrics: lyricLookChanges(lyricLooks(section)[0]) };
    daemon.styles = { picked: { colors: 'gold', words: 'typing' } };
    await label.update();
    expect(said().filter(([kind]) => kind === 'lines')).to.deep.equal([['lines', 'preset lyrics *', 'lyrics neon', 'styles gold, typing'], ['lines', 'preset ring']]);
    daemon.monitorsOff.add('DP-2');
    await label.update();
    expect(said()).to.deep.equal([['hide', 'DP-2', false]]);
    daemon.visualizers.active = false;
    await label.update();
    expect(said()).to.deep.equal([['hide', 'DP-1', false]]);
  });

  it('names each GLava look by the gallery\'s name, else by its module, for the preset panel too', async () => {
    daemon.config.set('display.info_label', 'always');
    daemon.visualizers.settings = { preset: 'ring', monitorPresets: {} };
    expect(label.glavaOn('DP-1'), 'before the gallery is read').to.deep.equal([]);
    const gallery = [{ name: 'radial-sparks', module: 'radial', options: { center: 'sparks' }, palette: null }, { name: 'radial-plain', module: 'radial', options: { width: 9 }, palette: null }];
    label.gallery = async () => gallery;
    await label.update();
    expect(said()[0]).to.deep.equal(['lines', 'preset ring', 'visualizer radial-plain (changed)']);
    expect(label.glavaOn('DP-1')).to.deep.equal(['radial-plain (changed)']);
    const section = daemon.config.get().visualizer;
    gallery.push({ name: 'radial-mine', module: 'radial', options: instanceLook(section, { preset: 'ring', live: {} }, 'ring').settings, palette: null });
    expect(label.glavaOn('DP-1')).to.deep.equal(['radial-mine']);
    daemon.visualizers.settings = { preset: 'bars', monitorPresets: {} };
    expect(label.glavaOn('DP-1'), 'none of its module').to.deep.equal(['bars (changed)']);
    daemon.visualizers.active = false;
    expect(label.glavaOn('DP-1')).to.deep.equal([]);
  });

  it('says the preset\'s rating, what changes by itself there, and with the numbers how long until then', async () => {
    daemon.config.set('display.info_label', 'always');
    daemon.monitors.delete('DP-2');
    daemon.database = { getSetting: () => ({ lyrics: 2 }) };
    let random = [{ what: 'presets', from: 'lyrics', mode: 1, left: 41_200 }, { what: 'glava', mode: 'song', left: null }, { what: 'styles', mode: 10, left: 400_000 }];
    daemon.randomizer = { on: () => random };
    await label.update();
    const lines = said().find(([kind]) => kind === 'lines');
    expect(lines.slice(1)).to.deep.equal(['preset lyrics  shuffle', 'rating 2 of 3', 'random lyrics presets every minute  shuffle', ' GLava presets every song', ' styles every 10 minutes']);
    expect(label.withNumbers('DP-1', label.linesOn('DP-1')).slice(2, 5)).to.deep.equal([
      ['random', 'lyrics presets every minute, in 42 s', undefined, 'shuffle'], [null, 'GLava presets every song'], [null, 'styles every 10 minutes, in 7 min']
    ]);
    random = [{ what: 'presets', from: 'all', mode: 'song', left: null }, { what: 'styles', mode: 'song', left: null }];
    await label.update();
    expect(said().find(([kind]) => kind === 'lines').slice(3)).to.deep.equal(['random all presets every song  shuffle', ' styles every song']);
    random = [{ what: 'presets', from: 'lyrics', mode: 1, left: 41_200 }, { what: 'glava', mode: 'song', left: null }, { what: 'styles', mode: 10, left: 400_000 }];
    // Only for what the look has
    daemon.visualizers.settings.preset = 'ring';
    await label.update();
    expect(said().find(([kind]) => kind === 'lines').slice(1)).to.deep.equal(['preset ring  shuffle', 'random lyrics presets every minute  shuffle', ' GLava presets every song']);
    // Each name that changes by itself is marked, and no other
    daemon.visualizers.settings.preset = 'lyrics';
    daemon.styles = { picked: { colors: 'gold' } };
    random = [{ what: 'styles', mode: 'song', left: null }];
    await label.update();
    expect(said().find(([kind]) => kind === 'lines').slice(1)).to.deep.equal(['preset lyrics', 'rating 2 of 3', 'styles gold  shuffle', 'random styles every song  shuffle']);
    daemon.visualizers.settings.preset = 'ring';
    random = [];
    await label.update();
    expect(said().find(([kind]) => kind === 'lines').slice(1)).to.deep.equal(['preset ring']);
  });

  it('marks a preset with changes that are not saved, a look picked at random aside', () => {
    const preset = () => label.linesOn('DP-1')[0];
    expect(preset()).to.deep.equal(['preset', 'lyrics']);
    daemon.visualizers.live = { lyrics: {} };
    expect(preset()[1], 'nothing changed').to.equal('lyrics');
    daemon.visualizers.live = { lyrics: { sleeve: { align: 'left' } } };
    expect(preset()[1]).to.equal('lyrics *');
    expect(label.linesOn('DP-2')[0][1]).to.equal('lyrics *');
    daemon.visualizers.settings.monitorPresets = { 'DP-2': 'ring' };
    expect(label.linesOn('DP-2')[0][1], 'changes of the other look').to.equal('ring');
    const { name } = lookInstances(daemon.config.get().visualizer, { preset: 'ring', live: {} })[0];
    daemon.visualizers.live = { [`${name}@DP-2`]: { opacity: 0.5 } };
    expect(label.linesOn('DP-2')[0][1]).to.equal('ring *');
    daemon.randomizer = { on: () => [{ what: 'glava', mode: 'song', left: null }] };
    expect(label.linesOn('DP-2')[0][1]).to.equal('ring');
  });

  it('says the wallpaper with its rating, which never brings it up', async () => {
    let rating = null;
    const screen = { media: { id: 12 } };
    daemon.screenOn = name => (name === 'DP-1' ? screen : undefined);
    daemon.database = { getSetting: (key, fallback) => fallback, getLatestRating: () => rating };
    label.windows.update = async monitor => calls.push(['update', monitor.name]);
    label.mode = 'change';
    await label.update();
    screen.media = { id: 13 };
    await label.update();
    expect(said(), 'not shown').to.deep.equal([]);
    daemon.visualizers.settings.preset = 'ring';
    daemon.monitors.delete('DP-2');
    await label.update();
    expect(said().filter(([kind]) => kind === 'lines')).to.deep.equal([['lines', 'preset ring', 'wallpaper #13, not rated']]);
    // In the window that shows, for what is left of its time
    rating = { rating: 3 };
    await label.update();
    expect(said()).to.deep.equal([['lines', 'preset ring', 'wallpaper #13, 3 of 3'], ['update', 'DP-1']]);
    Object.assign(screen, { media: null, stream: {} });
    expect(label.linesOn('DP-1').slice(1)).to.deep.equal([['wallpaper', 'stream']]);
    daemon.config.set('display.info_label_wallpaper', false);
    expect(label.linesOn('DP-1')).to.have.length(1);
    await label.stop();
  });

  it('says what is held back, and why', () => {
    const reasons = name => label.linesOn(name).filter(([kind]) => kind === 'limited');
    let mode = 'video';
    daemon.database = { getSetting: (key, fallback) => (key === 'mode' ? mode : fallback), getLatestRating: () => null };
    daemon.load = { level: 'image' };
    daemon.visualizers.lightened = true;
    expect(reasons('DP-1'), 'neither a wallpaper nor a cover').to.deep.equal([]);
    daemon.screenOn = () => ({});
    daemon.visualizers.entries = new Map([['a', { monitor: MONITORS[0], instance: { name: 'lyrics', sleeve: { background: 'cover@0.5' } } }]]);
    expect(reasons('DP-1')).to.deep.equal([['limited', 'images only, covers still: the machine is busy']]);
    mode = 'image';
    expect(reasons('DP-1'), 'images were chosen').to.deep.equal([['limited', 'covers still: the machine is busy']]);
    mode = 'video';
    daemon.load.level = 'normal';
    daemon.power = { holdsImages: true };
    expect(reasons('DP-1')).to.deep.equal([['limited', 'images only: on battery'], ['limited', 'covers still: drawn without the GPU']]);
    expect(reasons('DP-2')).to.deep.equal([['limited', 'images only: on battery']]);
  });

  it('draws the shuffle icon after a name, and after the word random', async () => {
    const draw = async args => {
      const [, width, height] = /s=(\d+)x(\d+)/.exec(args.join(' ')).map(Number);
      const data = Buffer.alloc(width * height * 4);
      // Every piece 50 wide
      for (let y = 0; y < height; y++) data.fill(255, y * width * 4, (y * width + 50) * 4);
      return data;
    };
    const sizes = labelSizes(MONITORS[0]);
    const { width: size, data } = shuffleIcon(sizes);
    expect(data.length).to.equal(size * sizes.line * 4);
    expect(data.some(value => value === 255) && data.includes(0)).to.equal(true);
    const width = async line => (await renderLabel([line], MONITORS[0], { draw, drawn: new Map() })).width;
    const plain = await width(['preset', 'ring']);
    expect(await width(['preset', 'ring', undefined, 'shuffle'])).to.be.within(plain + sizes.gap + size - 3, plain + sizes.gap + size);
    // Before the name there is room for it after the word
    expect(await width(['random', 'styles every song', undefined, 'shuffle'])).to.equal(plain);
  });

  it('names the background by its name in the menu, with its strength below full, and how far the veil darkens the wallpaper', async () => {
    const background = (preset, live = {}) => veilName(daemon.config.get().visualizer, { preset, live });
    expect(background('lyrics')).to.equal(null);
    expect(background('bars')).to.equal(null);
    expect(background('lyrics-veil')).to.equal(null);
    const page = sleeve => ({ lyrics: { sleeve } });
    expect(background('lyrics', page({ background: 'cover@0.6', cover: 'swirl' }))).to.equal('cover swirl 60%');
    expect(background('lyrics', page({ background: '#000000b3' })), 'a shade named for its strength').to.equal('dark');
    expect(background('lyrics', { lyrics: { visible: false, sleeve: { background: 'cover' } } }), 'hidden').to.equal(null);
    daemon.config.set('display.info_label', 'always');
    daemon.monitors.delete('DP-2');
    daemon.visualizers.settings.preset = 'lyrics-veil';
    daemon.dims = { veil: 'medium', veilDim: () => 32 };
    await label.update();
    expect(said()[0]).to.deep.equal(['lines', 'preset lyrics-veil', 'veil medium, 32% darker']);
    // Of a cover it is the page's to know
    daemon.visualizers.live = page({ background: 'cover', cover: 'swirl' });
    await label.update();
    expect(said()[0]).to.deep.equal(['lines', 'preset lyrics-veil *', 'background cover swirl']);
  });

  it('steps aside for a screenshot, goes with the daemon, and survives a failing X', async () => {
    daemon.config.set('display.info_label', 'always');
    await label.update();
    said();
    await label.hold(true);
    expect(said()).to.deep.equal([['close']]);
    await label.hold(false);
    expect(said().filter(([kind]) => kind === 'show')).to.have.length(2);
    await label.stop();
    expect(said()).to.deep.equal([['close']]);
    label.windows.show = async () => { throw new Error('no X'); };
    daemon.visualizers.settings = { preset: 'wave', monitorPresets: {} };
    const warn = sinon.spy();
    daemon.logger = { ...silentLogger, warn };
    await label.update();
    await label.update();
    expect(warn.callCount).to.equal(1);
    // Drawn once X is back, with nothing changed meanwhile
    label.windows.show = async monitor => calls.push(['show', monitor.name]);
    said();
    await label.update();
    expect(said().filter(([kind]) => kind === 'show')).to.have.length(2);
  });

  it('shows the label again when its connection to X went', async () => {
    daemon.config.set('display.info_label', 'always');
    await label.update();
    said();
    label.windows.onLost();
    await label.updating;
    expect(said().filter(([kind]) => kind === 'show')).to.deep.equal([['show', 'DP-1'], ['show', 'DP-2']]);
  });

  describe('with the numbers', () => {
    let usage, rates;
    const lines = () => said().filter(([kind]) => kind === 'lines').map(line => line.slice(1));
    beforeEach(() => {
      clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      daemon.config.set('display.info_label_stats', true);
      daemon.config.set('display.info_label', 'always');
      daemon.monitors.delete('DP-2');
      daemon.screenOn = () => ({ window: 1 });
      daemon.visualizers.entries = new Map([['a', { window: 2, monitor: MONITORS[0], instance: { name: 'lyrics@DP-1' } }], ['b', { window: 3, monitor: MONITORS[1], instance: { name: 'main' } }]]);
      usage = { cpu: 12, gpu: 40, memory: 44 };
      rates = new Map([[1, 30], [2, 60]]);
      label.usage = { read: async () => ({ ...usage }) };
      label.frames = async windows => { calls.push(['frames', ...windows]); return rates; };
      label.windows.update = async monitor => calls.push(['update', monitor.name]);
    });

    it('says what each window draws and how busy the machine is, anew every few seconds in the same window', async () => {
      await label.update();
      expect(lines()).to.deep.equal([['preset lyrics', 'fps … ', 'usage cpu … gpu … memory …']]);
      await clock.tickAsync(0);
      expect(said()).to.deep.equal([['frames', 1, 2], ['lines', 'preset lyrics', 'fps 30 wallpaper', ' 60 lyrics', 'usage cpu 12% gpu 40% memory 44%'], ['update', 'DP-1']]);
      // A still picture under a page; no card that can tell
      rates = new Map([[1, 0], [2, 60]]);
      usage = { cpu: 50, gpu: null, memory: null };
      await clock.tickAsync(3000);
      expect(lines()).to.deep.equal([['preset lyrics', 'fps 60 lyrics', 'usage cpu 50%']]);
      rates = new Map();
      await clock.tickAsync(3000);
      expect(lines()).to.deep.equal([['preset lyrics', 'fps 0 ', 'usage cpu 50%']]);
      daemon.config.set('display.info_label', 'off');
      await label.update();
      said();
      await clock.tickAsync(10000);
      expect(said()).to.deep.equal([]);
    });

    it('measures only while a label shows, and stops and begins with its setting', async () => {
      daemon.config.set('display.info_label', 'change');
      label.mode = 'change';
      await label.update();
      await clock.tickAsync(5000);
      expect(said()).to.deep.equal([]);
      daemon.visualizers.settings = { preset: 'ring', monitorPresets: {} };
      await label.update();
      await clock.tickAsync(8500);
      expect(said().filter(([kind]) => kind === 'frames')).to.have.length(3);
      await clock.tickAsync(10000);
      expect(said()).to.deep.equal([]);
      daemon.config.set('display.info_label', 'always');
      daemon.config.set('display.info_label_stats', false);
      await label.update();
      await clock.tickAsync(5000);
      expect(said()).to.deep.equal([['lines', 'preset ring'], ['show', 'DP-1'], ['restack', 'DP-1']]);
      daemon.config.set('display.info_label_stats', true);
      await label.update();
      await clock.tickAsync(0);
      expect(said().at(-1)).to.deep.equal(['update', 'DP-1']);
    });

    it('keeps the label when the numbers cannot be had, saying so once', async () => {
      const warn = sinon.spy();
      daemon.logger = { ...silentLogger, warn };
      label.frames = async () => { throw new Error('no DAMAGE'); };
      await label.update();
      await clock.tickAsync(7000);
      expect(warn.callCount).to.equal(1);
      expect(label.shown.size).to.equal(1);
    });
  });

  it('draws only the pieces not drawn before, no narrower than asked', async () => {
    const asked = [];
    const draw = async args => {
      const graph = args[args.indexOf('-i') + 1];
      const [, width, height] = /s=(\d+)x(\d+)/.exec(graph).map(Number);
      asked.push(graph.match(/drawtext=/g).length);
      const rgba = Buffer.alloc(width * height * 4);
      for (let y = 0; y < height; y++) rgba.fill(255, (y * width + 99) * 4, (y * width + 100) * 4);
      return rgba;
    };
    const drawn = new Map();
    const first = await renderLabel([['preset', 'ring'], ['cpu', '4%']], MONITORS[0], { draw, drawn });
    const again = await renderLabel([['preset', 'ring'], ['cpu', '5%']], MONITORS[0], { draw, drawn, minWidth: 400 });
    const back = await renderLabel([['preset', 'ring'], ['cpu', '4%']], MONITORS[0], { draw, drawn });
    expect(asked).to.deep.equal([4, 1]);
    const { column, pad } = labelSizes(MONITORS[0]);
    expect([first.width, again.width]).to.deep.equal([column + 100 + 2 * pad, 400]);
    expect(back.data.equals(first.data)).to.equal(true);
  });

  it('marks the figures with short words, and sets the digits of the frame rates under each other', async () => {
    const sizes = labelSizes(MONITORS[0]);
    // Every piece drawn as a block 10 wide, in a shade of its own
    const graphs = [];
    const draw = async args => {
      const graph = args[args.indexOf('-i') + 1];
      graphs.push(graph);
      const [, width, height] = /s=(\d+)x(\d+)/.exec(graph).map(Number);
      const rgba = Buffer.alloc(width * height * 4);
      for (let y = 0; y < height; y++) rgba.fill(255, y * width * 4, (y * width + (/text='100'/.test(graph) && y < sizes.line ? 30 : 10)) * 4);
      return rgba;
    };
    await renderLabel([['usage', { cpu: '5%', memory: '44%' }]], MONITORS[0], { draw, drawn: new Map() });
    expect([...graphs[0].matchAll(/text='([^']*)'/g)].map(([, text]) => text)).to.deep.equal(['cpu', '5%', 'mem', '44%']);
    const rates = await renderLabel([[null, '100', ''], [null, '9', '']], MONITORS[0], { draw, drawn: new Map() });
    // A narrow last digit (a 1) moves nothing: each starts by its count of digits. The text's pixels are white
    const starts = [0, 1].map(row => {
      const y = sizes.pad + row * sizes.line + 1;
      const white = [...Array(rates.width).keys()].filter(x => rates.data[(y * rates.width + x) * 4] === 255);
      return sizes.pad + sizes.number - white[0];
    });
    expect(starts).to.deep.equal([3 * sizes.digit, sizes.digit]);
  });

  it('draws the panel of keys: each in a place of its own, and a lit one in a box', async () => {
    const sizes = labelSizes(MONITORS[0]);
    const draw = async args => {
      const [, width, height] = /s=(\d+)x(\d+)/.exec(args[args.indexOf('-i') + 1]).map(Number);
      const rgba = Buffer.alloc(width * height * 4);
      for (let y = 0; y < height; y++) rgba.fill(255, y * width * 4, (y * width + 10) * 4);
      return rgba;
    };
    const image = await renderLabel([['keys', [{ id: '0', text: '0' }, { id: '1', text: '1', lit: 'done' }], 'rate']], MONITORS[0], { draw, drawn: new Map() });
    const y = sizes.pad + Math.round(sizes.line / 2);
    const at = x => [...image.data.subarray((y * image.width + sizes.pad + x) * 4, (y * image.width + sizes.pad + x) * 4 + 3)].reverse();
    const [first, second] = [0, 1].map(index => index * Math.round(sizes.font * 1.7) + Math.round(sizes.font * 0.4));
    expect(at(second - 2), 'the box').to.deep.equal([0x9e, 0xe6, 0xa0]);
    expect(at(second + 2), 'its text').to.deep.equal([255, 255, 255]);
    expect(at(first - 2), 'no box').to.not.deep.equal([0x9e, 0xe6, 0xa0]);
    const windows = new LabelWindows({ middle: true });
    expect(windows.placeOn({ x: 100, y: 0, width: 1000, height: 500 }, { width: 200, height: 100, margin: 9 })).to.deep.equal({ x: 500, y: 200 });
  });

  it('draws the preset panel: a bar filled by its share, and a swatch in each color', async () => {
    const sizes = labelSizes(MONITORS[0]);
    const draw = async args => {
      const [, width, height] = /s=(\d+)x(\d+)/.exec(args[args.indexOf('-i') + 1]).map(Number);
      const rgba = Buffer.alloc(width * height * 4);
      for (let y = 0; y < height; y++) rgba.fill(255, y * width * 4, (y * width + 10) * 4);
      return rgba;
    };
    const image = await renderLabel([['bar', 'motion', 0.5, '0.1'], ['swatches', 'colors', ['#102030', '#a0b0c0']]], MONITORS[0], { draw, drawn: new Map() });
    const at = (x, row) => {
      const from = ((sizes.pad + Math.round(sizes.line * (row + 0.5))) * image.width + sizes.pad + Math.round(x * sizes.font)) * 4;
      return [...image.data.subarray(from, from + 3)].reverse();
    };
    expect(at(8, 0), 'the full part').to.deep.equal([0x00, 0xd7, 0xaf]);
    expect(at(14, 0), 'the empty part').to.not.deep.equal([0x00, 0xd7, 0xaf]);
    expect([at(7, 1), at(10, 1)], 'the swatches').to.deep.equal([[0x10, 0x20, 0x30], [0xa0, 0xb0, 0xc0]]);
  });

  it('stands on the windows under it, following them as they grow and go', () => {
    const monitor = { name: 'V', x: 100, y: 0, width: 1000, height: 500 };
    const label = new LabelWindows();
    const panel = new LabelWindows({ above: label });
    const moves = [];
    const image = { width: 200, height: 100, margin: 10 };
    expect(panel.placeOn(monitor, image), 'no label').to.deep.equal({ x: 890, y: 390 });
    label.note('V', { monitor, image: { width: 300, height: 40, margin: 10 } });
    expect(panel.placeOn(monitor, image)).to.deep.equal({ x: 890, y: 345 });
    panel.x = { client: { ConfigureWindow: (id, place) => moves.push([id, place.y]) } };
    panel.windows.set('V', 7);
    panel.note('V', { monitor, image });
    label.note('V', { monitor, image: { width: 350, height: 40, margin: 10 } });
    expect(moves, 'only wider').to.deep.equal([]);
    label.note('V', { monitor, image: { width: 300, height: 60, margin: 10 } });
    label.note('other', { monitor: { ...monitor, name: 'other' }, image });
    label.cleared();
    expect(moves).to.deep.equal([[7, 325], [7, 390]]);
  });

  it('keeps a name from ending its filter, and cuts the picture to the text on a rounded backing', () => {
    const { args } = textArguments([{ text: "a:b',c\\%{n}", color: '0xffffff' }], labelSizes(MONITORS[0]));
    const graph = args[args.indexOf('-i') + 1];
    expect(graph).to.include("text='a\\:b’,c/%{n}'").and.to.include('expansion=none');
    const rgba = Buffer.alloc(10 * 2 * 4);
    rgba.fill(255, 3 * 4, 4 * 4);
    const image = labelImage(rgba, { width: 10, height: 2 }, { pad: 4, radius: 3 });
    expect([image.width, image.height]).to.deep.equal([12, 10]);
    expect(image.data[3], 'a corner').to.equal(0);
    expect([...image.data.subarray((4 * 12 + 7) * 4, (4 * 12 + 7) * 4 + 4)], 'the text').to.deep.equal([255, 255, 255, 255]);
    expect(image.data[(4 * 12 + 1) * 4 + 3], 'the backing').to.equal(158);
  });

  it('draws and shows the window at the bottom right, marked as an overlay, and takes it away', async function () {
    if (!runnable) this.skip();
    this.timeout(30000);
    const script = `
      import { LabelWindows, renderLabel } from '${new URL('../../src/display/labelWindow.js', import.meta.url).pathname}';
      import { execFileSync } from 'node:child_process';
      const run = (...args) => execFileSync(args[0], args.slice(1), { timeout: 5000 }).toString();
      const monitor = { name: 'V', x: 0, y: 0, width: 1280, height: 720 };
      const windows = new LabelWindows({ sleep: async () => {} });
      const image = await renderLabel([['preset', 'ring'], ['lyrics', 'neon']], monitor);
      const id = await windows.show(monitor, image);
      const info = run('xwininfo', '-id', String(id));
      const mark = run('xprop', '-id', String(id), '_BACKDROP_OVERLAY');
      const wide = await renderLabel([['preset', 'ring'], ['lyrics', 'a look with quite a long name of its own']], monitor);
      await windows.update(monitor, wide);
      const after = run('xwininfo', '-id', String(id));
      const ids = windows.x.client.display.rsrc_id;
      for (let time = 0; time < 5; time++) await windows.update(monitor, time % 2 ? image : wide);
      await windows.show(monitor, wide);
      await windows.show(monitor, wide);
      const taken = windows.x.client.display.rsrc_id - ids;
      let lost = 0;
      windows.onLost = () => { lost++; };
      windows.x.client.terminate();
      for (let time = 0; time < 50 && !lost; time++) await new Promise(resolve => setTimeout(resolve, 20));
      await windows.show(monitor, wide);
      await windows.hide('V', { fade: true });
      const left = run('xwininfo', '-root', '-tree').includes('backdrop info label');
      console.log(JSON.stringify({ info, after, taken, lost, wide: wide.width, mark, left, open: Boolean(windows.x), right: image.width + image.margin, bottom: image.height + image.margin }));`;
    const { stdout } = await exec('xvfb-run', ['-a', '-s', '-screen 0 1280x720x24 -noreset', process.execPath, '--input-type=module', '-e', script], { timeout: 25000 });
    const result = JSON.parse(stdout);
    expect(result.info).to.include('IsViewable').and.to.match(new RegExp(`Absolute upper-left X: +${1280 - result.right}\\n`)).and.to.match(new RegExp(`Absolute upper-left Y: +${720 - result.bottom}\\n`));
    expect(result.after).to.include(`Width: ${result.wide}\n`).and.to.include(`Absolute upper-left X:  ${1280 - result.wide - (result.right - Number(/Width: (\d+)/.exec(result.info)[1]))}\n`);
    expect(result.mark).to.include('"above"');
    // The ids are used again: one more for the window that shows while the old one still does
    expect(result.taken).to.be.at.most(1);
    expect(result).to.include({ left: false, open: false, lost: 1 });
  });

  it('fails clearly when ffmpeg cannot draw', async () => {
    const caught = await renderLabel([['preset', 'x']], MONITORS[0], { draw: async () => { throw new Error('ffmpeg is missing'); } }).catch(error => error);
    expect(caught.message).to.equal('ffmpeg is missing');
  });
});
