import { expect } from 'chai';
import { lyricStyles } from '../helpers/styles.js';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs-extra';
import net from 'net';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { FLASH_SINCE, FORK_SINCE, FORK_THEME, forkView, LAYOUT_SINCE, MenuCommand, minimalView, NO_SHOT, panelView, rofiFork } from '../../src/commands/MenuCommand.js';
import { makeConfig, silentLogger, writeDaemonState } from '../helpers/fakes.js';
import { canRun } from '../helpers/require.js';

// The menus drawn by real rofi on a virtual X server: rofi's theme parser and key bindings, which the unit
// tests (fake views) cannot see. rofi reports a bad -theme-str on stderr ("Failed to parse -theme-str"),
// shows an error window and exits 65, so every run asserts a clean stderr. A screenshot of each menu is
// kept in the test's directory and named in the failure, since layout problems only show in pixels.

const available = canRun('rofi', ['Xvfb', 'rofi', 'xdotool', 'import']);
// The rofi fork's row features (details, previews, steps, breadcrumbs), for forkView
const build = available ? rofiFork(execFileSync('rofi', ['-version'], { encoding: 'utf8' })) : 0;
const forked = build >= FORK_SINCE;
// The fork's layout and keys commands, for one kept rofi across menus of every shape
const relayouts = build >= LAYOUT_SINCE;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Starts Xvfb on a free display; resolves to { display, stop }
function spawnXvfb() {
  return new Promise((resolve, reject) => {
    const child = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1600x900x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
    let output = '';
    child.stdio[3].on('data', chunk => {
      output += chunk;
      if (output.includes('\n')) resolve({ display: `:${output.trim()}`, stop: () => child.kill('SIGTERM') });
    });
    child.on('error', reject);
    child.on('exit', code => reject(new Error(`Xvfb exited with ${code}`)));
  });
}

