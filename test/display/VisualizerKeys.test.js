import { expect } from 'chai';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { configureFocusKeys, FocusKeys } from '../../src/display/FocusKeys.js';
import { VisualizerKeys } from '../../src/display/daemon/VisualizerKeys.js';
import { connect } from '../../src/display/x11.js';
import { PRESET_RATINGS } from '../../src/visualizer/presetRatings.js';
import { notifications } from '../helpers/setup.js';
import { silentLogger } from '../helpers/fakes.js';
import { canRun } from '../helpers/require.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const press = (key, { shifted = false, plain = key } = {}) => ({ key, shifted, plain, x: 2600, y: 10 });

describe('VisualizerKeys', () => {
  let daemon, keys, calls, stored, workspaces;
  beforeEach(() => {
    calls = [];
    stored = {};
    workspaces = [{ output: 'DP-1', focused: false }, { output: 'DP-2', focused: true }];
    daemon = {
      logger: silentLogger, monitorsOff: new Set(), screensaver: { active: null },
      config: { get: () => ({ display: { info_label: 'always' }, screensaver: { preset: 'a-saver' }, visualizer: { presets: { 'a-saver': {} } } }) },
      monitors: new Map([['DP-1', { name: 'DP-1', x: 0, y: 0, width: 2560, height: 1440 }], ['DP-2', { name: 'DP-2', x: 2560, y: 0, width: 2560, height: 1440 }]]),
      database: { getSetting: (key, fallback) => stored[key] ?? fallback, setSetting: (key, value) => { stored[key] = value; } },
      autoPreset: { pickedByHand: name => calls.push(['hold', name]) },
      randomizer: { modes: { monitors: {} }, set: async (...args) => calls.push(['random', ...args]) },
      visualizers: {
        active: true, assignedPresets: {}, autoMonitorPresets: {}, settings: { preset: 'subtle' },
        setPreset: async name => calls.push(['preset', name]), setMonitorPreset: async (monitor, name) => calls.push(['own', monitor, name]),
        describe: () => [{ instance: 'bars' }, { instance: 'milk', projectm: { file: '/p/a.milk', preset: 'a', rating: null } }], projectm: request => { calls.push(['projectm', request]); return true; }
      },
      enqueue: fn => fn(), writeState: async () => calls.push(['state'])
    };
    keys = new VisualizerKeys(daemon, {
      keys: () => ({ start() {}, stop() {} }), openMenu: monitor => calls.push(['menu', monitor]), run: async () => JSON.stringify(workspaces)
    });
  });
  const did = async (...given) => {
    calls = [];
    await keys.pressed(press(...given));
    return calls.filter(([kind]) => kind !== 'state');
  };

  it('steps presets for every monitor, or the focused one alone when it has its own', async () => {
    const [[, next], hold] = await did('n');
    expect(next).to.not.equal('subtle');
    expect(hold).to.deep.equal(['hold', next]);
    daemon.visualizers.settings.preset = next;
    expect((await did('p'))[0]).to.deep.equal(['preset', 'subtle']);
    daemon.visualizers.assignedPresets = { 'DP-2': 'subtle' };
    expect(await did('n')).to.deep.equal([['own', 'DP-2', next]]);
    // A preset with lyrics goes on to another with them
    daemon.visualizers.assignedPresets = { 'DP-2': 'lyrics' };
    expect(await did('n')).to.deep.equal([['own', 'DP-2', 'lyrics-only']]);
    daemon.visualizers.assignedPresets = { 'DP-2': 'subtle' };
    stored[PRESET_RATINGS] = { [next]: 0 };
    expect((await did('n'))[0][2]).to.not.equal(next);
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

  it('sets random presets for every monitor or the one with its own, and opens the menu', async () => {
    expect(await did('r')).to.deep.equal([['random', 'presets', 'song', null]]);
    daemon.randomizer.modes.monitors = { 'DP-2': 5 };
    expect(await did('m')).to.deep.equal([['random', 'presets', 1, 'DP-2']]);
    expect(await did('o')).to.deep.equal([['random', 'presets', 'off', 'DP-2']]);
    expect(await did('?', { shifted: true, plain: '/' })).to.deep.equal([['menu', 'DP-2']]);
    // Without i3 the monitor is the pointer's
    workspaces = [];
    expect(await did('?', { shifted: true, plain: '/' })).to.deep.equal([['menu', 'DP-2']]);
  });

  it('does nothing for other keys, a monitor that is off, the visualizer off, or with display.keys off', async () => {
    expect(await did('x')).to.deep.equal([]);
    expect(await did('N', { shifted: true, plain: 'n' })).to.deep.equal([]);
    daemon.monitorsOff.add('DP-2');
    expect(await did('n')).to.deep.equal([]);
    daemon.monitorsOff.clear();
    daemon.visualizers.active = false;
    expect(await did('n')).to.deep.equal([]);
    expect(await did('?')).to.have.length(1);
    daemon.config = { get: () => ({ display: { keys: false } }) };
    expect(await did('?')).to.deep.equal([]);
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
    const keys = new FocusKeys({ logger: silentLogger, connect, onKey: ({ key, shifted, plain }) => heard.push([key, shifted, plain]) });
    await keys.start();
    const type = async (...names) => {
      heard.length = 0;
      execFileSync('xdotool', ['key', ...names], { env, timeout: 5000 });
      await sleep(300);
      return heard.map(([key]) => key);
    };
    try {
      expect(await type('n', 'question', '2', 'ctrl+n', 'super+n')).to.deep.equal(['n', '?', '2']);
      await type('shift+3');
      expect(heard).to.deep.equal([['#', true, '3']]);
      // i3's own binding keeps its key
      expect(await type('r')).to.deep.equal([]);
      const window = start('xmessage', ['hello']);
      await sleep(1000);
      expect(await type('n', '2')).to.deep.equal([]);
      window.kill();
      await sleep(700);
      expect(await type('p')).to.deep.equal(['p']);
    } finally {
      keys.stop();
    }
  });
});
