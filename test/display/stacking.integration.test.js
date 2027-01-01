import { expect } from 'chai';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { Daemon, controlPath, readState } from '../../src/display/Daemon.js';
import { withX11 } from '../../src/display/x11.js';
import { configureX11Watch } from '../../src/display/X11Watcher.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';
import { canRun } from '../helpers/require.js';

// The daemon's stacking on a virtual X server: a real daemon runs xwinwrap and mpv, and the visualizer is a
// stand-in window (test/fixtures/standin-visualizer.mjs) that lowers itself after it maps, as GLava does.
// GLava itself does not open a window under Xvfb, so its own stacking behavior is not covered here; this
// covers backdrop's placement, which must leave each visualizer directly above its monitor's wallpaper after
// a start, after mpv dies and is restarted, and after the wallpaper is switched off and on.

const STANDIN = fileURLToPath(new URL('../fixtures/standin-visualizer.mjs', import.meta.url));
const OVERLAY = fileURLToPath(new URL('../fixtures/standin-overlay.mjs', import.meta.url));

const available = canRun('stacking', ['Xvfb', 'xwinwrap', 'mpv', 'ffmpeg', 'xdotool', 'xrandr']);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const STACK_BELOW = 1;

function startXvfb() {
  return new Promise((resolve, reject) => {
    const child = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x720x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
    let output = '';
    child.stdio[3].on('data', chunk => {
      output += chunk;
      if (output.includes('\n')) resolve({ display: `:${output.trim()}`, stop: () => child.kill('SIGTERM') });
    });
    child.on('error', reject);
    child.on('exit', code => reject(new Error(`Xvfb exited with ${code}`)));
  });
}

// The adapter the daemon's VisualizerManager runs instead of GLava
const standIn = (settings, instance) => ({
  prepare: async () => {},
  title: monitor => `backdrop-visualizer-${monitor.name}-${instance.name}`,
  command: (monitor, geometry) => ({
    file: process.execPath,
    args: [STANDIN, `backdrop-visualizer-${monitor.name}-${instance.name}`, geometry.x, geometry.y, geometry.width, geometry.height],
    env: process.env
  })
});

// The daemon's warnings and errors, which a timeout reports: a restart that ran past its wait once could not say which
// path it took (mpv's exit, the first-frame check, a failed start), since the daemon logged nothing (2026-11-27)
const logged = [];
const recordingLogger = {
  ...silentLogger,
  warn: (message, meta) => logged.push({ level: 'warn', message, meta, at: Date.now() }),
  error: (message, meta) => logged.push({ level: 'error', message, meta, at: Date.now() })
};

