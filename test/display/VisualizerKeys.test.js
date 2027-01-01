import { expect } from 'chai';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { configureFocusKeys, FocusKeys } from '../../src/display/FocusKeys.js';
import { VisualizerKeys } from '../../src/display/daemon/VisualizerKeys.js';
import { connect } from '../../src/display/x11.js';
import { PresetPanel, presetLines } from '../../src/display/daemon/PresetPanel.js';
import { KeysPanel } from '../../src/display/daemon/KeysPanel.js';
import { PRESET_RATINGS } from '../../src/visualizer/presetRatings.js';
import { randomModes, withRandomMode } from '../../src/visualizer/random.js';
import { notifications } from '../helpers/setup.js';
import { silentLogger } from '../helpers/fakes.js';
import { canRun } from '../helpers/require.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const press = (key, { shifted = false, plain = key } = {}) => ({ key, shifted, plain, x: 2600, y: 10 });

describe('VisualizerKeys', () => {
  let preset, shown;
  let daemon, keys, calls, stored, workspaces, windows, drawn, render, leave;
  beforeEach(() => {
    drawn = [];
    shown = { preset: 'a', rating: null };
    windows = { show: async (monitor, image) => { drawn.push(['show', monitor.name, image.lit]); }, update: async (monitor, image) => { drawn.push(['draw', monitor.name, image.lit]); },
      hide: async name => { drawn.push(['hide', name]); }, close: async () => { drawn.push(['close']); } };
    render = async lines => ({ width: 100, lit: lines.flatMap(([, list]) => list).filter(key => key.lit).map(key => `${key.id} ${key.lit}`).join() });
    calls = [];
    stored = {};
    workspaces = [{ output: 'DP-1', focused: false }, { output: 'DP-2', focused: true }];
    daemon = {
      logger: silentLogger, monitorsOff: new Set(), screensaver: { active: null },
      config: { get: () => ({ display: { info_label: 'always' }, screensaver: { preset: 'a-saver' }, visualizer: { presets: { 'a-saver': {} } } }) },
      monitors: new Map([['DP-1', { name: 'DP-1', x: 0, y: 0, width: 2560, height: 1440 }], ['DP-2', { name: 'DP-2', x: 2560, y: 0, width: 2560, height: 1440 }]]),
      database: { getSetting: (key, fallback) => stored[key] ?? fallback, setSetting: (key, value) => { stored[key] = value; } },
      autoPreset: { pickedByHand: name => calls.push(['hold', name]) },
      randomizer: {
        modes: randomModes(null), groupOn() { return this.modes.from === 'shown' ? 'visualizer' : this.modes.from; },
        async set(what, value, monitor = null) {
          calls.push(['random', what, value, ...(monitor ? [monitor] : [])]);
          this.modes = what === 'from' ? { ...this.modes, from: value } : withRandomMode(this.modes, what, value, monitor);
        }
      },
      visualizers: {
        projectmOn: () => shown,
        active: true, assignedPresets: {}, autoMonitorPresets: {}, settings: { preset: 'subtle' },
        setPreset: async name => calls.push(['preset', name]), setMonitorPreset: async (monitor, name) => calls.push(['own', monitor, name]),
        describe: () => [{ instance: 'bars' }, { instance: 'milk', projectm: { file: '/p/a.milk', preset: 'a', rating: null } }], projectm: request => { calls.push(['projectm', request]); return true; }
      },
      enqueue: fn => fn(), writeState: async () => calls.push(['state'])
    };
    keys = new VisualizerKeys(daemon, {
      keys: options => { leave = options.onLeave; return { start() {}, stop() {} }; }, panel: options => new KeysPanel(daemon, { ...options, windows, render, litMs: 20 }),
      preset: () => (preset = new PresetPanel(daemon, { windows, render: async lines => ({ width: 100, lit: lines[0][1] }) })), run: async () => JSON.stringify(workspaces)
    });
  });
  const did = async (...given) => {
    calls = [];
    await keys.pressed(press(...given));
    return calls.filter(([kind]) => kind !== 'state');
  };

  it('steps presets for every monitor, or the focused one alone when it has its own', async () => {
    const [[, next], hold] = await did('N', { shifted: true, plain: 'n' });
    expect(next).to.not.equal('subtle');
    expect(hold).to.deep.equal(['hold', next]);
    daemon.visualizers.settings.preset = next;
    expect((await did('P', { shifted: true, plain: 'p' }))[0]).to.deep.equal(['preset', 'subtle']);
    daemon.visualizers.assignedPresets = { 'DP-2': 'subtle' };
    expect(await did('N', { shifted: true, plain: 'n' })).to.deep.equal([['own', 'DP-2', next]]);
    // A preset with lyrics goes on to another with them
    daemon.visualizers.assignedPresets = { 'DP-2': 'lyrics' };
    expect(await did('N', { shifted: true, plain: 'n' })).to.deep.equal([['own', 'DP-2', 'lyrics-only']]);
    daemon.visualizers.assignedPresets = { 'DP-2': 'subtle' };
    stored[PRESET_RATINGS] = { [next]: 0 };
    expect((await did('N', { shifted: true, plain: 'n' }))[0][2]).to.not.equal(next);
  });

  it('rates the preset, and with Shift the projectM one, and says so in a notification without the label', async () => {
    await did('2');
    expect(stored[PRESET_RATINGS]).to.deep.equal({ subtle: 2 });
    daemon.visualizers.assignedPresets = { 'DP-2': 'ring' };
    await did('0');
    expect(stored[PRESET_RATINGS]).to.deep.equal({ subtle: 2, ring: 0 });
    notifications.length = 0;
    expect(await did('#', { shifted: true, plain: '3' })).to.deep.equal([['projectm', { instance: 'milk', command: 'rate', rating: 3, file: '/p/a.milk' }]]);
    expect(notifications.at(-1).at(-1)).to.equal('projectM a rated 3 of 3');
  });

  it('switches what is random on and off, each apart, and sets how often', async () => {
    const shift = letter => did(letter, { shifted: true, plain: letter.toLowerCase() });
    const words = () => keys.rowsOn('DP-2').map(([, text]) => text).filter(text => text.startsWith('random ') && text.includes(':'));
    expect(words()).to.deep.equal(['random backdrop presets: off', 'random lyrics presets: off', 'random GLava presets: off', 'random styles: off']);
    expect(await shift('L')).to.deep.equal([['random', 'from', 'lyrics'], ['random', 'presets', 'song']]);
    expect(words()).to.deep.equal(['random backdrop presets: off', 'random lyrics presets: every song', 'random GLava presets: off', 'random styles: with each preset']);
    expect(await shift('M')).to.deep.equal([['random', 'presets', 1]]);
    // To the other group, as often
    expect(await shift('B')).to.deep.equal([['random', 'from', 'all'], ['random', 'presets', 1]]);
    expect(words().slice(0, 2)).to.deep.equal(['random backdrop presets: every minute', 'random lyrics presets: off']);
    expect(await shift('S')).to.deep.equal([['random', 'styles', 'off']]);
    expect(await shift('S')).to.deep.equal([['random', 'styles', 'preset']]);
    expect(await shift('G')).to.deep.equal([['random', 'glava', 1]]);
    expect(await shift('R')).to.deep.equal([['random', 'presets', 'song'], ['random', 'glava', 'song']]);
    expect(await shift('B')).to.deep.equal([['random', 'presets', 'off']]);
    // Styles by themselves with no random presets; how often is then for those on alone
    expect(await shift('S')).to.deep.equal([['random', 'styles', 'song']]);
    expect(await shift('M')).to.deep.equal([['random', 'glava', 1], ['random', 'styles', 1]]);
    expect(await shift('O')).to.deep.equal([['random', 'presets', 'off'], ['random', 'glava', 'off'], ['random', 'styles', 'off']]);
    // As often as it was last
    expect(await shift('G')).to.deep.equal([['random', 'glava', 1]]);
    daemon.randomizer.modes = randomModes({ presets: 5 });
    expect(words()[0]).to.equal('random backdrop presets: every 5 minutes, visualizer only');
  });

  it('switches the random presets of a monitor with its own alone', async () => {
    daemon.visualizers.assignedPresets = { 'DP-2': 'subtle' };
    expect(await did('L', { shifted: true, plain: 'l' })).to.deep.equal([['random', 'from', 'lyrics'], ['random', 'presets', 'song', 'DP-2']]);
    daemon.visualizers.assignedPresets = {};
    expect(await did('M', { shifted: true, plain: 'm' })).to.deep.equal([['random', 'presets', 1, 'DP-2']]);
    expect(await did('O', { shifted: true, plain: 'o' })).to.deep.equal([['random', 'presets', 'off', 'DP-2']]);
  });

  it('does nothing for other keys, a monitor that is off, the visualizer off, or with display.keys off', async () => {
    expect(await did('x')).to.deep.equal([]);
    for (const small of ['n', 'p', 'r', 'm', 'o', 'b', 'l', 'g', 's', 'q', 'Escape']) expect(await did(small)).to.deep.equal([]);
    daemon.monitorsOff.add('DP-2');
    expect(await did('N', { shifted: true, plain: 'n' })).to.deep.equal([]);
    daemon.monitorsOff.clear();
    daemon.visualizers.active = false;
    expect(await did('N', { shifted: true, plain: 'n' })).to.deep.equal([]);
    daemon.config = { get: () => ({ display: { keys: false } }) };
    await did('?');
    expect(drawn).to.deep.equal([]);
  });

  describe('the panel', () => {
    const question = { shifted: true, plain: '/' };
    const settled = async (ms = 60) => { await sleep(ms); await keys.panel.drawing; };

    it('opens with ?, and closes with it, Escape, q or a window taking the focus', async () => {
      for (const close of [() => did('?', question), () => did('Escape'), () => did('q'), () => leave()]) {
        drawn = [];
        await did('?', question);
        expect(keys.panel.isOpen).to.equal(true);
        await close();
        await settled(0);
        expect(drawn).to.deep.equal([['show', 'DP-2', ''], ['close']]);
        expect(keys.panel.isOpen).to.equal(false);
      }
    });

    it('stays open and lights each key while it is done, red when nothing came of it', async () => {
      await did('?', question);
      await did('2');
      await settled();
      expect(stored[PRESET_RATINGS]).to.deep.equal({ subtle: 2 });
      expect(drawn).to.deep.equal([['show', 'DP-2', ''], ['draw', 'DP-2', '2 done'], ['draw', 'DP-2', '']]);
      drawn = [];
      daemon.visualizers.projectm = () => false;
      await did('#', { shifted: true, plain: '3' });
      await settled();
      expect(drawn.map(([, , lit]) => lit)).to.deep.equal(['shift+3 done', 'shift+3 failed', '']);
      // One that is no key, or comes while another is at work, lights nothing
      drawn = [];
      await did('x');
      keys.busy = true;
      await did('1');
      keys.busy = false;
      expect(drawn).to.deep.equal([]);
      expect(keys.panel.isOpen).to.equal(true);
    });

    it('keeps the key lit when its drawing is slower than what it does', async () => {
      await did('?', question);
      await settled(0);
      const quick = render;
      keys.panel.render = async (...args) => { await sleep(60); return quick(...args); };
      await did('1');
      await settled(200);
      expect(drawn.slice(1).map(([, , lit]) => lit)).to.deep.equal(['1 done', '']);
    });

    it('lists only what would do something there', () => {
      const ids = () => keys.rowsOn('DP-2').flatMap(([list]) => list.map(key => key.id));
      expect(ids()).to.deep.equal(['F1', 'I', 'N', 'P', '0', '1', '2', '3', 'shift+0', 'shift+1', 'shift+2', 'shift+3', 'B', 'L', 'G', 'S', 'R', 'M', 'O', '?', 'q']);
      daemon.visualizers.describe = () => [];
      shown = null;
      expect(ids()).to.not.include.members(['shift+0', 'I']);
      daemon.visualizers.active = false;
      expect(ids()).to.deep.equal(['?', 'q']);
    });

    it('follows the focus to another monitor, steps aside for a screenshot, and survives a failing X', async () => {
      await did('?', question);
      workspaces = [{ output: 'DP-1', focused: true }];
      await did('1');
      await settled();
      expect(drawn.slice(1, 4)).to.deep.equal([['hide', 'DP-2'], ['show', 'DP-1', '1 done'], ['draw', 'DP-1', '1 done']]);
      drawn = [];
      await keys.panel.hold(true);
      await keys.panel.hold(false);
      expect(drawn).to.deep.equal([['close'], ['show', 'DP-1', '']]);
      windows.update = async () => { throw new Error('no X'); };
      await did('1');
      await settled();
      expect(keys.panel.isOpen).to.equal(false);
      await keys.end();
    });
  });

  it('turns the info label off and on again as it was with F1, in the config file', async () => {
    const display = { info_label: 'change' };
    const written = [];
    daemon.config = { get: () => ({ display }), set: (key, value) => { display[key.split('.')[1]] = value; }, setInFile: async (...given) => written.push(given) };
    const row = () => keys.rowsOn('DP-2').find(([list]) => list[0]?.id === 'F1')[1];
    expect(row()).to.equal('info label: on change');
    for (const mode of ['off', 'change']) {
      await did('F1');
      expect([display.info_label, written.pop()]).to.deep.equal([mode, [['display', 'info_label'], mode]]);
    }
    keys.labelOn = 'always';
    display.info_label = 'off';
    await did('F1');
    expect(row()).to.equal('info label: always');
  });

  describe('the panel about the projectM preset', () => {
    const info = () => did('I', { shifted: true, plain: 'i' });
    const update = async () => { drawn = []; await preset.update(); return drawn; };

    it('shows with I until I is pressed again, and brings it to the monitor with the focus', async () => {
      await info();
      await preset.drawing;
      leave();
      await did('Escape');
      await did('q');
      expect(drawn).to.deep.equal([['show', 'DP-2', 'a']]);
      expect(keys.rowsOn('DP-2')[1][1]).to.equal('hide backdrop media info');
      expect(keys.rowsOn('DP-1')[1][1]).to.equal('backdrop media info');
      workspaces = [{ output: 'DP-1', focused: true }];
      await info();
      await preset.drawing;
      expect(drawn.slice(1)).to.deep.equal([['hide', 'DP-2'], ['show', 'DP-1', 'a']]);
      // Also with the visualizer off meanwhile, which then opens none
      daemon.visualizers.active = false;
      await info();
      await preset.drawing;
      expect(preset.isOpen).to.equal(false);
      await info();
      expect(preset.isOpen).to.equal(false);
    });

    it('follows the preset, its rating and the monitor, and draws nothing for what stays', async () => {
      expect(await update()).to.deep.equal([]);
      await info();
      expect(await update()).to.deep.equal([]);
      shown = { preset: 'b', rating: null };
      expect(await update()).to.deep.equal([['draw', 'DP-2', 'b']]);
      shown = { preset: 'b', rating: 2 };
      expect(await update()).to.deep.equal([['draw', 'DP-2', 'b']]);
      daemon.monitorsOff.add('DP-2');
      expect(await update()).to.deep.equal([['hide', 'DP-2']]);
      expect(await update()).to.deep.equal([]);
      daemon.monitorsOff.clear();
      expect(await update()).to.deep.equal([['show', 'DP-2', 'b']]);
      daemon.monitors.set('DP-2', { name: 'DP-2', x: 0, y: 0, width: 1920, height: 1080 });
      expect(await update()).to.deep.equal([['show', 'DP-2', 'b']]);
      shown = null;
      expect(await update()).to.deep.equal([['draw', 'DP-2', 'Nothing known here']]);
      drawn = [];
      await keys.hold(true);
      await preset.update();
      await keys.hold(false);
      expect(drawn).to.deep.equal([['close'], ['show', 'DP-2', 'Nothing known here']]);
      await keys.end();
      expect(preset.isOpen).to.equal(false);
    });

    it('says what is known of the wallpaper where no projectM preset shows', async () => {
      const media = { id: 7, kind: 'image', source: 'local', original_name: 'Sea.jpg', width: 3840, height: 2160 };
      let measure = null;
      daemon.screenOn = name => (name === 'DP-2' ? { media } : undefined);
      Object.assign(daemon.database, { getLatestRating: () => ({ rating: 3 }), getMeasure: () => measure });
      expect(preset.about('DP-2')).to.have.property('projectm');
      shown = null;
      expect([preset.about('DP-1'), preset.about('DP-2')]).to.deep.equal([null, { media }]);
      expect(preset.lines('DP-2').map(line => line[1])).to.deep.equal(['#7  Sea.jpg', 'rating', 'file', 'measures']);
      measure = { brightness: 0.1, contrast: 0.2, dark: 0, color: 0.6, detail: 0.05, symmetry: 0.7, motion: null, jerk: null, colors: ['#102030'] };
      const lines = preset.lines('DP-2');
      expect(lines[1]).to.deep.equal(['fact', 'rating', '3 of 3']);
      expect(lines[3]).to.deep.equal(['fact', 'looks', 'dark, colorful']);
      expect(lines.slice(4).map(line => line.slice(0, 2).join(' '))).to.deep.equal(['swatches colors', 'bar brightness', 'bar contrast', 'bar dark', 'bar color', 'bar detail', 'bar symmetry']);
      expect(lines.find(line => line[1] === 'color').slice(2)).to.deep.equal([0.5, '0.6']);
      // With the GLava look's name, which shows alone where there is no wallpaper
      daemon.infoLabel = { glavaOn: () => ['halo-nova'] };
      expect(preset.lines('DP-2')[1]).to.deep.equal(['fact', 'glava', 'halo-nova']);
      expect([preset.about('DP-1'), preset.lines('DP-1')]).to.deep.equal([{ glava: true }, [['title', 'halo-nova']]]);
    });

    it('says what is known, and only that', () => {
      const numbers = { brightness: 0.4082, motion: 0.5, jerk: 0, rated: 5, flashes: 0.1667, frame_ms: 12.11, load_ms: 189, copies: 1 };
      expect(presetLines({ preset: 'x'.repeat(60), rating: 2, traits: ['calm', 'dark'], colors: ['#102030'], numbers })).to.deep.equal([
        ['title', `${'x'.repeat(47)}…`], ['fact', 'rating', '2 of 3'], ['fact', 'in its file', '5 of 5', '0x5fff5f'], ['fact', 'traits', 'calm, dark'], ['swatches', 'colors', ['#102030']],
        ['bar', 'brightness', 0.4082, '0.408'], ['bar', 'motion', 1, '0.5'], ['bar', 'jerk', 0, '0'], ['fact', 'flashes', '0.167 a second'], ['fact', 'frame', '12.1 ms'], ['fact', 'load', '189 ms']
      ]);
      expect(presetLines({ preset: 'a', rating: 0, numbers: null })).to.deep.equal([['title', 'a'], ['fact', 'rating', 'skipped'], ['fact', 'analysis', 'none (milkglass --analyze)']]);
      expect(presetLines({ preset: 'a', rating: null, numbers: { rated: -1 } })).to.deep.equal([['title', 'a'], ['fact', 'rating', 'not rated']]);
    });
  });
});