// Whether a client can open display now
function accepts(display) {
  return new Promise(resolve => {
    const child = spawn('xdotool', ['getdisplaygeometry'], { env: { ...process.env, DISPLAY: display }, stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('exit', code => resolve(code === 0));
  });
}

// An Xvfb that clients can reach. Under load, rofi has failed to open a display -displayfd had already
// reported (2026-11-07), so each start is checked with a real client and a server that never answers is
// replaced by a new one.
async function startXvfb(attempts = 3) {
  let last;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const server = await spawnXvfb();
    for (let wait = 0; wait < 50; wait++) {
      if (await accepts(server.display)) return server;
      await sleep(100);
    }
    server.stop();
    last = server.display;
  }
  throw new Error(`No client could open the Xvfb display (last ${last})`);
}

(available ? describe : describe.skip)('rofi menus on a virtual X server', function () {
  this.timeout(30000);
  let xvfb, dir, env, runs, screenshots, keep = false;

  before(async () => {
    xvfb = await startXvfb();
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-rofi-'));
    // rofi reads its own config from XDG_CONFIG_HOME, which test/helpers/setup.js points at an empty directory
    env = { ...process.env, DISPLAY: xvfb.display };
  });
  after(async () => {
    xvfb?.stop();
    // Kept when a test failed, for its screenshots, or with BACKDROP_MENU_SHOTS=1 to look at them
    if (process.env.BACKDROP_MENU_SHOTS) process.stderr.write(`Menu screenshots: ${dir}\n`);
    else if (!keep) await fs.remove(dir);
  });
  beforeEach(() => { runs = []; screenshots = []; });
  afterEach(function () {
    if (this.currentTest.state === 'failed' && screenshots.length) {
      this.currentTest.err.message += `\nScreenshots: ${screenshots.join(', ')}`;
      keep = true;
    }
  });

  const xdotool = args => execFileSync('xdotool', args, { env, encoding: 'utf8' });

  const rofiWindow = () => {
    try {
      return xdotool(['search', '--class', 'rofi']).trim();
    } catch {
      // xdotool exits 1 until the window exists
      return '';
    }
  };

  async function waitForRofi() {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      if (rofiWindow()) return;
      const run = runs.at(-1);
      if (run?.code !== null && run?.code !== undefined) throw new Error(`rofi exited with ${run.code} before opening a window: ${run.stderr.trim()}`);
      await sleep(50);
    }
    throw new Error(`rofi did not open a window: ${runs.at(-1)?.stderr.trim() ?? 'not started'}`);
  }

  // Presses a key that ends this rofi run (several separated by spaces: 'Right i'), again if a busy rofi had not yet
  // taken the keyboard and missed it.
  // Its window can outlive it for a moment and would pass for the next run's, so this waits for that too.
  async function pressUntilClosed(run, key) {
    const deadline = Date.now() + 15000;
    while (run.code === null && Date.now() < deadline) {
      xdotool(['key', ...key.split(' ')]);
      for (let waited = 0; run.code === null && waited < 2000; waited += 50) await sleep(50);
    }
    if (run.code === null) throw new Error(`rofi did not close on ${key}`);
    for (let waited = 0; rofiWindow() && waited < 5000; waited += 50) await sleep(50);
  }

  // rofi as the views start it, on the virtual display, recording stderr and the exit code per run
  const spawnRofi = (file, args, options) => {
    const child = spawn(file, args, { ...options, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const run = { args, stderr: '', code: null };
    runs.push(run);
    child.stderr.on('data', chunk => { run.stderr += chunk; });
    child.on('close', code => { run.code = code; });
    return child;
  };

  // Starts a view and waits for its rofi window. Under load a single rofi has failed to connect to a display that the
  // runs before and after it used (\`Failed to open display\`, 2026-11-07), so that one failure starts it again, up to
  // three times; the failed run is dropped from runs, so its stderr and exit code do not count. Resolves to
  // { result }, the view's promise, which settles only once rofi closes.
  async function startShown(start) {
    for (let attempt = 1; ; attempt++) {
      const result = start();
      try {
        await waitForRofi();
        return { result };
      } catch (error) {
        const failed = runs.at(-1);
        if (attempt >= 3 || !/Failed to open display/.test(failed?.stderr ?? '')) throw error;
        await result.catch(() => {});
        runs.pop();
        await sleep(200);
      }
    }
  }

  // A view that shows each menu with real rofi and presses the next of keys (xdotool key names) once its
  // window is up, after a screenshot
  function driven(makeView, keys) {
    const view = makeView([], spawnRofi);
    const queue = [...keys];
    return async menu => {
      const { result } = await startShown(() => view(menu));
      await sleep(300);
      const shot = path.join(dir, `${runs.length}-${(menu.prompt ?? 'menu').replace(/\W+/g, '_')}.png`);
      execFileSync('import', ['-window', 'root', shot], { env, timeout: 5000 });
      screenshots.push(shot);
      await pressUntilClosed(runs.at(-1), queue.shift() ?? 'Escape');
      return result;
    };
  }

  const cleanStderr = () => {
    for (const run of runs) expect(run.stderr.trim(), 'rofi stderr').to.equal('');
  };

  const menu = (overrides = {}) => ({
    prompt: 'backdrop', title: 'ocean-waves.mp4',
    // Quotes, apostrophes, backslashes, ampersands and line breaks: what broke -theme-str before
    message: '<b>#412  video  3840x2160</b>\n0:18 · 25 fps · "quoted" · it\'s · a\\b · R&amp;D',
    status: ['random  <b>on</b>', 'query  <b>"night sky", \'stars\'</b>', 'tags  <b>a\\b</b>'],
    entries: [
      { icon: '»', label: 'next', key: 'n' }, { icon: '1', label: 'keep 1', key: '1' }, { icon: '2', label: 'keep 2', key: '2', active: true },
      { icon: '3', label: 'keep 3', key: '3' }, { icon: 'v', label: 'speed', key: 'v', disabled: true },
      { icon: '«', label: 'prev', key: 'p' }, { icon: 's', label: 'skip', key: 's' }, { icon: 'u', label: 'undo', key: 'u' },
      { icon: 'm', label: 'mode', key: 'm' }, { icon: 'd', label: 'dim', key: 'd' }
    ],
    keys: ['q', 'Tab'],
    columns: 5,
    ...overrides
  });

  for (const [name, makeView] of [['panel', panelView], ['minimal', minimalView]]) {
    describe(`${name} view`, () => {
      it('parses the theme strings and returns a bound key as { key, index }, index the entry under the cursor', async () => {
        expect(await driven(makeView, ['2'])(menu())).to.deep.equal({ key: '2', index: 0 });
        // Bound keys are the entries' (n 1 2 3 v p s u m d), then the menu's (q Tab), from exit code 10
        expect(runs.map(run => run.code)).to.deep.equal([12]);
        cleanStderr();
      });

      it('returns Tab and q as keys, Escape as null and Return as the selected index', async () => {
        const view = driven(makeView, ['Tab', 'q', 'Escape', 'Return']);
        expect(await view(menu())).to.deep.equal({ key: 'Tab', index: 0 });
        expect(await view(menu())).to.deep.equal({ key: 'q', index: 0 });
        expect(await view(menu())).to.equal(null);
        // -a marks keep 2 active; the selection starts on the first entry
        expect(await view(menu())).to.equal(0);
        cleanStderr();
        expect(runs.map(run => run.code)).to.deep.equal([21, 20, 1, 0]);
      });
    });
  }

  it('draws the real main and step menus through the panel theme', async () => {
    const runtime = path.join(dir, 'run');
    await fs.ensureDir(runtime);
    await writeDaemonState(runtime, { pid: process.pid, monitors: [{ name: 'DP-1' }, { name: 'HDMI-1' }] });
    const db = new DatabaseManager();
    db.initialize(':memory:');
    try {
      const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/local-1.mp4', original_name: 'it\'s "ocean" waves.mp4',
        width: 3840, height: 2160, duration: 18, fps: 25, speed: 0.8, dim: 20 });
      db.addRating(id, 2, '1920x1080');
      const monitors = [{ name: 'DP-1', width: 1920, height: 1080 }, { name: 'HDMI-1', width: 1920, height: 1080 }];
      const display = {
        control: {
          targetMonitor: async () => monitors[0],
          selected: async name => ({ monitor: monitors.find(m => m.name === name), path: '/m/local-1.mp4', media: db.getMedia(id), rating: db.getLatestRating(id) }),
          state: async () => ({ monitors })
        },
        next: sinon.stub().resolves(), prev: sinon.stub().resolves(), mode: sinon.stub().resolves(), speed: sinon.stub().resolves(), dim: sinon.stub().resolves()
      };
      const rating = { keep: sinon.stub().resolves(), skip: sinon.stub().resolves(), undo: sinon.stub().resolves() };
      const config = makeConfig({ 'paths.runtime': runtime, 'menu.workspace': false });
      // Main menu, speed step menu, a step, back, the monitor menu, back, quit
      const view = driven(panelView, ['v', 'Return', 'Escape', 'Tab', 'Escape', 'q']);
      const command = new MenuCommand(config, db, silentLogger, {
        display, rating, view, thumbnail: async () => null, workspace: async () => async () => {}
      });
      await command.open({});
      // v (14) opens speed, Return picks 0.4, Escape goes back, Tab (23, after q, z and o) the monitors, Escape back, q (20) quits
      expect(runs.map(run => run.code)).to.deep.equal([14, 0, 1, 23, 1, 20]);
      expect(display.speed.firstCall.args[0]).to.equal('0.4');
      cleanStderr();
    } finally {
      db.close();
    }
  });

  it('lists presets by name and inspects one with its screenshot as a tall banner', async () => {
    const runtime = path.join(dir, 'run-presets');
    const thumbs = path.join(dir, 'thumbs');
    await fs.ensureDir(runtime);
    await fs.ensureDir(thumbs);
    execFileSync('convert', ['-size', '960x540', 'gradient:#204060-#60a0c0', path.join(thumbs, 'visualizer-ring.jpg')]);
    const db = new DatabaseManager();
    db.initialize(':memory:');
    try {
      const monitors = [{ name: 'DP-1', width: 1920, height: 1080 }];
      const visualizer = { enabled: true, error: null, preset: null, presets: ['subtle', 'ring'], instances: ['main'], live: {} };
      const display = {
        control: {
          targetMonitor: async () => monitors[0],
          selected: async () => ({ monitor: monitors[0], path: null, media: null, rating: null }),
          state: async () => ({ monitors, visualizer })
        }
      };
      const config = makeConfig({ 'paths.runtime': runtime, 'paths.thumbnails': thumbs, 'menu.workspace': false, 'visualizer.enabled': true });
      // p opens load preset, which starts on none, the preset shown; five Rights and i inspect ring (the group, random, randomize, info label, none, subtle, bars, graph, radials, ring), Escape goes back
      // to the list, Escape leaves load, Escape closes
      const view = driven(panelView, ['p', 'Right Right Right Right Right i', 'Escape', 'Escape', 'Escape']);
      const command = new MenuCommand(config, db, silentLogger, {
        display, rating: {}, view, thumbnail: async () => null, workspace: async () => async () => {}, control: async () => ({ monitors, visualizer })
      });
      await command.open({ page: 'visualizer' });
      // Visualizer keys: e p z u r s a c, then q, from 10; load's: t r z, then q, i
      expect(runs.map(run => run.code)).to.deep.equal([11, 14, 1, 1, 1]);
      // Names alone in the buttons; the screenshot only in the inspection's banner
      expect(runs[1].args).to.not.include('-show-icons');
      expect(runs[2].args).to.include.members(['-selected-row', '9', 'preview { padding: 205px 0px; }']);
      expect(runs[3].args).to.not.include('-show-icons');
      cleanStderr();
    } finally {
      db.close();
    }
  });

  it('draws the visualizer menu and its color swatches through the panel theme', async () => {
    const runtime = path.join(dir, 'run-visualizer');
    await fs.ensureDir(runtime);
    const db = new DatabaseManager();
    db.initialize(':memory:');
    try {
      const monitors = [{ name: 'DP-1', width: 1920, height: 1080 }];
      const visualizer = { enabled: true, error: null, preset: null, presets: ['subtle'], instances: ['main'], live: {} };
      const display = {
        control: {
          targetMonitor: async () => monitors[0],
          selected: async () => ({ monitor: monitors[0], path: null, media: null, rating: null }),
          state: async () => ({ monitors, visualizer })
        }
      };
      const sent = [];
      const config = makeConfig({ 'paths.runtime': runtime, 'menu.workspace': false, 'visualizer.enabled': true });
      // c opens customize, 1 its visualizer 1 slot (a digit key), c there the colors (swatches are markup), Return
      // picks fixed, Escape back, o opacity, Escape, Escape back to customize, Escape to the visualizer menu, Escape closes
      const view = driven(panelView, ['c', '1', 'c', 'Return', 'Escape', 'o', 'Escape', 'Escape', 'Escape', 'Escape']);
      const command = new MenuCommand(config, db, silentLogger, {
        display, rating: {}, view, thumbnail: async () => null, workspace: async () => async () => {}, glavaVersion: async () => null,
        control: async (runtimeDir, state, change) => {
          sent.push(change);
          visualizer.live = { main: { ...(visualizer.live.main ?? {}), ...change.visualizer_set.changes } };
          return { monitors, visualizer };
        }
      });
      await command.open({ page: 'visualizer' });
      // Visualizer keys: e p z u r s a c, then q, from 10; customize's: w f v y p 1 2 3 4, then q; the slot's: e m o a v r c
      expect(runs.map(run => run.code)).to.deep.equal([17, 15, 16, 0, 1, 12, 1, 1, 1, 1]);
      expect(sent).to.deep.equal([{ visualizer_set: { instance: 'main', changes: { palette: { source: 'config' } } } }]);
      cleanStderr();
    } finally {
      db.close();
    }
  });

  (forked ? describe : describe.skip)('on the rofi fork', () => {
    it('steps with Shift+L and Shift+H, moves with the arrows and h j k l, and accepts with Return', async () => {
      const stepping = menu({ path: ['ocean-waves.mp4', 'speed 0.8'], entries: menu().entries.map(entry => (entry.label === 'keep 3' ? { ...entry, step: () => {} } : entry)) });
      // From keep 3 (index 3 of two rows of five): Shift+L and Shift+H step it; Right, Left, l and h move along the row
      // (over speed, 4, which is disabled: the keys pass a disabled button) and j down a row, each then accepted
      const view = driven(forkView, ['shift+l', 'shift+h', 'Right Return', 'Left Return', 'l l h Return', 'j Return']);
      const start = { ...stepping, selected: 3 };
      expect(await view(start)).to.deep.equal({ step: 1, index: 3 });
      expect(await view(start)).to.deep.equal({ step: -1, index: 3 });
      expect(await view(start)).to.equal(5);
      expect(await view(start)).to.equal(2);
      expect(await view(start)).to.equal(5);
      expect(await view(start)).to.equal(8);
      expect(runs.map(run => run.code)).to.deep.equal([28, 27, 0, 0, 0, 0]);
      cleanStderr();
    });

    it('keeps one rofi open for menus of one shape: steps, picks, keys and Escape are events, the rows change in place', async () => {
      const socketPath = path.join(dir, 'kept.sock');
      const view = forkView([], spawnRofi, FORK_THEME, { persist: true, socketPath });
      const base = menu({ path: ['ocean-waves.mp4', 'speed 0.8'], entries: menu().entries.map(entry => (entry.label === 'keep 3' ? { ...entry, step: () => {} } : entry)) });
      // Presses key until the menu being drawn resolves, again if a busy rofi missed it
      const settled = async (drawn, key) => {
        let done = false;
        const result = drawn.then(value => { done = true; return value; });
        const deadline = Date.now() + 15000;
        while (!done && Date.now() < deadline) {
          const shot = path.join(dir, `kept-${screenshots.length}.png`);
          execFileSync('import', ['-window', 'root', shot], { env, timeout: 5000 });
          screenshots.push(shot);
          xdotool(['key', ...key.split(' ')]);
          for (let waited = 0; !done && waited < 2000; waited += 50) await sleep(50);
        }
        if (!done) throw new Error(`the kept rofi did not answer ${key}`);
        return result;
      };
      try {
        const { result: first } = await startShown(() => view({ ...base, selected: 3 }));
        const window = rofiWindow();
        await sleep(300);
        expect(await settled(first, 'shift+l')).to.deep.equal({ step: 1, index: 3 });
        // The same shape again, its rows changed: drawn over the socket in the same window
        const again = view({ ...base, entries: base.entries.map(entry => (entry.label === 'keep 3' ? { ...entry, caption: 'keep 3 (stepped)' } : entry)), selected: 3 });
        await sleep(300);
        expect(await settled(again, 'Return')).to.equal(3);
        expect(await settled(view(base), 'Escape')).to.equal(null);
        expect(await settled(view(base), 'u')).to.deep.equal({ key: 'u', index: 3 });
        expect(rofiWindow()).to.equal(window);
        // Another shape opens a new rofi
        expect(await settled(view({ ...base, columns: 3 }), 'Escape')).to.equal(null);
        expect(runs).to.have.length(2);
      } finally {
        view.close();
      }
      for (let waited = 0; rofiWindow() && waited < 5000; waited += 50) await sleep(50);
      expect(rofiWindow()).to.equal('');
      expect(await fs.pathExists(socketPath)).to.be.false;
      cleanStderr();
    });

    it('answers typing in the kept rofi (nh.47): the typed name a row of its own, h and l typed rather than moving', async () => {
      const socketPath = path.join(dir, 'typing.sock');
      const view = forkView([], spawnRofi, FORK_THEME, { persist: true, relayout: true, inputEvents: true, socketPath });
      try {
        const { result: first } = await startShown(() => view(menu()));
        await sleep(300);
        xdotool(['key', 'Return']);
        expect(await first).to.equal(0);
        const entries = [{ label: 'calm', caption: 'calm', detail: 'replace' }, { label: 'evening', caption: 'evening', detail: 'replace' }];
        const choices = [...entries];
        const typed = [];
        const named = view({ prompt: 'save preset', entries, input: text => {
          typed.push(text);
          entries.splice(0, entries.length, ...(text ? [{ label: text, caption: text, detail: 'new' }] : []), ...choices);
          return 0;
        } });
        await sleep(500);
        xdotool(['type', '--delay', '40', 'hello']);
        await sleep(800);
        const shot = path.join(dir, `typing-${screenshots.length}.png`);
        execFileSync('import', ['-window', 'root', shot], { env, timeout: 5000 });
        screenshots.push(shot);
        xdotool(['key', 'Return']);
        const picked = await Promise.race([named, sleep(5000).then(() => 'no answer')]);
        // Each change rofi saw: under load it reports a word as it grows ('hell', then 'hello')
        expect(typed.at(-1)).to.equal('hello');
        expect(typed.every(text => 'hello'.startsWith(text))).to.equal(true);
        expect(picked).to.equal(0);
        expect(entries[0].label).to.equal('hello');
        // The next menu, with no entry, shows every row: the typed text does not stay behind as a filter
        const after = view(menu());
        await sleep(500);
        const shot2 = path.join(dir, `typing-${screenshots.length}.png`);
        execFileSync('import', ['-window', 'root', shot2], { env, timeout: 5000 });
        screenshots.push(shot2);
        xdotool(['key', 'Right', 'Return']);
        expect(await Promise.race([after, sleep(5000).then(() => 'no answer')])).to.equal(1);
      } finally {
        view.close();
      }
      for (let waited = 0; rofiWindow() && waited < 5000; waited += 50) await sleep(50);
      cleanStderr();
    });

    (build >= FLASH_SINCE ? it : it.skip)('flashes a button picked by its key (nh.55), which goes on over a redraw and ends in a submenu', async () => {
      const socketPath = path.join(dir, 'flash.sock');
      const view = forkView(['-theme-str', 'listview { flash-duration: 30000; }'], spawnRofi, FORK_THEME, { persist: true, relayout: true, flash: true, socketPath });
      const base = menu({ ids: ['main'], path: ['ocean-waves.mp4'], preview: null, selected: 0 });
      const capture = async () => {
        await sleep(500);
        const shot = path.join(dir, `flash-${screenshots.length}.png`);
        execFileSync('import', ['-window', 'root', shot], { env, timeout: 10000 });
        screenshots.push(shot);
        return shot;
      };
      // How many pixels differ between two screenshots
      const differing = (a, b) => {
        try {
          return Number(execFileSync('compare', ['-metric', 'AE', a, b, 'null:'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) || 0);
        } catch (error) {
          return Number.parseFloat(error.stderr);
        }
      };
      try {
        const { result: first } = await startShown(() => view(base));
        const rest = await capture();
        expect(differing(rest, await capture())).to.equal(0);
        xdotool(['key', 'u']);
        expect(await Promise.race([first, sleep(5000).then(() => 'no answer')])).to.deep.equal({ key: 'u', index: 0 });
        // The same menu again: its button flashes still, over the redraw
        const second = view(base);
        expect(differing(rest, await capture())).to.be.above(1000);
        // A submenu with as many buttons, drawn the same but for what rofi knows its buttons by
        xdotool(['key', 'u']);
        await second;
        view({ ...base, ids: ['main', 'sub'] });
        expect(differing(rest, await capture())).to.equal(0);
      } finally {
        view.close();
      }
      for (let waited = 0; rofiWindow() && waited < 5000; waited += 50) await sleep(50);
      cleanStderr();
    });

    it('filters a list with an entry once asked (typing), matches first by prefix (nh.49), letters typing', async () => {
      const socketPath = path.join(dir, 'filter.sock');
      const view = forkView([], spawnRofi, FORK_THEME, { persist: true, relayout: true, prefixSort: true, socketPath });
      expect(view.filters).to.equal(true);
      try {
        const names = ['calm', 'lyrics', 'lyrics-side', 'glow-ring', 'ring', 'wave'];
        const list = typing => view({ prompt: 'load', entries: names.map(label => ({ label, icon: null })), keys: typing ? [] : ['q'], typing });
        const { result: first } = await startShown(() => list(false));
        await sleep(300);
        xdotool(['key', 'Escape']);
        expect(await first).to.equal(null);
        const filtered = list(true);
        await sleep(500);
        // r and i are typed, not keys; ring starts with them so it is first, glow-ring after
        xdotool(['type', '--delay', '40', 'ri']);
        await sleep(500);
        const shot = path.join(dir, `filter-${screenshots.length}.png`);
        execFileSync('import', ['-window', 'root', shot], { env, timeout: 5000 });
        screenshots.push(shot);
        xdotool(['key', 'Return']);
        expect(await Promise.race([filtered, sleep(5000).then(() => 'no answer')])).to.equal(names.indexOf('ring'));
      } finally {
        view.close();
      }
      for (let waited = 0; rofiWindow() && waited < 5000; waited += 50) await sleep(50);
      cleanStderr();
    });

    it('takes several rows in a rofi of its own (nh.51): one checked from the start, one with Shift+Return, then keeps one again', async () => {
      const socketPath = path.join(dir, 'multi.sock');
      const view = forkView([], spawnRofi, FORK_THEME, { persist: true, multiSelect: true, socketPath });
      try {
        const names = ['everything', 'ocean', 'night', 'forest'];
        const { result: several } = await startShown(() => view({ prompt: 'playlist', multi: true, keys: ['q'],
          entries: names.map(label => ({ label, icon: null, checked: label === 'ocean' })) }));
        await sleep(300);
        // night is the third row: the grid's first row holds them all, so Right moves along it
        xdotool(['key', 'Right', 'Right']);
        await sleep(200);
        xdotool(['key', 'shift+Return']);
        await sleep(300);
        const shot = path.join(dir, `multi-${screenshots.length}.png`);
        execFileSync('import', ['-window', 'root', shot], { env, timeout: 5000 });
        screenshots.push(shot);
        xdotool(['key', 'Return']);
        expect(await Promise.race([several, sleep(5000).then(() => 'no answer')])).to.deep.equal({ checked: [1, 2] });
        // The next menu is drawn in a kept rofi, which a pick leaves open
        const next = view({ prompt: 'main', entries: names.map(label => ({ label, icon: null })), keys: ['q'] });
        await waitForRofi();
        await sleep(300);
        xdotool(['key', 'Return']);
        expect(await Promise.race([next, sleep(5000).then(() => 'no answer')])).to.equal(0);
        expect(rofiWindow()).to.be.ok;
      } finally {
        view.close();
      }
      for (let waited = 0; rofiWindow() && waited < 5000; waited += 50) await sleep(50);
      cleanStderr();
    });

    it('takes several rows in the kept rofi (nh.57): one checked from the start, one with Shift+Return, then one again', async function () {
      if (build < 57) return this.skip();
      const socketPath = path.join(dir, 'multi-kept.sock');
      const view = forkView([], spawnRofi, FORK_THEME, { persist: true, relayout: true, multiSelect: true, multiKept: true, socketPath });
      try {
        const names = ['everything', 'ocean', 'night', 'forest'];
        const plain = { prompt: 'main', entries: names.map(label => ({ label, icon: null })), keys: ['q'] };
        const { result: first } = await startShown(() => view(plain));
        await sleep(300);
        xdotool(['key', 'Return']);
        expect(await Promise.race([first, sleep(5000).then(() => 'no answer')])).to.equal(0);
        const id = rofiWindow();
        const several = view({ prompt: 'playlist', multi: true, keys: ['q'], selected: 0,
          entries: names.map(label => ({ label, icon: null, checked: label === 'ocean' })) });
        await sleep(400);
        expect(rofiWindow()).to.equal(id);
        xdotool(['key', 'Right', 'Right']);
        await sleep(200);
        xdotool(['key', 'shift+Return']);
        await sleep(300);
        xdotool(['key', 'Return']);
        expect(await Promise.race([several, sleep(5000).then(() => 'no answer')])).to.deep.equal({ checked: [1, 2] });
        const next = view({ ...plain, selected: 3 });
        await sleep(400);
        xdotool(['key', 'Return']);
        expect(await Promise.race([next, sleep(5000).then(() => 'no answer')])).to.equal(3);
      } finally {
        view.close();
      }
      for (let waited = 0; rofiWindow() && waited < 5000; waited += 50) await sleep(50);
      cleanStderr();
    });

    it('runs the visualizer menus in a kept rofi: into customize and back out with Escape, closed at the end', async () => {
      const runtime = path.join(dir, 'run-kept');
      await fs.ensureDir(runtime);
      const db = new DatabaseManager();
      db.initialize(':memory:');
      const socketPath = path.join(dir, 'menus.sock');
      try {
        const monitors = [{ name: 'DP-1', width: 1920, height: 1080 }];
        const visualizer = { enabled: true, error: null, preset: null, presets: ['subtle', 'ring'], instances: ['main'], live: {} };
        const display = {
          control: {
            targetMonitor: async () => monitors[0],
            selected: async () => ({ monitor: monitors[0], path: null, media: null, rating: null }),
            state: async () => ({ monitors, visualizer })
          }
        };
        const config = makeConfig({ 'paths.runtime': runtime, 'menu.workspace': false, 'visualizer.enabled': true });
        const kept = forkView([], spawnRofi, FORK_THEME, { persist: true, socketPath });
        // Each draw is counted, so a key goes to the menu drawn, pressed again if a busy rofi missed it
        let draws = 0;
        const view = Object.assign(menu => { draws++; return kept(menu); }, { close: kept.close });
        const command = new MenuCommand(config, db, silentLogger, {
          display, rating: {}, view, fork: true, sleeveVersion: async () => null, thumbnail: async () => null, workspace: async () => async () => {},
          control: async () => ({ monitors, visualizer })
        });
        let finished = false;
        // One deadline for every wait, inside the test's 30 s, so the step that is stuck fails by its name
        const deadline = Date.now() + 25000;
        const until = async (step, check) => {
          while (!check()) {
            if (Date.now() >= deadline) throw new Error(`stuck ${step}: ${draws} menus drawn, ${runs.length} rofi started, window ${rofiWindow() || 'none'}, load ${os.loadavg()[0].toFixed(1)}`);
            await sleep(50);
          }
        };
        const opened = command.open({ page: 'visualizer' }).finally(() => { finished = true; });
        await until('before the first menu was drawn', () => draws);
        // The keys and the menus they lead to: customize, back to the visualizer menu, and out of it
        const drawsAfter = [];
        for (const key of ['c', 'Escape', 'Escape']) {
          const before = draws;
          await until(`waiting for rofi's window before ${key}`, rofiWindow);
          await sleep(300);
          while (draws === before && !finished) {
            if (Date.now() >= deadline) await until(`on ${key}, which the menu did not answer`, () => false);
            const shot = path.join(dir, `menus-${screenshots.length}.png`);
            execFileSync('import', ['-window', 'root', shot], { env, timeout: 5000 });
            screenshots.push(shot);
            xdotool(['key', key]);
            for (let waited = 0; draws === before && !finished && waited < 2000; waited += 50) await sleep(50);
          }
          drawsAfter.push(finished ? 'closed' : draws);
        }
        await until('closing the menu', () => finished);
        await opened;
        expect(drawsAfter).to.deep.equal([2, 3, 'closed']);
        await until('waiting for rofi\'s window to go', () => !rofiWindow());
        expect(await fs.pathExists(socketPath)).to.be.false;
        // The visualizer menu, customize, the visualizer menu again: at most one rofi each, fewer where the shapes match
        expect(runs.length).to.be.within(1, 3);
        cleanStderr();
      } finally {
        db.close();
      }
    });

    (relayouts ? it : it.skip)('on nh.42 runs the visualizer menus of every shape in one rofi', async () => {
      const runtime = path.join(dir, 'run-relayout');
      await fs.ensureDir(runtime);
      const db = new DatabaseManager();
      db.initialize(':memory:');
      const socketPath = path.join(dir, 'relayout.sock');
      try {
        const monitors = [{ name: 'DP-1', width: 1920, height: 1080 }];
        const visualizer = { enabled: true, error: null, preset: null, presets: ['subtle', 'ring'], instances: ['main'], live: {} };
        const display = {
          control: {
            targetMonitor: async () => monitors[0],
            selected: async () => ({ monitor: monitors[0], path: null, media: null, rating: null }),
            state: async () => ({ monitors, visualizer })
          }
        };
        const config = makeConfig({ 'paths.runtime': runtime, 'menu.workspace': false, 'visualizer.enabled': true });
        const kept = forkView([], spawnRofi, FORK_THEME, { persist: true, relayout: true, socketPath });
        // Each draw is counted, so a key goes to the menu drawn, pressed again if a busy rofi missed it
        let draws = 0;
        const view = Object.assign(menu => { draws++; return kept(menu); }, { close: kept.close });
        const command = new MenuCommand(config, db, silentLogger, {
          display, rating: {}, view, fork: true, sleeveVersion: async () => null, thumbnail: async () => null, workspace: async () => async () => {},
          control: async () => ({ monitors, visualizer })
        });
        let finished = false;
        const opened = command.open({ page: 'visualizer' }).finally(() => { finished = true; });
        for (let waited = 0; !draws && waited < 20000; waited += 50) await sleep(50);
        // The keys and the menus they lead to: customize, back to the visualizer menu, and out of it
        const drawsAfter = [];
        for (const key of ['c', 'Escape', 'Escape']) {
          const before = draws;
          const deadline = Date.now() + 15000;
          for (let waited = 0; !rofiWindow() && waited < 20000; waited += 50) await sleep(50);
          await sleep(300);
          while (draws === before && !finished && Date.now() < deadline) {
            const shot = path.join(dir, `menus-${screenshots.length}.png`);
            execFileSync('import', ['-window', 'root', shot], { env, timeout: 5000 });
            screenshots.push(shot);
            xdotool(['key', key]);
            for (let waited = 0; draws === before && !finished && waited < 2000; waited += 50) await sleep(50);
          }
          if (draws === before && !finished) throw new Error(`the menu did not answer ${key}`);
          drawsAfter.push(finished ? 'closed' : draws);
        }
        await opened;
        expect(drawsAfter).to.deep.equal([2, 3, 'closed']);
        for (let waited = 0; rofiWindow() && waited < 5000; waited += 50) await sleep(50);
        expect(rofiWindow()).to.equal('');
        expect(await fs.pathExists(socketPath)).to.be.false;
        // The visualizer menu, customize and the visualizer menu again, one window
        expect(runs).to.have.length(1);
        cleanStderr();
      } finally {
        db.close();
      }
    });

    (relayouts ? it : it.skip)('draws a list in a kept rofi as in one of its own, whatever menu it showed before', async () => {
      // rofi reads a long list in parts and can draw between them: here it always does, after each command that is no row
      const connect = file => {
        const socket = net.createConnection(file);
        const write = socket.write.bind(socket);
        socket.write = text => {
          const parts = text.split(/^(?=layout |rows |select )/m);
          parts.forEach((part, index) => setTimeout(() => write(part), index * 150));
          return true;
        };
        return socket;
      };
      const list = { prompt: 'details', id: 'details', title: 'DP-1', columns: 1, rows: 24, list: true, message: 'hint', keys: ['v', 'q'], path: ['menu', 'details'],
        entries: Array.from({ length: 40 }, (_, index) => ({ icon: null, label: `Setting ${index}`, about: 'What it is for', markup: `<tt>  Setting ${index}</tt>` })) };
      const buttons = { prompt: 'menu', id: 'menu', title: 'DP-1', message: 'hint', keys: ['q'], path: ['menu'],
        entries: Array.from({ length: 10 }, (_, index) => ({ icon: '★', label: `button ${index}`, key: String(index) })) };
      const picture = async name => {
        await sleep(700);
        const shot = path.join(dir, `${name}.png`);
        execFileSync('import', ['-window', 'root', shot], { env, timeout: 5000 });
        screenshots.push(shot);
        return execFileSync('identify', ['-format', '%#', shot], { encoding: 'utf8' });
      };
      const shots = [];
      for (const [name, before] of [['alone', []], ['after-buttons', [buttons]]]) {
        const view = forkView([], spawnRofi, FORK_THEME, { persist: true, relayout: true, edgeScroll: true, connect, socketPath: path.join(dir, `${name}.sock`) });
        for (const menu of before) {
          view(menu).catch(() => {});
          await waitForRofi();
          await sleep(500);
        }
        view(list).catch(() => {});
        await waitForRofi();
        shots.push(await picture(name));
        view.close();
        for (let waited = 0; rofiWindow() && waited < 5000; waited += 50) await sleep(50);
      }
      expect(shots[1]).to.equal(shots[0]);
      expect(runs.map(run => run.stderr).join('')).to.equal('');
    });

    it('keeps the window where it is as the highlight moves between buttons with and without pictures', async () => {
      const picture = path.join(dir, 'wide.jpg');
      execFileSync('convert', ['-size', '960x520', 'gradient:#204060-#60a0c0', picture]);
      const view = forkView([], spawnRofi);
      const { result } = await startShown(() => view(menu({ preview: null, columns: 1,
        entries: [{ icon: null, label: 'random' }, { icon: null, label: 'ring', preview: picture }, { icon: null, label: 'wave', preview: NO_SHOT }] })));
      const place = () => xdotool(['getwindowgeometry', '--shell', rofiWindow()]).split('\n').filter(line => /^(Y|HEIGHT)=/.test(line)).join(' ');
      await sleep(500);
      const places = [place()];
      for (const key of ['Down', 'Down', 'Up', 'Up']) {
        xdotool(['key', key]);
        await sleep(400);
        places.push(place());
      }
      await pressUntilClosed(runs.at(-1), 'Escape');
      await result;
      cleanStderr();
      expect(new Set(places).size, places.join(', ')).to.equal(1);
    });

    it('draws every customize menu, the lyrics slot and the presets with their screenshots', async () => {
      const runtime = path.join(dir, 'run-fork');
      const thumbs = path.join(dir, 'thumbs-fork');
      await fs.ensureDir(runtime);
      await fs.ensureDir(thumbs);
      execFileSync('convert', ['-size', '960x540', 'gradient:#204060-#60a0c0', path.join(thumbs, 'visualizer-ring.jpg')]);
      const db = new DatabaseManager();
      db.initialize(':memory:');
      try {
        const monitors = [{ name: 'DP-1', width: 1920, height: 1080 }];
        const visualizer = { enabled: true, error: null, preset: null, presets: ['subtle', 'ring'], instances: ['page', 'main'], live: {} };
        const display = {
          control: {
            targetMonitor: async () => monitors[0],
            selected: async () => ({ monitor: monitors[0], path: null, media: null, rating: null }),
            state: async () => ({ monitors, visualizer })
          }
        };
        const config = makeConfig({ 'paths.runtime': runtime, 'paths.thumbnails': thumbs, 'menu.workspace': false, 'visualizer.enabled': true });
        config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', background: 'cover' } }, { name: 'main' }]);
        const sent = [];
        // Shift+I the details of what plays, v its defaults too, Escape; c customize, y lyrics, p its styles and c their colors; w the words menu, w its style, Right and Return pick the second style, Escape customize, Escape the visualizer menu; p presets, seven Rights to ring and Escape, Escape
        const view = driven(forkView, ['shift+i', 'v', 'Escape', 'c', 'y', 'p', 'c', 'Escape', 'Escape',
          'w', 'w', 'Right Return', 'Escape', 'Escape', 'Escape', 'p', 'Right Right Right Right Right Right Right Escape', 'Escape']);
        const command = new MenuCommand(config, db, silentLogger, {
          display, rating: {}, view, fork: true, sleeveVersion: async () => '0.69.0', lyricStyles: () => lyricStyles(), thumbnail: async () => null, workspace: async () => async () => {},
          control: async (runtimeDir, state, change) => {
            sent.push(change);
            return { monitors, visualizer };
          }
        });
        await command.open({ page: 'visualizer' });
        cleanStderr();
        expect(sent.map(change => change.visualizer_set?.changes ?? change)).to.deep.include({ sleeve: { lyrics_words: 'word' } });
        expect(runs.map(run => run.args[run.args.indexOf('-breadcrumb') + 1])).to.include.members([
          'visualizer/details', 'visualizer/customize/lyrics/styles/colors', 'visualizer/customize/lyrics/words/word style'
        ]);
      } finally {
        db.close();
      }
    });
  });
});
