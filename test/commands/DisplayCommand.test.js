import { expect } from 'chai';
import { stripAnsi } from '../../src/utils/output.js';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { DisplayCommand } from '../../src/commands/DisplayCommand.js';
import { statePath } from '../../src/display/Daemon.js';
import { getMode, setMode, setModeHold, setPlaylistFilter, setWallpaperPreset } from '../../src/display/Playlist.js';
import { fakeSha, makeConfig, silentLogger, writeDaemonState } from '../helpers/fakes.js';

describe('DisplayCommand', () => {
  let dir, db, config, command, lines;
  const monitors = [
    { name: 'DP-1', width: 1920, height: 1080, x: 0, y: 0, socket: '/run/DP-1.sock' },
    { name: 'DP-2', width: 3840, height: 2160, x: 1920, y: 0, socket: '/run/DP-2.sock' }
  ];

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-display-'));
    config = makeConfig({ 'paths.runtime': dir });
    db = new DatabaseManager();
    db.initialize(':memory:');
    // readState treats the state as live because this test process's pid is running
    await writeDaemonState(dir, { pid: process.pid, monitors });
    command = new DisplayCommand(config, db, silentLogger);
    lines = [];
    sinon.stub(console, 'log').callsFake(line => lines.push(line));
  });

  afterEach(async () => {
    sinon.restore();
    db.close();
    await fs.remove(dir);
  });

  const addVideo = (sourceId, width, height, extra = {}) => db.addMedia({
    kind: 'video', source: 'local', source_id: sourceId, path: `/m/${sourceId}.mp4`, width, height, ...extra
  });

  it('says a daemon is still starting rather than failing', async () => {
    command.service.start = async () => ({ action: 'starting', pid: 99 });
    await command.start();
    expect(stripAnsi(lines.join('\n'))).to.include('Still starting (pid 99); backdrop status shows it once its monitors run');
  });

  describe('status', () => {
    it('shows the running web interface\'s address without its token', async () => {
      command.control = { current: async () => ({ path: null }) };
      await fs.outputJson(path.join(dir, 'web.json'), { pid: process.ppid, port: 7737, token: 'secret' });
      await command.status();
      const text = lines.join('\n');
      expect(text).to.include('Web: http://127.0.0.1:7737/ (pid');
      expect(text).to.not.include('secret');
    });


    it('lists the workers running here for other machines and the offload switches, with or without the daemon', async () => {
      command.control = { current: async () => ({ path: null }) };
      const workers = [{ pid: 77, client: 'charon', id: 9, kind: 'reverse', key: 'c'.repeat(64), state: 'encoding', since: 0 }];
      const base = {
        machine: 'minerva', accept: { on: false, set: true }, send: { on: true, set: false }, paused: true, workers,
        offload_hosts: ['minerva'], daemon: { running: false }, host: null, checked_at: null, hosts: []
      };
      command.service.offload = { status: async () => base };
      await fs.remove(path.join(dir, 'state.json'));
      await command.status();
      let text = stripAnsi(lines.join('\n'));
      expect(text).to.include('Daemon: not running\nWorkers: reversing #9 for charon since');
      expect(text).to.include('Takes jobs: off (set by hand');
      expect(text).to.include('Encodes: paused, here and on the hosts');
      expect(text).to.not.include('Offload:');

      lines.length = 0;
      await fs.outputJson(path.join(dir, 'state.json'), { pid: process.pid, monitors: [] });
      command.service.offload = { status: async () => ({
        ...base, workers: [], accept: { on: true, set: false }, paused: false, daemon: { running: true }, host: { host: 'minerva', smooth: true },
        checked_at: 1, hosts: [{ name: 'gone', available: false, reason: 'exit 255', jobs: null }, { name: 'minerva', available: true, smooth: true, jobs: workers }]
      }) };
      await command.status();
      text = stripAnsi(lines.join('\n'));
      expect(text).to.include('Offload: gone: not used (exit 255) (asked at');
      expect(text).to.match(/\n {9}minerva: in use, reverses and smooths; its workers: reversing #9 for charon since \d\d:\d\d \(pid 77\)/);
      expect(text).to.not.include('Takes jobs');
    });

    it('shows eligible counts and explains a monitor too large for the library', async () => {
      const id = addVideo(1, 1920, 1080, { speed: 0.8, dim: 20 });
      db.addRating(id, 2);
      command.control = {
        current: async name => (name === 'DP-1' ? { path: '/m/1.mp4', media: db.getMedia(id) } : { path: null })
      };

      await command.status();

      const text = lines.join('\n');
      expect(text).to.include('DP-1 1920x1080, 1 videos eligible');
      expect(text).to.include(`#${id}  video  1920x1080  landscape  speed 0.8, dim 20`);
      expect(text).to.include('    /m/1.mp4');
      expect(text).to.include('DP-2 3840x2160, 0 videos eligible\n    nothing playing');
      expect(text).to.include('No videos at least 3840x2160').and.include('display.allow_upscale');
    });

    it('shows the playlist filter, counts within it, and a monitor it leaves empty', async () => {
      addVideo(1, 1920, 1080, { original_name: 'ocean.mp4' });
      addVideo(2, 3840, 2160, { original_name: 'forest.mp4' });
      db.setSetting('playlist_filter', { tag: ['ocean'] });
      command.control = { current: async () => ({ path: null }) };
      await command.status();
      const text = lines.join('\n');
      expect(text).to.include('Playlist: tags ocean (backdrop playlist --clear for everything)');
      // DP-1 holds only the match; the ocean video is too small for DP-2, so it plays everything
      expect(text).to.include('DP-1 1920x1080, 1 videos in the playlist');
      expect(text).to.include('DP-2 3840x2160, 1 videos eligible');
      expect(text).to.include('the playlist matches no video for this monitor; playing every video');
    });

    it('shows whether the screensaver is on, what started it and since when', async () => {
      const since = new Date(2026, 10, 10, 14, 46).getTime();
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors, screensaver: { active: true, trigger: 'idle', since } });
      command.control = { current: async () => ({ path: null }) };
      await command.status();
      expect(lines.join('\n')).to.include('Screensaver: on (after idle, since 14:46; backdrop screensaver off)');

      lines.length = 0;
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors, screensaver: { active: false } });
      await command.status();
      expect(lines.join('\n')).to.include('Screensaver: off');
    });

    it('says when the daemon moved smoothing from the GPU to the CPU, and nothing otherwise', async () => {
      command.control = { current: async () => ({ path: null }) };
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors, smoothing: { gpu: 0, device: 0, fallback: null } });
      await command.status();
      expect(lines.join('\n')).to.not.include('Smoothing');
      lines.length = 0;
      const at = new Date(2026, 10, 13, 21, 47).getTime();
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors, smoothing: { gpu: 0, device: -1, fallback: { reason: 'the GPU hung under RIFE', at } } });
      await command.status();
      expect(lines.join('\n')).to.include('Smoothing: on the CPU since 21:47 (the GPU hung under RIFE; restart the daemon to try GPU 0 again)');
    });

    it('says when smoothing waits for an idle machine', async () => {
      command.control = { current: async () => ({ path: null }) };
      const gate = { open: false, low_since: new Date(2026, 10, 13, 23, 30).getTime(), load: { one: 0.1, five: 0.2 }, cpus: 8, idle_load: 0.25, idle_minutes: 10, stop_load: 0.75 };
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors, smoothing: { enabled: true, gpu: -1, device: -1, fallback: null, waiting: 3, gate } });
      await command.status();
      expect(lines.join('\n')).to.include('Smoothing: waiting for an idle machine (3 videos wait; load 0.20 a CPU, under it since 23:30; starts after 10 min under 0.25)');
      lines.length = 0;
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors, smoothing: { enabled: true, waiting: 3, gate: { ...gate, open: true } } });
      await command.status();
      expect(lines.join('\n')).to.not.include('Smoothing');
    });

    it('says when reversing for bounce waits for an idle machine, and nothing without its gate', async () => {
      command.control = { current: async () => ({ path: null }) };
      const gate = { open: false, low_since: null, load: { one: 0.4, five: 0.3 }, cpus: 8, idle_load: 0.25, idle_minutes: 120, stop_load: 0.75 };
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors, bounce: { waiting: 1, encoding: null, gate } });
      await command.status();
      expect(lines.join('\n')).to.include('Bounce: waiting for an idle machine (1 video waits; load 0.30 a CPU; starts after 120 min under 0.25)');
      lines.length = 0;
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors, bounce: { waiting: 1, encoding: null, gate: { ...gate, idle_load: null } } });
      await command.status();
      expect(lines.join('\n')).to.not.include('Bounce');
    });

    it('says when a queue is forced (backdrop encodes force)', async () => {
      command.control = { current: async () => ({ path: null }) };
      const gate = { open: false, low_since: null, load: { one: 2, five: 2 }, cpus: 8, idle_load: 0.25, idle_minutes: 10, stop_load: 0.75 };
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors, bounce: { waiting: 2, encoding: 4, forced: true, gate } });
      await command.status();
      expect(lines.join('\n')).to.include('Bounce: forced (whatever the load until the queue is empty; #4 now; 2 videos wait)');
    });

    it('shows the wallpaper preset in force, and the mode and filter it sets aside', async () => {
      setMode(db, 'image');
      setPlaylistFilter(db, { tag: ['ocean'] });
      setWallpaperPreset(db, { name: 'stormy', mode: 'video', filter: { tag: ['storm'], stars: 3 } });
      command.control = { current: async () => ({ path: null }) };
      await command.status();
      const text = lines.join('\n');
      expect(text).to.include('Mode: video (image set aside for the wallpaper preset stormy)');
      expect(text).to.include('Wallpaper: stormy (tags storm · 3+ stars; from the visualizer preset)');
      expect(text).to.include('Playlist: tags ocean (yours, set aside meanwhile)');
    });

    it('shows the load and the mode it holds back', async () => {
      setMode(db, 'video');
      setModeHold(db, 'image');
      await writeDaemonState(dir, {
        pid: process.pid, wallpaper: true, monitors, load: { level: 'image', value: 1.91, cpus: 8, window: 1, limit: 1.5, resume_below: 1.13 }
      });
      command.control = { current: async () => ({ path: null }) };

      await command.status();

      const text = lines.join('\n');
      expect(text).to.include('Mode: image (video held back by the system load)');
      expect(text).to.include('Load: images only at 1.91 a CPU, videos back under 1.13 (1 min average, 8 CPUs)');

      lines.length = 0;
      await command.status({ json: true });
      const status = JSON.parse(lines.at(-1));
      expect(status).to.include({ mode: 'image', chosen_mode: 'video' });
      expect(status.daemon.load).to.include({ level: 'image', resume_below: 1.13 });
    });

    it('explains a wallpaper the load has off, apart from one turned off by hand', async () => {
      const off = monitors.map(monitor => ({ ...monitor, socket: null }));
      const load = { level: 'off', value: 3.75, cpus: 8, window: 1, limit: 3, resume_below: 2.25 };
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors: off, load });
      await command.status();
      expect(lines.join('\n')).to.include('wallpaper off until the system load falls')
        .and.include('wallpaper off (held by load), visualizer off')
        .and.include('Load: off at 3.75 a CPU, back under 2.25');

      lines.length = 0;
      await writeDaemonState(dir, { pid: process.pid, wallpaper: false, monitors: off, load });
      await command.status();
      expect(lines.join('\n')).to.include('wallpaper off (backdrop start --wallpaper)');
    });

    it('says that a daemon still starting stops once its start is done', async () => {
      command.service.stop = async () => ({ action: 'stopping', pid: 7 });
      await command.stop();
      expect(lines.at(-1)).to.include('Still starting (pid 7); it stops as soon as its start is done');
    });

    it('confirms stop -m and start -m, naming the other monitors still off', () => {
      command.printMonitors({ monitors_off: ['DP-1', 'HDMI-1'] }, 'DP-1', true);
      command.printMonitors({ monitors_off: ['HDMI-1'] }, 'DP-1', false);
      command.printMonitors({ monitors_off: [] }, 'HDMI-1', false);
      expect(lines.slice(-3).map(line => line.replace(/\x1b\[[0-9;]*m/g, ''))).to.deep.equal([
        'Backdrop off on DP-1  (still off on HDMI-1)', 'Backdrop on again on DP-1  (still off on HDMI-1)', 'Backdrop on again on HDMI-1'
      ]);
    });

    it('says which monitors backdrop is off on, and how to turn it on there', async () => {
      const [first, ...rest] = monitors;
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors_off: [first.name], monitors: [{ ...first, socket: null, off: true }, ...rest] });
      await command.status();
      expect(lines.join('\n')).to.include(`visualizer off, off on ${first.name}`).and.include(`wallpaper off on this monitor (backdrop start -m ${first.name})`);
    });

    it('explains a wallpaper the preset hides, and does not ask mpv for a mode then', async () => {
      const off = monitors.map(monitor => ({ ...monitor, socket: null }));
      await writeDaemonState(dir, { pid: process.pid, wallpaper: true, monitors: off, visualizer: { enabled: true, error: null, hidesWallpaper: true } });
      await command.status();
      expect(lines.join('\n')).to.include('wallpaper off (the preset hides it), visualizer on').and.include('wallpaper off while the preset hides it');
      lines.length = 0;
      await command.status({ json: true });
      expect(JSON.parse(lines.at(-1)).daemon.wallpaper_hidden).to.equal(true);
      lines.length = 0;
      await command.mode('image');
      expect(lines.join('\n')).to.include('Mode: image');
    });

    it('records a mode during off without asking mpv', async () => {
      await writeDaemonState(dir, {
        pid: process.pid, wallpaper: true, monitors: monitors.map(monitor => ({ ...monitor, socket: null })),
        load: { level: 'off', value: 3.75, cpus: 8, window: 1, limit: 3, resume_below: 2.25 }
      });
      setMode(db, 'image');
      setModeHold(db, 'image');

      await command.mode('video');

      expect(lines.join('\n')).to.include('Mode: video (showing images until the system load falls)');
    });

    it('records a mode where the pointer cannot be asked, but not one for a monitor that is not there', async () => {
      await writeDaemonState(dir, { pid: process.pid, wallpaper: false, monitors: monitors.map(monitor => ({ ...monitor, socket: null })) });
      setMode(db, 'video');
      command.control.exec = async () => { throw new Error('Can\'t open display: (null)'); };
      await command.mode('image');
      expect(getMode(db)).to.equal('image');
      expect(await command.mode('video', { monitor: 'DP-9' }).catch(error => error.message)).to.include('DP-9 is not managed');
      expect(getMode(db)).to.equal('image');
    });

    it('shows each monitor\'s visualizer, one given up on, and why the visualizer is off', async () => {
      await writeDaemonState(dir, {
        pid: process.pid, version: '2.20.0', visualizer: { enabled: true, error: null, generation: 1 },
        monitors: [{ ...monitors[0], visualizers: [{ module: 'bars', geometry: '1920x270+0+810', running: true },
          { instance: 'glow', module: 'radial', geometry: '1920x270+0+810', running: true, colors: { fg: '#e67814ff', fg2: '#1a2b3c80' } }] },
          { ...monitors[1], visualizer: { module: 'bars', geometry: '3840x540+1920+1620', running: false } }]
      });
      command.control = { current: async () => ({ path: null }) };
      await command.status();
      const text = lines.join('\n');
      expect(text).to.include('visualizer bars at 1920x270+0+810\n');
      expect(text).to.include('visualizer glow radial at 1920x270+0+810, colors #e67814 to #1a2b3c80\n');
      expect(text).to.not.include('no compositor');
      expect(text).to.include('visualizer bars at 3840x540+1920+1620 (gave up after repeated exits; backdrop visualizer reload)');
      expect(command.describeVisualizer({ module: 'bars', geometry: '1x1+0+0', running: false, error: "request 'setframerate' expects an integer, got 'sixty'" }))
        .to.include("(stopped: request 'setframerate' expects an integer, got 'sixty'; backdrop visualizer reload)");
      expect(command.describeVisualizer({ module: 'bars', geometry: '1x1+0+0', running: true, colors: { fg: '#e67814ff', background: '#0a0f1a4d' } }))
        .to.equal('visualizer bars at 1x1+0+0, colors #e67814, background #0a0f1a4d');

      await writeDaemonState(dir, { pid: process.pid, monitors, visualizer: { enabled: false, error: 'visualizer.module must be bars', generation: 1 } });
      lines.length = 0;
      await command.status();
      expect(lines).to.include('Visualizer: off: visualizer.module must be bars');

      await writeDaemonState(dir, { pid: process.pid, monitors, visualizer: { enabled: true, error: null, compositor: false, generation: 1 } });
      lines.length = 0;
      await command.status();
      expect(lines).to.include('Visualizer: no compositor runs: the area around the bars shows black (start picom or another compositor)');
      expect((await command.statusJson()).daemon.compositor).to.equal(false);
      await writeDaemonState(dir, { pid: process.pid, monitors, queue: { task: 'Bounce.js:286', since: new Date(Date.now() - 40_000).toISOString() } });
      lines.length = 0;
      await command.status();
      expect(lines).to.include('Daemon: busy with Bounce.js:286 for 40 s: requests wait behind it');

      await writeDaemonState(dir, { pid: process.pid, monitors, dropped: [7, 9] });
      lines.length = 0;
      await command.status();
      expect(lines).to.include('Left out: #7, #9: mpv hung on them (backdrop retry --hung)');
    });

    it('points at unplayable files when eligible media exists but nothing loaded', async () => {
      const id = addVideo(1, 3840, 2160);
      db.addRating(id, 2);
      command.control = { current: async () => ({ path: null }) };

      await command.status();

      expect(lines.join('\n')).to.include('1 videos fit but none loaded');
    });

    it('shows each monitor\'s recent mpv CPU and decoder, and the item\'s average in current', async () => {
      const id = addVideo(1, 1920, 1080);
      await writeDaemonState(dir, { pid: process.pid, monitors: [{ ...monitors[0], cpu: 3.25, hwdec: 'vaapi', gpuMemory: 1.5 * 1024 ** 3 }] });
      db.addPlaybackSample(id, 750, 30);
      db.setDecoder(id, 'no');
      const playing = { monitor: monitors[0], path: '/m/1.mp4', media: db.getMedia(id), rating: null };
      command.control = { current: async () => playing };

      await command.status();
      await command.current({});

      const text = lines.join('\n');
      expect(text).to.include('DP-1 1920x1080, 1 videos eligible, cpu 3.3% vaapi, gpu 1.5 GB');
      expect(text).to.include('cpu 4.0% over 12m30s, software');
    });

    it('prints status, current and a stopped mode switch as JSON', async () => {
      const id = addVideo(1, 1920, 1080, { duration: 12, fps: 30 });
      db.addRating(id, 3, '1920x1080');
      db.addPlaybackSample(id, 100, 5); db.setDecoder(id, 'vaapi');
      await writeDaemonState(dir, { pid: process.pid, monitors: [{ ...monitors[0], cpu: 2.345, hwdec: 'vaapi', gpuMemory: 4096 }] });
      const playing = { monitor: monitors[0], path: '/m/1.mp4', media: db.getMedia(id), rating: db.getLatestRating(id) };
      command.control = { current: async () => playing };

      await command.status({ json: true });
      const status = JSON.parse(lines.at(-1));
      expect(status).to.deep.include({ mode: 'video', daemon: { running: true, pid: process.pid, wallpaper: true, visualizer: false, compositor: null, load: null, power: null, span: null, wallpaper_hidden: false, wallpaper_hidden_on: [] } });
      expect(status.monitors[0]).to.include({ name: 'DP-1', eligible: 1, cpu_percent: 2.3, decoder: 'vaapi', gpu_memory_bytes: 4096 });
      expect(status.monitors[0].playing).to.include({ id, duration: 12, fps: 30 });
      expect(status.monitors[0].playing.playback).to.deep.equal({ cpu_percent: 5, seconds: 100, decoder: 'vaapi' });

      await command.current({ json: true });
      const current = JSON.parse(lines.at(-1));
      expect(current.monitor).to.deep.equal({ name: 'DP-1', width: 1920, height: 1080 });
      expect(current.item.rating.value).to.equal(3);
      expect(current.item.bounce_state).to.equal('off');
      expect(current.item.rating.at).to.match(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

      command.control = { current: async () => ({ monitor: monitors[0], path: null, media: null, rating: null }) };
      await command.current({ json: true });
      expect(JSON.parse(lines.at(-1)).item).to.be.null;

      await fs.remove(statePath(dir));
      command = new DisplayCommand(config, db, silentLogger);
      await command.mode('image', { json: true });
      expect(JSON.parse(lines.at(-1))).to.deep.equal({ mode: 'image', monitor: null, item: null });
      await command.status({ json: true });
      const stopped = JSON.parse(lines.at(-1));
      expect(stopped).to.deep.equal({ mode: 'image', chosen_mode: 'image', mode_reason: null, playlist: null, schedule: null, daemon: { running: false, pid: null, wallpaper: null, visualizer: null, compositor: null, load: null, power: null, span: null, wallpaper_hidden: false, wallpaper_hidden_on: [] }, monitors: [], screensaver: null, smoothing: null, offload: stopped.offload, web: null, config_warnings: [] });
      expect(stopped.offload).to.include({ paused: false, checked_at: null, host: null, queues: null });
      expect(stopped.offload.workers).to.deep.equal([]);
      expect(stopped.offload.accept).to.deep.equal({ on: true, set: false });

      config.warnings = ['Unknown config key "displya"; closest: "display"'];
      await command.status({ json: true });
      expect(JSON.parse(lines.at(-1)).config_warnings).to.deep.equal(config.warnings);
      await command.status();
      expect(lines.join('\n')).to.include('Config: Unknown config key "displya"; closest: "display"');
      config.warnings = [];
    });

    it('says the daemon waits when none of its configured monitors is active', async () => {
      await writeDaemonState(dir, { pid: process.pid, monitors: [] });
      await command.status();
      expect(lines.join('\n')).to.include('waiting for the monitors in display.monitors');
      let caught;
      try { await command.next({}); } catch (error) { caught = error; }
      expect(caught.message).to.include('waiting for its configured monitors');
    });

    it('suggests importing when upscaling is allowed and the library is empty', async () => {
      config.set('display.allow_upscale', true);
      command.control = { current: async () => ({ path: null }) };

      await command.status();

      expect(lines.join('\n')).to.include('No videos in the library');
    });
  });

  describe('start and stop by part', () => {
    let signals, spawnedArgs, answer;
    beforeEach(() => {
      signals = [];
      spawnedArgs = [];
      answer = null;
      command = new DisplayCommand(config, db, silentLogger, {
        timeout: 500,
        kill: (pid, signal) => { signals.push([pid, signal]); return answer?.(); },
        spawnProcess: (file, args) => {
          spawnedArgs.push(args.slice(1));
          setTimeout(() => writeDaemonState(dir, { pid: process.pid, wallpaper: !args.includes('--no-wallpaper'), control: 0, monitors }), 10);
          return { unref() {}, exitCode: null };
        }
      });
    });
    // Renamed into place as the daemon does: the command polling this reads half a file as no daemon
    const running = async (extra = {}) => {
      await fs.writeJson(`${statePath(dir)}.tmp`, {
      pid: process.pid, version: '2.21.0', wallpaper: true, control: 0, visualizer: { enabled: true, error: null, generation: 1 }, monitors, ...extra
      });
      await fs.rename(`${statePath(dir)}.tmp`, statePath(dir));
    };

    it('starts the daemon with only the parts named', async () => {
      await fs.remove(statePath(dir));
      await command.start({ visualizer: true });
      expect(spawnedArgs[0]).to.deep.equal(['daemon', '--no-wallpaper', '--visualizer']);
      expect(lines.at(-1)).to.include('Started').and.include('wallpaper off');
      await fs.remove(statePath(dir));
      await command.start({ wallpaper: true });
      expect(spawnedArgs[1]).to.deep.equal(['daemon', '--wallpaper', '--no-visualizer']);
      await fs.remove(statePath(dir));
      await command.start({});
      expect(spawnedArgs[2]).to.deep.equal(['daemon']);
      // A bad visualizer section fails before anything starts
      await fs.remove(statePath(dir));
      config.set('visualizer.module', 'spiral');
      expect(await command.start({ visualizer: true }).catch(error => error.message)).to.include('visualizer.module must be');
      expect(spawnedArgs).to.have.length(3);
    });

    it('asks a running daemon to switch a part, and reports what is on afterwards', async () => {
      await running();
      answer = () => setTimeout(() => running({ wallpaper: false, control: 1 }), 10);
      await command.stop({ wallpaper: true });
      expect(signals).to.deep.equal([[process.pid, 'SIGUSR1']]);
      expect(await fs.readJson(path.join(dir, 'control.json'))).to.deep.equal({ pid: process.pid, wallpaper: false });
      expect(lines.at(-1)).to.include('wallpaper off, visualizer on');

      answer = () => setTimeout(() => fs.remove(statePath(dir)), 10);
      await command.stop({ visualizer: true });
      expect(lines.at(-1)).to.include('Stopped: the wallpaper and visualizer are both off');
    });

    it('asks the daemon to restack and lists the overlays it found, also as JSON, or says it is not running', async () => {
      const overlay = { window: 0x5000001, name: 'sleeve', position: 'below', geometry: '1920x1080+0+0', colors: { background: '#102030', main: [] } };
      await running();
      answer = () => setTimeout(() => running({ control: 1, monitors: [{ ...monitors[0], overlays: [overlay] }, monitors[1]] }), 10);
      await command.restack();
      expect(await fs.readJson(path.join(dir, 'control.json'))).to.deep.equal({ pid: process.pid, restack: true });
      expect(lines.slice(-2).join('\n')).to.include('Restacked with 1 overlay')
        .and.include('DP-1: overlay "sleeve" below the visualizer at 1920x1080+0+0, background #102030');

      await running();
      answer = () => setTimeout(() => running({ control: 1 }), 10);
      await command.restack({ json: true });
      expect(JSON.parse(lines.at(-1))).to.deep.equal({ monitors: [{ name: 'DP-1', overlays: [] }, { name: 'DP-2', overlays: [] }] });

      await fs.remove(statePath(dir));
      expect(await command.restack().catch(error => error.message)).to.equal('The daemon is not running (backdrop start)');
    });

    it('reports a visualizer that failed to turn on, and refuses daemons without control', async () => {
      await running({ visualizer: { enabled: false, error: null, generation: 1 } });
      answer = () => setTimeout(() => running({ control: 1, visualizer: { enabled: true, error: 'GLava shaders not found', generation: 2 } }), 10);
      expect(await command.start({ visualizer: true }).catch(error => error.message)).to.equal('Visualizer off: GLava shaders not found');

      await running({ control: undefined });
      expect(await command.stop({ wallpaper: true }).catch(error => error.message)).to.include('cannot take this request; restart it');
      await running();
      await command.start({});
      expect(lines.at(-1)).to.include('Already running');
    });

    it('shows a monitor without wallpaper in status, and says why commands that need mpv fail', async () => {
      await running({ wallpaper: false, monitors: monitors.map(monitor => ({ ...monitor, socket: null })) });
      command.control = new (await import('../../src/display/DisplayControl.js')).DisplayControl({ config, database: db });
      await command.status();
      const text = lines.join('\n');
      expect(text).to.include('wallpaper off, visualizer on');
      expect(text).to.include('wallpaper off (backdrop start --wallpaper)');
      expect(await command.control.current('DP-1').catch(error => error.message))
        .to.equal('The wallpaper is off; turn it on with `backdrop start --wallpaper`');
      // mode only records the new mode, which the wallpaper starts in when turned on
      await command.mode('image', {});
      expect(getMode(db)).to.equal('image');
    });
  });

  describe('stop after a crash', () => {
    it('ends what a dead daemon left running, or says nothing runs', async () => {
      await fs.remove(statePath(dir));
      let orphans = [{ pid: 10, command: 'xwinwrap' }, { pid: 11, command: 'glava' }];
      const reaped = [];
      command = new DisplayCommand(config, db, silentLogger, { reap: async runtime => { reaped.push(runtime); return orphans; } });
      await command.stop();
      expect(reaped).to.deep.equal([dir]);
      expect(lines.at(-1)).to.equal('Stopped xwinwrap (pid 10), glava (pid 11), left running by a daemon that exited without stopping');
      orphans = [];
      await command.stop();
      expect(lines.at(-1)).to.equal('Not running');
    });
  });

  describe('restart', () => {
    it('says what it restarted, from which version, and what was already current', async () => {
      command = new DisplayCommand(config, db, silentLogger, { version: '3.0.0' });
      command.service.restart = sinon.stub().resolves({ daemon: { from: '2.94.3' }, web: 'not-running' });
      await command.restart({ ifStale: true });
      expect(command.service.restart.firstCall.args[0]).to.deep.equal({ ifStale: true, version: '3.0.0' });
      expect(lines).to.deep.equal(['Daemon: restarted 2.94.3 -> 3.0.0', 'Web: not running']);
      lines.length = 0;
      command.service.restart = sinon.stub().resolves({ daemon: 'current', web: { from: null } });
      await command.restart({});
      expect(lines).to.deep.equal(['Daemon: already on 3.0.0', 'Web: restarted 3.0.0']);
    });
  });

  describe('playlist', () => {
    it('sets, shows and clears the filter, warning about a monitor it leaves empty', async () => {
      addVideo(1, 3840, 2160, { original_name: 'ocean.mp4' });
      command.service.control = {
        state: async () => ({ monitors }),
        playlist: async filter => ({ filter, running: true, monitors: { 'DP-1': { count: 0, fallback: true }, 'DP-2': { count: 1, fallback: false } } })
      };
      await command.playlist(undefined, { tag: ['ocean'] });
      expect(lines).to.deep.equal(['Playlist: tags ocean', '  DP-1: nothing matches here; playing all 0 eligible items', '  DP-2: 1 items']);
      lines.length = 0;
      await command.playlist(undefined, { clear: true });
      expect(lines[0]).to.equal('Playlist: everything (filter cleared)');
      lines.length = 0;
      await command.playlist(undefined, { json: true });
      expect(JSON.parse(lines.join(''))).to.deep.include({ filter: null, monitors: { 'DP-1': { count: 1, fallback: false }, 'DP-2': { count: 1, fallback: false } } });
    });

    it('says the next start plays it while the daemon is stopped', async () => {
      addVideo(1, 3840, 2160, { original_name: 'ocean.mp4' });
      await fs.remove(statePath(dir));
      await command.playlist(undefined, { tag: ['ocean'] });
      expect(lines.join('\n')).to.include('Playlist: tags ocean').and.include('its next start plays this playlist');
      expect(db.getSetting('playlist_filter')).to.deep.equal({ tag: ['ocean'] });
    });

    it('saves the filters given or in force by a name, and removes one', async () => {
      const playlists = { save: sinon.stub().callsFake(async (name, { kind = null, ...filter }) => ({ name, mode: kind, filter })), remove: sinon.stub().resolves(), list: () => [{ name: 'sea', count: 3 }] };
      command.service.playlists = playlists;
      await command.playlist(undefined, { save: 'sea', where: ['blue>30%'], minRating: '2', kind: 'video' });
      expect(playlists.save.lastCall.args).to.deep.equal(['sea', { where: ['blue>30%'], stars: 2, kind: 'video' }, { replace: false }]);
      expect(lines).to.deep.equal(['Saved "sea": videos · blue>30% · 2+ stars (backdrop playlist "sea" plays it)']);
      db.setSetting('playlist_filter', { name: 'old', tag: ['ocean'] });
      await command.playlist(undefined, { save: 'sea', replace: true });
      expect(playlists.save.lastCall.args).to.deep.equal(['sea', { tag: ['ocean'] }, { replace: true }]);
      await command.playlist(undefined, { remove: 'sea' });
      expect(playlists.remove.args).to.deep.equal([['sea']]);
      const refused = async (...args) => command.playlist(...args).then(() => null, error => error.message);
      expect(await refused('sea', { save: 'x' })).to.include('alone');
      expect(await refused(undefined, { kind: 'gif' })).to.include('--kind accepts');
      expect(await refused(undefined, { minRating: '9' })).to.include('Minimum rating');
    });
  });

  describe('navigation', () => {
    it('shows the item next switched to, randomly when display.order is random', async () => {
      const id = addVideo(1, 1920, 1080);
      db.addRating(id, 3);
      const playing = { monitor: monitors[0], path: '/m/1.mp4', media: db.getMedia(id), rating: db.getLatestRating(id) };
      command.control = { next: sinon.stub().resolves(playing), prev: sinon.stub().resolves(playing) };
      config.set('display.order', 'random');

      await command.next({ monitor: 'DP-1' });
      await command.prev({ line: true });

      expect(command.control.next.calledOnceWithExactly('DP-1', { random: true })).to.be.true;
      expect(lines[0]).to.equal(`#${id}  video  1920x1080  landscape  3/3 landscape  DP-1`);
      expect(lines.at(-1)).to.equal(`#${id}\tvideo\t1920x1080\t\t\tlandscape\t3/3\tlocal\t\t/m/1.mp4`);
      await command.next({ random: false });
      expect(command.control.next.lastCall.args[1]).to.deep.equal({ random: false });
    });

    it('passes the displayable items matching --query/--tag to next and validates queries first', async () => {
      const ocean = addVideo(1, 1920, 1080);
      const skipped = addVideo(2, 1920, 1080);
      db.addRating(skipped, 0);
      db.addMedia({ kind: 'video', source: 'pexels', source_id: 3 });
      const search = db.addSearch('pexels', 'Ocean');
      for (const id of [ocean, skipped]) db.addSearchResult(search, id, 1);
      const playing = { monitor: monitors[0], path: '/m/1.mp4', media: db.getMedia(ocean), rating: null };
      command.control = { next: sinon.stub().resolves(playing) };
      config.set('display.order', 'shuffle');

      await command.next({ query: ['ocean'] });
      const [, { random, matches }] = command.control.next.lastCall.args;
      expect(random).to.be.false;
      expect(matches.map(m => m.id)).to.deep.equal([ocean]);
      let caught; try { await command.next({ query: ['oceans'] }); } catch (error) { caught = error; }
      expect(caught.message).to.include('No search used the query "oceans"');
      expect(command.control.next.callCount).to.equal(1);
    });

    it('keeps the filters and order next was given until --clear, and shows them in status', async () => {
      const ocean = addVideo(1, 1920, 1080);
      db.addSearchResult(db.addSearch('pexels', 'Ocean'), ocean, 1);
      const playing = { monitor: monitors[0], path: '/m/1.mp4', media: db.getMedia(ocean), rating: null };
      command.control = { next: sinon.stub().resolves(playing), current: sinon.stub().resolves(playing) };
      config.set('display.order', 'random');

      await command.next({ query: ['ocean'], random: false });
      await command.next({});
      const [, { random, matches }] = command.control.next.lastCall.args;
      expect(random).to.be.false;
      expect(matches.map(m => m.id)).to.deep.equal([ocean]);
      // A mistyped query fails and leaves the stored filters alone
      let caught; try { await command.next({ query: ['oceans'] }); } catch (error) { caught = error; }
      expect(caught.message).to.include('No search used the query "oceans"');

      lines.length = 0;
      await command.status();
      expect(lines.find(line => line.startsWith('Next'))).to.equal('Next: in order, query "ocean" (next --clear to drop)');

      await command.next({ clear: true });
      expect(command.control.next.lastCall.args[1]).to.deep.equal({ random: true });
      lines.length = 0;
      await command.status();
      expect(lines.some(line => line.startsWith('Next'))).to.be.false;
    });

    it('lists the durations next stored with the filters', async () => {
      await fs.writeJson(path.join(dir, 'next-filters.json'), { pid: process.pid, tag: ['sky'], image_duration: 90, video_duration: 0 });
      command.control = { current: async () => ({ path: null }) };
      await command.status();
      expect(lines.find(line => line.startsWith('Next'))).to.equal('Next: tags sky, images 90s, videos forever (next --clear to drop)');
      expect(command.describeNextFilters({ image_duration: 300, video_duration: 7200 })).to.equal('images 5m, videos 2h');
    });

    it('prints one line for current --line', async () => {
      const id = addVideo(1, 1920, 1080);
      command.control = { current: async () => ({ monitor: monitors[0], path: '/m/1.mp4', media: db.getMedia(id), rating: null }) };
      await command.current({ line: true });
      expect(lines).to.deep.equal([`#${id}\tvideo\t1920x1080\t\t\tlandscape\tunrated\tlocal\t\t/m/1.mp4`]);
    });

    it('shows what the target monitor plays after a mode switch, or only the mode when stopped', async () => {
      const id = addVideo(1, 1920, 1080);
      const switchTo = sinon.stub().callsFake(async (name, change) => (
        { monitor: monitors[1], path: '/m/1.mp4', media: db.getMedia(id), rating: null, result: await change() }
      ));
      command.control = { state: async () => ({ monitors }), targetMonitor: async () => ({ ...monitors[1], socket: '/run/DP-2.sock' }), switchTo,
        mode: async () => ({ mode: 'video', running: true, counts: { 'DP-1': 1, 'DP-2': 0 } }) };

      await command.mode('video', { monitor: 'DP-2', line: true });

      expect(switchTo.firstCall.args[0]).to.equal('DP-2');
      expect(lines).to.deep.equal(['Mode: video', '  DP-1: 1 items', '  DP-2: no videos at this resolution',
        `#${id}\tvideo\t1920x1080\t\t\tlandscape\tunrated\tlocal\t\t/m/1.mp4`]);

      lines.length = 0;
      command.control = { state: async () => null, mode: async () => ({ mode: 'image', running: false, counts: {} }) };
      await command.mode('image', {});
      expect(lines).to.deep.equal(['Mode: image']);
    });
  });

  it('says a bounce waits for its reversed copy, or starts at the end of the pass once the copy is there', async () => {
    const id = addVideo(1, 1920, 1080);
    const file = path.join(dir, 'video.mp4');
    await fs.outputFile(file, 'video');
    db.updateMedia(id, { path: file, sha256: fakeSha(id) });
    const media = db.getMedia(id);
    command.control = { bounce: sinon.stub().resolves({ monitor: { name: 'DP-2' }, media, bounce: true, bouncing: true }) };
    await command.bounce('on', {});
    expect(lines.at(-1)).to.equal('DP-2: bounce on, reversing in the background; it bounces once that is done');
    await fs.outputFile(path.join(config.get().paths.bounce, `${fakeSha(id)}.mp4`), 'reversed');
    await command.bounce('on', {});
    expect(lines.at(-1)).to.equal('DP-2: bounce on, from the end of this pass');
  });

  it('prints the stored dim for the target monitor', async () => {
    command.control = { dim: sinon.stub().resolves({ monitor: { name: 'DP-2' }, dim: 30 }) };

    await command.dim('+10', { monitor: 'DP-2' });

    expect(command.control.dim.calledOnceWithExactly('+10', 'DP-2', { expect: undefined })).to.be.true;
    expect(lines).to.deep.equal(['DP-2: dim 30']);
  });

  it('says when the music dim shows instead of the stored one', async () => {
    command.control = { dim: sinon.stub().resolves({ monitor: { name: 'DP-2' }, dim: 10, shown: 30 }) };
    await command.dim('10', {});
    expect(lines).to.deep.equal(['DP-2: dim 10 (30 while music plays)']);
  });
});
