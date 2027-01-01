import { expect } from 'chai';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { Daemon } from '../../src/display/Daemon.js';
import { TARGET_SETTING } from '../../src/display/daemon/KeyTargets.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';
import { canRun } from '../helpers/require.js';

// The workspace keys on the wallpaper under a real daemon and mpv: what they do goes through the services the commands use, which talk
// to the daemon they run in, so a wait for its queue would hang here and in no test with fakes.
const available = canRun('placement', ['Xvfb', 'xwinwrap', 'mpv', 'ffmpeg', 'xrandr']);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const press = key => ({ key, shifted: /[A-Z]/.test(key), plain: key.toLowerCase(), x: 10, y: 10 });

(available ? describe : describe.skip)('the workspace keys on the wallpaper of a real daemon', function () {
  this.timeout(60000);
  let server, savedDisplay, dir, db, daemon;

  before(async () => {
    server = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x720x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
    const number = await new Promise((resolve, reject) => {
      server.stdio[3].once('data', data => resolve(String(data).trim()));
      server.once('exit', code => reject(new Error(`Xvfb exited with ${code}`)));
    });
    savedDisplay = process.env.DISPLAY;
    process.env.DISPLAY = `:${number}`;
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-key-'));
    const folders = { media: path.join(dir, 'media'), trash: path.join(dir, 'trash'), inbox: path.join(dir, 'inbox') };
    for (const folder of Object.values(folders)) await fs.ensureDir(folder);
    db = new DatabaseManager();
    db.initialize(':memory:');
    for (const id of [1, 2, 3]) {
      const image = path.join(folders.media, `local-${id}.png`);
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=size=1280x720:color=0x${id}0${id}0${id}0`, '-frames:v', '1', image]);
      db.addMedia({ kind: 'image', source: 'local', source_id: id, path: image, width: 1280, height: 720 });
    }
    db.setSetting('mode', 'image');
    const config = makeConfig({
      'paths.runtime': path.join(dir, 'run'), 'paths.thumbnails': path.join(dir, 'thumbs'), 'paths.media': folders.media, 'paths.trash': folders.trash,
      'paths.inbox': folders.inbox, 'display.mpv_args': ['--vo=x11'], 'display.notify': 'off', 'visualizer.enabled': false
    });
    daemon = new Daemon({
      config, database: db, logger: silentLogger,
      importer: { importDirs: async () => ({ imported: [] }) }, purge: async () => {}, thumbnail: async () => null,
      healthInterval: 0, monitorInterval: 0, purgeInterval: 0, watch: null, watchOutputs: null, keysOptions: { run: async () => '[]' }
    });
    await daemon.start();
  });

  after(async () => {
    await daemon?.stop();
    db?.close();
    server?.kill('SIGTERM');
    if (savedDisplay === undefined) delete process.env.DISPLAY;
    else process.env.DISPLAY = savedDisplay;
    await fs.remove(dir);
  });

  const shown = () => [...daemon.screens.values()][0]?.media?.id ?? null;
  const until = async (check, what) => {
    for (const end = Date.now() + 10_000; Date.now() < end; await sleep(50)) if (check()) return;
    throw new Error(`Timed out waiting for ${what}`);
  };

  it('goes on and back, rates it, and moves one rated 0 to the trash', async () => {
    await until(shown, 'the wallpaper');
    const first = shown();
    await daemon.keys.pressed(press('J'));
    expect(db.getSetting(TARGET_SETTING, null)).to.equal('wallpaper');
    await daemon.keys.pressed(press('L'));
    await until(() => shown() !== first, 'the next one');
    await daemon.keys.pressed(press('H'));
    await until(() => shown() === first, 'the one before');
    await daemon.keys.pressed(press('3'));
    expect(db.getLatestRating(first).rating).to.equal(3);
    await daemon.keys.pressed(press('0'));
    await until(() => shown() !== first, 'another one');
    expect(db.getMedia(first)).to.include({ status: 'skipped', path: path.join(dir, 'trash', `local-${first}.png`) });
  });
});