async function waitFor(check, timeout = 10000, what = 'condition') {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await check().catch(error => ({ error: error.message }));
    if (last === true) return;
    await sleep(100);
  }
  const said = logged.slice(-10).map(({ level, message, meta, at }) => `${new Date(at).toISOString().slice(11, 23)} ${level} ${message} ${JSON.stringify(meta ?? {})}`);
  throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(last)}${said.length ? `\nthe daemon logged:\n${said.join('\n')}` : '; the daemon logged no warnings'}`);
}

(available ? describe : describe.skip)('visualizer stacking on a virtual X server', function () {
  // Waits return once their condition holds; the limits allow for a machine busy elsewhere (RIFE, encodes), where
  // starting a stand-in window's node process alone took over 5 s (2026-11-08)
  this.timeout(120000);
  let xvfb, savedDisplay, dir, db, daemon;
  const others = [];

  // Another window at the bottom of the stack, like a desktop-icons or conky window. A restarted wallpaper
  // (xwinwrap -b) goes below it, so only the daemon's restack can leave the visualizer directly above the
  // wallpaper again; without it, these scenarios would pass by accident.
  // Every stand-in lowers itself when any window maps, at once and 200 ms later, so when this one maps the visualizer
  // and earlier ones lower themselves too; under load one of their late lowerings could land after this window's
  // last, and nothing mapped again to undo it, so waiting alone timed out. The check lowers it again until it stays.
  async function lowWindow() {
    const title = `other-${others.length}`;
    const child = spawn(process.execPath, [STANDIN, title, 0, 0, 50, 50], { stdio: 'ignore' });
    others.push(child);
    let held = 0;
    await waitFor(async () => {
      const { children } = await layout();
      const id = Number(execFileSync('xdotool', ['search', '--name', `^${title}$`], { encoding: 'utf8' }).trim().split('\n')[0]);
      if (children[0] === id) return ++held >= 3;
      held = 0;
      await withX11(async x => x.client.ConfigureWindow(id, { stackMode: STACK_BELOW }));
      return false;
    }, 20000, 'the other window at the bottom');
  }

  const control = async change => {
    await fs.writeJson(controlPath(daemon.runtimeDir), { pid: process.pid, ...change });
    await daemon.applyControl();
  };

  before(async () => {
    xvfb = await startXvfb();
    savedDisplay = process.env.DISPLAY;
    // The daemon's children, xrandr, xdotool and the x11 connection all follow $DISPLAY
    process.env.DISPLAY = xvfb.display;
    // The daemon watches this X server for window changes, as on the desktop (test/helpers/setup.js turns it off)
    configureX11Watch();
    // Short: mpv's socket path must fit in 107 bytes
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-stk-'));
    const image = path.join(dir, 'wall.png');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720', '-frames:v', '1', image]);
    db = new DatabaseManager();
    db.initialize(':memory:');
    db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: image, width: 1280, height: 720 });
    db.setSetting('mode', 'image');
    const config = makeConfig({
      'paths.runtime': path.join(dir, 'run'), 'paths.thumbnails': path.join(dir, 'thumbs'),
      'display.mpv_args': ['--vo=x11'], 'visualizer.enabled': true
    });
    daemon = new Daemon({
      config, database: db, logger: recordingLogger, createVisualizer: standIn,
      importer: { importDirs: async () => ({ imported: [] }) }, purge: async () => {}, thumbnail: async () => null,
      // No health checks: mpv's restarts here come from killing it, and a check every 0.5 s with its 5 s wait killed a
      // healthy mpv during a slow load on a busy machine, whose new wallpaper then went below the other window
      healthInterval: 0, monitorInterval: 0, purgeInterval: 0, watch: null, watchOutputs: null
    });
    await daemon.start();
  });

  after(async () => {
    for (const child of others) child.kill('SIGTERM');
    await daemon?.stop();
    db?.close();
    xvfb?.stop();
    configureX11Watch({ connect: null });
    if (savedDisplay === undefined) delete process.env.DISPLAY;
    else process.env.DISPLAY = savedDisplay;
    await fs.remove(dir);
  });

  const monitorName = () => [...daemon.monitors.keys()][0];

  // The root's children bottom to top, the wallpaper's top-level window and the visualizer's window
  async function layout() {
    const name = monitorName();
    const client = daemon.screens.get(name)?.client;
    return withX11(async x => {
      const children = await new Promise((resolve, reject) => x.client.QueryTree(x.root, (error, tree) => (error ? reject(error) : resolve(tree.children))));
      const wallpaperId = client ? await client.getProperty('window-id').catch(() => null) : null;
      const wallpaper = wallpaperId ? await x.topLevel(wallpaperId) : null;
      let visualizer = null;
      try {
        visualizer = Number(execFileSync('xdotool', ['search', '--name', `^backdrop-visualizer-${name}-main$`], { encoding: 'utf8' }).trim().split('\n')[0]);
      } catch {
        // not mapped yet
      }
      return { children, wallpaper, visualizer };
    });
  }

  const directlyAbove = async () => {
    const { children, wallpaper, visualizer } = await layout();
    if (!wallpaper || !visualizer) return { wallpaper, visualizer };
    const at = children.indexOf(visualizer);
    return at === children.indexOf(wallpaper) + 1 ? true : { order: children, wallpaper, visualizer };
  };

  // The stand-in lowers itself twice after it maps, and the daemon places again on the watcher's events for each,
  // so the order has to hold for a while, not just once
  async function expectStaysAbove(what) {
    await waitFor(directlyAbove, 20000, `the visualizer directly above the wallpaper ${what}`);
    await sleep(1200);
    expect(await directlyAbove(), `still directly above ${what}`).to.equal(true);
  }

  it('places the visualizer directly above the wallpaper after a start', async () => {
    await expectStaysAbove('after the start');
  });

  it('keeps it above the wallpaper the daemon starts after mpv dies', async () => {
    await lowWindow();
    const screen = daemon.screens.get(monitorName());
    const before = await screen.client.getProperty('pid');
    process.kill(before, 'SIGKILL');
    await waitFor(async () => {
      const current = daemon.screens.get(monitorName());
      const id = current?.client ? await current.client.getProperty('window-id').catch(() => null) : null;
      // By mpv's pid: X can give the new window the old one's id
      return Boolean(id) && await current.client.getProperty('pid') !== before;
    }, 30000, 'a new wallpaper window');
    await expectStaysAbove('after mpv was restarted');
  });

  it('keeps the visualizer through stop --wallpaper and puts it back above on start --wallpaper', async () => {
    await control({ wallpaper: false });
    try {
      const off = await layout();
      expect(off.wallpaper).to.equal(null);
      expect(off.visualizer).to.be.a('number');
      await lowWindow();
    } finally {
      // Back on even when a step above failed, so the next test does not start without a wallpaper
      await control({ wallpaper: true });
    }
    await expectStaysAbove('after start --wallpaper');
  });
  it('puts the info label above the visualizer and below the other windows, and takes it away', async () => {
    if (!daemon.wallpaper) await control({ wallpaper: true });
    const windows = title => {
      try {
        return execFileSync('xdotool', ['search', '--name', title], { encoding: 'utf8' }).trim().split('\n').map(Number);
      } catch {
        return [];
      }
    };
    const labels = () => windows('^backdrop info label$');
    // Its instance has the preset's name
    await control({ preset: 'bars' });
    daemon.config.set('display.info_label', 'always');
    await daemon.infoLabel.update();
    await waitFor(async () => {
      const { children } = await layout();
      const [visualizer] = windows('^backdrop-visualizer-.*-bars$');
      const ids = labels();
      return ids.length === 1 && Boolean(visualizer) && children.indexOf(ids[0]) === children.indexOf(visualizer) + 1 ? true : { ids, children, visualizer };
    }, 30000, 'the label directly above the visualizer');
    daemon.config.set('display.info_label', 'off');
    await daemon.infoLabel.update();
    expect(labels()).to.deep.equal([]);
    await control({ preset: null });
  });

  it('stacks marked overlays below and above the visualizer as they map, and follows a change of mark, unasked', async () => {
    if (!daemon.wallpaper) await control({ wallpaper: true });
    await waitFor(async () => Boolean((await layout()).wallpaper), 30000, 'the wallpaper window');
    const overlay = (title, position) => {
      const child = spawn(process.execPath, [OVERLAY, title, position, 100, 100, 600, 300], { stdio: ['pipe', 'pipe', 'ignore'] });
      others.push(child);
      return child;
    };
    const windowId = title => {
      try {
        return Number(execFileSync('xdotool', ['search', '--name', `^${title}$`], { encoding: 'utf8' }).trim().split('\n')[0]);
      } catch {
        return null;
      }
    };
    // Each id directly above the one before it, from the wallpaper up
    const inOrder = async titles => {
      const { children, wallpaper, visualizer } = await layout();
      const ids = [wallpaper, ...titles.map(title => (title === 'visualizer' ? visualizer : windowId(title)))];
      if (ids.some(id => !id)) return { ids };
      const at = ids.map(id => children.indexOf(id));
      return at.every((index, step) => step === 0 || index === at[step - 1] + 1) ? true : { at };
    };

    overlay('overlay-low', 'below');
    const high = overlay('overlay-high', 'above');
    await waitFor(async () => Boolean(windowId('overlay-low') && windowId('overlay-high')), 20000, 'the overlay windows');
    // No restack request (`backdrop restack`): the daemon's X watcher sees them map
    await waitFor(() => inOrder(['overlay-low', 'visualizer', 'overlay-high']), 30000, 'overlays below and above the visualizer');
    await waitFor(async () => {
      const [monitor] = (await readState(daemon.runtimeDir)).monitors;
      return monitor.overlays.length === 2 && monitor.overlays.every(item => item.colors?.background) ? true : monitor.overlays;
    }, 10000, 'the overlays in the state with their colors');
    const [monitor] = (await readState(daemon.runtimeDir)).monitors;
    expect(monitor.overlays.map(item => [item.name, item.position, item.geometry])).to.deep.equal([
      ['overlay-low', 'below', '600x300+100+100'], ['overlay-high', 'above', '600x300+100+100']
    ]);

    const marked = new Promise(resolve => high.stdout.once('data', resolve));
    high.stdin.write('below\n');
    await marked;
    await waitFor(() => inOrder(['overlay-low', 'overlay-high', 'visualizer']), 30000, 'both overlays below the visualizer');
  });
});
