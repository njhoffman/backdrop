import { expect } from 'chai';
import sinon from 'sinon';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs-extra';
import http from 'http';
import path from 'path';
import os from 'os';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { MpvClient } from '../../src/display/MpvClient.js';
import { DisplayControl } from '../../src/display/DisplayControl.js';
import { RatingCommand } from '../../src/commands/RatingCommand.js';
import { Daemon, MOTION_SCRIPT } from '../../src/display/Daemon.js';
import { loadPlaylist, syncPlaylist, lastMediaKey, removeFailedEntry, replaceEntry, queueMatching, reshuffleOnWrap } from '../../src/display/Playlist.js';
import { makeConfig, silentLogger, writeDaemonState } from '../helpers/fakes.js';
import { startMpv } from '../helpers/mpv.js';
import { bounceUrl } from '../../src/display/bounce.js';

function hasCommand(name) {
  try {
    execFileSync('which', [name], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function makeVideo(file, size) {
  execFileSync('ffmpeg', [
    '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=10:duration=3`,
    '-pix_fmt', 'yuv420p', file
  ]);
}

// Generous: a busy machine can take seconds to start mpv or load a file; a passing run returns as soon as the check holds
async function waitFor(check, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check().catch(() => null);
    if (value) {
      return value;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for mpv');
}

// Runs a headless mpv (no window, no audio) to check the IPC commands backdrop sends
describe('mpv integration', function () {
  this.timeout(30000);

  let tempDir;
  let mpv;
  let client;
  let db;

  before(function () {
    if (!hasCommand('mpv') || !hasCommand('ffmpeg')) {
      this.skip();
    }
  });

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-int-'));
    const socketPath = path.join(tempDir, 'mpv.sock');
    mpv = startMpv(socketPath, ['--loop-playlist=inf']);
    client = await MpvClient.connect(socketPath, { attempts: 50, delay: 100 });

    db = new DatabaseManager();
    db.initialize(':memory:');
  });

  afterEach(async () => {
    sinon.restore();
    await client.command('quit').catch(() => {});
    client.close();
    mpv.kill();
    db.close();
    await fs.remove(tempDir);
  });

  it('loads the eligible playlist, resumes the last item and applies mode properties', async () => {
    const files = ['a.mp4', 'b.mp4', 'small.mp4'].map(name => path.join(tempDir, name));
    makeVideo(files[0], '640x360');
    makeVideo(files[1], '640x360');
    makeVideo(files[2], '160x90');
    const ids = files.map((file, i) => db.addMedia({
      kind: 'video', source: 'local', source_id: i, path: file,
      width: i === 2 ? 160 : 640, height: i === 2 ? 90 : 360
    }));
    const monitor = { name: 'TEST-1', width: 640, height: 360, x: 0, y: 0 };
    db.setSetting(lastMediaKey('video', monitor.name), ids[1]);

    const count = await loadPlaylist(client, {
      database: db, config: makeConfig().get(), mode: 'video', monitor, runtimeDir: tempDir
    });

    expect(count).to.equal(2);
    expect(await waitFor(() => client.getProperty('path'))).to.equal(files[1]);
    expect(await client.getProperty('playlist-count')).to.equal(2);
    expect(await client.getProperty('loop-file')).to.equal('inf');

    await client.setProperty('speed', 0.6);
    expect(await client.getProperty('speed')).to.be.closeTo(0.6, 0.001);

    await client.command('playlist-next', 'force');
    expect(await waitFor(async () => {
      const current = await client.getProperty('path');
      return current === files[0] ? current : null;
    })).to.equal(files[0]);
  });

  it('keeps the playing item through an eligibility change, and moves on when it drops out', async () => {
    const files = ['a.mp4', 'b.mp4', 'c.mp4'].map(name => path.join(tempDir, name));
    files.forEach(file => makeVideo(file, '640x360'));
    const ids = files.map((file, i) => db.addMedia({ kind: 'video', source: 'local', source_id: i, path: file, width: 640, height: 360 }));
    const monitor = { name: 'TEST-1', width: 640, height: 360, x: 0, y: 0 };
    const sync = () => syncPlaylist(client, { database: db, config: makeConfig().get(), mode: 'video', monitor });
    db.updateMedia(ids[2], { width: 320, height: 180 });
    await loadPlaylist(client, { database: db, config: makeConfig().get(), mode: 'video', monitor, runtimeDir: tempDir, lastMediaId: ids[0] });
    await waitFor(async () => (await client.getProperty('path')) === files[0]);
    const playing = await client.getProperty('playlist');

    // c becomes eligible: appended, a keeps playing as the same entry
    db.updateMedia(ids[2], { width: 640, height: 360 });
    expect(await sync()).to.deep.equal({ removed: 0, added: 1, count: 3 });
    const grown = await client.getProperty('playlist');
    expect(grown.map(entry => entry.filename)).to.deep.equal([files[0], files[1], files[2]]);
    expect(grown.find(entry => entry.current).id).to.equal(playing.find(entry => entry.current).id);

    // a drops out while it plays: mpv moves on to the entry after it
    db.updateMedia(ids[0], { width: 320, height: 180 });
    expect(await sync()).to.deep.equal({ removed: 1, added: 0, count: 2 });
    expect(await waitFor(async () => (await client.getProperty('path')) === files[1] && files[1])).to.equal(files[1]);
    expect((await client.getProperty('playlist')).map(entry => entry.filename)).to.deep.equal([files[1], files[2]]);
  });

  it('removes playing and repeated entries, advances, and idles when the playlist is empty', async () => {
    const first = path.join(tempDir, 'a.mp4');
    const second = path.join(tempDir, 'b.mp4');
    makeVideo(first, '320x180');
    makeVideo(second, '320x180');
    await client.setProperty('loop-file', 'inf');
    await client.command('loadfile', first, 'replace');
    await client.command('loadfile', second, 'append');
    await client.command('loadfile', first, 'append');
    await waitFor(() => client.getProperty('path'));

    const control = new DisplayControl({ config: makeConfig(), database: db });
    // Reuse the test's live connection; production closes each temporary connection.
    control.state = async () => ({ monitors: [{ name: 'TEST-1', socket: 'test.sock' }] });
    control.withClient = async (monitor, fn) => fn(client);
    await control.removeMedia({ path: first });

    expect(await client.getProperty('playlist-count')).to.equal(1);
    await waitFor(async () => (await client.getProperty('path')) === second);
    await control.removeMedia({ path: second });
    expect(await client.getProperty('playlist-count')).to.equal(0);
    await waitFor(() => client.getProperty('idle-active'));
  });

  it('drops missing files reported by end-file errors and keeps playing the rest', async () => {
    const file = path.join(tempDir, 'a.mp4');
    makeVideo(file, '320x180');
    const missing = [path.join(tempDir, 'gone-1.mp4'), path.join(tempDir, 'gone-2.mp4')];
    await client.setProperty('image-display-duration', 0.2);
    const removed = [];
    let pending = Promise.resolve();
    client.on('end-file', event => {
      if (event.reason === 'error') {
        pending = pending.then(async () => removed.push(await removeFailedEntry(client, event.playlist_entry_id)));
      }
    });

    // Queued before anything plays: with replace, a fast failure of the first could empty the playlist before the
    // appends arrived, leaving mpv idle (append does not start it), so the rest never played (seen on CI, 2.94.0)
    await client.command('loadfile', missing[0], 'append');
    await client.command('loadfile', file, 'append');
    await client.command('loadfile', missing[1], 'append');
    await client.command('playlist-play-index', 0);

    await waitFor(async () => (await client.getProperty('playlist-count')) === 1);
    await pending;
    expect(removed.map(entry => entry.filename)).to.have.members(missing);
    expect((await client.getProperty('playlist'))[0].filename).to.equal(file);
    expect(await waitFor(() => client.getProperty('path'))).to.equal(file);
  });

  it('plays the original in place of the only entry when its reversed copy is gone', async () => {
    const file = path.join(tempDir, 'a.mp4');
    makeVideo(file, '320x180');
    let replaced = null;
    client.on('end-file', event => {
      if (event.reason === 'error') replaced ??= replaceEntry(client, event.playlist_entry_id, { kind: 'video', path: file }, null);
    });
    await client.command('loadfile', bounceUrl(file, path.join(tempDir, 'gone.mp4')), 'replace');
    expect(await waitFor(async () => replaced && await replaced)).to.equal(true);
    expect((await client.getProperty('playlist')).map(entry => entry.filename)).to.deep.equal([file]);
    await waitFor(async () => (await client.getProperty('path')) === file && (await client.getProperty('time-pos')) >= 0);
  });

  it('names a stream before its server answers, and says file-loaded only once it opened', async () => {
    const file = path.join(tempDir, 'a.mp4');
    makeVideo(file, '320x180');
    let answer;
    const server = http.createServer((request, response) => {
      answer = () => { response.writeHead(200, { 'Content-Type': 'video/mp4' }); fs.createReadStream(file).pipe(response); };
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const url = `http://127.0.0.1:${server.address().port}/live.mp4`;
      let opened = false;
      client.on('file-loaded', () => { opened = true; });
      await client.command('loadfile', url, 'replace');
      await waitFor(async () => answer && (await client.getProperty('path')) === url);
      expect(opened).to.equal(false);
      answer();
      await waitFor(async () => opened);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it('marks the switched-to entry current as soon as next or a removal returns, and moves random picks next', async () => {
    const files = ['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4'].map(name => path.join(tempDir, name));
    makeVideo(files[0], '320x180');
    for (const file of files.slice(1)) await fs.copy(files[0], file);
    await client.setProperty('loop-file', 'inf');
    await client.command('loadfile', files[0], 'replace');
    for (const file of files.slice(1)) await client.command('loadfile', file, 'append');
    await waitFor(async () => (await client.getProperty('path')) === files[0]);
    // removeMedia walks the monitors in the daemon's state
    const runtime = path.join(tempDir, 'run');
    await fs.outputJson(path.join(runtime, 'state.json'), { pid: process.pid, monitors: [{ name: 'TEST-1', socket: 'test.sock' }] });
    const control = new DisplayControl({ config: makeConfig({ 'paths.runtime': runtime }), database: db });
    control.targetMonitor = async () => ({ name: 'TEST-1' });
    control.withClient = async (monitor, fn) => fn(client);

    expect((await control.next('TEST-1')).path).to.equal(files[1]);
    await waitFor(async () => (await client.getProperty('path')) === files[1]);
    await control.removeMedia({ path: files[1] });
    expect((await client.getProperty('playlist')).find(entry => entry.current).filename).to.equal(files[2]);
    await waitFor(async () => (await client.getProperty('path')) === files[2]);

    // From the last entry a random pick (none is ahead) moves to the end of the playlist, right after the current one
    await client.command('playlist-next', 'force');
    await waitFor(async () => (await client.getProperty('path')) === files[3]);
    const picked = await queueMatching(client, new Set(files), { random: true, rng: () => 0 });
    expect(picked.filename).to.equal(files[0]);
    expect((await client.getProperty('playlist')).map(entry => entry.filename)).to.deep.equal([files[2], files[3], files[0]]);
    expect((await control.next('TEST-1')).path).to.equal(files[0]);

    // The next advance wraps from the last entry, so the daemon reshuffles with the playing entry first
    await waitFor(async () => (await client.getProperty('path')) === files[0]);
    const entryId = name => client.getProperty('playlist').then(playlist => playlist.find(entry => entry.filename === name).id);
    const last = await reshuffleOnWrap(client, await entryId(files[3]));
    expect(last).to.equal(await entryId(files[0]));
    expect((await client.getProperty('playlist')).map(entry => entry.filename)).to.deep.equal([files[2], files[3], files[0]]);
    expect((await control.next('TEST-1')).path).to.equal(files[2]);
    await waitFor(async () => (await client.getProperty('path')) === files[2]);
    expect(await reshuffleOnWrap(client, last)).to.equal(await entryId(files[2]));
    expect(await client.getProperty('playlist-pos')).to.equal(0);
    expect(await client.getProperty('path')).to.equal(files[2]);
    expect((await client.getProperty('playlist')).map(entry => entry.filename)).to.have.members([files[0], files[2], files[3]]);
  });

  it('accepts the contrast values dim sets', async () => {
    await client.setProperty('contrast', -40);
    expect(await client.getProperty('contrast')).to.equal(-40);
    await client.setProperty('contrast', 0);
    expect(await client.getProperty('contrast')).to.equal(0);
  });

  it('takes the brightness the wallpaper fade steps through, apart from the dim\'s contrast', async () => {
    await client.setProperty('contrast', -20);
    await client.setProperty('brightness', -100);
    expect(await client.getProperty('brightness')).to.equal(-100);
    expect(await client.getProperty('contrast')).to.equal(-20);
  });

  it('pans and zooms an image slowly with the motion script, leaves a video alone, and stops on none', async () => {
    const image = path.join(tempDir, 'still.png');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180', '-frames:v', '1', image]);
    const video = path.join(tempDir, 'moving.mp4');
    makeVideo(video, '320x180');
    const socketPath = path.join(tempDir, 'motion.sock');
    const motionMpv = startMpv(socketPath, ['--image-display-duration=2', `--script=${MOTION_SCRIPT}`,
      '--script-opts=backdrop-motion-mode=zoom-in,backdrop-motion-zoom=0.2']);
    const motion = await MpvClient.connect(socketPath, { attempts: 50, delay: 100 });
    try {
      await motion.command('loadfile', image);
      // Toward log2(1.2) over the two seconds, the pan within the room the zoom leaves
      const zoom = await waitFor(async () => {
        const value = await motion.getProperty('video-zoom');
        return value > 0.1 ? value : null;
      });
      expect(zoom).to.be.below(Math.log2(1.2) + 1e-6);
      const room = (1 - 1 / 2 ** zoom) / 2;
      expect(Math.abs(await motion.getProperty('video-pan-x'))).to.be.at.most(room + 1e-6);

      await motion.command('script-message', 'backdrop-motion', 'none', '0.2');
      await waitFor(async () => (await motion.getProperty('video-zoom')) === 0);

      await motion.command('script-message', 'backdrop-motion', 'drift', '0.2');
      await motion.command('loadfile', video);
      await waitFor(async () => (await motion.getProperty('path')) === video);
      await new Promise(resolve => setTimeout(resolve, 300));
      expect(await motion.getProperty('video-zoom')).to.equal(0);
    } finally {
      await motion.command('quit').catch(() => {});
      motion.close();
      motionMpv.kill();
    }
  });

  it('reports path changes through observed property events', async () => {
    const file = path.join(tempDir, 'a.mp4');
    makeVideo(file, '320x180');
    const paths = [];
    client.on('property-change', event => event.name === 'path' && event.data && paths.push(event.data));
    await client.observeProperty(1, 'path');

    await client.command('loadfile', file, 'replace');

    await waitFor(async () => paths.length > 0 || null);
    expect(paths[0]).to.equal(file);
  });

  it('keeps, re-rates, skips and undoes through real monitor sockets without duplicate entries', async () => {
    const inbox = path.join(tempDir, 'inbox');
    const mediaDir = path.join(tempDir, 'media');
    await fs.ensureDir(inbox); await fs.ensureDir(mediaDir);
    const first = path.join(inbox, 'ocean.waves.mp4');
    const other = path.join(mediaDir, 'other.mp4');
    makeVideo(first, '640x360'); makeVideo(other, '640x360');
    const id = db.addMedia({ kind: 'video', source: 'pexels', source_id: 'video:1', path: first, width: 640, height: 360 });
    db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: other, width: 640, height: 360 });
    const monitor = { name: 'TEST-1', width: 640, height: 360, socket: path.join(tempDir, 'mpv.sock') };
    const config = makeConfig({ 'paths.runtime': tempDir, 'paths.media': mediaDir,
      'paths.inbox': inbox, 'paths.trash': path.join(tempDir, 'trash') });
    await writeDaemonState(tempDir, { pid: process.pid, monitors: [monitor] });
    await loadPlaylist(client, { database: db, config: config.get(), mode: 'video', monitor, runtimeDir: tempDir, lastMediaId: id });
    await waitFor(async () => (await client.getProperty('path')) === first);
    const control = new DisplayControl({ config, database: db });
    const rating = new RatingCommand(config, db, silentLogger, { control });
    sinon.stub(console, 'log'); sinon.stub(console, 'error');

    await rating.keep(2, { monitor: monitor.name });
    const kept = db.getMedia(id).path;
    await waitFor(async () => (await client.getProperty('path')) === kept);
    await rating.keep(3, { monitor: monitor.name });
    expect(await client.getProperty('playlist-count')).to.equal(2);
    expect(db.getLatestRating(id)).to.include({ rating: 3, resolution: '640x360' });

    await rating.skip({ monitor: monitor.name });
    expect(db.getMedia(id).status).to.equal('skipped');
    await waitFor(async () => (await client.getProperty('path')) === other);
    expect(await client.getProperty('playlist-count')).to.equal(1);

    await new RatingCommand(config, db, silentLogger, { control }).undo();
    expect(db.getMedia(id)).to.include({ path: kept, status: 'kept' });
    expect(db.getLatestRating(id).rating).to.equal(3);
    expect(await client.getProperty('playlist-count')).to.equal(2);
    expect(await client.getProperty('path')).to.equal(other);
  });

  it('records the frame rate mpv reports and ends a video at display.video_duration', async () => {
    const files = ['long.mp4', 'next.mp4'].map(name => path.join(tempDir, name));
    files.forEach(file => makeVideo(file, '640x360'));
    const ids = files.map((file, i) => db.addMedia({
      kind: 'video', source: 'local', source_id: i, path: file, width: 640, height: 360, duration: 3
    }));
    const config = makeConfig({ 'display.video_duration': 1 });
    const daemon = new Daemon({ config, database: db, logger: silentLogger });
    const screen = { monitor: { name: 'TEST-1', width: 640, height: 360 }, client };
    // A load for a screen the daemon no longer holds is dropped, so the screen is the daemon's as in a real start
    daemon.screens.set(screen.monitor.name, screen);
    client.on('property-change', event => {
      if (event.name === 'path' && event.data) daemon.onFileLoaded(screen, event.data);
      else if (event.name === 'container-fps' && event.data) daemon.onFrameRate(screen, event.data);
    });
    await client.observeProperty(1, 'path');
    await client.observeProperty(2, 'container-fps');
    await client.setProperty('loop-file', 'inf');
    await client.command('loadfile', files[0], 'replace');
    await client.command('loadfile', files[1], 'append');

    // Without the 1 second limit the 3 second video would loop forever, so any finite wait tells the two apart
    await waitFor(async () => (await client.getProperty('path')) === files[1], 10000);
    expect(db.getMedia(ids[0]).fps).to.equal(10);
  });
});

describe('the test mpv helper', function () {
  this.timeout(15000);

  before(function () {
    if (!hasCommand('mpv') || !hasCommand('setpriv')) {
      this.skip();
    }
  });

  it('ends its mpv when the test process is killed outright, which no exit handler hears', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-int-'));
    const helper = new URL('../helpers/mpv.js', import.meta.url).href;
    const script = `import(${JSON.stringify(helper)}).then(({ startMpv }) => { console.log(startMpv(${JSON.stringify(path.join(dir, 'mpv.sock'))}).pid); setInterval(() => {}, 1000); });`;
    const parent = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'ignore'] });
    try {
      const pid = await new Promise((resolve, reject) => {
        parent.stdout.once('data', chunk => resolve(Number(String(chunk).trim())));
        parent.once('exit', () => reject(new Error('the helper process exited first')));
      });
      // mpv itself, not a wrapper waiting on it: setpriv executes mpv in its own place
      await waitFor(async () => (await fs.readFile(`/proc/${pid}/comm`, 'utf8')).trim() === 'mpv');
      parent.kill('SIGKILL');
      await waitFor(async () => !(await fs.pathExists(`/proc/${pid}`)), 5000);
    } finally {
      parent.kill('SIGKILL');
      await fs.remove(dir);
    }
  });
});