const runnable = canRun('keys', ['Xvfb', 'i3', 'xdotool', 'xmessage']);
(runnable ? describe : describe.skip)('FocusKeys under i3', function keysUnderI3() {
  this.timeout(30_000);
  const children = [];
  let dir, display0, env;
  const start = (file, args) => {
    const child = spawn(file, args, { env, stdio: 'ignore' });
    children.push(child);
    return child;
  };
  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-keys-'));
    const display = `:${90 + (process.pid % 900)}`;
    env = { ...process.env, DISPLAY: display, XDG_RUNTIME_DIR: dir };
    delete env.I3SOCK;
    await fs.writeFile(path.join(dir, 'i3.conf'), '# i3 config file (v4)\nfont pango:monospace 8\nbindsym r nop\n');
    start('Xvfb', [display, '-screen', '0', '800x600x24']);
    await sleep(1000);
    start('i3', ['-c', path.join(dir, 'i3.conf')]);
    await sleep(1000);
    display0 = process.env.DISPLAY;
    process.env.DISPLAY = display;
  });
  after(async () => {
    if (display0 === undefined) delete process.env.DISPLAY;
    else process.env.DISPLAY = display0;
    configureFocusKeys({ connect: null });
    for (const child of children.reverse()) child.kill('SIGKILL');
    await fs.remove(dir);
  });

  it('hears plain and shifted keys on an empty workspace, and none of a window\'s, i3\'s or with Control', async () => {
    const heard = [];
    let left = 0;
    const keys = new FocusKeys({ logger: silentLogger, connect, onLeave: () => { left++; }, onKey: ({ key, shifted, plain }) => heard.push([key, shifted, plain]) });
    await keys.start();
    const type = async (...names) => {
      heard.length = 0;
      execFileSync('xdotool', ['key', ...names], { env, timeout: 5000 });
      await sleep(300);
      return heard.map(([key]) => key);
    };
    try {
      expect(await type('n', 'question', '2', 'ctrl+n', 'super+n', 'Escape')).to.deep.equal(['n', '?', '2', 'Escape']);
      // Ctrl-[ is Escape, and Shift changes nothing about it; 67 is F1, whose name has xdotool hold Alt too
      expect(await type('ctrl+bracketleft', 'shift+Escape', 'super+bracketleft', 'q', '67', '68')).to.deep.equal(['Escape', 'Escape', 'q', 'F1']);
      await type('shift+3');
      expect(heard).to.deep.equal([['#', true, '3']]);
      // i3's own binding keeps its key
      expect(await type('r')).to.deep.equal([]);
      expect(left, 'focus lost to a grab').to.equal(0);
      const window = start('xmessage', ['hello']);
      await sleep(1000);
      expect(await type('n', '2')).to.deep.equal([]);
      expect(left).to.equal(1);
      window.kill();
      await sleep(700);
      expect(await type('p')).to.deep.equal(['p']);
    } finally {
      keys.stop();
    }
  });
});
