import { expect } from 'chai';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { Daemon } from '../../src/display/Daemon.js';
import { withX11 } from '../../src/display/x11.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';
import { canRun } from '../helpers/require.js';

// The installed milkglass run by a real daemon over a real wallpaper, on a virtual X server (drawn in software): its
// window goes above the wallpaper, it takes commands and its events reach the daemon, and it ends with the daemon.

function output(file, ...args) {
  try {
    return execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

// The x11 package keeps the atoms of every X server in one table, so the ones numbered here are dropped for the next
const atoms = createRequire(import.meta.url)('x11/lib/stdatoms');
const ownAtoms = new Set(Object.keys(atoms));

// From 0.3 it takes the commands sent here
const available = canRun('milkglass', ['Xvfb', 'xwinwrap', 'mpv', 'ffmpeg', 'xdotool', 'xrandr'],
  { 'milkglass 0.3': /^milkglass (0\.([3-9]|\d\d)|[1-9])/.test(output('milkglass', '--version')) });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// A preset of its own, so nothing in ~/.projectM is needed
const PRESET = '[preset00]\nfDecay=0.98\nnWaveMode=0\nwave_r=1\nwave_g=0.5\nwave_b=0.2\n';

(available ? describe : describe.skip)('milkglass under a real daemon on a virtual X server', function () {
  this.timeout(120000);
  let xvfb, dir, db, daemon, config;
  const saved = {};

  async function waitFor(check, what) {
    const deadline = Date.now() + 40000;
    let last;
    while (Date.now() < deadline) {
      last = await Promise.resolve().then(check).catch(error => error.message);
      if (last === true) return;
      await sleep(100);
    }
    throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(last)}`);
  }

  before(async () => {
    const display = await new Promise((resolve, reject) => {
      xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '640x360x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
      let text = '';
      xvfb.stdio[3].on('data', chunk => {
        text += chunk;
        if (text.includes('\n')) resolve(`:${text.trim()}`);
      });
      xvfb.on('error', reject);
    });
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-mlk-'));
    // Its ratings apart from the user's
    for (const [name, value] of [['DISPLAY', display], ['XDG_STATE_HOME', path.join(dir, 'state')]]) {
      saved[name] = process.env[name];
      process.env[name] = value;
    }
    const image = path.join(dir, 'wall.png');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360', '-frames:v', '1', image]);
    for (const name of ['one', 'two']) await fs.outputFile(path.join(dir, 'presets', name, `${name}.milk`), PRESET);
    db = new DatabaseManager();
    db.initialize(':memory:');
    db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: image, width: 640, height: 360 });
    db.setSetting('mode', 'image');
    config = makeConfig({
      'paths.runtime': path.join(dir, 'run'), 'paths.thumbnails': path.join(dir, 'thumbs'), 'display.mpv_args': ['--vo=x11'],
      visualizer: {
        enabled: true, source: 'none',
        instances: [{ name: 'main', engine: 'projectm', placement: { anchor: 'fill' }, projectm: { fps: 5, preset_path: path.join(dir, 'presets'), next_on_song: false } }]
      }
    });
    daemon = new Daemon({
      config, database: db, logger: silentLogger, importer: { importDirs: async () => ({ imported: [] }) }, purge: async () => {}, thumbnail: async () => null,
      healthInterval: 0, monitorInterval: 0, purgeInterval: 0, watch: null, watchOutputs: null
    });
    await daemon.start();
  });

  after(async () => {
    await daemon?.stop();
    db?.close();
    xvfb?.kill('SIGTERM');
    for (const name of Object.keys(atoms)) if (!ownAtoms.has(name)) delete atoms[name];
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await fs.remove(dir);
  });

  const entry = () => [...daemon.visualizers.entries.values()][0];
  const shown = () => daemon.visualizers.describe([...daemon.monitors.keys()][0])[0].projectm;

  it('goes above the wallpaper and says what it shows', async () => {
    await waitFor(() => Boolean(entry()?.window && shown().preset), 'milkglass showing a preset');
    const client = daemon.screens.get([...daemon.monitors.keys()][0]).client;
    await waitFor(async () => withX11(async x => {
      const children = await new Promise((resolve, reject) => x.client.QueryTree(x.root, (error, tree) => (error ? reject(error) : resolve(tree.children))));
      const wallpaper = await x.topLevel(await client.getProperty('window-id'));
      const order = [wallpaper, entry().window].map(id => children.indexOf(id));
      return order[0] >= 0 && order[1] > order[0] ? true : order;
    }), 'it above the wallpaper');
    expect(shown()).to.include({ locked: false, rating: null, undo: false, looks: true });
  });

  it('takes commands: another preset, a rating and its undo, staying, and a move', async () => {
    const tell = request => expect(daemon.visualizers.projectm({ instance: 'main', ...request }), JSON.stringify(request)).to.equal(true);
    const [one, two] = ['one', 'two'].map(name => path.join(dir, 'presets', name, `${name}.milk`));
    tell({ command: 'preset', file: one });
    await waitFor(() => shown().file === one, 'the preset asked for');
    tell({ command: 'rate', rating: 3, file: one });
    await waitFor(() => shown().rating === 3 && shown().undo, 'the rating');
    tell({ command: 'undo' });
    await waitFor(() => shown().rating === null && !shown().undo, 'the rating taken back');
    tell({ command: 'lock' });
    await waitFor(() => shown().locked, 'it staying');
    tell({ command: 'preset', file: two });
    await waitFor(() => shown().file === two, 'the second preset');
    const { pid } = entry().child;
    await daemon.visualizers.setLive({ instance: 'main', changes: { rect: { x: '50%', y: '50%', width: '50%', height: '50%' }, projectm: { transparency: 0.5, tint: 0.4 } } });
    await waitFor(() => /X=320\nY=180\nWIDTH=320\nHEIGHT=180/.test(output('xdotool', 'getwindowgeometry', '--shell', String(entry().window))), 'it at its new place');
    expect(entry().child.pid).to.equal(pid);
    expect(entry().statusErrors).to.deep.equal([]);
  });

  it('ends with the daemon', async () => {
    const { pid } = entry().child;
    await daemon.stop();
    daemon = null;
    await waitFor(() => !fs.existsSync(`/proc/${pid}`), 'milkglass gone');
  });
});
