import { expect } from 'chai';
import { settlesWithin } from '../../src/utils/wait.js';
import { setSpan } from '../../src/display/span.js';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { childrenPath, processStart } from '../../src/display/children.js';
import { Daemon, MOTION_SCRIPT, buildCommand, defaultGpuApi, defaultHwdec, readState, statePath, nextFiltersPath, controlPath, controlRequestPath, isProcessRunning, itemStamp, queuedFrom, QUEUE_SLOW_MS } from '../../src/display/Daemon.js';
import { lastMediaKey, setMode } from '../../src/display/Playlist.js';
import { reversedPath } from '../../src/library/reverse.js';
import { bounceUrl } from '../../src/display/bounce.js';
import sinon from 'sinon';
import { FakeMpvClient, FakeChild, makeConfig, silentLogger, LISTMONITORS_ONE, LISTMONITORS_TWO, writeDaemonState } from '../helpers/fakes.js';
import { lifecycleNotifications, notifications } from '../helpers/setup.js';
import { listBackups } from '../../src/database/backup.js';

// Above Linux's maximum pid_max, so it can never be a live process
const DEAD_PID = 4194305;

const tick = () => new Promise(resolve => setImmediate(resolve));
// Waits for a relaunch (or any number of launches) rather than a fixed time, which a busy machine outlasts
async function launches(spawned, count, timeout = 2000) {
  for (let waited = 0; spawned.length < count && waited < timeout; waited += 5) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

describe('Daemon', () => {
  let tempDir;
  let db;
  let config;
  let spawned;
  let reaped;
  let clients;
  let kills;
  let connectError;
  let purges;
  let layout;

  function makeDaemon(overrides = {}) {
    return new Daemon({
      config,
      database: db,
      logger: silentLogger,
      exec: async () => { if (layout instanceof Error) throw layout; return layout; },
      spawn: (file, args, options) => {
        const child = new FakeChild(1000 + spawned.length);
        spawned.push({ file, args, options, child });
        return child;
      },
      connect: async socketPath => {
        if (connectError) {
          throw connectError;
        }
        const client = new FakeMpvClient();
        clients.push({ socketPath, client });
        return client;
      },
      kill: (pid, signal) => kills.push([pid, signal]),
      // On AC, whatever machine runs the tests
      readPower: () => false,
      restartDelay: 0,
      stopGrace: 20,
      importer: { importDirs: async () => ({ imported: [] }) },
      purge: async () => { purges++; },
      backup: () => null,
      healthInterval: 0,
      // Tests that sample CPU pass their own /proc reader
      readFile: async () => { throw new Error('no /proc in tests'); },
      gpuMemory: async () => null,
      probeCopy: async () => ({ codec: 'h264', pixFmt: 'yuv420p', frames: 10 }),
      monitorInterval: 0,
      // The music dim at once; the fade has its own test
      dimFade: 0,
      // Tests that watch the config file pass their own
      watch: null, watchOutputs: null,
      purgeInterval: 0,
      // Fake pids may belong to real processes, so their start times come from here, never /proc
      readStart: pid => `t${pid}`,
      reap: async dir => { reaped.push(dir); return []; },
      ...overrides
    });
  }

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-daemon-'));
    db = new DatabaseManager();
    db.initialize(':memory:');
    config = makeConfig({ 'paths.runtime': tempDir, 'display.mpv_args': ['--vo=gpu'] });
    spawned = [];
    reaped = [];
    clients = [];
    kills = [];
    connectError = null;
    purges = 0;
    layout = LISTMONITORS_TWO;
  });

  afterEach(async () => {
    db.close();
    await fs.remove(tempDir);
  });

  it('follows sleeved over one connection: the screensaver, NowPlaying and the sleeve pages share the hub', () => {
    const daemon = makeDaemon({ visualizers: undefined });
    const joined = [];
    daemon.sleevedHub.join = follower => { joined.push(follower); return { socket: follower.socket, followers: new Set(), watcher: { ready: false } }; };
    daemon.screensaver.followLyrics({ socket: '/s' }).start();
    daemon.nowPlaying.followLyrics({ socket: '/s' }).start();
    daemon.visualizers.sleevedWatcher({ socket: '/s' }).start();
    expect(joined).to.have.length(3);
  });

  it('pulses the visualizer on a song that follows another (after silence too), not the first heard, a repeat or none', async () => {
    let pulses = 0;
    const daemon = Object.create(Daemon.prototype);
    Object.assign(daemon, {
      logger: silentLogger, nowPlaying: { track: undefined },
      visualizers: { wantsSongs: true, pulse: async () => { pulses++; } }
    });
    for (const [track, expected] of [['spotify:a', 0], ['spotify:a', 0], ['mpd:b', 1], [null, 1], ['mpd:c', 2], ['mpd:d', 3]]) {
      daemon.nowPlaying.track = track;
      await daemon.songPulse();
      expect(pulses, String(track)).to.equal(expected);
    }
    daemon.visualizers.wantsSongs = false;
    daemon.nowPlaying.track = 'mpd:e';
    await daemon.songPulse();
    expect(pulses).to.equal(3);
  });

  it('starts the song pulse and cover colors without waiting for their fades, which would hold the queue', async () => {
    const daemon = Object.create(Daemon.prototype);
    const never = () => new Promise(() => {});
    Object.assign(daemon, {
      logger: silentLogger, nowPlaying: { track: 'mpd:a' }, pulsedSong: 'mpd:z', monitors: new Map([['DP-1', {}]]),
      visualizers: { wantsSongs: true, wantsCoverColors: true, pulse: never, recolor: never }
    });
    expect(await settlesWithin(daemon.songPulse(), 200)).to.equal(true);
    expect(await settlesWithin(daemon.recolorFromCover(), 200)).to.equal(true);
  });

  describe('the queue', () => {
    it('names the code that queued a task, past Daemon.enqueue', () => {
      const stack = 'Error\n    at Daemon.enqueue (file:///x/src/display/Daemon.js:1700:5)\n    at enqueue (file:///x/src/display/Daemon.js:316:20)\n'
        + '    at async VisualizerManager.setElsewhere (file:///x/src/visualizer/VisualizerManager.js:806:16)\n';
      expect(queuedFrom(stack)).to.equal('VisualizerManager.setElsewhere VisualizerManager.js:806');
      expect(queuedFrom('Error\n    at file:///x/src/display/daemon/Schedule.js:46:51\n')).to.equal('Schedule.js:46');
      expect(queuedFrom('')).to.equal('unknown');
    });

    it('says once which task has held the queue too long, and names it on failure', async () => {
      let clock = 0;
      const warnings = [];
      const errors = [];
      const daemon = makeDaemon({ now: () => clock, logger: { ...silentLogger, warn: (message, meta) => warnings.push([message, meta]), error: (message, meta) => errors.push([message, meta]) } });
      let finish;
      daemon.enqueue(() => new Promise(resolve => { finish = resolve; }), 'stuck task');
      const after = daemon.enqueue(() => {}, 'next');
      await new Promise(resolve => setImmediate(resolve));
      daemon.checkQueue();
      expect(warnings).to.deep.equal([]);
      clock = QUEUE_SLOW_MS + 1000;
      daemon.checkQueue();
      daemon.checkQueue();
      expect(warnings).to.deep.equal([['A daemon task has not finished: every request after it waits', { task: 'stuck task', seconds: 31 }]]);
      finish();
      await after;
      expect(daemon.queueTask).to.equal(null);
      await daemon.enqueue(() => { throw new Error('boom'); }, 'failing');
      expect(errors).to.deep.equal([['Daemon request failed', { error: 'boom', task: 'failing' }]]);
    });
  });

  it('stops even when a part\'s stop waits on a hung queue task', async () => {
    const warnings = [];
    const daemon = makeDaemon({ stopGrace: 5, logger: { ...silentLogger, warn: (message, meta) => warnings.push(message) } });
    await daemon.start();
    daemon.enqueue(() => new Promise(() => {}), 'hung task');
    // As Bounce.stop waits for a swap queued behind the hung task
    daemon.bounce.stop = () => daemon.enqueue(() => {});
    daemon.smoothing.stop = () => daemon.enqueue(() => {});
    daemon.audioRelay.stop = () => daemon.enqueue(() => {});
    expect(await settlesWithin(daemon.stop(), 1000)).to.equal(true);
    expect(warnings).to.include.members(['Stopping without waiting for the reversed copies', 'Stopping without waiting for the smoothed copies', 'Stopping without waiting for the audio relay']);
  });

  describe('playlist filter', () => {
    it('notifies once when the filter leaves a monitor nothing, which plays everything, and again after a change', async () => {
      notifications.length = 0;
      const daemon = makeDaemon();
      const screen = { monitor: { name: 'DP-1', width: 1920, height: 1080 } };
      db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/f.mp4', width: 1920, height: 1080, original_name: 'forest.mp4' });
      db.addMedia({ kind: 'image', source: 'local', source_id: 2, path: '/m/o.jpg', width: 1920, height: 1080, original_name: 'ocean.jpg' });
      daemon.notePlaylistFallback(screen, 'video');
      expect(notifications).to.have.length(0);
      db.setSetting('playlist_filter', { tag: ['ocean'] });
      daemon.notePlaylistFallback(screen, 'video');
      daemon.notePlaylistFallback(screen, 'video');
      expect(notifications).to.have.length(1);
      expect(notifications[0].at(-1)).to.equal('The playlist (tags ocean) has no videos for DP-1; playing every video');
      // Matching again resets it, so a later fallback tells again
      daemon.notePlaylistFallback(screen, 'image');
      daemon.notePlaylistFallback(screen, 'video');
      expect(notifications).to.have.length(2);
    });
  });

  describe('buildCommand', () => {
    it('wraps mpv in xwinwrap at the monitor geometry with its own socket and no user config', () => {
      const { file, args } = buildCommand(
        { width: 1080, height: 1920, x: 2560, y: 0 },
        '/run/backdrop/HDMI-1.sock',
        config.get().display
      );
      const separator = args.indexOf('--');

      expect(file).to.equal('xwinwrap');
      expect(args.slice(0, separator)).to.deep.equal([...config.get().display.xwinwrap_args, '-g', '1080x1920+2560+0']);
      expect(args.slice(separator + 1, separator + 4)).to.deep.equal(['mpv', '-wid', 'WID']);
      expect(args).to.include.members([
        '--no-config', '--input-ipc-server=/run/backdrop/HDMI-1.sock', '--idle=yes', '--no-audio',
        '--no-stop-screensaver', '--panscan=1.0', '--loop-playlist=inf'
      ]);
      expect(args[args.length - 1]).to.equal('--vo=gpu');
    });

    // 2.50.7: VAAPI first without an NVIDIA driver, since CUDA's probe stalled mpv's start past the IPC timeout;
    // 2.85.1: nvdec first with one, since VAAPI through nvidia-vaapi-driver deadlocked mpv
    it('tries nvdec first where the NVIDIA driver is loaded, else VAAPI, before the other safe decoders', () => {
      const nvidia = { exists: file => file === '/proc/driver/nvidia/version' };
      expect(defaultHwdec(nvidia)).to.equal('nvdec,auto-safe');
      expect(defaultHwdec({ exists: () => false })).to.equal('vaapi,auto-safe');
      const monitor = { width: 1920, height: 1080, x: 0, y: 0 };
      const { args } = buildCommand(monitor, '/run/backdrop/DP-1.sock', config.get().display, { hwdec: 'nvdec,auto-safe' });
      expect(args.filter(arg => arg.startsWith('--hwdec'))).to.deep.equal(['--hwdec=nvdec,auto-safe']);
    });

    // 3.98.0: NVIDIA's Vulkan hung mpv at video changes
    it('draws with OpenGL where the NVIDIA driver is loaded, else with what mpv picks, unless display.mpv_args says', () => {
      expect(defaultGpuApi({ exists: file => file === '/proc/driver/nvidia/version' })).to.equal('opengl');
      expect(defaultGpuApi({ exists: () => false })).to.equal(null);
      const monitor = { width: 1920, height: 1080, x: 0, y: 0 };
      const given = (gpuApi, display = config.get().display) => buildCommand(monitor, '/run/backdrop/DP-1.sock', display, { gpuApi }).args.filter(arg => arg.startsWith('--gpu-api'));
      expect(given('opengl')).to.deep.equal(['--gpu-api=opengl']);
      expect(given(null)).to.deep.equal([]);
      expect(given('opengl', { ...config.get().display, mpv_args: ['--gpu-api=vulkan'] }).at(-1)).to.equal('--gpu-api=vulkan');
    });

    it('loads the image motion script with the display section\'s settings, and sends changes to each mpv', async () => {
      const monitor = { width: 1920, height: 1080, x: 0, y: 0 };
      const { args } = buildCommand(monitor, '/run/backdrop/DP-1.sock', config.get().display);
      expect(args).to.include(`--script=${MOTION_SCRIPT}`);
      expect(args).to.include('--script-opts=backdrop-motion-mode=none,backdrop-motion-zoom=0.15');
      expect(fs.existsSync(MOTION_SCRIPT)).to.be.true;

      config.set('display.image_motion', 'drift');
      config.set('display.image_motion_zoom', 0.3);
      const client = new FakeMpvClient();
      await Daemon.prototype.applyMotion.call({ config, logger: silentLogger, screens: new Map([['DP-1', { monitor, client }]]) });
      expect(client.commands).to.deep.equal([['script-message', 'backdrop-motion', 'drift', '0.3']]);
    });

    it('lets a --hwdec in display.mpv_args win over the default', () => {
      const display = { ...config.get().display, mpv_args: ['--hwdec=no'] };
      const { args } = buildCommand({ width: 1920, height: 1080, x: 0, y: 0 }, '/run/backdrop/DP-1.sock', display, { hwdec: 'vaapi,auto-safe' });
      const hwdec = args.filter(arg => arg.startsWith('--hwdec'));
      expect(hwdec[hwdec.length - 1]).to.equal('--hwdec=no');
    });
  });

  describe('readState', () => {
    it('returns null without a state file', async () => {
      expect(await readState(tempDir)).to.be.null;
    });

    it('returns null when the recorded process is gone', async () => {
      await writeDaemonState(tempDir, { pid: DEAD_PID, monitors: [] });
      expect(isProcessRunning(DEAD_PID)).to.be.false;
      expect(await readState(tempDir)).to.be.null;
    });

    it('returns the state of a live process', async () => {
      await writeDaemonState(tempDir, { pid: process.pid, monitors: [] });
      expect((await readState(tempDir)).pid).to.equal(process.pid);
    });

    it('returns null when the pid now names another process, told by its start time', async () => {
      const { processStart } = await import('../../src/display/children.js');
      await writeDaemonState(tempDir, { pid: process.pid, started: processStart(process.pid), monitors: [] });
      expect((await readState(tempDir)).pid).to.equal(process.pid);
      // The daemon died and its pid went to a process started later
      await writeDaemonState(tempDir, { pid: process.pid, started: '1', monitors: [] });
      expect(await readState(tempDir)).to.be.null;
    });

    it('writes a task holding the queue past queueBusy into the state, and takes it out once it ends', async () => {
      const daemon = makeDaemon({ queueBusy: 20 });
      await daemon.start();
      let finish;
      const task = daemon.enqueue(() => new Promise(resolve => { finish = resolve; }), 'Bounce.js:286');
      const until = async test => { for (let i = 0; i < 100 && !test(await fs.readJson(statePath(tempDir))); i++) await new Promise(resolve => setTimeout(resolve, 10)); };
      await until(state => state.queue);
      const { queue } = await fs.readJson(statePath(tempDir));
      expect(queue.task).to.equal('Bounce.js:286');
      expect(Date.parse(queue.since)).to.be.a('number').and.not.NaN;
      finish();
      await task;
      await until(state => state.queue === null);
      expect((await fs.readJson(statePath(tempDir))).queue).to.equal(null);
      // A quick task never shows
      await daemon.enqueue(() => {}, 'quick');
      expect((await fs.readJson(statePath(tempDir))).queue).to.equal(null);
      await daemon.stop();
    });

    it('writes its start time beside its pid', async () => {
      const { processStart } = await import('../../src/display/children.js');
      const daemon = makeDaemon();
      await daemon.start();
      expect((await fs.readJson(statePath(tempDir))).started).to.equal(processStart(process.pid));
      await daemon.stop();
    });
  });

  describe('wallpaper placement', () => {
    // Each mpv's wid is 7000 plus its launch number; placements answers windowPlacement per wid
    function placed(placements, { fail = false, wid = true } = {}) {
      const asked = [];
      const moved = [];
      const daemon = makeDaemon({
        connect: async socketPath => {
          const client = new FakeMpvClient(wid ? { wid: 7000 + clients.length } : {});
          clients.push({ socketPath, client });
          return client;
        },
        x11: async fn => fn({
          windowPlacement: async id => {
            asked.push(id);
            if (fail) throw new Error('no X');
            return { placement: placements[id] ?? 'root', parent: 1 };
          },
          reparentToRoot: async (id, x, y) => { moved.push([id, x, y]); }
        })
      });
      return { daemon, asked, moved };
    }

    // 3.3.1 on minerva: one monitor, and xwinwrap took the maximized terminal for its parent
    it('moves a wallpaper put inside a client window back to the root at its monitor, without a restart', async () => {
      const { daemon, asked, moved } = placed({ 7001: 'client' });
      await daemon.start();
      expect(asked).to.deep.equal([7000, 7001]);
      // Kept for the visualizers, which are stacked on it
      expect([...daemon.screens.values()].map(screen => screen.window)).to.deep.equal([7000, 7001]);
      // HDMI-1 is the second monitor of LISTMONITORS_TWO, at 2560,0
      expect(moved).to.deep.equal([[7001, 2560, 0]]);
      expect(spawned).to.have.length(2);
      await daemon.stop();
    });

    it('starts on the preset it is given, but not on one kept for the screensaver', async () => {
      config.set('screensaver.preset', 'party');
      let daemon = makeDaemon();
      await daemon.start({ preset: 'ring' });
      expect(daemon.visualizers.presetOverride).to.equal('ring');
      await daemon.stop();
      daemon = makeDaemon();
      await daemon.start({ preset: 'party' });
      expect(daemon.visualizers.presetOverride).to.equal(undefined);
      await daemon.stop();
      daemon = makeDaemon();
      await daemon.start({ preset: null });
      expect(daemon.visualizers.presetOverride).to.equal(null);
      await daemon.stop();
    });

    it('leaves a window on the root or in a desktop window where it is', async () => {
      const { daemon, moved } = placed({ 7000: 'desktop', 7001: 'root' });
      await daemon.start();
      expect(moved).to.deep.equal([]);
      await daemon.stop();
    });

    it('keeps the wallpaper running when X cannot be asked or mpv gives no wid', async () => {
      for (const options of [{ fail: true }, { wid: false }]) {
        spawned.length = 0;
        const { daemon, moved } = placed({}, options);
        await daemon.start();
        expect(spawned).to.have.length(2);
        expect(moved).to.deep.equal([]);
        await daemon.stop();
      }
    });
  });

  describe('span', () => {
    // LISTMONITORS_TWO: 2560x1440 and 1080x1920 side by side, 3640x1920 together
    const addWide = () => db.addMedia({ kind: 'video', source: 'local', source_id: 'wide', path: '/m/wide.mp4', width: 7680, height: 2160 });

    it('plays one wallpaper over every monitor while chosen, with every monitor reporting its socket', async () => {
      addWide();
      db.addMedia({ kind: 'video', source: 'local', source_id: 'flat', path: '/m/flat.mp4', width: 2560, height: 1920 });
      setSpan(db, true);
      const daemon = makeDaemon();
      await daemon.start();
      expect(spawned).to.have.length(1);
      expect(spawned[0].args).to.include('3640x1920+0+0');
      const state = await readState(tempDir);
      expect(state.span).to.deep.equal({ x: 0, y: 0, width: 3640, height: 1920, monitors: ['DP-1', 'HDMI-1'], minWidth: 2560, socket: path.join(tempDir, 'span.sock'), streams_away: false });
      expect(state.monitors.map(monitor => monitor.socket)).to.deep.equal([path.join(tempDir, 'span.sock'), path.join(tempDir, 'span.sock')]);
      // Only the wide item: the 4:3 one is far narrower than the monitors together
      const loaded = clients[0].client.commands.filter(call => call[0] === 'loadfile').map(call => call[1]);
      expect(loaded).to.deep.equal(['/m/wide.mp4']);
      await daemon.stop();
    });

    it('waits with a wallpaper on each monitor while nothing is wide enough, and follows the setting both ways', async () => {
      db.addMedia({ kind: 'video', source: 'local', source_id: 'flat', path: '/m/flat.mp4', width: 2560, height: 1920 });
      setSpan(db, true);
      const daemon = makeDaemon();
      await daemon.start();
      expect(spawned).to.have.length(2);
      expect((await readState(tempDir)).span).to.equal(null);
      addWide();
      await daemon.syncSpan();
      expect(daemon.screens.has('span')).to.equal(true);
      expect([...daemon.screens.keys()]).to.deep.equal(['span']);
      setSpan(db, false);
      await daemon.syncSpan();
      expect([...daemon.screens.keys()].sort()).to.deep.equal(['DP-1', 'HDMI-1']);
      await daemon.stop();
    });

    it('gives each monitor the colors of its part of a spanning wallpaper, sampled once', async () => {
      db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/wide.mp4', width: 7680, height: 2160, status: 'kept' });
      setSpan(db, true);
      layout = 'Screen 0: x\nDP-1 connected primary 1920x1080+0+0\nDP-2 connected 1920x1080+1920+0\n';
      // Black on the left half, white on the right
      const pixels = Buffer.alloc(64 * 18 * 3);
      for (let index = 0; index < 64 * 18; index++) if (index % 64 >= 32) pixels.fill(255, index * 3, index * 3 + 3);
      const areas = [];
      const daemon = makeDaemon({ samplePalette: async (media, area) => { areas.push(area.name); return { width: 64, height: 18, pixels, dim: 0 }; } });
      await daemon.start();
      const recolored = [];
      Object.assign(daemon.visualizers, { recolor: async name => { recolored.push(name); } });
      const screen = daemon.screens.get('span');
      screen.media = db.getMediaByPath('/m/wide.mp4');
      await Promise.all(['DP-1', 'DP-2'].map(name => daemon.sampleScreen(name)));
      expect(areas).to.deep.equal(['span']);
      expect(recolored).to.deep.equal(['DP-1', 'DP-2']);
      const behind = ['DP-1', 'DP-2'].map(name => daemon.monitors.get(name)).map(monitor => daemon.wallpaperColors.overlayColors(monitor, monitor).background);
      expect(behind).to.deep.equal(['#000000', '#ffffff']);
      expect(daemon.autoPreset.wallpaperOn('DP-2')).to.not.equal(null);
      // An overlay on either monitor has its colors written again for a new dim
      daemon.visualizers.overlaysOn = name => (name === 'DP-2' ? [{ window: 1 }] : []);
      const written = sinon.stub(daemon, 'writeState').resolves();
      daemon.onContrast(screen, -20);
      expect(written.callCount).to.equal(1);
      written.restore();
      daemon.visualizers.overlaysOn = () => [];
      await daemon.stop();
    });

    it('gives a monitor that changes its own wallpaper while span waits for something wide enough', async () => {
      db.addMedia({ kind: 'video', source: 'local', source_id: 'flat', path: '/m/flat.mp4', width: 1080, height: 1080 });
      setSpan(db, true);
      const daemon = makeDaemon();
      await daemon.start();
      expect([...daemon.screens.keys()].sort()).to.deep.equal(['DP-1', 'HDMI-1']);
      layout = LISTMONITORS_TWO.replace('HDMI-1 connected 1080x1920+2560+0\n', 'HDMI-1 connected 1920x1080+2560+0\n');
      await daemon.checkMonitors();
      expect([...daemon.screens.keys()].sort()).to.deep.equal(['DP-1', 'HDMI-1']);
      expect(daemon.screens.get('HDMI-1').monitor).to.include({ width: 1920, height: 1080 });
      await daemon.stop();
    });

    it('starts the span again over the new area when a monitor goes', async () => {
      addWide();
      setSpan(db, true);
      const daemon = makeDaemon();
      await daemon.start();
      layout = LISTMONITORS_TWO.replace('HDMI-1 connected 1080x1920+2560+0\n', 'HDMI-1 connected 2560x1440+2560+0\n');
      await daemon.checkMonitors();
      expect(daemon.screens.get('span').monitor).to.include({ width: 5120, height: 1440 });
      expect([...daemon.screens.keys()]).to.deep.equal(['span']);
      layout = LISTMONITORS_TWO.replace('HDMI-1 connected 1080x1920+2560+0\n', '');
      await daemon.checkMonitors();
      expect([...daemon.screens.keys()]).to.deep.equal(['DP-1']);
      await daemon.stop();
    });
  });

  describe('start', () => {
    it('launches one detached xwinwrap per monitor and records sockets', async () => {
      const daemon = makeDaemon();
      await daemon.start();

      expect(spawned.map(s => s.file)).to.deep.equal(['xwinwrap', 'xwinwrap']);
      expect(spawned.every(s => s.options.detached)).to.be.true;
      expect(spawned[1].args).to.include('1080x1920+2560+0');

      const state = await readState(tempDir);
      expect(state.pid).to.equal(process.pid);
      expect(state.monitors.map(m => [m.name, m.socket])).to.deep.equal([
        ['DP-1', path.join(tempDir, 'DP-1.sock')],
        ['HDMI-1', path.join(tempDir, 'HDMI-1.sock')]
      ]);
      expect(clients.map(c => c.socketPath)).to.deep.equal(state.monitors.map(m => m.socket));

      await daemon.stop();
    });

    it('observes the playing path and loads the current mode', async () => {
      setMode(db, 'image');
      const daemon = makeDaemon();
      await daemon.start();

      const { commands } = clients[0].client;
      expect(commands[0]).to.deep.equal(['observe_property', 1, 'path']);
      expect(commands).to.deep.include(['set_property', 'loop-file', 'no']);

      await daemon.stop();
    });

    it('only manages configured monitors', async () => {
      config.set('display.monitors', ['HDMI-1']);
      const daemon = makeDaemon();
      await daemon.start();

      expect(spawned).to.have.length(1);
      await daemon.stop();
    });

    it('refuses to start twice', async () => {
      await writeDaemonState(tempDir, { pid: process.pid, monitors: [] });
      try {
        await makeDaemon().start();
        expect.fail('should have thrown');
      } catch (error) {
        expect(error.message).to.include(`already running (pid ${process.pid})`);
      }
    });

    it('pauses encodes on an offload request, stopping both queues\' jobs, and resumes them', async () => {
      const calls = [];
      const queue = name => ({ controller: { abort: () => calls.push(`abort ${name}`) }, encoding: null, kick: () => { calls.push(`kick ${name}`); return false; } });
      const fake = {
        database: db, config, logger: silentLogger, encodesPaused: false, bounce: queue('bounce'), smoothing: queue('smoothing'),
        checkOffload: () => { calls.push('check'); return Promise.resolve(); },
        readEncodesPaused: Daemon.prototype.readEncodesPaused
      };
      db.setSetting('offload_paused', true);
      await Daemon.prototype.applyOffload.call(fake);
      expect(fake.encodesPaused).to.equal(true);
      expect(calls).to.deep.equal(['abort bounce', 'abort smoothing', 'check']);
      calls.length = 0;
      db.deleteSetting('offload_paused');
      await Daemon.prototype.applyOffload.call(fake);
      expect(fake.encodesPaused).to.equal(false);
      expect(calls).to.deep.equal(['kick bounce', 'kick smoothing', 'check']);
    });

    it('starts with encodes paused when they were paused before, and reports the hosts asked in the state', async () => {
      db.setSetting('offload_paused', true);
      const daemon = makeDaemon();
      await daemon.start();
      expect(daemon.encodesPaused).to.equal(true);
      await daemon.writeState();
      const state = await fs.readJson(statePath(tempDir));
      expect(state.offload_status).to.include({ paused: true, send: true });
      await daemon.stop();
    });

    it('refuses to start while another daemon is still starting', async () => {
      // A live process other than this one holds the lock; state.json is not written yet
      await fs.ensureDir(tempDir);
      await fs.writeJson(path.join(tempDir, 'daemon.lock'), { pid: process.ppid, start: processStart(process.ppid) });
      try {
        await makeDaemon().start();
        expect.fail('should have thrown');
      } catch (error) {
        expect(error.message).to.include(`already running (pid ${process.ppid}, still starting)`);
      }
      expect(spawned).to.have.length(0);
    });

    it('holds the start lock while running and releases it on stop, or when the start fails', async () => {
      const daemon = makeDaemon();
      await daemon.start();
      expect(await fs.pathExists(path.join(tempDir, 'daemon.lock'))).to.equal(true);
      await daemon.stop();
      expect(await fs.pathExists(path.join(tempDir, 'daemon.lock'))).to.equal(false);
      layout = new Error('no X');
      await makeDaemon().start().catch(() => {});
      expect(await fs.pathExists(path.join(tempDir, 'daemon.lock'))).to.equal(false);
    });

    it('stops the wallpapers it started when the start fails after them, rather than leaving them running', async () => {
      const daemon = makeDaemon();
      daemon.visualizers.sync = async () => { throw new Error('visualizer sync failed'); };
      let caught = null;
      await daemon.start().catch(error => { caught = error; });
      expect(caught?.message).to.equal('visualizer sync failed');
      expect(spawned.length).to.be.greaterThan(0);
      expect(daemon.stopping).to.equal(true);
      expect(daemon.screens.size).to.equal(0);
      expect(daemon.timers).to.deep.equal([]);
      expect(await fs.pathExists(path.join(tempDir, 'daemon.lock'))).to.equal(false);
    });

    it('turns backdrop off on one monitor and on again there, and starts off on the monitors restart carried', async () => {
      const daemon = makeDaemon();
      const offs = [];
      daemon.visualizers.setMonitorsOff = async names => { offs.push(names); };
      await daemon.start();
      expect([...daemon.screens.keys()].sort()).to.deep.equal(['DP-1', 'HDMI-1']);
      await daemon.setMonitorOff('HDMI-1', true);
      expect([...daemon.screens.keys()]).to.deep.equal(['DP-1']);
      expect(offs).to.deep.equal([['HDMI-1']]);
      let state = await readState(tempDir);
      expect(state.monitors_off).to.deep.equal(['HDMI-1']);
      expect(state.monitors.find(monitor => monitor.name === 'HDMI-1')).to.include({ off: true, socket: null });
      // A part switched on again leaves it off
      await daemon.controls.setWallpaper(false);
      await daemon.controls.setWallpaper(true);
      expect([...daemon.screens.keys()]).to.deep.equal(['DP-1']);
      await daemon.setMonitorOff('HDMI-1', false);
      expect([...daemon.screens.keys()].sort()).to.deep.equal(['DP-1', 'HDMI-1']);
      expect(offs.at(-1)).to.deep.equal([]);
      await daemon.stop();

      const again = makeDaemon();
      await again.start({ monitorsOff: ['DP-1'] });
      expect([...again.screens.keys()]).to.deep.equal(['HDMI-1']);
      expect(again.visualizers.monitorsOff).to.deep.equal(new Set(['DP-1']));
      state = await readState(tempDir);
      expect(state.monitors_off).to.deep.equal(['DP-1']);
      await again.stop();
    });

    it('starts with the configured monitors that are active and warns about the rest', async () => {
      const warnings = [];
      config.set('display.monitors', ['HDMI-1', 'DP-9']);
      const daemon = makeDaemon({ logger: { ...silentLogger, warn: (message, meta) => warnings.push([message, meta]) } });
      await daemon.start();
      expect(spawned).to.have.length(1);
      expect(warnings).to.deep.include(['Configured monitors not active, waiting for them', { missing: ['DP-9'] }]);
      await daemon.stop();
    });

    it('drops the filters next stored when it starts and stops', async () => {
      await fs.outputJson(nextFiltersPath(tempDir), { pid: process.pid, query: ['clouds'] });
      const daemon = makeDaemon();
      await daemon.start();
      expect(await fs.pathExists(nextFiltersPath(tempDir))).to.be.false;
      await fs.outputJson(nextFiltersPath(tempDir), { pid: process.pid, query: ['clouds'] });
      await daemon.stop();
      expect(await fs.pathExists(nextFiltersPath(tempDir))).to.be.false;
    });

    it('waits for configured monitors when none is active, and picks them up on hotplug', async () => {
      config.set('display.monitors', ['DP-9']);
      layout = LISTMONITORS_TWO;
      const daemon = makeDaemon();
      await daemon.start();
      expect(spawned).to.have.length(0);
      expect((await readState(tempDir)).monitors).to.deep.equal([]);
      layout = `${LISTMONITORS_TWO}DP-9 connected 1920x1080+3640+0\n`;
      await daemon.checkMonitors();
      expect(spawned).to.have.length(1);
      expect((await readState(tempDir)).monitors.map(m => m.name)).to.deep.equal(['DP-9']);
      await daemon.stop();
    });

    it('fails without active monitors', async () => {
      try {
        await makeDaemon({ exec: async () => 'Screen 0: minimum 8 x 8\n' }).start();
        expect.fail('should have thrown');
      } catch (error) {
        expect(error.message).to.equal('No active monitors found');
      }
    });

    it('cleans up when mpv cannot be reached', async () => {
      connectError = new Error('Cannot connect to mpv');
      try {
        await makeDaemon().start();
        expect.fail('should have thrown');
      } catch (error) {
        expect(error.message).to.equal('Cannot connect to mpv');
      }
      expect(kills).to.deep.include([-1000, 'SIGTERM']);
      expect(await fs.pathExists(statePath(tempDir))).to.be.false;
    });

    it('rejects socket paths too long for a Unix socket', async () => {
      config.set('paths.runtime', path.join(tempDir, 'x'.repeat(120)));
      try {
        await makeDaemon().start();
        expect.fail('should have thrown');
      } catch (error) {
        expect(error.message).to.include('shorten paths.runtime');
      }
    });
  });

  describe('import on start', () => {
    it('imports configured directories and appends new media to every monitor', async () => {
      config.set('library.import_dirs', ['/walls']);
      const fits = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/1.mp4', width: 2560, height: 1920 });
      const calls = [];
      const daemon = makeDaemon({
        importer: {
          importDirs: async (dirs, options) => {
            calls.push({ dirs, resolution: options.resolution, stopping: options.shouldStop(), whenLocked: options.whenLocked, concurrency: options.concurrency });
            return { imported: [fits] };
          }
        }
      });

      await daemon.start();
      await daemon.importing;

      // Skips while `backdrop import` runs, and probes fewer files at once than the CLI
      expect(calls).to.deep.equal([{ dirs: ['/walls'], resolution: '2560x1440', stopping: false, whenLocked: 'skip', concurrency: 2 }]);
      const appended = clients.map(c => c.client.commands.filter(cmd => cmd[0] === 'loadfile' && cmd[2] === 'append-play'));
      expect(appended).to.deep.equal([[['loadfile', '/m/1.mp4', 'append-play']], [['loadfile', '/m/1.mp4', 'append-play']]]);
      await daemon.stop();
    });

    it('appends imported media to the other monitors when one has no open connection', async () => {
      config.set('library.import_dirs', ['/walls']);
      const fits = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/1.mp4', width: 2560, height: 1920 });
      const warnings = [];
      const daemon = makeDaemon({
        logger: { ...silentLogger, warn: (message, meta) => warnings.push(message) },
        importer: {
          importDirs: async () => {
            // One restarting: its connection closed; the other's appends fail
            clients[0].client.close();
            clients[1].client.command = async () => { throw new Error('mpv connection is not open'); };
            return { imported: [fits] };
          }
        }
      });
      await daemon.start();
      const summary = await daemon.importing;
      expect(summary).to.not.equal(null);
      expect(clients[0].client.commands.filter(cmd => cmd[2] === 'append-play')).to.deep.equal([]);
      expect(warnings).to.include('Failed to add imported media to a playlist');
      await daemon.stop();
    });

    it('logs the file total and periodic progress for long startup imports', async () => {
      config.set('library.import_dirs', ['/walls']);
      const infos = [];
      const daemon = makeDaemon({
        importProgressInterval: 0,
        logger: { ...silentLogger, info: (message, meta) => infos.push([message, meta]) },
        importer: {
          importDirs: async (dirs, { onStart, onFile }) => {
            onStart(3);
            for (let done = 1; done <= 3; done++) onFile(`/walls/${done}.jpg`, { status: 'imported' }, done);
            return { imported: [] };
          }
        }
      });

      await daemon.start();
      await daemon.importing;

      expect(infos.find(([message]) => message === 'Daemon started')[1]).to.have.property('version');
      expect(infos.filter(([message]) => message.startsWith('Import')).map(([message, meta]) => [message, meta])).to.deep.equal([
        ['Import started', { files: 3 }],
        ['Import progress', { done: 1, total: 3 }],
        ['Import progress', { done: 2, total: 3 }]
      ]);
      await daemon.stop();
    });

    it('skips importing when no directories are configured', async () => {
      let called = false;
      const daemon = makeDaemon({ importer: { importDirs: async () => { called = true; return { imported: [] }; } } });
      await daemon.start();
      await daemon.importing;

      expect(called).to.be.false;
      await daemon.stop();
    });

    it('does not block startup, and stop waits for the import to wind down', async () => {
      config.set('library.import_dirs', ['/walls']);
      let release;
      let sawStop = false;
      const daemon = makeDaemon({
        importer: {
          importDirs: async (dirs, { shouldStop }) => {
            await new Promise(resolve => { release = resolve; });
            sawStop = shouldStop();
            return { imported: [1] };
          }
        }
      });

      await daemon.start();
      expect(await readState(tempDir)).to.not.be.null;

      const stopping = daemon.stop();
      release();
      await stopping;

      expect(sawStop).to.be.true;
      expect(clients.every(c => !c.client.commands.some(cmd => cmd[0] === 'loadfile'))).to.be.true;
    });

    it('logs import failures without stopping the daemon', async () => {
      config.set('library.import_dirs', ['/walls']);
      const errors = [];
      const daemon = makeDaemon({
        logger: { ...silentLogger, error: (message, meta) => errors.push(meta.error) },
        importer: { importDirs: async () => { throw new Error('disk gone'); } }
      });

      await daemon.start();
      await daemon.importing;

      expect(errors).to.deep.equal(['disk gone']);
      expect(await readState(tempDir)).to.not.be.null;
      await daemon.stop();
    });
  });

  describe('when a file loads', () => {
    let daemon;

    beforeEach(async () => {
      daemon = makeDaemon();
      await daemon.start();
    });

    afterEach(async () => {
      await daemon.stop();
    });

    const load = async (index, filePath) => {
      clients[index].client.emit('property-change', { event: 'property-change', name: 'path', data: filePath });
      await tick();
    };

    it('logs a load it cannot take in (the database busy) rather than leaving it unhandled, which would stop everything', async () => {
      const errors = [];
      daemon.logger = { ...silentLogger, error: (message, meta) => errors.push([message, meta]) };
      const unhandled = [];
      const note = reason => unhandled.push(reason);
      process.on('unhandledRejection', note);
      const getMediaByPath = db.getMediaByPath;
      db.getMediaByPath = () => { throw new Error('database is locked'); };
      try {
        await load(0, '/m/v.mp4');
        await tick();
      } finally {
        db.getMediaByPath = getMediaByPath;
        process.off('unhandledRejection', note);
      }
      expect(unhandled).to.deep.equal([]);
      expect(errors).to.deep.include(['Failed to take in a load', { error: 'database is locked' }]);
    });

    it('brings a stream back up from black after next or prev faded it out (display.fade_ms)', async () => {
      config.set('display.fade_ms', 20);
      config.set('display.wallpapers', { rain: { streams: [{ url: 'https://a.example/live', speed: 1 }], shuffle: false } });
      await daemon.wallpaperPresets.follow('rain');
      const { client } = clients[0];
      // The CLI faded it out before switching, and mpv keeps the brightness across files
      client.properties.brightness = -100;
      await load(0, 'https://a.example/live');
      await new Promise(resolve => setTimeout(resolve, 60));
      expect(client.properties.brightness).to.equal(0);
    });

    it('drops the rest of a load\'s handling once a newer load replaced it, so the newer item\'s speed and limits stand', async () => {
      db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/a.mp4', speed: 0.5 });
      db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/b.mp4', speed: 0.9 });
      const { client } = clients[1];
      const setProperty = client.setProperty.bind(client);
      let release;
      let held = false;
      // The first load's contrast waits until the second load is done
      client.setProperty = (name, value) => {
        if (name === 'contrast' && !held) {
          held = true;
          return new Promise(resolve => { release = () => resolve(setProperty(name, value)); });
        }
        return setProperty(name, value);
      };
      await load(1, '/m/a.mp4');
      await load(1, '/m/b.mp4');
      expect(client.properties.speed).to.equal(0.9);
      release();
      await tick();
      await tick();
      expect(client.properties.speed).to.equal(0.9);
      expect(daemon.screens.get('HDMI-1').media.path).to.equal('/m/b.mp4');
    });

    it('records each item a monitor shows and how long it stayed, for history', async () => {
      const a = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/a.mp4' });
      const b = db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/b.mp4' });
      await load(1, '/m/a.mp4');
      await load(1, '/m/b.mp4');
      await load(1, '/m/elsewhere.mp4');
      const plays = db.recentPlays({ monitor: 'HDMI-1' });
      expect(plays.map(play => play.media_id)).to.deep.equal([b, a]);
      expect(plays.every(play => typeof play.seconds === 'number')).to.equal(true);
      expect(db.recentPlays({ monitor: 'DP-1' })).to.deep.equal([]);
    });

    it('applies the stored speed and remembers the video per mode and monitor', async () => {
      const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/v.mp4', speed: 0.6 });
      await load(1, '/m/v.mp4');

      expect(clients[1].client.properties.speed).to.equal(0.6);
      expect(db.getSetting(lastMediaKey('video', 'HDMI-1'))).to.equal(id);
      expect(db.getSetting(lastMediaKey('video', 'DP-1'))).to.be.null;
    });

    it('plays a wallpaper preset of streams in place of the library, each at its speed for the video duration', async () => {
      db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/v.mp4', width: 3840, height: 2160, status: 'kept' });
      config.set('display.video_duration', 60);
      config.set('display.wallpapers', { rain: { streams: [{ url: 'https://a.example/live', speed: 0.5 }], shuffle: false } });
      await daemon.wallpaperPresets.follow('rain');
      const { client } = clients[0];
      expect(client.commands.filter(args => args[0] === 'loadfile').at(-1)).to.deep.equal(['loadfile', 'https://a.example/live', 'replace']);
      client.properties['time-pos'] = 100;
      await load(0, 'https://a.example/live');
      expect(client.properties).to.include({ speed: 0.5, 'loop-file': 'no', end: '130' });
      const screen = daemon.screens.get('DP-1');
      expect(screen.stream).to.include({ url: 'https://a.example/live' });
      expect(screen.media).to.equal(null);
      expect(db.getSetting(lastMediaKey('video', 'DP-1'))).to.be.null;
      // An import adds nothing to it; an eligibility change leaves it
      const before = client.commands.length;
      await daemon.syncScreenPlaylist(screen);
      expect(client.commands.slice(before).filter(args => args[0] === 'loadfile' || args[0] === 'playlist-remove')).to.deep.equal([]);
      // Without the preset the library comes back
      await daemon.wallpaperPresets.follow(null);
      expect(client.commands.filter(args => args[0] === 'loadfile').at(-1)[1]).to.equal('/m/v.mp4');
      await load(0, '/m/v.mp4');
      expect(screen.stream).to.equal(null);
    });

    describe('with streams that fail', () => {
      const A = 'https://a.example/live';
      const B = 'https://b.example/live';
      let answers;
      const entries = () => clients[0].client.properties.playlist.map(entry => entry.filename);
      const until = async done => {
        for (let waited = 0; !done() && waited < 2000; waited += 5) await new Promise(resolve => setTimeout(resolve, 5));
      };
      // As mpv: a replace leaves only that entry
      const replacing = client => {
        const command = client.command.bind(client);
        client.command = (...args) => {
          if (args[0] === 'loadfile' && args[2] === 'replace') client.properties.playlist = [{ filename: args[1], current: true }];
          return command(...args);
        };
      };
      const fail = async url => {
        const { client } = clients[0];
        client.emit('end-file', { reason: 'error', file_error: 'loading failed', playlist_entry_id: client.entries().find(entry => entry.filename === url).id });
        await daemon.screens.get('DP-1').failing;
        await daemon.queue;
      };

      beforeEach(async () => {
        answers = false;
        db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/v.mp4', width: 3840, height: 2160, status: 'kept' });
        config.set('display.wallpapers', { rain: { streams: [A, B], shuffle: false } });
        Object.assign(daemon.streamRetry, { delay: 10, maxDelay: 20, reachable: async () => answers });
        replacing(clients[0].client);
        await daemon.wallpaperPresets.follow('rain');
      });

      it('plays the library once none is left, and the streams again when a host answers', async () => {
        expect(entries()).to.deep.equal([A, B]);
        await fail(A);
        expect(entries()).to.deep.equal([B]);
        expect(daemon.showsStreams(daemon.screens.get('DP-1'))).to.equal(true);
        await fail(B);
        expect(entries()).to.deep.equal(['/m/v.mp4']);
        const shown = async () => (await readState(tempDir)).monitors.find(monitor => monitor.name === 'DP-1');
        expect((await shown()).streams_away).to.equal(true);
        // The host still down: the library is left alone
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(entries()).to.deep.equal(['/m/v.mp4']);
        answers = true;
        await until(() => entries()[0] === A);
        await daemon.queue;
        expect(entries()).to.deep.equal([A, B]);
        expect((await shown()).streams_away).to.equal(false);
      });

      it('brings back one that failed beside the ones still playing', async () => {
        await fail(A);
        await until(() => entries().includes(A));
        expect(entries()).to.deep.equal([B, A]);
      });

      it('waits longer each time the same stream fails, and starts over once it opens', async () => {
        const screen = daemon.screens.get('DP-1');
        daemon.streamRetry.delay = 60_000;
        daemon.streamRetry.maxDelay = 600_000;
        const waits = [];
        const real = global.setTimeout;
        const stub = sinon.stub(global, 'setTimeout').callsFake((fn, ms, ...rest) => {
          if (ms < 60_000) return real(fn, ms, ...rest);
          waits.push(ms);
          return { unref() {} };
        });
        const stream = { url: A };
        for (let count = 0; count < 5; count++) {
          daemon.streamRetry.failed(screen, stream, 1);
          screen.streams.timer = null;
        }
        daemon.streamRetry.opened(screen, A);
        daemon.streamRetry.failed(screen, stream, 1);
        stub.restore();
        screen.streams.timer = null;
        expect(waits).to.deep.equal([60_000, 120_000, 240_000, 480_000, 600_000, 60_000]);
      });

      it('forgets them when the preset ends', async () => {
        await fail(A);
        await fail(B);
        answers = true;
        await daemon.wallpaperPresets.follow(null);
        await new Promise(resolve => setTimeout(resolve, 40));
        expect(entries()).to.deep.equal(['/m/v.mp4']);
      });
    });

    it('plays the original when a copy in its place fails to load, and makes the copy again', async () => {
      const file = path.join(tempDir, 'v.mp4');
      await fs.writeFile(file, '');
      const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: file, width: 3840, height: 2160, duration: 5, status: 'kept' });
      const { client } = clients[0];
      const url = bounceUrl(file, '/cache/gone.mp4');
      client.properties.playlist = [{ filename: '/m/a.mp4', current: true }, { filename: url }, { filename: '/m/b.mp4' }];
      const wanted = [];
      daemon.bounce.want = media => wanted.push(media.id);
      const failed = async name => {
        client.emit('end-file', { reason: 'error', playlist_entry_id: client.entries().find(entry => entry.filename === name).id });
        await daemon.screens.get('DP-1').failing;
      };
      await failed(url);
      expect(client.properties.playlist.map(entry => entry.filename)).to.deep.equal(['/m/a.mp4', file, '/m/b.mp4']);
      expect(wanted).to.deep.equal([id]);
      // The file itself failing goes, as does a copy whose original is gone too
      await failed(file);
      client.properties.playlist.push({ filename: url });
      await fs.remove(file);
      await failed(url);
      expect(client.properties.playlist.map(entry => entry.filename)).to.deep.equal(['/m/a.mp4', '/m/b.mp4']);
    });

    it('makes the menu previews of the loaded item and the next entry in the background, for the panel style only', async () => {
      const made = [];
      daemon.thumbnail = async media => { made.push(media.id); return `/t/${media.id}.jpg`; };
      const a = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/a.mp4' });
      const b = db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/b.mp4' });
      clients[0].client.properties.playlist = [{ filename: '/m/a.mp4', current: true }, { filename: '/m/b.mp4' }];
      await load(0, '/m/a.mp4');
      await daemon.screens.get('DP-1').thumbnails;
      expect(made).to.deep.equal([a, b]);

      config.set('menu.style', 'minimal');
      await load(0, '/m/b.mp4');
      await daemon.screens.get('DP-1').thumbnails;
      expect(made).to.deep.equal([a, b]);
    });

    it('remembers images without touching speed', async () => {
      const id = db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png' });
      await load(0, '/m/i.png');

      expect(clients[0].client.properties).to.not.have.property('speed');
      expect(db.getSetting(lastMediaKey('image', 'DP-1'))).to.equal(id);
    });

    it('applies the stored dim to every load, resetting it for undimmed and unknown files', async () => {
      db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/dark.png', dim: 40 });
      db.addMedia({ kind: 'image', source: 'local', source_id: 2, path: '/m/plain.png' });
      const { client } = clients[0];

      await load(0, '/m/dark.png');
      expect(client.properties.contrast).to.equal(-40);
      await load(0, '/m/plain.png');
      expect(client.properties.contrast).to.equal(0);
      client.properties.contrast = -40;
      await load(0, '/elsewhere.png');
      expect(client.properties.contrast).to.equal(0);
    });

    it('ends videos after display.video_duration and clears the limit for the next item', async () => {
      db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/short.mp4', duration: 20 });
      db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/long.mp4', duration: 1800 });
      db.addMedia({ kind: 'image', source: 'local', source_id: 3, path: '/m/i.png' });
      const { client } = clients[0];

      await load(0, '/m/short.mp4');
      expect(client.properties).to.include({ 'loop-file': 5, end: 'none' });
      await load(0, '/m/long.mp4');
      expect(client.properties).to.include({ 'loop-file': 'no', end: '120' });
      await load(0, '/m/i.png');
      expect(client.properties.end).to.equal('none');
      await load(0, '/elsewhere.mp4');
      expect(client.properties).to.include({ 'loop-file': 'inf', end: 'none' });
    });

    it('counts a bounce as twice the video and reverses bouncing videos as they load', async () => {
      const reversed = [];
      await daemon.stop();
      clients.length = 0;
      daemon = makeDaemon({ reverse: async media => { reversed.push(media.id); return null; } });
      await daemon.start();
      config.set('display.video_loop', 'bounce');
      const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/b.mp4', duration: 20 });
      const { client } = clients[0];

      await load(0, `edl://%8%/m/b.mp4;%12%/c/bounce/1`);
      // 120 s of 40 s passes: this one and 2 more
      expect(client.properties).to.include({ 'loop-file': 2, end: 'none' });
      expect([...daemon.screens.values()].find(screen => screen.client === client).media.id).to.equal(id);
      await tick();
      expect(reversed).to.deep.equal([id]);

      // A failed encode is not tried again on the next play
      await load(0, '/m/other.mp4');
      await load(0, '/m/b.mp4');
      await tick();
      expect(client.properties).to.include({ 'loop-file': 5 });
      expect(reversed).to.deep.equal([id]);
    });

    it('notifies on every load only with display.notify: all', async () => {
      notifications.length = 0;
      db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/v.mp4', duration: 20 });
      await load(0, '/m/v.mp4');
      expect(notifications).to.have.length(0);
      config.set('display.notify', 'all');
      await load(0, '/m/v.mp4');
      await load(0, '/elsewhere.mp4');
      expect(notifications).to.have.length(1);
      expect(notifications[0].at(-1)).to.include('DP-1');
    });

    it('notifies of a projectM preset unless display.notify is off or the screensaver is on', async () => {
      notifications.length = 0;
      const show = () => daemon.notifyPreset({ monitor: { name: 'DP-1' }, info: { title: 'Swirl', author: 'Geiss', category: null } });
      config.set('display.notify', 'commands');
      await show();
      expect(notifications).to.have.length(1);
      expect(notifications[0].slice(-2)).to.deep.equal(['Swirl', '<span alpha="70%">Geiss · DP-1</span>']);
      daemon.screensaver.active = { since: 0 };
      await show();
      daemon.screensaver.active = null;
      config.set('display.notify', 'off');
      await show();
      expect(notifications).to.have.length(1);
    });

    it('loops videos forever when display.video_duration is 0', async () => {
      config.set('display.video_duration', 0);
      db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/short.mp4', duration: 20 });
      await load(0, '/m/short.mp4');
      expect(clients[0].client.properties).to.include({ 'loop-file': 'inf', end: 'none' });
    });

    it('reshuffles the playlist when playback wraps to its first entry', async () => {
      const { client } = clients[0];
      const playlist = playing => ['a', 'b', 'c'].map((name, index) => ({ id: index + 1, filename: `/m/${name}.png`, current: name === playing }));
      client.properties.playlist = playlist('c');
      await load(0, '/m/c.png');
      client.properties.playlist = playlist('a');
      await load(0, '/m/a.png');

      expect(client.commands.filter(cmd => cmd[0] === 'playlist-shuffle')).to.have.length(1);
    });

    it('ignores files outside the library and other properties', async () => {
      await load(0, '/elsewhere.mp4');
      clients[0].client.emit('property-change', { name: 'speed', data: 2 });
      await tick();

      expect(clients[0].client.properties).to.not.have.property('speed');
    });
  });

  describe('restarts', () => {
    it('relaunches a monitor whose mpv exits', async () => {
      const daemon = makeDaemon();
      await daemon.start();

      spawned[0].child.exit(1);
      await launches(spawned, 3);

      expect(spawned).to.have.length(3);
      expect(spawned[2].args).to.include('2560x1440+0+0');
      expect(clients[0].client.closed).to.be.true;
      await daemon.stop();
    });

    it('stops a restart that cannot reach mpv and tries the monitor again later, not leaving it half started', async () => {
      const daemon = makeDaemon({ giveUpRetry: 30 });
      await daemon.start();
      const name = spawned[0].args.includes('2560x1440+0+0') ? 'DP-1' : 'HDMI-1';
      connectError = new Error('Cannot connect to mpv');
      spawned[0].child.exit(1);
      for (let waited = 0; !daemon.retries.has(name) && waited < 2000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
      // The half-started xwinwrap is ended and out of screens, so state.json names no socket without a client
      expect(daemon.screens.has(name)).to.equal(false);
      expect(spawned[2].child.killed || kills.some(([pid]) => Math.abs(pid) === spawned[2].child.pid)).to.equal(true);
      connectError = null;
      for (let waited = 0; !daemon.screens.has(name) && waited < 2000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
      expect(daemon.screens.get(name).client).to.not.equal(null);
      await daemon.stop();
    });

    it('starts with the monitors that start, trying one that failed again later', async () => {
      let connects = 0;
      const daemon = makeDaemon({
        // Well after the start, which a busy machine takes longer over
        giveUpRetry: 400,
        connect: async socketPath => {
          if (connects++ === 0) throw new Error('Cannot connect to mpv');
          const client = new FakeMpvClient();
          clients.push({ socketPath, client });
          return client;
        }
      });
      await daemon.start();
      expect(daemon.screens.size).to.equal(1);
      for (let waited = 0; daemon.screens.size < 2 && waited < 2000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
      expect(daemon.screens.size).to.equal(2);
      await daemon.stop();
    });

    const until = async (done, timeout = 2000) => {
      for (let waited = 0; !done() && waited < timeout; waited += 5) await new Promise(resolve => setTimeout(resolve, 5));
    };
    const loads = client => client.commands.filter(args => args[0] === 'loadfile').length;

    it('leaves one owner when mpv dies before its socket opens, though both wait on the same path', async () => {
      layout = LISTMONITORS_ONE;
      db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/1.mp4', width: 3840, height: 2160, status: 'kept' });
      const daemon = makeDaemon();
      await daemon.start();
      // As MpvClient.connect, without its signal: polls the path until some mpv listens there
      let listening = false;
      daemon.connect = async socketPath => {
        while (!listening) await new Promise(resolve => setTimeout(resolve, 2));
        const client = new FakeMpvClient();
        clients.push({ socketPath, client });
        return client;
      };
      clients.length = 0;
      spawned[0].child.exit(1);
      await launches(spawned, 2);
      spawned[1].child.exit(1);
      await launches(spawned, 3);
      listening = true;
      await until(() => clients.length === 2 && daemon.screens.get('DP-3').starting === null);
      await tick();
      const open = clients.filter(({ client }) => !client.closed);
      expect(open).to.have.length(1);
      expect(daemon.screens.get('DP-3').client).to.equal(open[0].client);
      expect(clients.filter(({ client }) => loads(client))).to.deep.equal(open);
      await daemon.stop();
    });

    it('starts mpv again within the budget when it dies after the connect, rather than waiting for the retry', async () => {
      layout = LISTMONITORS_ONE;
      const daemon = makeDaemon({ giveUpRetry: 600_000 });
      await daemon.start();
      let dying = true;
      daemon.connect = async socketPath => {
        const client = new FakeMpvClient();
        clients.push({ socketPath, client });
        if (dying) {
          dying = false;
          const { child } = spawned.at(-1);
          // The socket closes first, the exit is reported a moment later
          client.observeProperty = async () => {
            client.closed = true;
            setTimeout(() => child.exit(1), 5);
            throw new Error('mpv connection closed');
          };
        }
        return client;
      };
      spawned[0].child.exit(1);
      await launches(spawned, 3);
      await until(() => daemon.screens.get('DP-3')?.starting === null);
      expect(spawned).to.have.length(3);
      expect(daemon.givenUp.size).to.equal(0);
      expect(daemon.screens.get('DP-3').restarts).to.have.length(2);
      await daemon.stop();
    });

    it('gives a monitor up after its restarts when every mpv dies while starting', async () => {
      layout = LISTMONITORS_ONE;
      const daemon = makeDaemon({ giveUpRetry: 600_000 });
      await daemon.start();
      daemon.connect = () => new Promise(() => {});
      spawned[0].child.exit(1);
      for (let count = 2; count <= 6; count++) {
        await launches(spawned, count);
        await tick();
        spawned[count - 1].child.exit(1);
      }
      await until(() => daemon.givenUp.has('DP-3'));
      expect(spawned).to.have.length(6);
      expect(daemon.givenUp.get('DP-3').exhausted).to.equal(true);
      // A monitor check keeps to the retry time instead of five more restarts each time
      await daemon.checkMonitors();
      expect(spawned).to.have.length(6);
      await daemon.stop();
    });

    it('ends only its own mpv when a start fails after its screen was replaced', async () => {
      layout = LISTMONITORS_ONE;
      const daemon = makeDaemon({ giveUpRetry: 600_000 });
      await daemon.start();
      const monitor = daemon.monitors.get('DP-3');
      await daemon.controls.stopWallpapers();
      let fail;
      daemon.connect = () => new Promise((resolve, reject) => { fail = reject; });
      const starting = daemon.startWallpaper(monitor);
      await until(() => fail);
      const there = { monitor, child: new FakeChild(5000), client: new FakeMpvClient(), socketPath: path.join(tempDir, 'DP-3.sock') };
      daemon.screens.set('DP-3', there);
      await fs.writeFile(there.socketPath, '');
      fail(new Error('Cannot connect to mpv'));
      expect(await starting).to.equal(true);
      expect(daemon.screens.get('DP-3')).to.equal(there);
      expect(kills.some(([pid]) => pid === -5000)).to.equal(false);
      expect(fs.existsSync(there.socketPath)).to.equal(true);
      expect(daemon.givenUp.size).to.equal(0);
      await daemon.stop();
    });

    it('starts a given-up monitor on start --wallpaper with the wallpaper already on', async () => {
      const daemon = makeDaemon({ giveUpRetry: 600_000 });
      await daemon.start();
      connectError = new Error('Cannot connect to mpv');
      spawned[0].child.exit(1);
      await until(() => daemon.givenUp.size);
      connectError = null;
      await fs.writeJson(controlRequestPath(tempDir, 'a'), { pid: process.pid, wallpaper: true });
      await daemon.applyControl();
      expect(daemon.screens.size).to.equal(2);
      expect(daemon.givenUp.size).to.equal(0);
      expect(daemon.retries.size).to.equal(0);
      await daemon.stop();
    });

    it('gives up after repeated exits within a minute', async () => {
      const daemon = makeDaemon();
      await daemon.start();

      // Each exit within the budget brings another launch, however long the machine takes
      for (let i = 0; i < 5; i++) {
        const launched = spawned.length;
        spawned[launched - 1].child.exit(1);
        for (let waited = 0; spawned.length === launched && waited < 5000; waited += 5) {
          await new Promise(resolve => setTimeout(resolve, 5));
        }
      }
      expect(spawned).to.have.length(2 + 5);

      // The sixth gets none
      spawned[spawned.length - 1].child.exit(1);
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(spawned).to.have.length(2 + 5);
      await daemon.stop();
    });

    it('notifies its start and stop with its version, unless display.notify is off', async () => {
      const { version } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
      lifecycleNotifications.length = 0;
      let daemon = makeDaemon();
      await daemon.start();
      await daemon.stop();
      expect(lifecycleNotifications).to.deep.equal([`backdrop ${version} started`, `backdrop ${version} stopped`]);
      lifecycleNotifications.length = 0;
      config.set('display.notify', 'off');
      daemon = makeDaemon();
      await daemon.start();
      await daemon.stop();
      expect(lifecycleNotifications).to.deep.equal([]);
    });

    it('notifies when it gives up on a monitor', async () => {
      notifications.length = 0;
      const daemon = makeDaemon();
      await daemon.start();
      for (let i = 0; i < 6; i++) {
        const launched = spawned.length;
        spawned[launched - 1].child.exit(1);
        for (let waited = 0; spawned.length === launched && waited < 200; waited += 5) {
          await new Promise(resolve => setTimeout(resolve, 5));
        }
      }
      expect(notifications).to.have.length(1);
      expect(notifications[0].at(-1)).to.include('given up');
      await daemon.stop();
    });

    it('drops a given-up monitor from its screens and tries it again later', async () => {
      const daemon = makeDaemon({ giveUpRetry: 30 });
      await daemon.start();
      const name = [...daemon.screens.keys()][0];
      const exits = () => [...daemon.screens.values()].find(screen => screen.monitor.name === name);
      for (let i = 0; i < 6; i++) {
        const screen = exits();
        if (!screen) break;
        screen.child.exit(1);
        for (let waited = 0; exits() === screen && waited < 500; waited += 5) await new Promise(resolve => setTimeout(resolve, 5));
      }
      // Given up: no screen, and state.json names no socket for it
      expect(daemon.screens.has(name)).to.equal(false);
      const launched = spawned.length;
      for (let waited = 0; !daemon.screens.has(name) && waited < 2000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
      expect(daemon.screens.has(name)).to.equal(true);
      expect(spawned.length).to.be.greaterThan(launched);
      await daemon.stop();
    });

    it('shows a given-up monitor with its retry time in state.json, and tries it at once on request', async () => {
      const daemon = makeDaemon({ giveUpRetry: 60_000 });
      await daemon.start();
      const name = [...daemon.screens.keys()][0];
      const exits = () => [...daemon.screens.values()].find(screen => screen.monitor.name === name);
      for (let i = 0; i < 6; i++) {
        const screen = exits();
        if (!screen) break;
        screen.child.exit(1);
        for (let waited = 0; exits() === screen && waited < 500; waited += 5) await new Promise(resolve => setTimeout(resolve, 5));
      }
      expect(daemon.screens.has(name)).to.equal(false);
      await daemon.writeState();
      const given = (await readState(tempDir)).monitors.find(monitor => monitor.name === name).given_up;
      expect(Date.parse(given.retry_at) - Date.parse(given.at)).to.equal(60_000);
      expect(await daemon.retryNow('HDMI-9').catch(error => error.message)).to.include('No monitor HDMI-9');
      await daemon.retryNow();
      expect(daemon.screens.has(name)).to.equal(true);
      expect(daemon.retries.has(name)).to.equal(false);
      expect((await readState(tempDir)).monitors.find(monitor => monitor.name === name).given_up).to.equal(null);
      expect(await daemon.retryNow().catch(error => error.message)).to.equal('No wallpaper or visualizer was given up');
      await daemon.stop();
    });

    it('tries a given-up monitor again when the retry itself fails to start', async () => {
      const daemon = makeDaemon({ giveUpRetry: 30 });
      await daemon.start();
      const name = [...daemon.screens.keys()][0];
      const exits = () => [...daemon.screens.values()].find(screen => screen.monitor.name === name);
      for (let i = 0; i < 6; i++) {
        const screen = exits();
        if (!screen) break;
        screen.child.exit(1);
        for (let waited = 0; exits() === screen && waited < 500; waited += 5) await new Promise(resolve => setTimeout(resolve, 5));
      }
      expect(daemon.screens.has(name)).to.equal(false);
      // The first retry cannot reach mpv; the one after it can
      connectError = new Error('Cannot connect to mpv');
      const launched = spawned.length;
      for (let waited = 0; spawned.length === launched && waited < 2000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
      for (let waited = 0; !daemon.retries.has(name) && waited < 2000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
      expect(daemon.screens.has(name)).to.equal(false);
      connectError = null;
      for (let waited = 0; !daemon.screens.has(name) && waited < 2000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
      expect(daemon.screens.has(name)).to.equal(true);
      await daemon.stop();
      expect(daemon.retries.size).to.equal(0);
    });

    it('pipes the wallpaper process output and puts its last lines in the exit warning', async () => {
      const warnings = [];
      const logger = { ...silentLogger, warn: (message, meta) => warnings.push({ message, meta }) };
      const daemon = makeDaemon({
        logger,
        spawn: (file, args, options) => {
          const child = new FakeChild(1000 + spawned.length);
          child.stdout = new PassThrough();
          child.stderr = new PassThrough();
          spawned.push({ file, args, options, child });
          return child;
        }
      });
      await daemon.start();
      expect(spawned[0].options.stdio).to.deep.equal(['ignore', 'pipe', 'pipe']);

      spawned[0].child.stderr.write('X Error of failed request:  BadMatch\n');
      await tick();
      spawned[0].child.exit(1);
      await new Promise(resolve => setTimeout(resolve, 20));

      const exited = warnings.find(w => w.message === 'mpv exited, restarting');
      expect(exited.meta.output).to.deep.equal(['X Error of failed request:  BadMatch']);
      await daemon.stop();
    });

    describe('when mpv opens no file', () => {
      const mpvKills = index => kills.filter(([pid, signal]) => signal === 'SIGKILL' && Math.abs(pid) === spawned[index].child.pid);

      beforeEach(() => {
        db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/1.mp4', width: 2560, height: 1920 });
      });

      it('kills it once the wait is over, so the restart path tries again', async () => {
        // The second monitor opens its file as soon as the daemon observes the path, inside its own start: emitted
        // after start() resolved, a start slower than the 20 ms wait under load had it killed too (2026-11-22)
        const daemon = makeDaemon({
          firstFileTimeout: 20,
          connect: async socketPath => {
            const client = new FakeMpvClient();
            const opens = clients.length === 1;
            clients.push({ socketPath, client });
            const observe = client.observeProperty.bind(client);
            client.observeProperty = async (id, name) => {
              await observe(id, name);
              if (opens && name === 'path') client.emit('property-change', { name: 'path', data: '/m/1.mp4' });
            };
            return client;
          }
        });
        await daemon.start();
        for (let waited = 0; !mpvKills(0).length && waited < 2000; waited += 5) {
          await new Promise(resolve => setTimeout(resolve, 5));
        }

        expect(mpvKills(0)).to.have.length(1);
        expect(mpvKills(1)).to.have.length(0);
        await daemon.stop();
      });

      describe('but draws no frame', () => {
        // Every mpv opens its file as soon as the daemon observes the path; DP-1's answer vo-configured with drawn
        // (false: its video output failed to start), the other monitor's with true
        function opening(drawn) {
          return makeDaemon({
            firstFileTimeout: 20,
            connect: async socketPath => {
              const own = socketPath.endsWith('DP-1.sock');
              const client = new FakeMpvClient(drawn === undefined && own ? {} : { 'vo-configured': own ? drawn : true });
              clients.push({ socketPath, client });
              const observe = client.observeProperty.bind(client);
              client.observeProperty = async (id, name) => {
                await observe(id, name);
                if (name === 'path') client.emit('property-change', { name: 'path', data: '/m/1.mp4' });
              };
              return client;
            }
          });
        }
        const settled = async daemon => {
          for (let waited = 0; waited < 2000; waited += 5) {
            const screen = daemon.screens.get('DP-1');
            if (screen?.firstFrame) return screen.firstFrame;
            await new Promise(resolve => setTimeout(resolve, 5));
          }
          throw new Error('the first frame was never checked');
        };

        it('kills an mpv that opened a file but set up no video output, and not one that did', async () => {
          const daemon = opening(false);
          await daemon.start();
          await settled(daemon);
          expect(mpvKills(0)).to.have.length(1);
          expect(mpvKills(1)).to.have.length(0);
          await daemon.stop();
        });

        it('leaves the restarted one running with a notification when it draws nothing either', async () => {
          notifications.length = 0;
          const daemon = opening(false);
          await daemon.start();
          await settled(daemon);
          const first = daemon.screens.get('DP-1');
          spawned[0].child.exit(null, 'SIGKILL');
          await launches(spawned, 3);
          for (let waited = 0; daemon.screens.get('DP-1') === first && waited < 2000; waited += 5) {
            await new Promise(resolve => setTimeout(resolve, 5));
          }
          await settled(daemon);

          // spawned[2] is DP-1's second mpv
          expect(mpvKills(2)).to.have.length(0);
          expect(notifications).to.have.length(1);
          expect(notifications[0].at(-1)).to.equal("The wallpaper on DP-1 shows nothing: mpv opened a file but drew no frame, twice; see backdrop's log");
          await daemon.stop();
        });

        it('waits for a stream from when it opens, however long its server takes to answer', async () => {
          const url = 'https://a.example/live';
          const daemon = makeDaemon({
            firstFileTimeout: 20,
            connect: async socketPath => {
              const client = new FakeMpvClient({ 'vo-configured': !socketPath.endsWith('DP-1.sock') });
              clients.push({ socketPath, client });
              const observe = client.observeProperty.bind(client);
              client.observeProperty = async (id, name) => {
                await observe(id, name);
                if (name === 'path') client.emit('property-change', { name: 'path', data: url });
              };
              return client;
            }
          });
          daemon.wallpaperPresetOn = () => ({ name: 'rain', mode: 'video', filter: null, streams: [{ url, title: null, speed: 1 }], shuffle: false });
          await daemon.start();
          const screen = daemon.screens.get('DP-1');
          for (let waited = 0; !screen.awaitingStream && waited < 2000; waited += 5) await new Promise(resolve => setTimeout(resolve, 5));
          await new Promise(resolve => setTimeout(resolve, 30));
          expect(screen.firstFrame).to.equal(undefined);
          expect(mpvKills(0)).to.have.length(0);
          // Open and still nothing drawn: started again like any other
          screen.client.emit('file-loaded', {});
          await settled(daemon);
          expect(mpvKills(0)).to.have.length(1);
          await daemon.stop();
        });

        it('leaves it alone when mpv cannot say whether it drew', async () => {
          const daemon = opening(undefined);
          await daemon.start();
          await settled(daemon);
          expect(mpvKills(0)).to.have.length(0);
          await daemon.stop();
        });
      });

      it('waits for nothing without media to show', async () => {
        db.close();
        db = new DatabaseManager();
        db.initialize(':memory:');
        const daemon = makeDaemon({ firstFileTimeout: 10 });
        await daemon.start();
        await new Promise(resolve => setTimeout(resolve, 40));
        expect(kills.filter(([, signal]) => signal === 'SIGKILL')).to.have.length(0);
        await daemon.stop();
      });

      it('stops waiting when the daemon stops', async () => {
        const daemon = makeDaemon({ firstFileTimeout: 30 });
        await daemon.start();
        await daemon.stop();
        const before = kills.length;
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(kills).to.have.length(before);
      });
    });
  });

  describe('unplayable files', () => {
    const playlist = [
      { filename: '/media/a.mp4', id: 1 },
      { filename: '/gone/b.mp4', id: 2 },
      { filename: '/gone/c.mp4', id: 3, current: true }
    ];
    const settle = () => new Promise(resolve => setTimeout(resolve, 10));
    const removals = client => client.commands.filter(cmd => cmd[0] === 'playlist-remove');

    it('drops the failed entry by its playlist id and ignores normal ends', async () => {
      const daemon = makeDaemon();
      await daemon.start();
      const { client } = clients[0];
      client.properties.playlist = playlist.map(entry => ({ ...entry }));

      client.emit('end-file', { event: 'end-file', reason: 'eof', playlist_entry_id: 1 });
      client.emit('end-file', { event: 'end-file', reason: 'error', playlist_entry_id: 3, file_error: 'loading failed' });
      await settle();

      expect(removals(client)).to.deep.equal([['playlist-remove', 2]]);
      expect(removals(clients[1].client)).to.deep.equal([]);
      await daemon.stop();
    });

    it('loads the playlist again once the folder of files that all failed is back', async () => {
      let there = false;
      const daemon = makeDaemon({ fileRetry: { delay: 20, maxDelay: 20, exists: async () => there } });
      await daemon.start();
      const { client } = clients[0];
      const screen = [...daemon.screens.values()][0];
      let loads = 0;
      daemon.loadScreenPlaylist = async () => { loads++; return 1; };
      client.properties.playlist = [{ filename: '/gone/b.mp4', id: 2, current: true }];
      client.emit('end-file', { event: 'end-file', reason: 'error', playlist_entry_id: 2, file_error: 'loading failed' });
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(screen.files?.tries).to.be.above(1);
      expect(loads, 'the folder is away').to.equal(0);
      there = true;
      for (let waited = 0; !loads && waited < 2000; waited += 10) await settle();
      expect(loads).to.equal(1);
      daemon.fileRetry.played(screen);
      expect(screen.files).to.equal(null);
      await daemon.stop();
    });

    it('serializes removals so later failures use fresh indexes', async () => {
      const daemon = makeDaemon();
      await daemon.start();
      const { client } = clients[0];
      // The fake mpv applies each removal to its playlist
      client.properties.playlist = playlist.map(entry => ({ ...entry }));

      client.emit('end-file', { event: 'end-file', reason: 'error', playlist_entry_id: 2 });
      client.emit('end-file', { event: 'end-file', reason: 'error', playlist_entry_id: 3 });
      client.emit('end-file', { event: 'end-file', reason: 'error', playlist_entry_id: 3 });
      for (let waited = 0; removals(client).length < 2 && waited < 2000; waited += 10) await settle();
      await settle();

      expect(removals(client)).to.deep.equal([['playlist-remove', 1], ['playlist-remove', 1]]);
      expect(client.properties.playlist.map(entry => entry.id)).to.deep.equal([1]);
      await daemon.stop();
    });

    it('logs instead of throwing when the playlist cannot be read', async () => {
      const warnings = [];
      const daemon = makeDaemon({ logger: { ...silentLogger, warn: (message) => warnings.push(message) } });
      await daemon.start();
      delete clients[0].client.properties.playlist;

      clients[0].client.emit('end-file', { event: 'end-file', reason: 'error', playlist_entry_id: 1 });
      await settle();

      expect(warnings).to.include('Failed to drop unplayable file');
      await daemon.stop();
    });
  });

  describe('health checks', () => {
    it('waits 15 s for mpv on loads but only 5 s on a health check', async () => {
      const options = [];
      const daemon = makeDaemon({
        connect: async (socketPath, connectOptions) => {
          options.push(connectOptions);
          const client = new FakeMpvClient();
          clients.push({ socketPath, client });
          return client;
        }
      });
      await daemon.start();
      expect(options[0]).to.include({ timeout: 15000 });
      const asked = [];
      const { client } = clients.at(-1);
      const getProperty = client.getProperty.bind(client);
      client.getProperty = (name, propertyOptions) => {
        asked.push([name, propertyOptions]);
        return getProperty(name);
      };
      const frozen = [];
      daemon.visualizers.checkFrozen = () => frozen.push(true);
      await daemon.checkHealth();
      expect(frozen).to.have.length(1);
      expect(asked[0]).to.deep.equal(['pid', { timeout: 5000 }]);
      await daemon.stop();
    });


    it('kills an mpv that misses two checks in a row, and resets on success', async () => {
      const daemon = makeDaemon();
      await daemon.start();
      const { client } = clients[0];

      delete client.properties.pid;
      await daemon.checkHealth();
      client.properties.pid = 4242;
      await daemon.checkHealth();
      delete client.properties.pid;
      await daemon.checkHealth();
      expect(kills).to.deep.equal([]);

      await daemon.checkHealth();
      expect(kills).to.deep.equal([[-1000, 'SIGKILL']]);

      // The kill makes mpv exit, and the normal restart path takes over
      spawned[0].child.exit(null, 'SIGKILL');
      // The relaunch itself: a fixed 20 ms missed it once on a busy machine
      await launches(spawned, 3);
      expect(spawned).to.have.length(3);
      await daemon.stop();
    });

    it('drops an item from every playlist once mpv hangs on it a second time, until the daemon restarts', async () => {
      notifications.length = 0;
      const hanging = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/hangs.mp4', width: 2560, height: 1920 });
      db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/fine.mp4', width: 2560, height: 1920 });
      const daemon = makeDaemon();
      await daemon.start();
      const loaded = client => client.commands.filter(command => command[0] === 'loadfile').map(command => command[1]).sort();
      const other = clients[1].client;
      other.properties.playlist = [{ id: 1, filename: '/m/fine.mp4' }, { id: 2, filename: '/m/hangs.mp4', current: true }];

      // Hangs while the item plays, twice in a row: killed for not answering
      async function hang(client) {
        client.emit('property-change', { name: 'path', data: '/m/hangs.mp4' });
        await tick();
        delete client.properties.pid;
        await daemon.checkHealth();
        await daemon.checkHealth();
      }

      await hang(clients[0].client);
      expect(kills).to.have.length(1);
      expect(daemon.dropped.size).to.equal(0);
      spawned[0].child.exit(null, 'SIGKILL');
      await launches(spawned, 3);
      // One hang may pass: the restart still plays the item
      const restarted = clients.at(-1).client;
      expect(loaded(restarted)).to.deep.equal(['/m/fine.mp4', '/m/hangs.mp4']);

      await hang(restarted);
      expect(kills).to.have.length(2);
      expect([...daemon.dropped]).to.deep.equal([hanging]);
      expect(notifications.some(args => args.some(arg => /^Dropped #\d+ from the wallpaper/.test(arg)))).to.equal(true);
      await tick();
      expect(other.commands).to.deep.include(['playlist-remove', 1]);
      // onHung does not wait for its state write: a tick is too short on a slow runner
      await daemon.stateWrite;
      expect((await readState(tempDir)).dropped).to.deep.equal([hanging]);

      spawned[2].child.exit(null, 'SIGKILL');
      await launches(spawned, 4);
      expect(loaded(clients.at(-1).client)).to.deep.equal(['/m/fine.mp4']);
      await daemon.stop();
    });

    it('leaves out the items earlier runs dropped for hanging while their file is the same, until retry --hung', async () => {
      const kept = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/hangs.mp4', width: 2560, height: 1920 });
      const changed = db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/changed.mp4', width: 2560, height: 1920 });
      db.addMedia({ kind: 'video', source: 'local', source_id: 3, path: '/m/fine.mp4', width: 2560, height: 1920 });
      // The files are missing here: a stamp of nulls is the one they have now, and the changed one had another
      db.recordHang(kept);
      db.recordHang(kept);
      db.recordHang(changed, { size: 5, mtimeMs: 1 });
      db.recordHang(changed, { size: 5, mtimeMs: 1 });
      const daemon = makeDaemon();
      await daemon.start();
      const loaded = client => client.commands.filter(command => command[0] === 'loadfile').map(command => command[1]).sort();
      expect([...daemon.dropped]).to.deep.equal([kept]);
      expect(loaded(clients[0].client)).to.deep.equal(['/m/changed.mp4', '/m/fine.mp4']);
      expect(db.hungMedia().map(row => row.media_id)).to.deep.equal([kept]);
      expect((await readState(tempDir)).dropped).to.deep.equal([kept]);

      db.clearHangs();
      await daemon.controls.applyRequest({ hung_clear: true });
      expect([...daemon.dropped]).to.deep.equal([]);
      expect(loaded(clients[0].client)).to.include('/m/hangs.mp4');
      expect((await readState(tempDir)).dropped).to.deep.equal([]);
      await daemon.stop();
    });

    it('brings back a dropped item once its file or one of its copies changes, while it runs', async () => {
      const file = path.join(tempDir, 'hangs.mp4');
      fs.writeFileSync(file, 'one');
      const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: file, width: 2560, height: 1920, sha256: 'abc', speed: 1 });
      db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/fine.mp4', width: 2560, height: 1920 });
      const daemon = makeDaemon();
      const paths = daemon.config.get().paths;
      const stamp = itemStamp(db.getMedia(id), paths);
      db.recordHang(id, stamp);
      db.recordHang(id, stamp);
      await daemon.start();
      expect([...daemon.dropped]).to.deep.equal([id]);
      // Unchanged: still out
      await daemon.recheckHangs();
      expect([...daemon.dropped]).to.deep.equal([id]);
      // A reversed copy made again is a change too
      fs.mkdirSync(paths.bounce, { recursive: true });
      fs.writeFileSync(reversedPath(db.getMedia(id), paths.bounce), 'reversed');
      expect(itemStamp(db.getMedia(id), paths)).to.not.deep.equal(stamp);
      await daemon.recheckHangs();
      expect([...daemon.dropped]).to.deep.equal([]);
      expect(db.hungMedia()).to.deep.equal([]);
      expect(clients[0].client.commands.filter(command => command[0] === 'loadfile').map(command => command[1])).to.include(file);
      await daemon.stop();
    });

    it('forgets a hang short of a drop once the item plays through', async () => {
      let clock = 0;
      const daemon = makeDaemon({ now: () => clock });
      const a = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/a.mp4', width: 2560, height: 1920 });
      db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/b.mp4', width: 2560, height: 1920 });
      db.recordHang(a);
      await daemon.start();
      const { client } = clients[0];
      client.emit('property-change', { name: 'path', data: '/m/a.mp4' });
      await tick();
      clock += 10_000;
      client.emit('property-change', { name: 'path', data: '/m/b.mp4' });
      await tick();
      expect(db.hungMedia().map(row => row.media_id)).to.deep.equal([a]);
      client.emit('property-change', { name: 'path', data: '/m/a.mp4' });
      await tick();
      clock += 60_000;
      client.emit('property-change', { name: 'path', data: '/m/b.mp4' });
      await tick();
      expect(db.hungMedia()).to.deep.equal([]);
      await daemon.stop();
    });

    it('samples mpv CPU per monitor and charges only intervals an item played through', async () => {
      let clock = 0;
      let ticks = 0;
      const procStat = () => `4242 (mpv) S ${'0 '.repeat(10)}${ticks} 0 0 0`;
      const warnings = [];
      const daemon = makeDaemon({
        now: () => clock, readFile: async () => procStat(),
        logger: { ...silentLogger, warn: (message, meta) => warnings.push([message, meta]) }
      });
      await daemon.start();
      const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/4k.mp4', width: 3840, height: 2160 });
      const { client } = clients[0];
      client.properties['hwdec-current'] = 'no';
      client.emit('property-change', { name: 'path', data: '/m/4k.mp4' });
      await tick();

      await daemon.checkHealth();
      clock += 30_000; ticks += 1200;
      await daemon.checkHealth();
      clock += 30_000; ticks += 600;
      await daemon.checkHealth();
      expect(db.getPlaybackStats(id)).to.include({ seconds: 60, cpu_seconds: 18, hwdec: 'no' });
      const [monitor] = (await readState(tempDir)).monitors;
      expect(monitor).to.include({ cpu: 30, hwdec: 'no' });
      expect(warnings.filter(([message]) => message === 'Video above 1080p is decoded in software')).to.have.length(1);

      // A new item mid-interval: the interval counts for the monitor average but for neither item
      clock += 10_000;
      client.emit('property-change', { name: 'path', data: '/elsewhere.mp4' });
      await tick();
      clock += 20_000; ticks += 300;
      await daemon.checkHealth();
      expect(db.getPlaybackStats(id).seconds).to.equal(60);
      await daemon.stop();
    });

    it('queues state writes, so concurrent ones never interleave in the file', async () => {
      const daemon = makeDaemon();
      await daemon.start();
      await Promise.all(Array.from({ length: 8 }, () => daemon.writeState()));
      const state = await fs.readJson(path.join(tempDir, 'state.json'));
      expect(state.monitors.map(monitor => monitor.name)).to.deep.equal(['DP-1', 'HDMI-1']);
      await daemon.stop();
    });

    it('records the GPU memory each mpv holds at a health check in the state', async () => {
      const asked = [];
      let bytes = 512 * 1024 ** 2;
      const procStat = () => `4242 (mpv) S ${'0 '.repeat(10)}0 0 0 0`;
      const daemon = makeDaemon({ readFile: async () => procStat(), gpuMemory: async pid => { asked.push(pid); return bytes; } });
      await daemon.start();
      await daemon.checkHealth();
      expect(asked).to.deep.equal([4242, 4242]);
      expect((await fs.readJson(path.join(tempDir, 'state.json'))).monitors.map(monitor => monitor.gpuMemory)).to.deep.equal([bytes, bytes]);

      // An unreadable /proc leaves it unknown rather than failing the check
      bytes = null;
      daemon.gpuMemory = async () => { throw new Error('EACCES'); };
      await daemon.checkHealth();
      expect((await fs.readJson(path.join(tempDir, 'state.json'))).monitors.map(monitor => monitor.gpuMemory)).to.deep.equal([null, null]);
      expect(kills).to.deep.equal([]);
      await daemon.stop();
    });

    it('skips a monitor whose mpv is not connected yet, as during a restart for a hotplug', async () => {
      const warns = [];
      const daemon = makeDaemon({ logger: { ...silentLogger, warn: message => warns.push(message) } });
      await daemon.start();
      const screen = [...daemon.screens.values()][0];
      const { client } = screen;
      screen.client = null;
      await daemon.checkHealth();
      expect(warns).to.not.include('mpv health check failed');
      expect(screen.healthFailures ?? 0).to.equal(0);
      screen.client = client;
      await daemon.stop();
    });

    it('skips monitors whose process already exited', async () => {
      const daemon = makeDaemon({ restartDelay: 1000 });
      await daemon.start();
      delete clients[0].client.properties.pid;
      spawned[0].child.exit(1);

      await daemon.checkHealth();
      await daemon.checkHealth();

      // The exit ends what is left of its group, once; the health checks signal nothing
      expect(kills).to.deep.equal([[-1000, 'SIGKILL']]);
      await daemon.stop();
    });

    it('ends the rest of xwinwrap\'s process group when it exits on its own, so its mpv does not live on', async () => {
      const daemon = makeDaemon({ restartDelay: 1000 });
      await daemon.start();
      spawned[1].child.exit(1);
      await tick();
      expect(kills).to.deep.equal([[-1001, 'SIGKILL']]);
      await daemon.stop();
    });

    it('runs on a timer that stop clears', async () => {
      const daemon = makeDaemon({ healthInterval: 5 });
      await daemon.start();
      await new Promise(resolve => setTimeout(resolve, 30));
      const checks = () => clients[0].client.commands.filter(cmd => cmd[1] === 'pid').length;
      expect(checks()).to.be.greaterThan(1);

      await daemon.stop();
      const after = checks();
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(checks()).to.equal(after);
    });
  });

  describe('monitor hotplug', () => {
    // Children exit when signalled, as real ones do, instead of on a timer
    const exitOnKill = { kill: (pid, signal) => {
      kills.push([pid, signal]);
      spawned.find(({ child }) => child.pid === -pid && child.exitCode === null)?.child.exit(0, signal);
    } };
    const THREE = LISTMONITORS_TWO + 'DP-2 connected 3840x2160+3640+0\n';
    const sockets = async () => (await readState(tempDir)).monitors.map(m => m.name);

    it('starts a newly attached monitor and records it in the state', async () => {
      const daemon = makeDaemon();
      await daemon.start();
      layout = THREE;

      await daemon.checkMonitors();

      expect(spawned).to.have.length(3);
      expect(spawned[2].args).to.include('3840x2160+3640+0');
      expect(await sockets()).to.deep.equal(['DP-1', 'HDMI-1', 'DP-2']);
      await daemon.stop();
    });

    it('has the automatic preset decide again for a changed layout or primary monitor, and only then', async () => {
      const daemon = makeDaemon(exitOnKill);
      await daemon.start();
      const decide = sinon.stub(daemon.autoPreset, 'decide').resolves();
      await daemon.checkMonitors();
      expect(decide.callCount).to.equal(0);
      layout = THREE;
      await daemon.checkMonitors();
      expect(decide.callCount).to.equal(1);
      await daemon.stop();
    });

    it('stops a removed monitor without treating its exit as a crash', async () => {
      const daemon = makeDaemon(exitOnKill);
      await daemon.start();
      layout = 'Screen 0: minimum 8 x 8\nDP-1 connected primary 2560x1440+0+0\n';

      await daemon.checkMonitors();
      await new Promise(resolve => setTimeout(resolve, 20));

      expect(kills).to.deep.include([-1001, 'SIGTERM']);
      expect(spawned).to.have.length(2);
      expect(await sockets()).to.deep.equal(['DP-1']);
      await daemon.stop();
    });

    it('respawns a monitor whose resolution or position changed', async () => {
      const daemon = makeDaemon(exitOnKill);
      await daemon.start();
      layout = LISTMONITORS_TWO.replace('2560x1440+0+0', '3840x2160+0+0').replace('+2560+0', '+3840+0');

      await daemon.checkMonitors();

      expect(spawned.slice(2).map(({ args }) => args.find(arg => /^\d+x\d+\+/.test(arg)))).to.deep.equal(['3840x2160+0+0', '1080x1920+3840+0']);
      expect((await readState(tempDir)).monitors.find(m => m.name === 'DP-1')).to.include({ width: 3840, height: 2160 });
      await daemon.stop();
    });

    it('leaves the layout alone on an empty or failed xrandr read, and when nothing changed', async () => {
      const warnings = [];
      const daemon = makeDaemon({ logger: { ...silentLogger, warn: message => warnings.push(message) } });
      await daemon.start();

      await daemon.checkMonitors();
      layout = 'Screen 0: minimum 8 x 8\n';
      await daemon.checkMonitors();
      layout = new Error('Can\'t open display');
      await daemon.checkMonitors();

      expect(spawned).to.have.length(2);
      expect(kills).to.deep.equal([]);
      expect(warnings).to.include.members(['No active monitors reported, keeping the current layout', 'Cannot read monitor layout']);
      await daemon.stop();
    });

    it('only manages configured monitors and picks one up again when it returns', async () => {
      config.set('display.monitors', ['HDMI-1']);
      const daemon = makeDaemon(exitOnKill);
      await daemon.start();
      layout = 'Screen 0: minimum 8 x 8\nDP-1 connected primary 2560x1440+0+0\n';
      await daemon.checkMonitors();
      expect(daemon.screens.size).to.equal(0);

      layout = LISTMONITORS_TWO;
      await daemon.checkMonitors();

      expect(spawned).to.have.length(2);
      expect(spawned[1].args).to.include('1080x1920+2560+0');
      await daemon.stop();
    });

    it('does not let a crash restart and a layout change both manage the same monitor', async () => {
      const daemon = makeDaemon({ ...exitOnKill, restartDelay: 10 });
      await daemon.start();
      spawned[1].child.exit(1);
      layout = 'Screen 0: minimum 8 x 8\nDP-1 connected primary 2560x1440+0+0\n';

      await daemon.checkMonitors();
      await new Promise(resolve => setTimeout(resolve, 30));

      expect(spawned).to.have.length(2);
      expect([...daemon.screens.keys()]).to.deep.equal(['DP-1']);
      await daemon.stop();
    });

    it('stops once started when a signal comes during the start, and forgets its handlers when that fails', async () => {
      const before = process.listenerCount('SIGTERM');
      const daemon = makeDaemon();
      const stop = daemon.stop.bind(daemon);
      const start = daemon.start.bind(daemon);
      let stops = 0;
      daemon.stop = () => { stops++; return stop(); };
      daemon.start = async options => {
        for (const listener of process.listeners('SIGTERM').slice(before)) listener();
        expect(stops).to.equal(0);
        return start(options);
      };
      await daemon.run();
      expect(stops).to.equal(1);
      expect(process.listenerCount('SIGTERM')).to.equal(before);

      const failing = makeDaemon();
      failing.start = async () => { throw new Error('no X'); };
      expect((await failing.run().then(() => null, error => error)).message).to.equal('no X');
      expect(process.listenerCount('SIGTERM')).to.equal(before);
    });

    it('shares one reconciliation between overlapping checks and polls on a timer', async () => {
      const daemon = makeDaemon({ monitorInterval: 5 });
      await daemon.start();
      layout = THREE;
      await Promise.all([daemon.checkMonitors(), daemon.checkMonitors()]);
      expect(spawned).to.have.length(3);

      layout = LISTMONITORS_TWO + 'DP-2 connected 3840x2160+3640+0\nDP-3 connected 1920x1080+7480+0\n';
      await new Promise(resolve => setTimeout(resolve, 40));
      expect(spawned).to.have.length(4);
      await daemon.stop();
    });

    // A watcher stand-in: connected says whether i3's output events are live; options is what the daemon gave it
    const fakeWatcher = connected => {
      const watcher = { connected, started: 0, stopped: 0, options: null };
      watcher.start = () => { watcher.started++; };
      watcher.stop = () => { watcher.stopped++; };
      return watcher;
    };

    it('reads the layout on each output event, and while events are live polls only once the fallback has passed', async () => {
      let reads = 0;
      let time = 0;
      const watcher = fakeWatcher(true);
      const daemon = makeDaemon({
        monitorInterval: 5, monitorFallback: 1000, now: () => time,
        exec: async file => { if (file === 'xrandr') reads++; return layout; },
        watchOutputs: options => { watcher.options = options; return watcher; }
      });
      await daemon.start();
      expect(watcher.started).to.equal(1);
      expect(watcher.options.spawn).to.equal(daemon.spawn);
      const atStart = reads;

      // Ticks find live events and a recent enough check: no xrandr
      await new Promise(resolve => setTimeout(resolve, 40));
      expect(reads).to.equal(atStart);

      layout = THREE;
      await watcher.options.onChange();
      expect(reads).to.equal(atStart + 1);
      expect(spawned).to.have.length(3);

      // Once the fallback has passed since that read, one tick reads again, and the next ones wait another fallback
      time = 1000;
      await new Promise(resolve => setTimeout(resolve, 40));
      expect(reads).to.equal(atStart + 2);

      await daemon.stop();
      expect(watcher.stopped).to.equal(1);
    });

    it('polls on every tick while no output events are live', async () => {
      let reads = 0;
      const daemon = makeDaemon({
        monitorInterval: 5, monitorFallback: 60_000,
        exec: async file => { if (file === 'xrandr') reads++; return layout; },
        watchOutputs: () => fakeWatcher(false)
      });
      await daemon.start();
      try {
        const atStart = reads;
        layout = THREE;
        // A busy machine may be slow to come round
        for (let wait = 0; wait < 300 && (reads < atStart + 3 || spawned.length < 3); wait++) await new Promise(resolve => setTimeout(resolve, 10));
        expect(reads).to.be.at.least(atStart + 3);
        expect(spawned).to.have.length(3);
      } finally {
        // Left running it would go on starting players in the tests after it
        await daemon.stop();
      }
    });

    it('asks xrandr for the current layout, without a probe', async () => {
      const calls = [];
      const daemon = makeDaemon({ exec: async (file, args) => { calls.push([file, ...args]); return layout; } });
      await daemon.start();
      await daemon.checkMonitors();
      expect(calls.filter(([file]) => file === 'xrandr')).to.deep.include(['xrandr', '--current']);
      expect(calls.some(call => call[0] === 'xrandr' && !call.includes('--current'))).to.equal(false);
      expect(calls.flat().some(arg => /^--list/.test(arg))).to.equal(false);
      await daemon.stop();
    });
  });

  describe('visualizer', () => {
    let calls, visualizers;
    beforeEach(() => {
      calls = [];
      visualizers = {
        override: null,
        on: false,
        get active() { return this.override ?? this.on; },
        setEnabled: async on => { calls.push(['visualizer', on]); visualizers.override = on; },
        restackAll: async options => { calls.push(options?.scan ? 'restackAll scan' : 'restackAll'); },
        setPreset: async name => { calls.push(['preset', name]); },
        setMonitorPreset: async (monitor, name) => { calls.push(['monitor preset', monitor, name]); },
        dropMonitorLive: async (monitor, options) => { calls.push(['drop live', monitor, options]); },
        setLive: async (change, options) => {
          if (change?.changes?.opacity === 9) throw new Error('visualizer.opacity must be a number from 0 to 1, not 9');
          calls.push(['live', change, options]);
        },
        configure: async () => { calls.push('configure'); },
        sync: async () => { calls.push('sync'); },
        restack: name => { calls.push(['restack', name]); },
        reload: async () => { calls.push('reload'); },
        stop: async () => { calls.push('stop'); },
        describe: name => (name === 'HDMI-1' ? [{ instance: 'main', module: 'bars', geometry: '1080x480+2560+1440' }] : []),
        summary: () => ({ enabled: true, error: null, generation: calls.filter(call => call === 'configure' || call === 'reload').length })
      };
    });

    const exitOnKill = { kill: (pid, signal) => {
      kills.push([pid, signal]);
      spawned.find(({ child }) => child.pid === -pid && child.exitCode === null)?.child.exit(0, signal);
    } };

    const control = async (daemon, request) => {
      await fs.writeJson(controlPath(tempDir), { pid: process.pid, ...request });
      await daemon.applyControl();
    };

    it('picks the automatic preset when the visualizer is turned on, but not over a preset the same request picks', async () => {
      const daemon = makeDaemon({ visualizers });
      await daemon.start({ visualizer: true });
      daemon.visualizers.setEnabled ??= async () => {};
      const decided = { callCount: 0 };
      daemon.autoPreset.decide = async () => { decided.callCount++; };
      await control(daemon, { visualizer: false });
      await control(daemon, { visualizer: true });
      expect(decided.callCount).to.equal(1);
      await control(daemon, { visualizer: true, preset: 'mine' });
      expect(decided.callCount).to.equal(1);
      await daemon.stop();
    });

    it('restacks every monitor, looking for overlays, on a restack request', async () => {
      const daemon = makeDaemon({ visualizers });
      await daemon.start({ visualizer: true });
      calls.length = 0;
      await control(daemon, { restack: true });
      expect(calls).to.deep.equal(['restackAll scan']);
      await daemon.stop();
    });

    it('applies the visualizer menu\'s requests: a change, a refused one, and a saved preset with the changes dropped', async () => {
      const errors = [];
      let reloaded = 0;
      const daemon = makeDaemon({ visualizers, reloadConfig: async () => { reloaded++; },
        logger: { ...silentLogger, error: (message, meta) => errors.push([message, meta.error]) } });
      await daemon.start({ visualizer: true });
      calls.length = 0;
      await control(daemon, { visualizer_set: { instance: 'main', changes: { opacity: 0.5 } } });
      await control(daemon, { visualizer_set: { instance: 'main', changes: { opacity: 9 } } });
      expect(errors).to.deep.equal([['Visualizer change refused', 'visualizer.opacity must be a number from 0 to 1, not 9']]);
      await control(daemon, { reload_config: true, visualizer_reset: true, preset: 'mine' });
      expect(reloaded).to.equal(1);
      // The reset only records: the preset switch right after it reloads once
      expect(calls.filter(call => Array.isArray(call))).to.deep.equal([
        ['live', { instance: 'main', changes: { opacity: 0.5 } }, undefined],
        ['live', null, { reload: false }],
        ['preset', 'mine']
      ]);
      await control(daemon, { visualizer_reset: true });
      expect(calls.at(-1)).to.deep.equal(['live', null, { reload: true }]);
      // A monitor's own look saved: only its changes dropped, then its new preset applies them
      calls.length = 0;
      await control(daemon, { reload_config: true, visualizer_reset: { monitor: 'HDMI-1' }, monitor_preset: { monitor: 'HDMI-1', preset: 'mine' } });
      expect(calls.filter(call => Array.isArray(call))).to.deep.equal([['drop live', 'HDMI-1', { reload: false }], ['monitor preset', 'HDMI-1', 'mine']]);
      await daemon.stop();
    });

    it('ends a monitor\'s random presets when a person picks one there, not when a restart gives its preset back', async () => {
      const daemon = makeDaemon({ visualizers });
      await daemon.start({ visualizer: true });
      await control(daemon, { random: { what: 'presets', value: 5, monitor: 'HDMI-1' } });
      await control(daemon, { random: { what: 'presets', value: 'song', monitor: 'DP-1' } });
      await control(daemon, { monitor_preset: { monitor: 'HDMI-1', preset: 'ring' } });
      expect(daemon.randomizer.modes.monitors).to.deep.equal({ 'HDMI-1': 5, 'DP-1': 'song' });
      await control(daemon, { monitor_preset: { monitor: 'HDMI-1', preset: 'bars', picked: true } });
      expect(daemon.randomizer.modes.monitors).to.deep.equal({ 'DP-1': 'song' });
      await daemon.randomizer.set('presets', 'off', 'DP-1');
      await daemon.stop();
    });

    it('picks the automatic preset again when a reload brings a changed rule, and not otherwise', async () => {
      let rules = [];
      const daemon = makeDaemon({ visualizers, reloadConfig: async () => { config.get().visualizer = { ...config.get().visualizer, auto: { rules } }; } });
      await daemon.start({ visualizer: true });
      let decided = 0;
      daemon.autoPreset.decide = async () => { decided++; };
      await control(daemon, { reload_config: true });
      expect(decided).to.equal(1);
      await control(daemon, { reload_config: true });
      expect(decided).to.equal(1);
      rules = [{ preset: 'bars' }];
      await daemon.reloadVisualizer();
      expect(decided).to.equal(2);
      await daemon.stop();
    });

    it('starts without wallpapers, tracking monitors for the visualizer, and refuses to start with nothing on', async () => {
      const daemon = makeDaemon({ visualizers });
      await daemon.start({ wallpaper: false, visualizer: true });
      expect(spawned).to.have.length(0);
      expect(visualizers.override).to.be.true;
      const state = await readState(tempDir);
      expect(state).to.include({ wallpaper: false, control: 0 });
      expect(state.monitors.map(monitor => [monitor.name, monitor.socket])).to.deep.equal([['DP-1', null], ['HDMI-1', null]]);
      // Hotplug follows monitors without starting wallpapers
      layout = 'Screen 0: minimum 8 x 8\nDP-1 connected primary 2560x1440+0+0\n';
      await daemon.checkMonitors();
      expect([...daemon.monitors.keys()]).to.deep.equal(['DP-1']);
      expect(spawned).to.have.length(0);
      await daemon.stop();

      let caught;
      try { await makeDaemon({ visualizers }).start({ wallpaper: false, visualizer: false }); } catch (error) { caught = error; }
      expect(caught.message).to.equal('Nothing to show: the wallpaper is off and the visualizer did not start');
      expect(await readState(tempDir)).to.be.null;
    });

    it('switches the wallpaper and visualizer on and off on request, placing the visualizer over new wallpapers', async () => {
      const daemon = makeDaemon({ visualizers, ...exitOnKill });
      await daemon.start({ visualizer: true });
      expect(spawned).to.have.length(2);

      await control(daemon, { wallpaper: false });
      expect(daemon.screens.size).to.equal(0);
      expect(kills.map(kill => kill[1])).to.deep.equal(['SIGTERM', 'SIGTERM']);
      let state = await readState(tempDir);
      expect(state).to.include({ wallpaper: false, control: 1 });
      expect(await fs.pathExists(controlPath(tempDir))).to.be.false;
      // Its own exits are not crashes
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(spawned).to.have.length(2);

      await control(daemon, { wallpaper: true });
      expect(spawned).to.have.length(4);
      expect(calls.at(-1)).to.equal('restackAll');
      state = await readState(tempDir);
      expect(state.monitors.every(monitor => monitor.socket)).to.be.true;

      // A request for another daemon is ignored, but still answered
      await fs.writeJson(controlPath(tempDir), { pid: process.pid + 1, wallpaper: false });
      await daemon.applyControl();
      expect((await readState(tempDir)).control).to.equal(3);
      expect(daemon.wallpaper).to.be.true;

      await control(daemon, { visualizer: false });
      expect(calls).to.deep.include(['visualizer', false]);
      await control(daemon, { wallpaper: false });
      // Neither part is left on, so the daemon stopped
      await daemon.stopped;
      expect(await readState(tempDir)).to.be.null;
      expect(daemon.stopping).to.be.true;
    });

    it('applies every pending request on one signal, oldest first, and lists their ids', async () => {
      const daemon = makeDaemon({ visualizers, ...exitOnKill });
      await daemon.start({ visualizer: true });
      daemon.controls.applyDurations = async () => { throw new Error('durations broke'); };
      // A temporary file is still being written, and is left for its writer to rename
      await fs.writeJson(controlRequestPath(tempDir, '2-b'), { pid: process.pid, visualizer: false });
      await fs.writeJson(controlRequestPath(tempDir, '1-a'), { pid: process.pid, wallpaper: false });
      await fs.writeJson(controlRequestPath(tempDir, '3-c'), { pid: process.pid, durations: true });
      await fs.writeJson(controlPath(tempDir), { pid: process.pid, visualizer: true });
      await fs.writeJson(path.join(tempDir, '.control-4-d.json.tmp'), { pid: process.pid, wallpaper: true });
      await daemon.applyControl();

      // control.json first, then by name: the visualizer turned on, the wallpaper off, then the visualizer off
      // would leave nothing, so the stop check waits until all were applied; 3-c failed and is listed apart, with why
      await daemon.stopped;
      expect(calls.filter(call => Array.isArray(call) && call[0] === 'visualizer')).to.deep.equal([['visualizer', true], ['visualizer', false]]);
      expect(await readState(tempDir)).to.be.null;
      expect(daemon.handledRequests).to.deep.equal(['1-a', '2-b']);
      expect(daemon.failedRequests).to.deep.equal([{ id: '3-c', error: 'durations broke' }]);
      expect(daemon.controlGeneration).to.equal(3);
      expect((await fs.readdir(tempDir)).filter(name => name.includes('control'))).to.deep.equal(['.control-4-d.json.tmp']);
    });

    it('lists handled ids in the state, keeping the latest, and clears old requests on start', async () => {
      await fs.writeJson(controlRequestPath(tempDir, 'stale'), { pid: process.pid, wallpaper: false });
      const daemon = makeDaemon({ visualizers });
      await daemon.start({ visualizer: true });
      expect(await fs.pathExists(controlRequestPath(tempDir, 'stale'))).to.be.false;
      expect((await readState(tempDir)).handled).to.deep.equal([]);
      for (let n = 0; n < 40; n++) {
        await fs.writeJson(controlRequestPath(tempDir, String(n).padStart(2, '0')), { pid: process.pid });
      }
      await daemon.applyControl();
      const { handled, control } = await readState(tempDir);
      expect(handled).to.have.length(32);
      expect([handled[0], handled.at(-1)]).to.deep.equal(['08', '39']);
      expect(control).to.equal(40);
      // A signal with no request still moves the counter older CLIs wait on
      await daemon.applyControl();
      expect((await readState(tempDir)).control).to.equal(41);
      await daemon.stop();
    });


    it('starts it after the wallpapers and records it, with the daemon version, in the state', async () => {
      const daemon = makeDaemon({ visualizers });
      await daemon.start();
      expect(calls).to.deep.equal(['configure', 'sync']);
      const state = await readState(tempDir);
      expect(state.version).to.match(/^\d+\.\d+\.\d+/);
      expect(state.visualizer).to.deep.equal({ enabled: true, error: null, generation: 1, styles: { picked: {}, changes: null } });
      expect(state.monitors.map(monitor => monitor.visualizer)).to.deep.equal([null, { instance: 'main', module: 'bars', geometry: '1080x480+2560+1440' }]);
      expect(state.monitors.map(monitor => monitor.visualizers.length)).to.deep.equal([0, 1]);
      await daemon.stop();
      expect(calls.at(-1)).to.equal('stop');
    });

    // Only the menu's keep holds a preset against the automatic preset; a preset request alone (a try, the CLI) does not
    it('holds a preset for the automatic preset only on a hold request', async () => {
      const daemon = makeDaemon({ visualizers });
      await daemon.start();
      const held = [];
      daemon.autoPreset.pickedByHand = preset => held.push(preset);
      await control(daemon, { preset: 'ring' });
      expect(held).to.deep.equal([]);
      await control(daemon, { hold: 'ring' });
      expect(held).to.deep.equal(['ring']);
      expect(calls.filter(call => call[0] === 'preset')).to.deep.equal([['preset', 'ring']]);
      await daemon.stop();
    });

    it('refuses the screensaver\'s preset on request while the screensaver is off, and takes it while on', async () => {
      const daemon = makeDaemon({ visualizers });
      await daemon.start();
      await control(daemon, { preset: 'screensaver' });
      expect(calls.filter(call => call[0] === 'preset')).to.deep.equal([]);
      // The request is still answered, so its CLI does not wait
      expect((await readState(tempDir)).control).to.equal(1);
      daemon.screensaver.active = { trigger: 'key', since: 0 };
      await control(daemon, { preset: 'screensaver' });
      expect(calls.filter(call => call[0] === 'preset')).to.deep.equal([['preset', 'screensaver']]);
      daemon.screensaver.active = null;
      await daemon.stop();
    });

    it('switches the preset on request, and back to the configured one with null', async () => {
      const daemon = makeDaemon({ visualizers });
      await daemon.start();
      await control(daemon, { preset: 'party' });
      await control(daemon, { preset: null });
      expect(calls.filter(call => call[0] === 'preset')).to.deep.equal([['preset', 'party'], ['preset', null]]);
      expect((await readState(tempDir)).control).to.equal(2);
      await daemon.stop();
    });

    it('follows monitor changes and places it again over a restarted wallpaper', async () => {
      const daemon = makeDaemon({ visualizers });
      await daemon.start();
      spawned[1].child.exit(1);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(calls).to.deep.include(['restack', 'HDMI-1']);
      layout = 'Screen 0: minimum 8 x 8\nDP-1 connected primary 2560x1440+0+0\n';
      await daemon.checkMonitors();
      expect(calls.filter(call => call === 'sync')).to.have.length(2);
      await daemon.stop();
    });

    it('reloads only the visualizer section on SIGHUP, and keeps it when the file no longer parses', async () => {
      let reloads = 0;
      const errors = [];
      const daemon = makeDaemon({
        visualizers, logger: { ...silentLogger, error: message => errors.push(message) },
        reloadConfig: async () => { reloads++; if (reloads === 2) throw new Error('Failed to load config: bad YAML'); }
      });
      await daemon.start();
      await daemon.reloadVisualizer();
      expect(calls.slice(2)).to.deep.equal(['reload']);
      expect((await readState(tempDir)).visualizer.generation).to.equal(2);
      await daemon.reloadVisualizer();
      expect(calls.slice(2)).to.deep.equal(['reload']);
      expect(errors).to.include('Visualizer reload failed, keeping the running one');
      await daemon.stop();
      await daemon.reloadVisualizer();
      expect(reloads).to.equal(2);
    });
  });

  describe('durations', () => {
    it('applies durations next stored to what plays now and to later loads, until cleared', async () => {
      let time = 1_000_000;
      const daemon = makeDaemon({ now: () => time });
      await daemon.start();
      const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/1.mp4', width: 1920, height: 1080, duration: 18 });
      const [screen] = daemon.screens.values();
      screen.media = db.getMedia(id);
      screen.loadedAt = time;
      time += 50_000;

      await fs.writeJson(nextFiltersPath(tempDir), { pid: process.pid, image_duration: 45, video_duration: 120 });
      await fs.writeJson(controlPath(tempDir), { pid: process.pid, durations: true });
      await daemon.applyControl();
      const { client } = clients.find(item => item.socketPath === screen.socketPath);
      expect(client.properties).to.include({ 'image-display-duration': 45, 'loop-file': 3, end: 'none' });
      expect((await readState(tempDir)).control).to.equal(1);
      // Later loads use them too
      expect(daemon.imageDuration()).to.equal(45);
      expect(daemon.videoDuration()).to.equal(120);

      await fs.remove(nextFiltersPath(tempDir));
      await fs.writeJson(controlPath(tempDir), { pid: process.pid, durations: true });
      await daemon.applyControl();
      expect(daemon.imageDuration()).to.equal(config.get().display.image_duration);
      expect(client.properties['image-display-duration']).to.equal(config.get().display.image_duration);
      await daemon.stop();
    });

    it('times the fade out from what is left when a duration changes mid-play', async () => {
      let mono = 1000;
      config.set('display.fade_ms', 1000);
      const image = db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png', width: 4000, height: 4000 });
      const long = db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/long.mp4', duration: 600 });
      const short = db.addMedia({ kind: 'video', source: 'local', source_id: 3, path: '/m/short.mp4', duration: 25 });
      const daemon = makeDaemon({ now: () => mono, monotonic: () => mono });
      await daemon.start();
      const screen = daemon.screens.get('DP-1');
      const schedule = sinon.stub(daemon.wallpaperFade, 'schedule');
      const left = [];
      for (const id of [image, long, short]) {
        await daemon.onFileLoaded(screen, db.getMedia(id).path);
        mono += 40_000;
        await fs.writeJson(nextFiltersPath(tempDir), { pid: process.pid, image_duration: 60, video_duration: 60 });
        schedule.resetHistory();
        await daemon.controls.applyDurations();
        left.push(schedule.args.find(([to]) => to === screen)[1]);
      }
      // 40 s into each: the image and the long video end at 60 s, the short one with its second loop at 50 s
      expect(left).to.deep.equal([20, 20, 10]);
      await daemon.stop();
    });

    it('counts the video duration again from where a video plays when its speed changes', async () => {
      let time = 1_000_000;
      config.set('display.video_duration', 120);
      const daemon = makeDaemon({ now: () => time });
      await daemon.start();
      const short = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/1.mp4', width: 1920, height: 1080, duration: 18 });
      const long = db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/2.mp4', width: 1920, height: 1080, duration: 1800 });
      const [screen] = daemon.screens.values();
      const { client } = clients.find(item => item.socketPath === screen.socketPath);
      const speedTo = async speed => {
        client.emit('property-change', { name: 'speed', data: speed });
        await new Promise(resolve => setTimeout(resolve, 5));
      };
      expect(client.commands).to.deep.include(['observe_property', 4, 'speed']);

      screen.media = db.getMedia(short);
      screen.loadedAt = time;
      // The speed every load sets is the stored one: nothing to count again
      client.properties['loop-file'] = 'untouched';
      await speedTo(1);
      expect(client.properties['loop-file']).to.equal('untouched');

      // 50s in at 9s into a pass, slowed to half: 18s of this pass left, 52s after it fits one more 36s pass
      time += 50_000;
      client.properties['time-pos'] = 9;
      await speedTo(0.5);
      expect(client.properties).to.include({ 'loop-file': 1, end: 'none' });
      expect(screen.media.speed).to.equal(0.5);

      // A long video 30s in at 30s, doubled: 90s of wall time left are 180s of media
      screen.media = db.getMedia(long);
      screen.loadedAt = time;
      time += 30_000;
      client.properties['time-pos'] = 30;
      await speedTo(2);
      expect(client.properties).to.include({ 'loop-file': 'no', end: '210' });

      // Images have no speed to follow
      screen.media = { ...db.getMedia(long), kind: 'image' };
      client.properties.end = 'kept';
      await speedTo(3);
      expect(client.properties.end).to.equal('kept');
      await daemon.stop();
    });
  });

  describe('config watch', () => {
    let watched, calls, visualizers, sections, importWatches;
    // The config directory's watch, and import folders' (recursive, with options) apart from it
    const fakeWatch = (dir, options, listener = options) => {
      const watcher = new EventEmitter();
      watcher.close = () => { watcher.closed = true; };
      if (typeof options === 'object') importWatches.push({ dir, options, watcher });
      else watched = { dir, listener, watcher };
      return watcher;
    };
    // The config file as the next load reads it: a visualizer section, an Error for a bad file, { section,
    // warnings } for a visualizer section with the file's unknown-key warnings, or { settings } with other
    // settings by key ('display.order': 'shuffle')
    const readConfig = async () => {
      const next = sections.shift();
      if (next instanceof Error) throw next;
      const base = structuredClone(config.get());
      let warnings = config.warnings ?? [];
      if (next?.settings) {
        for (const [key, value] of Object.entries(next.settings)) {
          const [section, name] = key.split('.');
          base[section][name] = value;
        }
      } else if (next?.warnings) {
        warnings = next.warnings;
        base.visualizer = next.section;
      } else {
        base.visualizer = next;
      }
      return { get: () => base, warnings };
    };
    const save = async (name = 'config.yaml') => {
      watched.listener('rename', name);
      await new Promise(resolve => setTimeout(resolve, 15));
      await daemon.queue;
    };
    let daemon;

    beforeEach(async () => {
      calls = [];
      sections = [];
      importWatches = [];
      visualizers = {
        override: null, active: true, error: null,
        configure: async () => {}, sync: async () => {}, stop: async () => {}, restack: () => {},
        reload: async () => { calls.push('reload'); },
        refresh: async () => { calls.push('refresh'); },
        describe: () => [], summary: () => ({ enabled: true, error: visualizers.error, generation: 1 })
      };
      config.configPath = path.join(tempDir, 'config', 'config.yaml');
      notifications.length = 0;
      daemon = makeDaemon({ visualizers, readConfig, watch: fakeWatch, configSettle: 5 });
      await daemon.start();
    });
    afterEach(async () => { await daemon.stop(); });

    it('watches import folders while running and stops when a saved file turns watching off', async () => {
      const folder = path.join(tempDir, 'walls');
      await fs.ensureDir(folder);
      daemon.importer = { importDirs: async () => ({ imported: [] }) };
      sections.push({ settings: { 'library.import_dirs': [folder] } });
      await save();
      expect(importWatches.map(entry => [entry.dir, entry.watcher.closed])).to.deep.equal([[folder, undefined]]);

      sections.push({ settings: { 'library.watch_imports': false } });
      await save();
      expect(importWatches[0].watcher.closed).to.be.true;
      expect(daemon.importWatcher.watching).to.deep.equal([]);
    });

    it('watches the config directory again after its watch fails, reading the file once it is back', async () => {
      const warns = [];
      daemon.logger = { ...silentLogger, warn: (message, meta) => warns.push(message) };
      daemon.configChanges.rewatchMs = 10;
      const first = watched.watcher;
      first.emit('error', new Error('EMFILE'));
      first.emit('error', new Error('EMFILE'));
      expect(first.closed).to.be.true;
      expect(warns.filter(message => /Config watch failed/.test(message))).to.have.length(1);
      sections.push({ ...config.get().visualizer, opacity: 0.4 });
      await new Promise(resolve => setTimeout(resolve, 40));
      await daemon.queue;
      expect(watched.watcher).to.not.equal(first);
      expect(calls).to.include('refresh');
    });

    it('watches the config directory and refreshes the visualizer when its section changed', async () => {
      expect(watched.dir).to.equal(path.join(tempDir, 'config'));
      sections.push({ ...config.get().visualizer, opacity: 0.5 });
      // Several events from one save become one refresh; other files in the directory are ignored
      watched.listener('change', 'config.yaml');
      watched.listener('change', '4913');
      await save();
      expect(calls).to.deep.equal(['refresh']);
      expect(config.get().visualizer.opacity).to.equal(0.5);

      // A save that leaves the section as it was changes nothing
      sections.push({ ...config.get().visualizer });
      await save();
      await save('config.yaml~');
      expect(calls).to.deep.equal(['refresh']);
      expect(notifications).to.deep.equal([]);
    });

    it('keeps the running visualizer and announces a bad file or value', async () => {
      const before = config.get().visualizer;
      sections.push(new Error('Failed to load config: Nested mappings are not allowed in compact mappings'));
      await save();
      sections.push({ ...before, bars: { width: 0 } });
      await save();
      expect(calls).to.deep.equal([]);
      expect(config.get().visualizer).to.deep.equal(before);
      expect(notifications.map(args => args.at(-1))).to.deep.equal([
        'Config not applied: Failed to load config: Nested mappings are not allowed in compact mappings',
        'Config not applied: visualizer.bars.width must be an integer from 1, not 0'
      ]);
      expect(notifications[0]).to.include('--urgency=critical');

      // Problems found only when starting it are announced too
      visualizers.error = 'GLava shaders not found in /x (no bars.glsl); set visualizer.glava.shader_dir';
      sections.push({ ...before, module: 'radial' });
      await save();
      expect(calls).to.deep.equal(['refresh']);
      expect(notifications.at(-1).at(-1)).to.equal(`Visualizer off: ${visualizers.error}`);
    });

    it('logs unknown keys at start and announces each one a save adds once', async () => {
      await daemon.stop();
      const warnings = [];
      const logger = { ...silentLogger, warn: (message, meta) => message === 'Unknown config keys' && warnings.push(meta.warnings) };
      config.warnings = ['Unknown config key "displya"; closest: "display"'];
      daemon = makeDaemon({ visualizers, readConfig, watch: fakeWatch, configSettle: 5, logger });
      await daemon.start();
      expect(warnings).to.deep.equal([config.warnings]);

      const section = config.get().visualizer;
      const typo = 'Unknown config key "visualizer.colour"; closest: "visualizer.colors"';
      sections.push({ section, warnings: [config.warnings[0], typo] });
      await save();
      // Saving again without fixing it, or fixing it, announces nothing more
      sections.push({ section, warnings: [config.warnings[0], typo] });
      await save();
      sections.push({ section, warnings: [] });
      await save();
      expect(notifications.map(args => args.at(-1))).to.deep.equal([typo]);
      expect(warnings.at(-1)).to.deep.equal([typo]);
      expect(calls).to.deep.equal([]);
      config.warnings = [];
    });

    it('applies other settings by their kind: taken in, durations, playlists, monitors and imports', async () => {
      const client = clients[0].client;
      // An eligibility change brings the playlist in line (reading it) rather than loading a new one
      const loads = () => client.commands.filter(command => command[0] === 'loadfile' && command[2] === 'replace').length;
      const reads = () => client.commands.filter(command => command[0] === 'get_property' && command[1] === 'playlist').length;
      const [loadsBefore, readsBefore] = [loads(), reads()];
      const imported = [];
      daemon.importer = { importDirs: async dirs => { imported.push(dirs); return { imported: [] }; } };
      sections.push({ settings: {
        'display.order': 'shuffle', 'library.trash_days': 7, 'display.image_duration': 42,
        'display.allow_upscale': true, 'display.monitors': ['DP-1'], 'library.import_dirs': ['/new']
      } });
      await save();
      const settings = config.get();
      expect(settings.display).to.include({ order: 'shuffle', image_duration: 42, allow_upscale: true });
      expect(settings.library).to.include({ trash_days: 7 });
      expect(client.properties['image-display-duration']).to.equal(42);
      expect(reads()).to.be.above(readsBefore);
      expect(loads()).to.equal(loadsBefore);
      // The monitor list changed: the layout was read again and HDMI-1 dropped
      expect([...daemon.monitors.keys()]).to.deep.equal(['DP-1']);
      await daemon.importing;
      expect(imported).to.deep.equal([['/new']]);
      expect(notifications).to.deep.equal([]);
    });

    it('announces settings that need a restart, without taking them, and keeps everything on a bad value', async () => {
      const args = config.get().display.mpv_args;
      sections.push({ settings: { 'display.mpv_args': ['--hwdec=no'], 'display.order': 'shuffle' } });
      await save();
      expect(config.get().display.mpv_args).to.deep.equal(args);
      expect(config.get().display.order).to.equal('shuffle');
      expect(notifications.at(-1).at(-1)).to.equal('Restart the daemon to apply: display.mpv_args (backdrop stop, then backdrop start)');

      sections.push(new Error('Failed to load config: invalid values in /c.yaml:\n  display.notify must be commands, all or off, not "loud"'));
      await save();
      expect(notifications.at(-1).at(-1)).to.include('Config not applied').and.include('display.notify must be');
      expect(config.get().display.order).to.equal('shuffle');
    });

    it('stops watching when the daemon stops', async () => {
      await daemon.stop();
      expect(watched.watcher.closed).to.be.true;
      sections.push({ ...config.get().visualizer, opacity: 0.1 });
      watched.listener('change', 'config.yaml');
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(calls).to.deep.equal([]);
    });
  });

  describe('trash purge', () => {
    it('purges once on start and then on its interval, logging failures', async () => {
      const errors = [];
      const daemon = makeDaemon({
        purgeInterval: 5,
        logger: { ...silentLogger, error: (message) => errors.push(message) },
        purge: async () => { purges++; if (purges === 2) throw new Error('disk'); }
      });
      await daemon.start();
      expect(purges).to.equal(1);
      for (let wait = 0; wait < 300 && purges < 3; wait++) await new Promise(resolve => setTimeout(resolve, 10));
      await daemon.stop();

      expect(purges).to.be.greaterThan(2);
      expect(errors).to.include('Trash purge failed');
    });
  });

  describe('stop', () => {
    it('quits mpv, signals process groups and removes runtime files', async () => {
      const daemon = makeDaemon();
      await daemon.start();
      spawned.forEach(({ child }) => setTimeout(() => child.exit(0, 'SIGTERM'), 5));

      await daemon.stop();

      expect(clients.every(c => c.client.commands.some(cmd => cmd[0] === 'quit'))).to.be.true;
      expect(kills).to.deep.equal([[-1000, 'SIGTERM'], [-1001, 'SIGTERM']]);
      expect(await fs.readdir(tempDir)).to.deep.equal([]);
    });

    it('takes the wallpapers down even when a task in the queue never finishes', async () => {
      const daemon = makeDaemon();
      await daemon.start();
      spawned.forEach(({ child }) => setTimeout(() => child.exit(0, 'SIGTERM'), 5));
      daemon.enqueue(() => new Promise(() => {}));
      daemon.checkMonitors();
      await daemon.stop();
      expect(kills).to.deep.include([-1000, 'SIGTERM']);
      expect(await fs.readdir(tempDir)).to.deep.equal([]);
    });

    it('escalates to SIGKILL when a process ignores SIGTERM', async () => {
      const daemon = makeDaemon();
      await daemon.start();

      await daemon.stop();

      expect(kills).to.deep.include([-1000, 'SIGKILL']);
    });

    it('signals an mpv that does not answer quit after a moment, not after the command timeout', async () => {
      const daemon = makeDaemon({ quitTimeout: 20 });
      await daemon.start();
      for (const { client } of clients) client.command = () => new Promise(() => {});
      expect(await settlesWithin(daemon.stop(), 1000)).to.equal(true);
      expect(kills.filter(([, signal]) => signal === 'SIGTERM').map(([pid]) => pid)).to.have.members([-1000, -1001]);
    });

    it('does not restart processes that exit during shutdown', async () => {
      const daemon = makeDaemon();
      await daemon.start();
      const stopping = daemon.stop();
      spawned[0].child.exit(0);
      await stopping;
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(spawned).to.have.length(2);
    });
  });

  describe('child processes', () => {
    it('ends what a crashed daemon left before starting, and records every child until it stops', async () => {
      const daemon = makeDaemon();
      await daemon.start();
      expect(reaped).to.deep.equal([tempDir]);
      const record = await fs.readJson(childrenPath(tempDir));
      expect(record.daemon).to.equal(process.pid);
      expect(record.children).to.deep.equal([
        { pid: 1000, group: true, command: 'xwinwrap', start: 't1000' },
        { pid: 1001, group: true, command: 'xwinwrap', start: 't1001' }
      ]);

      // A child that exits is dropped; its replacement is recorded
      spawned[0].child.exit(1);
      await launches(spawned, 3);
      const pids = (await fs.readJson(childrenPath(tempDir))).children.map(child => child.pid);
      expect(pids).to.not.include(1000);
      expect(pids).to.include(1001);

      await daemon.stop();
      expect(await fs.pathExists(childrenPath(tempDir))).to.equal(false);
    });

    it('backs the database up when it starts, by its own default, and goes on when that fails', async () => {
      db.dbPath = path.join(tempDir, 'data', 'backdrop.db');
      const errors = [];
      const daemon = makeDaemon({ backup: undefined, logger: { ...silentLogger, error: (message, meta) => errors.push([message, meta.error]) } });
      await daemon.start();
      expect(listBackups(db.dbPath)).to.have.length(1);
      daemon.backup = () => { throw new Error('disk full'); };
      await daemon.runPurge();
      expect(errors).to.deep.equal([['Database backup failed', 'disk full']]);
      await daemon.stop();
    });

    it('stops everything and exits 1 on an uncaught error', async () => {
      const errors = [];
      const daemon = makeDaemon({ logger: { ...silentLogger, error: (message, meta) => errors.push([message, meta.error]) } });
      await daemon.start();
      let code;
      await daemon.crash(new Error('boom'), exitCode => { code = exitCode; });
      expect(code).to.equal(1);
      expect(errors).to.deep.equal([['Daemon crashed, stopping', 'boom']]);
      expect(await fs.pathExists(statePath(tempDir))).to.equal(false);
      expect(kills.filter(([, signal]) => signal === 'SIGTERM').map(([pid]) => pid)).to.include.members([-1000, -1001]);
    });
  });

  describe('clock jumps', () => {
    it('counts no time asleep as time played, and forgets no hang for it', async () => {
      let wall = Date.parse('2026-12-12T23:00:00');
      let mono = 1000;
      const a = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/a.mp4', duration: 300 });
      const daemon = makeDaemon({ now: () => wall, monotonic: () => mono, clockInterval: 0 });
      await daemon.start();
      const passed = sinon.stub(daemon, 'passedHang');
      const screen = daemon.screens.get('DP-1');
      await daemon.onFileLoaded(screen, '/m/a.mp4');
      // 20 s awake around eight hours asleep
      wall += 8 * 3600_000 + 20_000; mono += 20_000;
      expect(daemon.playedFor(screen)).to.equal(20);
      await daemon.onFileLoaded(screen, '/m/b.mp4');
      expect(db.recentPlays().find(play => play.media_id === a || play.mediaId === a).seconds).to.equal(20);
      expect(passed.called).to.equal(false);
      await daemon.stop();
    });

    it('opens no idle gate for time asleep, and tells since when in the time of day', async () => {
      let wall = 1_000_000_000;
      let mono = 1000;
      config.set('display.bounce_idle_load', 0.5);
      config.set('display.bounce_idle_minutes', 10);
      const daemon = makeDaemon({ now: () => wall, monotonic: () => mono, loadavg: () => [0, 0, 0], cpus: 4 });
      const { gate } = daemon.bounce;
      expect(gate.check()).to.equal(false);
      wall += 8 * 3600_000 + 60_000; mono += 60_000;
      expect(gate.check()).to.equal(false);
      expect(gate.summary().low_since).to.equal(wall - 60_000);
      wall += 9 * 60_000; mono += 9 * 60_000;
      expect(gate.check()).to.equal(true);
    });

    it('reads the battery from then on when power is turned on, at the interval set now', async () => {
      let battery = false;
      config.set('power.enabled', false);
      const daemon = makeDaemon({ readPower: () => battery });
      await daemon.start();
      expect(daemon.powerTimer).to.equal(null);
      const next = structuredClone(config.get());
      Object.assign(next.power, { enabled: true, poll_seconds: 45 });
      const intervals = sinon.spy(global, 'setInterval');
      await daemon.applySettings(next);
      const [poll] = intervals.args.filter(([, ms]) => ms === 45_000);
      intervals.restore();
      battery = true;
      poll[0]();
      await tick();
      await daemon.queue;
      expect(daemon.power.holdsImages).to.equal(true);
      const off = structuredClone(config.get());
      off.power.enabled = false;
      await daemon.applySettings(off);
      expect(daemon.powerTimer).to.equal(null);
      await daemon.stop();
    });

    it('follows the schedule, night dim, automatic preset and tints again when the wall clock jumps, as after a suspend', async () => {
      let wall = Date.parse('2026-12-12T23:00:00');
      let mono = 1000;
      const daemon = makeDaemon({ now: () => wall, monotonic: () => mono, clockInterval: 0 });
      await daemon.start();
      const calls = [];
      daemon.schedule.apply = async () => { calls.push('schedule'); };
      daemon.dims.scheduleNight = () => calls.push('night');
      daemon.dims.applyDims = async () => { calls.push('dims'); };
      daemon.autoPreset.decide = async () => { calls.push('auto'); };
      daemon.visualizers.retint = () => calls.push('tint');
      // A minute of both: no jump
      wall += 60_000; mono += 60_000;
      expect(daemon.checkClock()).to.equal(false);
      // Asleep for nine hours: the wall clock moved, the monotonic one a minute
      wall += 9 * 3600_000; mono += 60_000;
      expect(daemon.checkClock()).to.equal(true);
      await daemon.enqueue(async () => {});
      expect(calls.sort()).to.deep.equal(['auto', 'dims', 'night', 'schedule', 'tint']);
      await daemon.stop();
    });
  });

  describe('wallpaper dim while music plays', () => {
    let daemon, visualizers;
    beforeEach(async () => {
      visualizers = {
        override: null, active: true, error: null, musicDim: 0,
        configure: async () => {}, sync: async () => {}, stop: async () => {}, restack: () => {}, reload: async () => {},
        describe: () => [], summary: () => ({ enabled: true, musicDim: visualizers.musicDim })
      };
      daemon = makeDaemon({ visualizers });
      await daemon.start();
    });
    afterEach(async () => { await daemon.stop(); });

    const load = async filePath => {
      clients[0].client.emit('property-change', { event: 'property-change', name: 'path', data: filePath });
      await tick();
    };

    it('shows the stronger of the item\'s dim and the music dim, and restores the item\'s own (read again) after', async () => {
      const id = db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.png', dim: 10 });
      const { client } = clients[0];
      await load('/m/a.png');
      expect(client.properties.contrast).to.equal(-10);

      visualizers.musicDim = 30;
      await daemon.applyDims();
      expect(client.properties.contrast).to.equal(-30);
      // A load while music plays starts dimmed
      await load('/m/a.png');
      expect(client.properties.contrast).to.equal(-30);
      expect((await readState(tempDir)).visualizer.musicDim).to.equal(30);

      // `backdrop dim` stored a stronger dim meanwhile: it wins, and stays after the music
      db.setDim(id, 50);
      await daemon.applyDims();
      expect(client.properties.contrast).to.equal(-50);
      db.setDim(id, 5);
      visualizers.musicDim = 0;
      await daemon.applyDims();
      expect(client.properties.contrast).to.equal(-5);
    });

    it('dims a wallpaper preset\'s stream with the music and back, though it has no item', async () => {
      const screen = [...daemon.screens.values()].find(each => each.client === clients[0].client);
      Object.assign(screen, { media: null, stream: { url: 'https://example.invalid/live', speed: 1 } });
      visualizers.musicDim = 30;
      await daemon.applyDims();
      expect(clients[0].client.properties.contrast).to.equal(-30);
      visualizers.musicDim = 0;
      await daemon.applyDims();
      expect(clients[0].client.properties.contrast).to.equal(0);
    });

    it('fades the music dim in steps, and a load ends the fade with the item\'s contrast at once', async () => {
      await daemon.stop();
      daemon = makeDaemon({ visualizers, dimFade: 40 });
      await daemon.start();
      db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.png' });
      const { client } = clients.at(-1);
      clients.at(-1).client.emit('property-change', { event: 'property-change', name: 'path', data: '/m/a.png' });
      await tick();
      const sets = [];
      const set = client.setProperty.bind(client);
      client.setProperty = async (name, value) => { if (name === 'contrast') sets.push(value); return set(name, value); };
      visualizers.musicDim = 30;
      await daemon.applyDims();
      expect(sets).to.deep.equal([-3, -6, -9, -12, -15, -18, -21, -24, -27, -30]);
      // Fading back out, a load cuts in: its own contrast, and no step of the fade after it
      sets.length = 0;
      visualizers.musicDim = 0;
      const fading = daemon.applyDims();
      await new Promise(resolve => setTimeout(resolve, 10));
      client.emit('property-change', { event: 'property-change', name: 'path', data: '/m/a.png' });
      await tick();
      await fading;
      expect(sets.at(-1)).to.equal(0);
      expect(sets.length).to.be.below(10);
    });

    it('observes mpv\'s contrast', async () => {
      expect(clients[0].client.commands).to.deep.include(['observe_property', 3, 'contrast']);
    });
  });

  describe('visualizer colors from the wallpaper', () => {
    let daemon, sampled, recolored, wants, release, overlays;
    const instance = { name: 'main', pipe: { fg: '#000000ff' }, palette: { source: 'wallpaper', pick: 'vivid', minContrast: 1 } };
    // A sample whose top half is green and bottom half red
    const sample = () => {
      const pixels = Buffer.alloc(4 * 4 * 3);
      for (let index = 0; index < 16; index++) pixels.set(index < 8 ? [0, 200, 0] : [200, 0, 0], index * 3);
      return { width: 4, height: 4, pixels, dim: 0 };
    };
    const load = async filePath => {
      daemon.screens.get('DP-1').client.emit('property-change', { event: 'property-change', name: 'path', data: filePath });
      await new Promise(resolve => setTimeout(resolve, 5));
    };

    beforeEach(async () => {
      sampled = []; recolored = []; wants = true; release = null; overlays = [];
      const visualizers = {
        override: null, active: true, error: null,
        configure: async () => {}, sync: async () => {}, stop: async () => {}, restack: () => {}, reload: async () => {},
        describe: () => [], summary: () => ({ enabled: true }),
        overlaysOn: name => (name === 'DP-1' ? overlays : []),
        wantsWallpaperColors: () => wants,
        recolor: async name => { recolored.push(name); }
      };
      daemon = makeDaemon({
        visualizers,
        samplePalette: async (media, monitor) => {
          sampled.push([media.path, monitor.name]);
          if (release) await release;
          return sample();
        }
      });
      await daemon.start();
    });
    afterEach(async () => { await daemon.stop(); });

    it('gives a sleeve instance the colors behind its lyrics area, not its whole window', async () => {
      db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.png', width: 2560, height: 1440 });
      const monitor = daemon.monitors.get('DP-1');
      const whole = { x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height };
      const bottom = { ...whole, y: monitor.y + monitor.height * 3 / 4, height: monitor.height / 4 };
      await load('/m/a.png');
      await daemon.sampling.get('DP-1')?.done;
      const sleeve = lyricsArea => ({ engine: 'sleeve', sleeve: { lyricsArea } });

      expect(daemon.colorsFor(monitor, sleeve(null), whole)).to.deep.equal(daemon.wallpaperColors.overlayColors(monitor, whole));
      const area = daemon.colorsFor(monitor, sleeve('100%x25%+0+75%'), whole);
      expect(area).to.deep.equal(daemon.wallpaperColors.overlayColors(monitor, bottom));
      expect(area).to.not.deep.equal(daemon.colorsFor(monitor, sleeve(null), whole));
    });

    it('samples each load once and answers with the colors under the instance', async () => {
      db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.png', width: 2560, height: 1440 });
      const monitor = daemon.monitors.get('DP-1');
      const bottom = { x: monitor.x, y: monitor.y + monitor.height * 3 / 4, width: monitor.width, height: monitor.height / 4 };
      // Nothing playing yet: the configured colors
      expect(daemon.colorsFor(monitor, instance, bottom)).to.equal(null);

      await load('/m/a.png');
      await daemon.sampling.get('DP-1')?.done;
      expect(sampled).to.deep.equal([['/m/a.png', 'DP-1']]);
      expect(recolored).to.deep.equal(['DP-1']);
      expect(daemon.colorsFor(monitor, instance, bottom)).to.deep.equal({ fg: '#c80000ff' });
      expect(daemon.colorsFor(monitor, instance, { ...bottom, y: monitor.y })).to.deep.equal({ fg: '#00c800ff' });
      // Asking again does not decode again
      expect(sampled).to.have.length(1);
    });

    it('samples again once the monitor has another size', async () => {
      db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.png', width: 2560, height: 1440 });
      await load('/m/a.png');
      await daemon.sampling.get('DP-1')?.done;
      const screen = daemon.screens.get('DP-1');
      screen.monitor = { ...screen.monitor, width: 1080, height: 1920 };
      expect(daemon.colorsFor(screen.monitor, instance, screen.monitor), 'not the old shape\'s').to.equal(null);
      await daemon.sampling.get('DP-1')?.done;
      expect(sampled).to.have.length(2);
      expect(daemon.colorsFor(screen.monitor, instance, screen.monitor)).to.not.equal(null);
    });

    it('recolors once for a fading dim, for where it ends', async () => {
      const screen = daemon.screens.get('DP-1');
      screen.contrast = 0;
      screen.fade = { target: -40 };
      recolored.length = 0;
      for (const contrast of [-10, -20, -30]) daemon.onContrast(screen, contrast);
      expect(recolored).to.deep.equal([]);
      daemon.onContrast(screen, -40);
      expect(recolored).to.deep.equal(['DP-1']);
    });

    it('gives a cover palette the song\'s cover colors, the wallpaper\'s without one, and recolors on a new song', async () => {
      db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.png', width: 2560, height: 1440 });
      await load('/m/a.png');
      await daemon.sampling.get('DP-1')?.done;
      const monitor = daemon.monitors.get('DP-1');
      const bottom = { x: monitor.x, y: monitor.y + monitor.height * 3 / 4, width: monitor.width, height: monitor.height / 4 };
      const fromCover = { ...instance, palette: { ...instance.palette, source: 'cover' } };
      // No song yet: the wallpaper's red under it
      expect(daemon.colorsFor(monitor, fromCover, bottom)).to.deep.equal({ fg: '#c80000ff' });
      // A blue cover comes with a new song: every monitor is recolored, and the cover's blue is piped
      daemon.visualizers.wantsCoverColors = true;
      Object.assign(daemon.nowPlaying, {
        followLyrics: () => ({ start() {}, stop() {} }),
        coverUrl: async () => 'https://example.invalid/cover.jpg',
        sampleArt: async () => Buffer.from(Array.from({ length: 16 }, () => [20, 40, 220]).flat())
      });
      daemon.nowPlaying.use('test');
      recolored.length = 0;
      await daemon.nowPlaying.lyricsMessage('spotify:1', true);
      expect(recolored).to.deep.equal(['DP-1', 'HDMI-1']);
      expect(daemon.colorsFor(monitor, fromCover, bottom)).to.deep.equal({ fg: '#1428dcff' });
      // A wallpaper palette keeps the wallpaper's
      expect(daemon.colorsFor(monitor, instance, bottom)).to.deep.equal({ fg: '#c80000ff' });
    });

    it('samples on demand when an instance asks before the load sampled, and drops a sample a newer load replaced', async () => {
      wants = false;
      daemon.config.set('display.veil', 'off');
      db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.png', width: 2560, height: 1440 });
      db.addMedia({ kind: 'image', source: 'local', source_id: 2, path: '/m/b.png', width: 2560, height: 1440 });
      await load('/m/a.png');
      expect(sampled).to.deep.equal([]);

      // The visualizer turned on later: its first request starts the sampling
      let finish;
      release = new Promise(resolve => { finish = resolve; });
      const monitor = daemon.monitors.get('DP-1');
      expect(daemon.colorsFor(monitor, instance, monitor)).to.equal(null);
      expect(sampled).to.deep.equal([['/m/a.png', 'DP-1']]);
      const first = daemon.sampling.get('DP-1').done;
      await load('/m/b.png');
      finish();
      await first;
      expect(daemon.samples.has('DP-1')).to.equal(false);
      expect(recolored).to.deep.equal([]);
    });

    it('recolors when mpv\'s contrast changes, checking contrast against what shows now', async () => {
      db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.png', width: 2560, height: 1440 });
      await load('/m/a.png');
      await daemon.sampling.get('DP-1')?.done;
      recolored.length = 0;
      const monitor = daemon.monitors.get('DP-1');
      const strict = { ...instance, palette: { ...instance.palette, minContrast: 5 } };
      // Against the undimmed wallpaper the pick is lightened for contrast
      expect(daemon.colorsFor(monitor, strict, monitor)).to.deep.equal({ fg: '#95ff95ff' });
      const { client } = daemon.screens.get('DP-1');
      client.emit('property-change', { event: 'property-change', name: 'contrast', data: -60 });
      client.emit('property-change', { event: 'property-change', name: 'contrast', data: -60 });
      await tick();
      expect(recolored).to.deep.equal(['DP-1']);
      expect(daemon.screens.get('DP-1').contrast).to.equal(-60);
      // Dimmed by 60 the wallpaper is dark enough for the plain green
      expect(daemon.colorsFor(monitor, strict, monitor)).to.deep.equal({ fg: '#00c800ff' });
    });

    it('writes the overlays to the state with what the wallpaper shows behind them, again when the dim changes', async () => {
      db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.png', width: 2560, height: 1440 });
      const monitor = daemon.monitors.get('DP-1');
      const bottom = { x: monitor.x, y: monitor.y + monitor.height / 2, width: monitor.width, height: monitor.height / 2 };
      overlays = [{ window: 0x5000001, name: 'sleeve', position: 'below', geometry: bottom }];
      const geometry = `${bottom.width}x${bottom.height}+${bottom.x}+${bottom.y}`;
      // Not sampled yet: no colors, and asking starts the sampling
      await daemon.writeState();
      expect((await readState(tempDir)).monitors[0].overlays).to.deep.equal([{ window: 0x5000001, name: 'sleeve', position: 'below', geometry, colors: null }]);

      await load('/m/a.png');
      await daemon.sampling.get('DP-1')?.done;
      expect((await readState(tempDir)).monitors[0].overlays[0].colors).to.deep.equal({
        background: '#c80000', main: [{ color: '#c80000', share: 1 }]
      });

      daemon.screens.get('DP-1').client.emit('property-change', { event: 'property-change', name: 'contrast', data: -100 });
      // Written on its own time, longer on a busy machine
      for (let tries = 0; tries < 75 && (await readState(tempDir)).monitors[0].overlays[0].colors.background === '#c80000'; tries++) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      // Dimmed all the way the red shows as black; the main colors are the wallpaper's own
      expect((await readState(tempDir)).monitors[0].overlays[0].colors).to.deep.equal({
        background: '#000000', main: [{ color: '#c80000', share: 1 }]
      });
    });

    it('samples a wallpaper preset\'s stream from mpv\'s picture of its window, once per stream', async () => {
      const screen = daemon.screens.get('DP-1');
      const shots = [];
      screen.client.command = async (...args) => { if (args[0] === 'screenshot-to-file') shots.push(args); return null; };
      screen.media = null;
      screen.stream = { url: 'https://example.invalid/live', title: 'live', speed: 1 };
      await daemon.sampleScreen('DP-1');
      await daemon.sampleScreen('DP-1');
      expect(shots).to.have.length(1);
      expect(shots[0][2]).to.equal('window');
      expect(sampled.at(-1)).to.deep.equal([shots[0][1], 'DP-1']);
      expect(daemon.samples.get('DP-1').mediaId).to.equal('stream:https://example.invalid/live');
      expect(daemon.colorsFor(daemon.monitors.get('DP-1'), instance, daemon.monitors.get('DP-1'))).to.not.equal(null);
    });

    it('logs a failed sample and keeps the configured colors', async () => {
      const warnings = [];
      await daemon.stop();
      daemon = makeDaemon({
        visualizers: { ...daemon.visualizers, wantsWallpaperColors: () => true, recolor: async () => {} },
        samplePalette: async () => { throw new Error('ffmpeg missing'); },
        logger: { ...silentLogger, warn: (message, meta) => warnings.push([message, meta.error]) }
      });
      await daemon.start();
      db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.png', width: 2560, height: 1440 });
      await load('/m/a.png');
      await daemon.sampling.get('DP-1')?.done;
      expect(warnings).to.deep.include(['Sampling the wallpaper for visualizer colors failed', 'ffmpeg missing']);
      expect(daemon.colorsFor(daemon.monitors.get('DP-1'), instance, daemon.monitors.get('DP-1'))).to.equal(null);
      // Not sampled again while the item shows, however often its colors are asked for
      const failures = () => warnings.filter(([message]) => message.startsWith('Sampling the wallpaper')).length;
      for (let i = 0; i < 3; i++) {
        daemon.colorsFor(daemon.monitors.get('DP-1'), instance, daemon.monitors.get('DP-1'));
        await daemon.sampleScreen('DP-1');
      }
      expect(failures()).to.equal(1);
      // The next item tries afresh
      db.addMedia({ kind: 'image', source: 'local', source_id: 2, path: '/m/b.png', width: 2560, height: 1440 });
      await load('/m/b.png');
      await daemon.sampling.get('DP-1')?.done;
      expect(failures()).to.equal(2);
    });
  });
});
