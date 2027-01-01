import { ensurePrivateDir } from '../utils/privateDir.js';
import { fileURLToPath } from 'url';
import { spawn as spawnProcess } from 'child_process';
import { watch as watchFiles } from 'fs';
import { createRequire } from 'module';
import fs from 'fs-extra';
import path from 'path';
import { MpvClient } from './MpvClient.js';
import { listMonitors, selectMonitors, missingMonitors, geometry, runBounded } from './Monitors.js';
import {
  getMode, displayMode, lastMediaKey, loadPlaylist, syncPlaylist, appendToPlaylist, modeOfKind, removeFailedEntry, contrastFor, reshuffleOnWrap, ratingWeights, weightOf,
  playbackLimits, plannedPlay, positionAfter, dropEntries, replaceEntry, playlistMatch, describePlaylistFilter, loadStreams, streamFor, streamLimits
} from './Playlist.js';
import { Importer } from '../library/Importer.js';
import { purgeTrash } from '../library/purge.js';
import { backupIfDue } from '../database/backup.js';
import { thumbnailFor } from '../library/thumbnail.js';
import { CHECK_MS as OFFLOAD_CHECK_MS, OffloadUnavailable, RemoteEncoder } from '../offload/RemoteEncoder.js';
import { offloadSwitches } from '../offload/switches.js';
import { NVIDIA_DRIVER, defaultEncoders, probeVideo, reversedPath, reverseVideo } from '../library/reverse.js';
import { smoothedPath, smoothedReversedPath, smoothVideo } from '../library/smooth.js';
import { canReadKernelLog, followKernelLog } from './kernelLog.js';
import { entryPath, isBounceUrl, playsBounce } from './bounce.js';
import { Bounce, UNAVAILABLE } from './daemon/Bounce.js';
import { WallpaperFade, FADE_STEP_MS as WALLPAPER_FADE_STEP_MS } from './daemon/WallpaperFade.js';
import { Smooth } from './daemon/Smooth.js';
import { StreamRetry } from './daemon/StreamRetry.js';
import { presetsOf } from '../visualizer/settings.js';
import { WallpaperPresets, lookOn } from './daemon/WallpaperPresets.js';
import { Schedule } from './daemon/Schedule.js';
import { Power } from './daemon/Power.js';
import { notifyMode, notifyPlaying, notifyPreset, notifyError, notifyLoad } from '../utils/notify.js';
import { outputTail } from './outputTail.js';
import { VisualizerManager, formatGeometry } from '../visualizer/VisualizerManager.js';
import { sampleMedia } from '../visualizer/palette.js';
import { ChildRegistry, processStart, reapOrphans } from './children.js';
import { cpuPercent } from './cpu.js';
import { readGpuMemory } from './gpu.js';
import { HANGS_TO_DROP, readState } from './state.js';
import { SPAN, spanArea, spanSetting } from './span.js';
import { settlesWithin } from '../utils/wait.js';
import { daemonLockPath, statePath, nextFiltersPath } from './runtimeFiles.js';
import { FileLock } from '../utils/fileLock.js';
import { Screensaver, IDLE_CHECK_MS, reservedPresets } from './daemon/Screensaver.js';
import { removePartials } from '../library/partials.js';
import { FileRetry } from './daemon/FileRetry.js';
import { SyncSchedule, SYNC_CHECK_MS } from './daemon/Sync.js';

// A queued task running longer than this is logged with where it was queued from; checked this often
export const QUEUE_SLOW_MS = 30_000;
// A task running this long goes into state.json, so a CLI request that times out behind it can name it
export const QUEUE_BUSY_MS = 5_000;
const QUEUE_CHECK_MS = 10_000;
// How often the wall clock is compared with the monotonic one, and the difference that counts as a jump (a suspend,
// or the time set): Node's timers run on the monotonic clock, which stands still while the machine sleeps
const CLOCK_CHECK_MS = 60_000;
const CLOCK_JUMP_MS = 120_000;

// The first stack line outside Daemon.enqueue: the file and line of the code that queued a task (src/... :LINE)
export function queuedFrom(stack = '') {
  const lines = stack.split('\n').slice(1).map(line => line.trim());
  const caller = lines.find(line => !/\benqueue\b/.test(line)) ?? lines[0] ?? '';
  const where = /([^/\s(]+\.js):(\d+)/.exec(caller);
  const name = /^at (?:async )?([\w.$<>]+) /.exec(caller)?.[1];
  return where ? `${name ? `${name} ` : ''}${where[1]}:${where[2]}` : 'unknown';
}
import { InfoLabel } from './daemon/InfoLabel.js';
import { VisualizerKeys } from './daemon/VisualizerKeys.js';
import { Randomizer } from './daemon/Randomizer.js';
import { Styles } from './daemon/Styles.js';
import { Backgrounds } from './daemon/Backgrounds.js';
import { CoverLevels } from './daemon/CoverLevels.js';
import { Measuring } from './daemon/Measuring.js';
import { AutoPreset } from './daemon/AutoPreset.js';
import { NowPlaying } from './daemon/NowPlaying.js';
import { ControlRequests } from './daemon/ControlRequests.js';
import { ConfigChanges } from './daemon/ConfigChanges.js';
import { VeilFrames } from './daemon/VeilFrames.js';
import { WallpaperColors } from './daemon/WallpaperColors.js';
import { Health } from './daemon/Health.js';
import { DIM_FADE_MS, Dims } from './daemon/Dims.js';
import { ImportWatcher, IMPORT_SETTLE_MS } from './daemon/ImportWatcher.js';
import { LoadShedding } from './daemon/LoadShedding.js';
import { AudioRelay } from './daemon/AudioRelay.js';
import { OutputWatcher } from './outputWatcher.js';
import { withX11 } from './x11.js';
import { SleevedHub } from '../visualizer/sleeved.js';

const RESTART_WINDOW_MS = 60_000;
// A monitor given up on is tried again after this, once its trouble may have passed (a driver reset, a file system back)
const GIVE_UP_RETRY_MS = 10 * 60_000;
// How long no copy is encoded after one found the disk full
const ENCODE_HOLD_MS = 10 * 60_000;
const MAX_RESTARTS = 5;
export { HANGS_TO_DROP };

// A hang counts against an item's files as they are: its own and the reversed and smoothed copies mpv may play in its
// place, their sizes summed and the newest whole-millisecond mtime, so a rebuilt copy is a change too; both null when
// the item's own file cannot be read
export function itemStamp(media, paths = {}) {
  const stat = file => {
    try {
      return file ? fs.statSync(file) : null;
    } catch {
      return null;
    }
  };
  const own = stat(media.path);
  if (!own) return { size: null, mtimeMs: null };
  const copies = [reversedPath(media, paths.bounce), smoothedPath(media, paths.smooth), smoothedReversedPath(media, paths.smooth)].map(stat).filter(Boolean);
  return [own, ...copies].reduce((stamp, each) => ({ size: stamp.size + each.size, mtimeMs: Math.max(stamp.mtimeMs, Math.floor(each.mtimeMs)) }), { size: 0, mtimeMs: 0 });
}
// A play this long ends a hang short of a drop: the item plays
const CLEAN_PLAY_MS = 30_000;
const RESTART_DELAY_MS = 1000;
// A started mpv with media to show that has not opened a file by then, or opened one and drew no frame, is killed, so
// the restart path tries again; after a hotplug one once came up with no picture and never left that state
const FIRST_FILE_TIMEOUT_MS = 15_000;
// mpv answers nothing while it sets up video, which a slow GPU or decoder probe can stretch to several seconds
const MPV_COMMAND_TIMEOUT_MS = 15_000;
const STOP_GRACE_MS = 2000;
// An mpv being stopped gets this long to take quit before its processes are signalled: a hung one never answers, and
// hotplugs, presets and the load stop wallpapers inside the daemon's queue
const QUIT_TIMEOUT_MS = 1000;
// An mpv that misses this many IPC health checks in a row is killed and restarted
const HEALTH_INTERVAL_MS = 30_000;
const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
// Monitor layout changes (hotplug, xrandr) are picked up this often while no i3 output events arrive (another
// window manager, i3 restarting)
const MONITOR_POLL_MS = 5000;
// With i3's output events live, the layout is read on each event, and otherwise only this often as a fallback:
// a missed event is rare, so there is no need to ask often
const MONITOR_FALLBACK_MS = 60_000;
// The load average is read this often when the load section is on
const LOAD_INTERVAL_MS = 15_000;
// Files the daemon's imports hash and probe at once, fewer than the CLI so playback keeps its CPU
const DAEMON_IMPORT_CONCURRENCY = 2;
// The startup import logs how far it is at most this often
const IMPORT_PROGRESS_MS = 30_000;

const { version } = createRequire(import.meta.url)('../../package.json');
// sockaddr_un.sun_path is 108 bytes including the terminating NUL
const MAX_SOCKET_PATH = 107;

// Quiet time after the last change to the config file before it is read; editors write a file in steps
const CONFIG_SETTLE_MS = 300;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));


export { statePath, controlPath, controlRequestPath, nextFiltersPath } from './runtimeFiles.js';
export { isProcessRunning, readState } from './state.js';

// mpv's hardware decoders, most likely first: NVIDIA's own (nvdec) where its driver is loaded, since a
// VAAPI probe through nvidia-vaapi-driver can deadlock mpv there (no IPC answers at all; minerva, 2.85.1);
// VAAPI elsewhere, since auto-safe tries CUDA before it, which stalled mpv's start ~6 s on a machine with
// CUDA's libraries but no NVIDIA card (2.50.7). auto-safe keeps the rest and software decoding after it.
export function defaultHwdec({ exists = fs.existsSync } = {}) {
  return exists(NVIDIA_DRIVER) ? 'nvdec,auto-safe' : 'vaapi,auto-safe';
}

// What mpv draws with, null for its own choice: OpenGL where NVIDIA's driver is loaded. mpv picks Vulkan, whose driver
// there (580.196, a GTX 960), given nvdec's frames, stopped answering at a change of video, the whole of mpv waiting on it for good, until the
// health check started it again 45 s later (3.98.0)
export function defaultGpuApi({ exists = fs.existsSync } = {}) {
  return exists(NVIDIA_DRIVER) ? 'opengl' : null;
}

// The slow pan and zoom on images (display.image_motion), a script inside each mpv
export const MOTION_SCRIPT = fileURLToPath(new URL('../../share/mpv/backdrop-motion.lua', import.meta.url));
export const IMAGE_MOTIONS = ['none', 'drift', 'zoom-in', 'zoom-out'];

// The script's options for display (script-opts, and the script-message that changes them live)
export function motionOptions(display) {
  return { mode: display.image_motion ?? 'none', zoom: display.image_motion_zoom ?? 0.15 };
}

export function buildCommand(monitor, socketPath, display, { hwdec = defaultHwdec(), gpuApi = defaultGpuApi() } = {}) {
  const motion = motionOptions(display);
  return {
    file: 'xwinwrap',
    args: [
      ...display.xwinwrap_args,
      '-g', geometry(monitor),
      '--',
      'mpv',
      '-wid', 'WID',
      '--no-config',
      `--input-ipc-server=${socketPath}`,
      '--idle=yes',
      '--loop-playlist=inf',
      '--no-audio',
      '--no-osc',
      '--no-osd-bar',
      '--no-input-default-bindings',
      '--no-stop-screensaver',
      // Warnings and errors reach the daemon's pipe (outputTail), so an exit can say why; --quiet drops the status line
      '--quiet',
      '--msg-level=all=warn',
      '--framedrop=vo',
      '--panscan=1.0',
      `--script=${MOTION_SCRIPT}`,
      `--script-opts=backdrop-motion-mode=${motion.mode},backdrop-motion-zoom=${motion.zoom}`,
      // display.mpv_args come after, so a --hwdec or --gpu-api there wins
      `--hwdec=${hwdec}`,
      ...(gpuApi ? [`--gpu-api=${gpuApi}`] : []),
      ...display.mpv_args
    ]
  };
}

export class Daemon {
  constructor({
    config, database, logger,
    spawn = spawnProcess, exec = runBounded, connect = MpvClient.connect, kill = process.kill,
    restartDelay = RESTART_DELAY_MS, encodeHold = ENCODE_HOLD_MS, giveUpRetry = GIVE_UP_RETRY_MS, firstFileTimeout = FIRST_FILE_TIMEOUT_MS, stopGrace = STOP_GRACE_MS, quitTimeout = QUIT_TIMEOUT_MS, queueBusy = QUEUE_BUSY_MS, dimFade = DIM_FADE_MS, wallpaperFadeStep = WALLPAPER_FADE_STEP_MS,
    healthInterval = HEALTH_INTERVAL_MS, purgeInterval = PURGE_INTERVAL_MS, importProgressInterval = IMPORT_PROGRESS_MS,
    monitorInterval = MONITOR_POLL_MS, now = Date.now,
    // Time awake, which play times and waits count by (a suspend is not time played); a test's clock stands for both
    monotonic = now === Date.now ? () => performance.now() : now, clockInterval = CLOCK_CHECK_MS, readFile, readPower, syncInterval = SYNC_CHECK_MS, runSync = null,
    importer = new Importer({ config, database, logger }),
    purge = () => purgeTrash({ config, database, logger }),
    backup = () => backupIfDue(database, { days: config.get().library.backup_days, keep: config.get().library.backup_keep }),
    thumbnail = media => thumbnailFor(media, config.get().paths.thumbnails, { logger, nice: true }),
    // A bouncing video's reversed copy (src/library/reverse.js); resolves to its path, or null
    reverse = (media, { signal, dir } = {}) => reverseVideo(media, dir ?? config.get().paths.bounce, { logger, signal, encoders: defaultEncoders() }),
    // A slowed video's smoothed copy (src/library/smooth.js); resolves to its path, or null
    smoothVideo: smoothen = (media, { dir, size, target, rife, gpu, signal } = {}) => smoothVideo(media, dir, { rife, size, target, gpu, logger, signal, encoders: defaultEncoders() }),
    // Encodes on another machine (offload.hosts); built in the constructor with the tracked spawn unless given
    offload = null, offloadInterval = OFFLOAD_CHECK_MS,
    // The kernel log, watched while RIFE runs on a GPU (src/display/kernelLog.js)
    kernelLog = { readable: () => canReadKernelLog(), follow: onLine => followKernelLog(onLine, { onError: error => logger.warn('Failed to follow the kernel log', { error: error.message }) }) },
    visualizers, reloadConfig = () => config.reloadSection('visualizer'),
    // The whole config file loaded and checked again, for a saved change; throws on a mistake in it
    readConfig = async () => {
      const fresh = new config.constructor(config.configPath);
      fresh.hostname = config.hostname;
      await fresh.loadConfig();
      return fresh;
    },
    watch = watchFiles, configSettle = CONFIG_SETTLE_MS, importSettle = IMPORT_SETTLE_MS,
    readStart = processStart, reap = runtimeDir => reapOrphans(runtimeDir, { kill, logger }),
    samplePalette = (media, monitor, options) => sampleMedia(media, monitor, options),
    // Bytes of GPU memory an mpv holds (src/display/gpu.js), null when unknown
    gpuMemory = pid => readGpuMemory(pid),
    // A cached copy's video stream (probeVideo in src/library/reverse.js), for the start's check of the copies
    probeCopy = file => probeVideo(file),
    // os.loadavg and os.availableParallelism by default, for the load section and the idle gates
    loadavg, cpus,
    loadInterval = LOAD_INTERVAL_MS,
    // The visualizer adapter factory, for a test's stand-in engine (see test/display/stacking.integration.test.js)
    createVisualizer,
    // Options for the audio relay (daemon/AudioRelay.js): its watcher, peer link and pipe factories
    audioRelay = {},
    // i3's output events (src/display/outputWatcher.js); null leaves the timer alone to find layout changes
    watchOutputs = options => new OutputWatcher(options),
    // The automatic preset's inputs (src/display/daemon/AutoPreset.js), for tests: { followLyrics, coverUrl, sampleArt }
    autoPresetOptions = {},
    randomizerOptions = {},
    stylesOptions = {},
    backgroundsOptions = {},
    measuringOptions = {},
    coverLevelsOptions = {},
    veilFramesOptions = {},
    infoLabelOptions = {},
    keysOptions = {},
    monitorFallback = MONITOR_FALLBACK_MS,
    // The failed streams' delays and reachability check (daemon/StreamRetry.js), for tests
    streamRetry = {}, fileRetry = {},
    // Runs a function with an X connection (src/display/x11.js), for the wallpaper window's placement
    x11 = withX11
  }) {
    this.x11 = x11;
    this.watchOutputs = watchOutputs;
    this.monitorFallback = monitorFallback;
    this.outputWatcher = null;
    // When the layout was last read (this.now), for the fallback while output events are live
    this.lastMonitorCheck = 0;
    this.config = config;
    this.database = database;
    this.logger = logger;
    // Every child is recorded in children.json, so a start after a crash can end the ones left running
    this.children = new ChildRegistry({ runtimeDir: () => this.runtimeDir, readStart });
    this.spawn = this.children.track(spawn);
    this.reap = reap;
    // What each monitor shows, sampled for visualizer.palette.source: wallpaper: name -> { mediaId, sample }
    this.samplePalette = samplePalette;
    this.samples = new Map();
    this.sampling = new Map();
    this.exec = exec;
    this.connect = connect;
    this.kill = kill;
    this.restartDelay = restartDelay;
    this.giveUpRetry = giveUpRetry;
    // The timers trying given-up monitors again, by monitor name
    this.retries = new Map();
    // Monitors whose wallpaper was given up: { at, retryAt } (ms), shown in status until it runs again
    this.givenUp = new Map();
    this.firstFileTimeout = firstFileTimeout;
    this.dimFade = dimFade;
    this.stopGrace = stopGrace;
    this.quitTimeout = quitTimeout;
    this.queueBusy = queueBusy;
    this.importer = importer;
    this.importing = Promise.resolve();
    this.healthInterval = healthInterval;
    this.syncInterval = syncInterval;
    this.purgeInterval = purgeInterval;
    this.importProgressInterval = importProgressInterval;
    this.monitorInterval = monitorInterval;
    this.now = now;
    this.monotonic = monotonic;
    this.clockInterval = clockInterval;
    this.clockMark = null;
    this.readFile = readFile;
    this.gpuMemory = gpuMemory;
    this.probeCopy = probeCopy;
    // Items already warned about for software decoding during this run
    this.softwareWarned = new Set();
    this.reconciling = null;
    this.purge = purge;
    this.backup = backup;
    this.thumbnail = thumbnail;
    this.reverse = reverse;
    this.smoothVideo = smoothen;
    this.offloadInterval = offloadInterval;
    this.kernelLog = kernelLog;
    this.timers = [];
    // Active monitors by name; screens holds their wallpaper processes, empty while the wallpaper is off
    this.monitors = new Map();
    this.screens = new Map();
    this.wallpaper = true;
    // Counts control requests applied, which CLIs before 2.38.2 wait on; handledRequests holds the ids of
    // the latest ones, so a CLI waits for its own request rather than for any
    this.controlGeneration = 0;
    this.handledRequests = [];
    // Requests that failed, { id, error }, so their CLIs report the error rather than wait
    this.failedRequests = [];
    // Hangs per media id this run, for a database that cannot keep them, and the ids dropped after HANGS_TO_DROP of
    // them (onHung; loadHangs brings back the ones earlier runs dropped)
    this.hangs = new Map();
    this.dropped = new Set();
    // --image-duration/--video-duration from next or menu (next-filters.json), over display.* until cleared
    this.durations = {};
    // The wallpaper preset the look in force names, resolved (daemon/WallpaperPresets.js), or null
    this.wallpaperPreset = null;
    // The same for the monitors given their own visualizer preset, by monitor (null: that preset names none)
    this.monitorWallpaperPresets = {};
    // Monitors backdrop is off on (`backdrop stop -m`): no wallpaper or visualizer there, until started again
    this.monitorsOff = new Set();
    this.wallpaperPresets = new WallpaperPresets(this);
    this.schedule = new Schedule(this, { now });
    // Concerns kept in their own modules (src/display/daemon/), each given this daemon
    this.controls = new ControlRequests(this);
    this.configChanges = new ConfigChanges(this);
    this.wallpaperColors = new WallpaperColors(this);
    this.health = new Health(this);
    this.dims = new Dims(this);
    this.importWatcher = new ImportWatcher(this, { settle: importSettle });
    this.load = new LoadShedding(this, { loadavg, cpus });
    this.power = new Power(this, readPower ? { read: readPower } : {});
    this.offload = offload ?? new RemoteEncoder({
      config, logger, spawn: this.spawn, now, version, sending: () => offloadSwitches(this.database, this.config.get()).send.on
    });
    // `backdrop offload pause`: the bounce and smoothing queues start nothing, here or on a host (read on start and on
    // each offload control request)
    this.encodesPaused = false;
    // No room for copies (holdEncodes), for encodeHold ms
    this.encodesHeld = false;
    this.encodeHold = encodeHold;
    this.bounce = new Bounce(this, { loadavg, cpus });
    this.wallpaperFade = new WallpaperFade(this, { step: wallpaperFadeStep });
    this.smoothing = new Smooth(this, { loadavg, cpus });
    this.streamRetry = new StreamRetry(this, streamRetry);
    this.fileRetry = new FileRetry(this, fileRetry);
    // One connection to sleeved for everything here that follows it (sleeved.js): the screensaver, NowPlaying and the
    // sleeve pages
    this.sleevedHub = new SleevedHub({ logger });
    const followSleeved = options => this.sleevedHub.follow(options);
    this.screensaver = new Screensaver(this, { followLyrics: followSleeved });
    // What sleeved says plays (daemon/NowPlaying.js), for the automatic preset and the cover's colors
    const follow = { followLyrics: followSleeved, ...autoPresetOptions };
    this.nowPlaying = new NowPlaying(this, follow);
    this.nowPlaying.subscribe(kind => (kind === 'cover' ? this.recolorFromCover() : undefined));
    // After the cover's colors, so a pulse fades back to them
    this.nowPlaying.subscribe(kind => (kind === 'cover' ? this.songPulse() : undefined));
    this.autoPreset = new AutoPreset(this, { nowPlaying: this.nowPlaying });
    this.measuring = new Measuring(this, measuringOptions);
    this.coverLevels = new CoverLevels(this, coverLevelsOptions);
    this.veilFrames = new VeilFrames(this, veilFramesOptions);
    this.styles = new Styles(this, stylesOptions);
    this.backgrounds = new Backgrounds(this, backgroundsOptions);
    this.randomizer = new Randomizer(this, randomizerOptions);
    this.infoLabel = new InfoLabel(this, infoLabelOptions);
    this.keys = new VisualizerKeys(this, keysOptions);
    this.sync = new SyncSchedule(this, { run: runSync });
    this.audioRelay = new AudioRelay(this, audioRelay);
    this.loadInterval = loadInterval;
    this.queue = Promise.resolve();
    this.visualizers = visualizers ?? new VisualizerManager({
      // The screen showing each monitor: its own, or the one spanning them all (screenOn)
      config, logger, monitors: this.monitors, screens: { get: name => this.screenOn(name), has: name => Boolean(this.screenOn(name)) }, spawn: this.spawn, kill, exec, restartDelay, stopGrace, now,
      colorsFor: (monitor, instance, geometry) => this.colorsFor(monitor, instance, geometry),
      veilFor: (monitor, geometry, lyricsArea, kind) => this.wallpaperColors.veilFor(monitor, geometry, lyricsArea, kind),
      lyricColorsFor: (monitor, geometry, lyricsArea, veil) => this.wallpaperColors.lyricColorsFor(monitor, geometry, lyricsArea, veil),
      onMusicDim: () => this.applyDims(),
      veil: () => this.dims.veil,
      coverBrightness: picture => this.coverLevels.brightnessOf(picture),
      // A page draws a cover the veil goes over (display.veil), or none any more: follow sleeved for how bright each song's is
      onCoverLevels: wanted => (wanted ? this.nowPlaying.use('levels') : this.nowPlaying.release('levels')),
      enqueue: fn => this.enqueue(fn),
      sleevedWatcher: followSleeved,
      onOverlays: name => this.onOverlays(name),
      onWallpaper: () => this.enqueue(() => this.syncWallpaper()),
      onWallpaperPreset: (name, monitors) => this.enqueue(() => this.wallpaperPresets.follow(name, monitors)),
      // An instance took its colors from the cover (palette.source: cover), or the last stopped: follow sleeved for it
      onCoverColors: wanted => (wanted ? this.nowPlaying.use('colors') : this.nowPlaying.release('colors')),
      onSongs: wanted => {
        // The song playing when the pulse is turned on is not a new one
        this.pulsedSong = undefined;
        return wanted ? this.nowPlaying.use('pulse') : this.nowPlaying.release('pulse');
      },
      // No label or panel in a preset's screenshot
      beforeShot: () => Promise.all([this.infoLabel.hold(true), this.keys.hold(true)]),
      afterShot: () => Promise.all([this.infoLabel.hold(false), this.keys.hold(false)]),
      onState: () => { this.writeState().catch(error => this.logger.warn('Failed to write the state', { error: error.message })); },
      onPreset: preset => this.notifyPreset(preset).catch(error => this.logger.warn('Notification failed', { error: error.message })),
      onSoftware: () => { this.writeState().catch(error => this.logger.warn('Failed to write the state', { error: error.message })); },
      ...(createVisualizer ? { create: createVisualizer } : {})
    });
    this.reloadConfig = reloadConfig;
    this.readConfig = readConfig;
    this.watch = watch;
    this.configSettle = configSettle;
    this.configWatcher = null;
    this.configTimer = null;
    this.stopping = false;
    this.stopped = null;
  }

  get runtimeDir() {
    return this.config.get().paths.runtime;
  }

  // wallpaper: false starts without wallpapers; visualizer: true or false overrides visualizer.enabled.
  // Both last until changed by a control request or the daemon exits.
  async start(options = {}) {
    const existing = await readState(this.runtimeDir);
    if (existing) {
      throw new Error(`backdrop daemon already running (pid ${existing.pid})`);
    }
    // state.json appears only once the monitors run, which took over a minute on charon (2026-12-04, mpv stuck on
    // Vulkan) while `backdrop start` gave up and a second start began a second daemon: the lock covers that time.
    // Held by this process already, it is a test's daemon left running; production runs one daemon per process.
    ensurePrivateDir(this.runtimeDir);
    const lock = new FileLock(daemonLockPath(this.runtimeDir));
    if (!lock.tryAcquire()) {
      const holder = lock.holder();
      if (holder?.pid !== process.pid) throw new Error(`backdrop daemon already running (pid ${holder?.pid ?? 'unknown'}, still starting)`);
    }
    this.instanceLock = lock;
    try {
      await this.startUp(options);
    } catch (error) {
      // Whatever began (wallpapers, timers, pipes) is stopped too, wherever the start failed: left running, it kept
      // the process alive with wallpapers up and no state.json, and the next start added a second set
      if (this.stopped) await this.stop().catch(stopError => this.logger.error('Failed to stop after a failed start', { error: stopError.message }));
      lock.release();
      throw error;
    }
  }

  // preset: the visualizer preset to start on (null for none), as `backdrop restart` passes the one in force; a preset
  // kept for the screensaver is not taken, since the screensaver is off at start
  async startUp({ wallpaper = true, visualizer = null, preset, monitorPresets, monitorsOff, live } = {}) {
    this.rotateLog();
    // A daemon that died without stopping leaves its wallpapers and visualizers running; end them first
    await this.reap(this.runtimeDir);
    // and its plays open in history
    try {
      const closed = this.database.closeOpenPlays?.() ?? 0;
      if (closed) this.logger.info('Closed plays a stopped daemon left open', { closed });
    } catch (error) {
      this.logger.warn('Failed to close open plays', { error: error.message });
    }

    this.loadHangs();

    const { display } = this.config.get();
    const active = await listMonitors(this.exec);
    const monitors = selectMonitors(active, display.monitors);
    const missing = missingMonitors(active, display.monitors);
    // Configured monitors that are unplugged are started by hotplug polling once they appear,
    // even when none of them is active yet; with auto there is nothing to wait for
    if (!monitors.length && !missing.length) {
      throw new Error('No active monitors found');
    }
    if (missing.length) {
      this.logger.warn('Configured monitors not active, waiting for them', { missing });
    }

    ensurePrivateDir(this.runtimeDir);
    await fs.remove(nextFiltersPath(this.runtimeDir));
    await this.controls.clear();
    this.stopped = new Promise(resolve => { this.resolveStopped = resolve; });
    this.wallpaper = wallpaper;
    this.visualizers.override = visualizer;
    if (preset !== undefined && !(preset !== null && reservedPresets(this.config.get(), false).includes(preset))) {
      this.visualizers.presetOverride = preset;
      this.logger.info('Starting on the preset in force before', { preset });
    }
    // `backdrop restart`: the monitors off before, and their own presets
    if (monitorsOff?.length) {
      this.monitorsOff = new Set(monitorsOff);
      if (this.visualizers.monitorsOff) this.visualizers.monitorsOff = new Set(monitorsOff);
      this.logger.info('Starting off on the monitors off before', { monitors: monitorsOff });
    }
    if (monitorPresets) {
      // Only the presets the config still has: one gone since would otherwise keep the whole visualizer off
      const names = Object.keys(presetsOf(this.config.get().visualizer ?? {}));
      this.visualizers.monitorPresets = Object.fromEntries(Object.entries(monitorPresets).filter(([, name]) => names.includes(name)));
      this.logger.info('Starting on the monitors\' own presets in force before', { monitorPresets });
    }
    this.styles.begin();
    this.backgrounds.begin();
    if (live && this.visualizers.keepLive(live)) this.logger.info('Starting with the changes not saved before', { live });
    await this.screensaver.begin();
    this.power.begin();
    await this.load.begin();
    this.encodesPaused = this.readEncodesPaused();
    if (this.encodesPaused) this.logger.info('Encodes paused (backdrop offload resume)');
    await this.bounce.begin().catch(error => this.logger.warn('Failed to clear old bounce work', { error: error.message }));
    // Before the wallpapers, so the first load follows display.schedule
    await this.wallpaperPresets.followPlaylist().catch(error => this.logger.warn('Failed to follow the saved playlist', { error: error.message }));
    await this.schedule.apply().catch(error => this.logger.warn('Failed to follow display.schedule', { error: error.message }));

    try {
      // Before the wallpapers, since the look in use can do without them
      await this.visualizers.configure();
      for (const monitor of monitors) this.monitors.set(monitor.name, monitor);
      // The span's one area, or each monitor. One that fails is cleaned up and tried again later (startWallpaper),
      // while the others run; with none started the cause is likely shared (a socket path too long, mpv missing), so
      // the start fails with it
      const wanted = this.wallpaperMonitors().filter(monitor => this.showsWallpaperOn(monitor.name));
      let failure = null;
      for (const monitor of wanted) await this.startWallpaper(monitor, { onError: error => { failure ??= error; } });
      if (failure && !wanted.some(monitor => this.screens.has(monitor.name))) throw failure;
    } catch (error) {
      await this.stop();
      throw error;
    }
    // After the monitors, since a copy is made at the size that covers them
    await this.smoothing.begin().catch(error => this.logger.warn('Failed to start smoothing', { error: error.message }));
    this.checkOffload();
    this.every(this.offloadInterval, () => this.checkOffload());

    await this.visualizers.sync();
    await this.audioRelay.begin().catch(error => this.logger.warn('Failed to start the audio relay', { error: error.message }));
    if (!this.wallpaper && !this.visualizers.active) {
      await this.stop();
      throw new Error(`Nothing to show: the wallpaper is off and the visualizer did not start${this.visualizers.error ? ` (${this.visualizers.error})` : ''}`);
    }
    await this.writeState();
    this.logger.info('Daemon started', { version, pid: process.pid, monitors: monitors.map(m => m.name) });
    this.notifyLifecycle('started');
    // The automatic preset, when on, once the visualizers and wallpapers are up
    this.autoPreset.begin();
    this.enqueue(() => this.autoPreset.decide());
    this.randomizer.begin();
    this.measuring.begin();
    this.veilFrames.begin();
    this.keys.begin();
    this.dims.scheduleNight();
    if (this.config.warnings?.length) this.logger.warn('Unknown config keys', { warnings: this.config.warnings });

    // Playback starts from the existing library; new imports are appended as they finish
    this.importing = this.importDirs(monitors[0] ?? null);

    this.watchConfig();
    this.importWatcher.start();

    // An interval of 0 turns the timer off (tests drive these directly)
    this.runPurge();
    this.every(this.purgeInterval, () => this.runPurge());
    this.every(this.healthInterval, () => this.checkHealth());
    this.outputWatcher = this.watchOutputs?.({ spawn: this.spawn, logger: this.logger, onChange: () => this.checkMonitors() }) ?? null;
    this.outputWatcher?.start();
    this.every(this.monitorInterval, () => this.pollMonitors());
    this.every(this.loadInterval, () => this.enqueue(() => this.load.check()));
    this.pollPower();
    this.every(IDLE_CHECK_MS, () => this.enqueue(() => this.screensaver.checkIdle()));
    this.every(QUEUE_CHECK_MS, () => this.checkQueue());
    this.checkClock();
    this.every(this.clockInterval, () => this.checkClock());
    // Rating sync with sync.peer: a child process, outside the queue (docs/specs/sync.md)
    this.every(this.syncInterval, () => this.sync.tick());
  }

  // Wanted by the user and allowed by the system load (a look may still hide it on a monitor: showsWallpaperOn)
  get showsWallpaper() {
    return this.wallpaper && !this.load.off;
  }

  // The same on one monitor, where the look shown there may hide it, and backdrop may be off (setMonitorOff)
  showsWallpaperOn(name) {
    return this.showsWallpaper && !this.monitorsOff.has(name) && !this.visualizers.hidesWallpaperOn?.(name);
  }

  // `backdrop stop -m` / `start -m`: backdrop off on a monitor, wallpaper and visualizer, or on there again. It lasts
  // through visualizer switches and the screensaver, until started again or the daemon exits (restart carries it).
  async setMonitorOff(name, off) {
    if (this.stopping || this.monitorsOff.has(name) === off) return;
    if (off) this.monitorsOff.add(name);
    else this.monitorsOff.delete(name);
    this.logger.info(off ? 'Monitor off' : 'Monitor on again', { monitor: name });
    await this.visualizers.setMonitorsOff?.([...this.monitorsOff]);
    await this.syncWallpaper();
  }

  // Span (backdrop span): one wallpaper over the monitors' bounding box. Chosen with more than one monitor and something
  // wide enough to play in the mode shown; per-monitor wallpaper presets and `stop -m` wait meanwhile.
  spanChosen() {
    return spanSetting(this.database, this.config.get().display);
  }

  spanning() {
    if (!this.spanChosen() || this.monitors.size < 2) return false;
    const monitor = this.spanMonitor();
    return playlistMatch(this.database, this.screenMode(monitor), monitor, { exclude: this.dropped }).media.length > 0;
  }

  spanMonitor() {
    return spanArea([...this.monitors.values()]);
  }

  // The monitors a wallpaper starts on: the span, or each monitor
  wallpaperMonitors() {
    return this.spanning() ? [this.spanMonitor()] : [...this.monitors.values()];
  }

  // The monitors a screen shows: its own, or the span's
  shownOn(screen) {
    return screen.monitor.monitors ?? [screen.monitor.name];
  }

  // The screen showing a monitor: its own, or the span's
  screenOn(name) {
    const own = this.screens.get(name);
    if (own) return own;
    const span = this.screens.get(SPAN);
    return span && span.monitor.monitors.includes(name) ? span : undefined;
  }

  // Starts or stops the span to match the setting and the monitors: the span's screen in place of every monitor's,
  // or theirs back; a span whose area changed starts again
  async syncSpan() {
    if (this.stopping) return;
    const span = this.screens.get(SPAN);
    const want = this.spanning();
    const stale = [...this.screens.values()].filter(screen => (want
      ? screen.monitor.name !== SPAN || geometry(screen.monitor) !== geometry(this.spanMonitor()) || screen.monitor.monitors.join() !== this.spanMonitor().monitors.join()
      : screen.monitor.name === SPAN));
    if (!stale.length && (!want || span)) return;
    // A span given up after failing again and again waits for its retry time, as a monitor's wallpaper does
    if (want && !span && !stale.length && (this.givenUp.get(SPAN)?.retryAt ?? 0) > Date.now()) return;
    this.logger.info(want ? 'Spanning the monitors' : 'Span off', want ? { geometry: geometry(this.spanMonitor()) } : {});
    for (const screen of stale) this.screens.delete(screen.monitor.name);
    await Promise.all(stale.map(screen => this.stopScreen(screen)));
    if (this.showsWallpaper) await this.controls.startWallpapers();
    await this.visualizers.restackAll();
    await this.writeState();
  }

  // The wallpaper preset in force on a monitor: its own visualizer preset's, else the one for every monitor
  wallpaperPresetOn(name) {
    return lookOn({ look: this.wallpaperPreset, monitors: this.monitorWallpaperPresets }, name);
  }

  // Follows a preset that hides the wallpaper or stops doing so, on each monitor
  async syncWallpaper() {
    if (this.stopping) return;
    const hidden = [...this.screens.values()].filter(screen => !this.showsWallpaperOn(screen.monitor.name));
    for (const screen of hidden) this.screens.delete(screen.monitor.name);
    await Promise.all(hidden.map(screen => this.stopScreen(screen)));
    if (this.showsWallpaper) {
      const started = this.screens.size;
      await this.controls.startWallpapers();
      if (this.screens.size !== started) await this.visualizers.restackAll();
    }
    await this.writeState();
  }

  // The mode a monitor shows, which the load may be holding (see displayMode)
  screenMode(monitor) {
    return displayMode(this.database, monitor, { allowUpscale: this.config.get().display.allow_upscale });
  }

  // Active monitors to manage now; a configured monitor that is missing is picked up when it returns
  filterConfigured(active) {
    return selectMonitors(active, this.config.get().display.monitors);
  }

  // Starts, stops or respawns monitor instances to match the current layout; concurrent calls share one run
  checkMonitors() {
    if (this.stopping) return Promise.resolve();
    // A failure is logged: unhandled, it would reach crash() and stop every wallpaper over one monitor check
    // In the queue: it starts and stops what control requests and preset switches do
    this.reconciling ??= this.enqueue(() => this.reconcileMonitors()
      .catch(error => this.logger.error('Failed to follow the monitor layout', { error: error.message })))
      .finally(() => { this.reconciling = null; });
    return this.reconciling;
  }

  // The timer's check: every tick without live i3 output events, else only once monitorFallback has passed
  pollMonitors() {
    if (this.outputWatcher?.connected && this.now() - this.lastMonitorCheck < this.monitorFallback) return Promise.resolve();
    return this.checkMonitors();
  }

  async reconcileMonitors() {
    if (this.stopping) return;
    this.lastMonitorCheck = this.now();
    let reported;
    try {
      reported = await listMonitors(this.exec);
    } catch (error) {
      this.logger.warn('Cannot read monitor layout', { error: error.message });
      return;
    }
    // xrandr briefly reports nothing during some mode switches; keep playing rather than tear everything down
    if (!reported.length) {
      this.logger.warn('No active monitors reported, keeping the current layout');
      return;
    }
    const active = this.filterConfigured(reported);

    const byName = new Map(active.map(monitor => [monitor.name, monitor]));
    let changed = false;
    let primaryChanged = false;
    for (const [name, monitor] of [...this.monitors]) {
      const next = byName.get(name);
      if (next && geometry(next) === geometry(monitor)) {
        // Another primary alone moves no window, but the automatic preset goes by it
        if (Boolean(next.primary) !== Boolean(monitor.primary)) {
          monitor.primary = next.primary;
          primaryChanged = true;
        }
        continue;
      }
      if (this.stopping) return;
      this.logger.info(next ? 'Monitor changed, restarting it' : 'Monitor removed', {
        monitor: name, from: geometry(monitor), to: next ? geometry(next) : null
      });
      this.monitors.delete(name);
      // Removed from the map first so handleExit does not treat the exit as a crash
      const screen = this.screens.get(name);
      if (screen) {
        this.screens.delete(name);
        await this.stopScreen(screen);
      }
      changed = true;
    }
    for (const monitor of active) {
      if (this.monitors.has(monitor.name) || this.stopping) continue;
      this.logger.info('Monitor added', { monitor: monitor.name, geometry: geometry(monitor) });
      this.monitors.set(monitor.name, monitor);
      // Spanning, the span starts again over the new area below; span chosen with nothing wide enough to span, the
      // monitor gets its own, which syncSpan would not start
      if (!this.spanning() && this.showsWallpaperOn(monitor.name) && !await this.startWallpaper(monitor)) {
        // Left out so the next poll tries again; one given up after its restarts waits for its retry instead
        if (!this.givenUp.get(monitor.name)?.exhausted) this.monitors.delete(monitor.name);
      }
      changed = true;
    }
    if (!this.stopping && (this.spanChosen() || this.screens.has(SPAN))) await this.syncSpan();
    if (changed && !this.stopping) {
      await this.visualizers.sync();
      await this.writeState();
      // A larger monitor needs larger smoothed copies; until they are made, the originals play there
      this.smoothing.backlog();
    } else if (primaryChanged && !this.stopping) await this.writeState();
    if ((changed || primaryChanged) && !this.stopping) await this.autoPreset.decide();
  }

  // Starts a monitor's wallpaper; a failure is logged and cleaned up. Resolves to whether it started.
  // The start owns its screen until it is done: an mpv that dies meanwhile is started again from here, within the
  // restart budget (restartScreen), never by handleExit beside it.
  async startWallpaper(monitor, { onError = null } = {}) {
    const { name } = monitor;
    let screen = null;
    try {
      screen = await this.launchScreen(monitor);
      await this.readyScreen(screen);
      clearTimeout(this.retries.get(name));
      this.retries.delete(name);
      this.givenUp.delete(name);
      return true;
    } catch (error) {
      this.logger.error('Failed to start monitor', { monitor: name, error: error.message });
      onError?.(error);
      if (screen && this.screens.get(name) !== screen) {
        // Stopped or replaced meanwhile: only what this start made is ended, not the screen there now
        await this.stopScreen(screen);
        return this.screens.has(name);
      }
      // The socket closes a moment before the exit is reported, and xwinwrap may outlive its mpv: dead either way
      if (screen && !this.stopping && (screen.exited || screen.client?.closed)) {
        await settlesWithin(screen.gone, this.stopGrace);
        if (!screen.exited) this.killGroup(screen.child, 'SIGKILL');
        if (this.stopping || this.screens.get(name) !== screen) return this.screens.has(name);
        return this.restartScreen(screen, screen.exited?.code ?? null, screen.exited?.signal ?? null);
      }
      if (screen) {
        this.screens.delete(name);
        await this.stopScreen(screen);
      }
      // Tried again later, like a monitor given up on: the retry of one, a start --wallpaper or the load's restore
      // that failed here left the monitor black until a hotplug
      if (!this.stopping) this.scheduleRetry(name);
      return false;
    }
  }

  // `backdrop start/stop --wallpaper`: wallpapers on every active monitor, or none. Running visualizers are
  // placed above the new wallpaper windows.
  setWallpaper(on) {
    return this.controls.setWallpaper(on);
  }

  // SIGUSR1: applies the pending control requests (see ControlRequests.apply). With neither part left on,
  // the daemon stops.
  applyControl() {
    return this.controls.apply();
  }

  imageDuration(monitor) {
    return this.controls.imageDuration(monitor);
  }

  videoDuration(monitor) {
    return this.controls.videoDuration(monitor);
  }

  // Re-reads the durations next and the menu stored and applies them to what plays now: the image's
  // display time, and the video's end, counted from when it started
  applyDurations() {
    return this.controls.applyDurations();
  }

  // Asks offload.hosts again (not awaited: a host that does not answer takes its timeout); the queues start what waits
  // when one answers
  checkOffload() {
    const before = this.offload.available;
    return this.offload.check()
      .then(async host => {
        if (host && !before && !this.stopping && !this.bounce.kick()) this.smoothing.kick();
        // What the hosts answered, for `backdrop status` and `backdrop offload`
        if (!this.stopping) await this.writeState().catch(() => {});
      })
      .catch(error => this.logger.warn('Offload check failed', { error: error.message }));
  }

  readEncodesPaused() {
    try {
      return offloadSwitches(this.database, this.config.get()).paused;
    } catch (error) {
      this.logger.warn('Failed to read the offload switches', { error: error.message });
      return false;
    }
  }

  // An offload control request (`backdrop offload pause|resume|send`): a pause stops the encode running, here or on a
  // host, and queues it again at the front; a resume starts what waits; the hosts are asked again, for the send switch
  async applyOffload() {
    const paused = this.readEncodesPaused();
    if (paused !== this.encodesPaused) {
      this.encodesPaused = paused;
      this.logger.info(paused ? 'Encodes paused' : 'Encodes resumed', { reversing: this.bounce.encoding, smoothing: this.smoothing.encoding });
      if (paused) {
        this.bounce.controller?.abort();
        this.smoothing.controller?.abort();
      } else if (!this.bounce.kick()) {
        this.smoothing.kick();
      }
    }
    // Not awaited: a host that does not answer takes its timeout, longer than the CLI waits for the request
    this.checkOffload();
  }

  // A reversed copy at target: made on the offload host when there is one, here otherwise. With local false the job
  // may not run here (this machine's gates did not allow it), so a host gone resolves to UNAVAILABLE.
  async reverseAnywhere(media, target, { signal, dir, local = true } = {}) {
    if (this.offload.available) {
      try {
        return await this.offload.reverse(media, target, { signal });
      } catch (error) {
        if (!(error instanceof OffloadUnavailable)) throw error;
        if (!local) return UNAVAILABLE;
      }
    }
    return this.reverse(media, { signal, dir });
  }

  // A copy found no room on the disk: no encode starts for a while, whatever waits, and then the queues try again
  holdEncodes(error) {
    this.logger.warn('No room for encoded copies, holding them', { error: error.message, minutes: Math.round(this.encodeHold / 60_000) });
    if (this.encodesHeld) return;
    this.encodesHeld = true;
    setTimeout(() => {
      this.encodesHeld = false;
      if (!this.stopping && !this.bounce.kick()) this.smoothing.kick();
    }, this.encodeHold).unref?.();
  }

  // A tick's failure is logged rather than left to reach crash()
  every(interval, fn) {
    if (!(interval > 0)) return null;
    const timer = setInterval(() => this.guard('Timed task failed', fn), interval).unref();
    this.timers.push(timer);
    return timer;
  }

  // The battery's timer, set again when the power section changes
  pollPower() {
    if (this.stopping) return;
    clearInterval(this.powerTimer);
    this.timers = this.timers.filter(timer => timer !== this.powerTimer);
    this.powerTimer = this.every(this.powerInterval(), () => this.enqueue(() => this.power.check()));
  }

  // The timers for wall-clock times (display.schedule, display.night_dim, the automatic preset's time rules, the
  // visualizer tints) wait on the monotonic clock, so after a suspend they fire as late as the machine slept. When the
  // wall clock moved apart from the monotonic one, each is decided now and set again. Returns whether it jumped.
  checkClock() {
    const mark = { wall: this.now(), mono: this.monotonic() };
    const last = this.clockMark;
    this.clockMark = mark;
    if (!last || this.stopping) return false;
    const jump = (mark.wall - last.wall) - (mark.mono - last.mono);
    if (Math.abs(jump) < CLOCK_JUMP_MS) return false;
    this.logger.info('The clock jumped (a suspend, or the time set): following timed changes again', { seconds: Math.round(jump / 1000) });
    this.enqueue(() => this.schedule.apply());
    this.dims.scheduleNight();
    this.dims.applyDims().catch(error => this.logger.warn('Failed to apply the night dim', { error: error.message }));
    this.enqueue(() => this.autoPreset.decide());
    this.visualizers.retint?.();
    return true;
  }

  // Runs fn, sync or async, logging what it throws: for event and timer callbacks, whose failures would otherwise be
  // unhandled and stop the whole daemon (crash) over one load, tick or event
  guard(message, fn) {
    const log = error => this.logger.error(message, { error: error?.message ?? String(error) });
    try {
      Promise.resolve(fn()).catch(log);
    } catch (error) {
      log(error);
    }
  }

  async runPurge() {
    this.rotateLog();
    try {
      await this.purge();
    } catch (error) {
      this.logger.error('Trash purge failed', { error: error.message });
    }
    try {
      const made = this.backup();
      if (made) this.logger.info('Database backed up', { path: made });
    } catch (error) {
      this.logger.error('Database backup failed', { error: error.message });
    }
    try {
      const removed = await removePartials(this.config.get().paths);
      if (removed.length) this.logger.info('Removed interrupted downloads', { files: removed });
    } catch (error) {
      this.logger.warn('Failed to remove interrupted downloads', { error: error.message });
    }
    await this.recheckHangs();
  }

  // The log grows from every process; the daemon, the one that lives long, moves it aside past its size (Logger.rotate)
  rotateLog() {
    try {
      if (this.logger.rotate?.()) this.logger.info('Log rotated');
    } catch (error) {
      this.logger.warn('Failed to rotate the log', { error: error.message });
    }
  }

  // Supervision otherwise only sees process exits; an mpv that stops answering IPC is killed,
  // and handleExit restarts it within the usual restart budget. A healthy mpv is also sampled for CPU use.
  checkHealth() {
    this.visualizers.checkFrozen?.();
    // A mode switch can leave nothing wide enough to span, or bring something
    if (this.spanChosen() || this.screens.has(SPAN)) {
      this.enqueue(() => this.syncSpan()).catch(error => this.logger.warn('Failed to follow the span', { error: error.message }));
    }
    return this.health.checkHealth();
  }

  // Measures the CPU mpv used since the previous sample. The interval counts toward the playing item only
  // if that item played through all of it, so a switch never charges one item for another's decoding.
  sample(screen, pid) {
    return this.health.sample(screen, pid);
  }

  // mpv reports the decoder only once a file is open, and observed properties only fire on changes,
  // so the decoder is read on each sample rather than on load
  recordDecoder(screen) {
    return this.health.recordDecoder(screen);
  }

  // The monitor imports record their default rating against
  firstMonitor() {
    return [...this.monitors.values()][0] ?? null;
  }

  // Imports library.import_dirs and appends what is new to every playlist; returns the import summary.
  // settle (watched folders) leaves files that are still changing for a later pass.
  async importDirs(monitor, { settle = 0 } = {}) {
    const dirs = this.config.get().library.import_dirs;
    if (!dirs.length) {
      return null;
    }

    try {
      let total = 0;
      let lastReport = Date.now();
      // A `backdrop import` already running covers the same folders and adds its finds to the playlists
      const summary = await this.importer.importDirs(dirs, {
        resolution: monitor ? `${monitor.width}x${monitor.height}` : null,
        whenLocked: 'skip',
        settle,
        shouldStop: () => this.stopping,
        concurrency: DAEMON_IMPORT_CONCURRENCY,
        onStart: count => {
          total = count;
          // A watched folder's change rescans every folder; only the full imports are worth a line
          if (!settle) this.logger.info('Import started', { files: total });
        },
        onFile: (file, outcome, done) => {
          if (Date.now() - lastReport >= this.importProgressInterval && done < total) {
            lastReport = Date.now();
            this.logger.info('Import progress', { done, total });
          }
        }
      });
      const imported = [...summary.imported, ...(summary.restored ?? [])];
      if (!imported.length || this.stopping) {
        return summary;
      }

      // Each screen on its own: one restarting or still starting (no open client) misses the items until its
      // playlist loads again, which reads the library, and the others still get them
      for (const screen of this.screens.values()) {
        if (!screen.client || screen.client.closed || this.showsStreams(screen)) continue;
        try {
          const added = await appendToPlaylist(screen.client, {
            database: this.database, config: this.config.get(), mode: this.screenMode(screen.monitor), monitor: screen.monitor, mediaIds: imported,
            exclude: this.dropped
          });
          this.logger.info('Added imported media to playlist', { monitor: screen.monitor.name, added });
        } catch (error) {
          this.logger.warn('Failed to add imported media to a playlist', { monitor: screen.monitor.name, error: error.message });
        }
      }
      return summary;
    } catch (error) {
      this.logger.error('Import failed', { error: error.message });
      return null;
    }
  }

  // Spawns a monitor's xwinwrap and mpv as its screen, not ready yet (readyScreen)
  async launchScreen(monitor) {
    const socketPath = path.join(this.runtimeDir, `${monitor.name}.sock`);
    if (Buffer.byteLength(socketPath) > MAX_SOCKET_PATH) {
      throw new Error(`Socket path is longer than ${MAX_SOCKET_PATH} bytes, shorten paths.runtime: ${socketPath}`);
    }
    await fs.remove(socketPath);

    const { file, args } = buildCommand(monitor, socketPath, this.config.get().display);
    // Piped rather than ignored: xwinwrap's X errors and mpv's warnings are the only record of why one exits
    const child = this.spawn(file, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const output = outputTail([child.stdout, child.stderr]);

    const previous = this.screens.get(monitor.name);
    const screen = {
      monitor, socketPath, child, output, client: null, restarts: previous?.restarts ?? [], failing: Promise.resolve(),
      // Starts in a row that opened a file and drew no frame (checkFirstFrame), carried across restarts
      blankStarts: previous?.blankStarts ?? 0,
      // Until the start is done, what ends it early: the process gone, or the screen stopped
      starting: new AbortController(), exited: null
    };
    screen.gone = new Promise(resolve => child.once('exit', resolve));
    this.screens.set(monitor.name, screen);

    child.on('error', error => {
      this.logger.error('Failed to launch xwinwrap', { monitor: monitor.name, error: error.message });
      screen.starting?.abort(error);
    });
    child.on('exit', (code, signal) => this.handleExit(screen, code, signal));
    return screen;
  }

  // Connects to a launched screen's mpv and loads its playlist; rejects as soon as the screen's start is ended
  async readyScreen(screen) {
    const { signal } = screen.starting;
    const ended = new Promise((resolve, reject) => {
      if (signal.aborted) reject(signal.reason);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    await Promise.race([this.setUpScreen(screen, signal), ended]);
    screen.starting = null;
  }

  async setUpScreen(screen, signal) {
    const { monitor, socketPath } = screen;
    const client = await this.connect(socketPath, { attempts: 50, delay: 100, timeout: MPV_COMMAND_TIMEOUT_MS, signal });
    // Connected after the start was ended: to the mpv started in its place, on the same socket path
    if (signal.aborted) {
      client.close();
      throw signal.reason;
    }
    screen.client = client;
    screen.client.on('error', error => this.logger.warn('mpv socket error', { monitor: monitor.name, error: error.message }));
    // Each guarded: a database busy past its timeout, say, is logged for this load, not a crash of the daemon
    screen.client.on('property-change', event => {
      if (event.name === 'path' && event.data) {
        this.guard('Failed to take in a load', () => this.onFileLoaded(screen, event.data));
      } else if (event.name === 'container-fps' && event.data) {
        this.guard('Failed to record a frame rate', () => this.onFrameRate(screen, event.data));
      } else if (event.name === 'contrast' && typeof event.data === 'number') {
        this.guard('Failed to follow a dim change', () => this.onContrast(screen, event.data));
      } else if (event.name === 'speed' && typeof event.data === 'number') {
        this.guard('Failed to follow a speed change', () => this.onSpeed(screen, event.data));
      }
    });
    screen.client.on('start-file', () => { screen.opened = false; });
    screen.client.on('file-loaded', () => this.onOpened(screen));
    screen.client.on('end-file', event => {
      if (event.reason === 'error') {
        // Serialized so concurrent failures do not remove entries by stale indexes
        screen.failing = screen.failing.then(() => this.onLoadFailed(screen, event))
          .catch(error => this.logger.error('Failed to drop an entry that did not load', { error: error.message }));
      }
    });
    await screen.client.observeProperty(1, 'path');
    await screen.client.observeProperty(2, 'container-fps');
    await screen.client.observeProperty(3, 'contrast');
    await screen.client.observeProperty(4, 'speed');
    await this.placeWallpaper(screen);

    const count = await this.loadScreenPlaylist(screen);
    if (count && !signal.aborted) this.watchFirstFile(screen);
  }

  // Moves a screen's window back to the root when xwinwrap put it inside another program's window. xwinwrap
  // parents its window into a screen-sized viewable window when the desktop has no virtual root (-fdt only sets the
  // window type): on a single monitor under i3, a maximized terminal, which then showed the video over its text
  // (minerva, 3.3.1). mpv's wid is xwinwrap's window, known while idle. The window is override-redirect, so the
  // window manager leaves the move alone; the visualizers restack above it after every wallpaper start.
  async placeWallpaper(screen) {
    const { monitor } = screen;
    try {
      const wid = await screen.client.getProperty('wid').catch(() => null);
      if (!wid) return;
      const { placement, parent } = await this.x11(async x => {
        const found = await x.windowPlacement(wid);
        if (found.placement === 'client') await x.reparentToRoot(wid, monitor.x ?? 0, monitor.y ?? 0);
        return found;
      });
      // For the visualizer to be stacked on (VisualizerManager.wallpaperWindow) while mpv opens its window, when it
      // answers nothing
      screen.window = wid;
      if (placement !== 'client') return;
      this.logger.warn('xwinwrap put the wallpaper inside another window, moved it back to the root', {
        monitor: monitor.name, window: wid, parent
      });
    } catch (error) {
      this.logger.warn('Failed to check where the wallpaper window is', { monitor: monitor.name, error: error.message });
    }
  }

  // Kills a screen's mpv when it has media but opens no file in time (no `path` from mpv), so handleExit
  // restarts it within the usual budget instead of leaving the monitor black; one that opened a file goes on to
  // checkFirstFrame
  watchFirstFile(screen) {
    if (!this.firstFileTimeout) return;
    clearTimeout(screen.firstFileTimer);
    screen.firstFileTimer = setTimeout(() => {
      screen.firstFileTimer = null;
      if (!this.watching(screen)) return;
      // mpv names a stream before its server answers: its picture is waited for from when it opens (onOpened), and one
      // that never opens ends in an error (onLoadFailed)
      if (screen.stream && !screen.opened) {
        screen.awaitingStream = true;
        return;
      }
      if (screen.filename) {
        screen.firstFrame = this.checkFirstFrame(screen);
        return;
      }
      this.logger.error('mpv opened no file, restarting it', {
        monitor: screen.monitor.name, seconds: this.firstFileTimeout / 1000, output: screen.output?.lines()
      });
      this.killGroup(screen.child, 'SIGKILL');
    }, this.firstFileTimeout);
    screen.firstFileTimer.unref?.();
  }

  // mpv opened the file or stream it had named (file-loaded)
  onOpened(screen) {
    screen.opened = true;
    if (screen.stream) this.streamRetry.opened(screen, screen.stream.url);
    if (screen.awaitingStream || (screen.stream && screen.firstFileTimer)) {
      screen.awaitingStream = false;
      this.watchFirstFile(screen);
    }
  }

  // Whether a screen is still the running one of its monitor, for a check that comes back later
  watching(screen) {
    const { child } = screen;
    return !this.stopping && this.screens.get(screen.monitor.name) === screen && child.exitCode === null && child.signalCode === null;
  }

  // An mpv that opened a file but has no video output set up drew no frame: its output failed to start (after a
  // hotplug, the monitor stayed black behind the visualizers, 2026-11-10) and mpv dropped the video. It is killed for
  // the restart path once; when the next start draws nothing either, a notification says so and it is left running,
  // rather than restarted in a loop. An unknown answer (IPC failing) is the health check's to judge.
  async checkFirstFrame(screen) {
    const drawn = await screen.client.getProperty('vo-configured').catch(() => null);
    if (!this.watching(screen) || typeof drawn !== 'boolean') return;
    const { name } = screen.monitor;
    if (drawn) {
      screen.blankStarts = 0;
      return;
    }
    screen.blankStarts += 1;
    const details = { monitor: name, file: screen.filename, output: screen.output?.lines() };
    if (screen.blankStarts > 1) {
      this.logger.error('mpv drew no frame again, leaving it', details);
      await notifyError(`The wallpaper on ${name} shows nothing: mpv opened a file but drew no frame, twice; see backdrop's log`, { logger: this.logger });
      return;
    }
    this.logger.error('mpv opened a file but drew no frame, restarting it', details);
    this.killGroup(screen.child, 'SIGKILL');
  }

  // The monitor's eligible items as mpv's playlist, resuming the last one shown when it is still eligible
  // library: the library though the preset has streams, while none of them plays
  async loadScreenPlaylist(screen, { library = false } = {}) {
    const mode = this.screenMode(screen.monitor);
    if (!library) this.streamRetry.reset(screen);
    // A wallpaper preset of streams plays them in place of the library, while the monitor shows video
    const streams = library ? null : this.playingStreams(mode, screen.monitor);
    if (streams) {
      const count = await loadStreams(screen.client, { streams: streams.streams, shuffle: streams.shuffle });
      screen.playlistFallback = null;
      return count;
    }
    const count = await loadPlaylist(screen.client, {
      database: this.database,
      config: this.config.get(),
      mode,
      monitor: screen.monitor,
      imageDuration: this.imageDuration(screen.monitor.name),
      exclude: this.dropped
    });
    if (!count) {
      this.logger.warn('No media to show', { monitor: screen.monitor.name, mode });
    }
    this.notePlaylistFallback(screen, mode);
    return count;
  }

  // Tells once, by notification, when the playlist filter (`backdrop playlist`) matches nothing a monitor can show in
  // its mode, so it plays every eligible item; again only after that changes (another filter or mode, or a match)
  notePlaylistFallback(screen, mode) {
    const { allow_upscale: allowUpscale } = this.config.get().display;
    const { filter, fallback } = playlistMatch(this.database, mode, screen.monitor, { allowUpscale, exclude: this.dropped });
    const key = fallback ? `${mode}\t${JSON.stringify(filter)}` : null;
    if (key === screen.playlistFallback) return;
    screen.playlistFallback = key;
    if (!key) return;
    const message = `The playlist (${describePlaylistFilter(filter)}) has no ${mode}s for ${screen.monitor.name}; playing every ${mode}`;
    this.logger.warn('Playlist filter matches nothing here, playing everything', { monitor: screen.monitor.name, mode, filter });
    notifyLoad(message, { logger: this.logger });
  }

  // The wallpaper preset in force on a monitor when it is one of streams and the mode is video, else null
  playingStreams(mode, monitor) {
    const preset = this.wallpaperPresetOn(monitor.name);
    return preset?.streams?.length && mode === 'video' ? preset : null;
  }

  // Whether a screen's playlist is a preset's streams now, not the library standing in for them (daemon/StreamRetry.js)
  showsStreams(screen) {
    return !this.streamRetry.away(screen) && Boolean(this.playingStreams(this.screenMode(screen.monitor), screen.monitor));
  }

  // After an eligibility change: the playlist follows what is eligible now, keeping the item on screen
  // playing when it still is (syncPlaylist)
  async syncScreenPlaylist(screen) {
    const mode = this.screenMode(screen.monitor);
    // Streams are no library items, so what is eligible does not change them
    if (this.showsStreams(screen)) return;
    const { removed, added, count } = await syncPlaylist(screen.client, {
      database: this.database, config: this.config.get(), mode, monitor: screen.monitor, exclude: this.dropped
    });
    this.logger.info('Playlist updated', { monitor: screen.monitor.name, removed, added });
    if (!count) this.logger.warn('No media to show', { monitor: screen.monitor.name, mode });
    this.notePlaylistFallback(screen, mode);
  }

  // A new song's cover: instances with palette.source: cover take its colors
  // Started, not waited for: it runs from the lyrics message in the queue, and a fade lasts palette.transition
  async recolorFromCover() {
    if (!this.visualizers.wantsCoverColors) return;
    Promise.all([...this.monitors.keys()].map(name => this.visualizers.recolor?.(name)))
      .catch(error => this.logger.warn('Visualizer recolor failed', { error: error.message }));
  }

  // A new song pulses the visualizer's colors (palette.song_pulse): one sleeved names after another, not the first heard
  async songPulse() {
    const key = this.nowPlaying.track;
    const before = this.pulsedSong;
    this.pulsedSong = key;
    if (!key || before === undefined || before === key || !this.visualizers.wantsSongs) return;
    this.visualizers.nextOnSong?.();
    // Started, not waited for: the pulse fades over PULSE_SECONDS, and this runs in the queue
    Promise.resolve(this.visualizers.pulse?.()).catch(error => this.logger.warn('Visualizer song pulse failed', { error: error.message }));
  }

  // Each wallpaper's dim and the music dim's fade (daemon/Dims.js)
  shownDim(media, monitor = null) {
    return this.dims.shownDim(media, monitor);
  }

  applyDims() {
    return this.dims.applyDims();
  }

  fadeContrast(screen, target) {
    return this.dims.fadeContrast(screen, target);
  }

  // mpv's contrast changed (a load, the music dim, or `backdrop dim`): visualizer colors from the wallpaper
  // are checked for contrast against what shows now
  onContrast(screen, contrast) {
    if (screen.contrast === contrast) return;
    screen.contrast = contrast;
    // A step of a fade: the one it ends at counts
    if (screen.fade && contrast !== screen.fade.target) return;
    for (const name of this.shownOn(screen)) {
      if (!this.visualizers.wantsWallpaperColors?.(name)) continue;
      Promise.resolve(this.visualizers.recolor?.(name)).catch(error => {
        this.logger.warn('Visualizer recolor failed', { monitor: name, error: error.message });
      });
    }
    // Overlay colors are read from the state, so it is written again with the new background
    if (this.shownOn(screen).some(name => this.visualizers.overlaysOn?.(name).length)) {
      this.writeState().catch(error => this.logger.warn('Failed to write state', { error: error.message }));
    }
  }

  // Applies the stored speed and dim and remembers the item so a restart resumes it.
  // Brightness is set on every load because mpv keeps it from the previous file.
  // Loads in quick succession (a fast next, a run of files that fail) each start a handler: one whose load another has
  // replaced stops at its next step, so its limits (loop-file and end are global to mpv) never land after the newer one's
  // and its notification, bounce and smoothing are not for an item gone.
  async onFileLoaded(screen, filename) {
    const load = screen.loads = (screen.loads ?? 0) + 1;
    const stale = () => screen.loads !== load || !this.screens.has(screen.monitor.name);
    const filePath = entryPath(filename);
    const stream = streamFor(this.wallpaperPresetOn(screen.monitor.name)?.streams, filename);
    if (stream) return this.onStreamLoaded(screen, stream, filename, stale);
    screen.stream = null;
    const media = this.database.getMediaByPath(filePath);
    // The item before played through to the next one
    const before = screen.play;
    if (before?.mediaId && this.monotonic() - before.at >= CLEAN_PLAY_MS) this.passedHang(before.mediaId);
    screen.media = media;
    if (media) this.fileRetry.played(screen);
    this.recordPlay(screen, media);
    // A bouncing video plays as its file and the reversed copy together (src/display/bounce.js)
    screen.bouncing = playsBounce(filename);
    screen.filename = filename;
    // A switch to the bounce at the end of a pass (daemon/Bounce.js) goes on counting from the replaced entry's load
    const carried = this.bounce.carried(screen, media);
    screen.loadedAt = carried ?? this.monotonic();
    // A new item takes its contrast at once, ending a fade of the music dim
    screen.fade = null;
    // Up from black when the last item faded out (display.fade_ms), alongside the rest of the load
    this.wallpaperFade.loaded(screen).catch(error => this.logger.warn('Wallpaper fade failed', { monitor: screen.monitor.name, error: error.message }));
    try {
      await screen.client.setProperty('contrast', contrastFor(this.shownDim(media, screen.monitor.name)));
    } catch (error) {
      this.logger.warn('Failed to set contrast', { monitor: screen.monitor.name, error: error.message });
    }
    if (stale()) return;
    try {
      screen.entryId = await reshuffleOnWrap(screen.client, screen.entryId, this.weightedCycle(screen));
    } catch (error) {
      this.logger.warn('Failed to reshuffle playlist', { monitor: screen.monitor.name, error: error.message });
    }
    if (stale()) return;
    await this.applyLimits(screen, media, carried === null ? {} : { elapsed: (this.monotonic() - carried) / 1000, position: 0 });
    if (stale()) return;
    if (!media) {
      this.logger.warn('Playing file not in library', { monitor: screen.monitor.name, path: filePath });
      return;
    }

    const mode = modeOfKind(media.kind);
    this.database.setSetting(lastMediaKey(mode, screen.monitor.name), media.id);
    if (mode === 'video') {
      try {
        await screen.client.setProperty('speed', media.speed);
      } catch (error) {
        this.logger.warn('Failed to set speed', { monitor: screen.monitor.name, error: error.message });
      }
      if (stale()) return;
    }
    await this.notify(screen, media);
    if (stale()) return;
    for (const name of this.shownOn(screen)) if (this.dims.veil !== 'off' || this.visualizers.wantsWallpaperColors?.(name)) this.sampleScreen(name);
    // Sampled and picked again in the background, so a load never waits on it
    this.autoPreset.wallpaperLoaded(screen.monitor.name).catch(error => this.logger.warn('Automatic preset failed', { error: error.message }));
    this.prefetchThumbnails(screen, media);
    await this.bounce.onLoaded(screen, media);
    if (stale()) return;
    await this.smoothing.onLoaded(screen, media, filename);
  }

  // Ends the monitor's play before (how long it stayed) and begins one for media, a library item, for backdrop history.
  // A failed write only warns: history is not worth a load.
  recordPlay(screen, media) {
    try {
      if (screen.play) this.database.endPlay(screen.play.id, (this.monotonic() - screen.play.at) / 1000);
      screen.play = media ? { id: this.database.startPlay(media.id, screen.monitor.name), mediaId: media.id, at: this.monotonic() } : null;
    } catch (error) {
      screen.play = null;
      this.logger.warn('Failed to record a play', { monitor: screen.monitor.name, error: error.message });
    }
  }

  // Seconds the screen's item has played, not counting a suspend
  playedFor(screen) {
    const at = this.monotonic();
    return (at - (screen.loadedAt ?? at)) / 1000;
  }

  // How often the battery is read (power.poll_seconds), 0 with the power section off
  powerInterval() {
    const power = this.config.get().power;
    return power?.enabled ? Math.max(5, power.poll_seconds ?? 30) * 1000 : 0;
  }

  // The image hold and the visualizer's suspension, from the load and the battery together: after the battery changed,
  // the playlists of monitors whose mode changed are loaded again and the visualizer stopped or started
  async syncHolds() {
    if (this.stopping) return;
    const modes = new Map([...this.screens.values()].map(screen => [screen, this.screenMode(screen.monitor)]));
    this.load.hold(this.load.level);
    await this.visualizers.setSuspended(this.load.off || this.power.stopsVisualizer);
    if (this.load.off) return;
    for (const [screen, mode] of modes) {
      if (this.stopping || this.screens.get(screen.monitor.name) !== screen || this.screenMode(screen.monitor) === mode) continue;
      try {
        await this.loadScreenPlaylist(screen);
      } catch (error) {
        this.logger.warn('Failed to change the playlist for the battery', { monitor: screen.monitor.name, error: error.message });
      }
    }
    await this.visualizers.restackAll();
    await this.writeState();
  }

  // display.rating_weights for the next pass of a monitor's playlist, or null to shuffle each file once (reshuffleOnWrap)
  weightedCycle(screen) {
    const weights = ratingWeights(this.config.get().display);
    if (!weights) return null;
    const ratings = this.database.latestRatings();
    const mediaOf = file => this.database.getMediaByPath(file);
    return { counts: file => weightOf(mediaOf(file), weights, ratings), mediaOf, monitor: screen.monitor };
  }

  // A stream of the wallpaper preset began: its speed, how long it plays, and the colors the visualizer takes from it.
  // There is no library item, so nothing is rated, dimmed, bounced or smoothed.
  async onStreamLoaded(screen, stream, filename, stale = () => false) {
    this.recordPlay(screen, null);
    Object.assign(screen, { media: null, stream, bouncing: false, filename, loadedAt: this.monotonic(), fade: null });
    // Up from black as for a library item: next/prev fade out before switching, and mpv keeps the brightness
    this.wallpaperFade.loaded(screen).catch(error => this.logger.warn('Wallpaper fade failed', { monitor: screen.monitor.name, error: error.message }));
    try {
      await screen.client.setProperty('contrast', contrastFor(this.shownDim(null, screen.monitor.name)));
      await screen.client.setProperty('speed', stream.speed);
      if (this.wallpaperPresetOn(screen.monitor.name)?.shuffle !== false) screen.entryId = await reshuffleOnWrap(screen.client, screen.entryId);
      const position = await screen.client.getProperty('time-pos').catch(() => 0);
      if (stale()) return;
      for (const [name, value] of Object.entries(streamLimits(stream, this.videoDuration(screen.monitor.name), position))) {
        await screen.client.setProperty(name, value);
      }
    } catch (error) {
      this.logger.warn('Failed to set up a stream', { monitor: screen.monitor.name, url: stream.url, error: error.message });
    }
    this.logger.info('Playing stream', { monitor: screen.monitor.name, url: stream.url, title: stream.title });
    for (const name of this.shownOn(screen)) if (this.dims.veil !== 'off' || this.visualizers.wantsWallpaperColors?.(name)) this.sampleScreen(name);
    this.autoPreset.wallpaperLoaded(screen.monitor.name).catch(error => this.logger.warn('Automatic preset failed', { error: error.message }));
  }

  // Makes the panel menu's previews ahead of time so opening it does not wait for ffmpeg: the item
  // now playing, then the next playlist entry. Runs in the background, one monitor's queue at a time.
  prefetchThumbnails(screen, media) {
    try {
      if ((this.config.get().menu?.style ?? 'panel') !== 'panel') return;
    } catch {
      return;
    }
    screen.thumbnails = (screen.thumbnails ?? Promise.resolve()).then(async () => {
      if (!await this.thumbnail(media)) return;
      const playlist = await screen.client.getProperty('playlist');
      const next = playlist[playlist.findIndex(entry => entry.current) + 1];
      const upcoming = next && this.database.getMediaByPath(entryPath(next.filename));
      if (upcoming) await this.thumbnail(upcoming);
    }).catch(error => this.logger.warn('Thumbnail prefetch failed', { monitor: screen.monitor.name, error: error.message }));
  }

  // Media added before frame rates were recorded gets its rate from mpv the first time it plays.
  // mpv reports container-fps only once the file is open, after the path change.
  onFrameRate(screen, value) {
    const { media } = screen;
    const fps = Number(value);
    if (!media || media.fps || modeOfKind(media.kind) !== 'video' || !Number.isFinite(fps) || fps <= 0) return;
    media.fps = Math.round(fps * 1000) / 1000;
    try {
      this.database.updateMedia(media.id, { fps: media.fps });
    } catch (error) {
      this.logger.warn('Failed to record frame rate', { mediaId: media.id, error: error.message });
    }
  }

  // With display.notify: all every load is announced, including automatic advances
  async notify(screen, media) {
    try {
      if (notifyMode(this.config.get().display) !== 'all') return;
    } catch (error) {
      this.logger.warn('Invalid notify setting', { error: error.message });
      return;
    }
    const rating = this.database.getLatestRating(media.id);
    await notifyPlaying(this.database, { monitor: screen.monitor, media, rating }, {
      logger: this.logger, thumbnails: this.config.get().paths.thumbnails, actions: this.config.get().display.notify_actions !== false
    });
  }

  // milkglass shows another projectM preset (projectm.notify). display.notify: off silences it too, and the screensaver
  // is left to itself
  async notifyPreset(preset) {
    if (this.stopping || this.screensaver.active || notifyMode(this.config.get().display) === 'off') return;
    await notifyPreset(this.database, preset, { logger: this.logger });
  }

  // The playing video's speed changed (`backdrop speed`, or mpv's own keys): the limit is counted again from
  // where it plays now, so a slowed video still ends after about the video duration. The speed set on each
  // load matches the item's stored one and changes nothing.
  async onSpeed(screen, speed) {
    const { media } = screen;
    if (!media || modeOfKind(media.kind) !== 'video' || media.speed === speed) return;
    screen.media = { ...media, speed };
    try {
      const position = await screen.client.getProperty('time-pos');
      // A load may have replaced the item while time-pos was read
      if (screen.media?.id !== media.id) return;
      await this.applyLimits(screen, screen.media, { elapsed: this.playedFor(screen), position });
    } catch (error) {
      this.logger.warn('Failed to recount the video duration', { monitor: screen.monitor.name, error: error.message });
    }
  }

  // Ends videos after the video duration (display.video_duration, or one next or the menu set). A file outside the library loops in video mode as before.
  // elapsed: seconds the item has played, when the duration changes while it plays; position: mpv's time-pos, when the speed did
  async applyLimits(screen, media, { elapsed = 0, position } = {}) {
    try {
      const timeout = this.videoDuration(screen.monitor.name);
      // A bounce plays the video forwards and backwards, so one pass is twice the video
      const played = media && screen.bouncing ? { ...media, duration: media.duration * 2 } : media;
      const limits = media || this.screenMode(screen.monitor) !== 'video' ? playbackLimits(played, timeout, elapsed, position) : { 'loop-file': 'inf', end: 'none' };
      for (const [name, value] of Object.entries(limits)) {
        await screen.client.setProperty(name, value);
      }
      // The fade out is timed from what is left to play
      this.wallpaperFade.schedule(screen, plannedPlay(played, limits, { imageDuration: this.imageDuration(screen.monitor.name), position: position ?? positionAfter(played, elapsed) }));
    } catch (error) {
      this.logger.warn('Failed to set video duration', { monitor: screen.monitor.name, error: error.message });
    }
  }

  // Tells each wallpaper's mpv the pan and zoom settings again (display.image_motion): the image showing starts over
  async applyMotion() {
    const { mode, zoom } = motionOptions(this.config.get().display);
    for (const screen of this.screens.values()) {
      try {
        await screen.client?.command('script-message', 'backdrop-motion', mode, String(zoom));
      } catch (error) {
        this.logger.warn('Failed to set the image motion', { monitor: screen.monitor.name, error: error.message });
      }
    }
  }

  async onLoadFailed(screen, event) {
    try {
      const entry = (await screen.client.getProperty('playlist')).find(item => item.id === event.playlist_entry_id);
      if (entry && isBounceUrl(entry.filename) && await this.playOriginal(screen, entry, event)) return;
      const removed = await removeFailedEntry(screen.client, event.playlist_entry_id);
      if (!removed) return;
      const stream = streamFor(this.wallpaperPresetOn(screen.monitor.name)?.streams, removed.filename);
      if (stream) {
        this.logger.warn('A stream did not load, trying it again later', { monitor: screen.monitor.name, url: stream.url, error: event.file_error });
        this.streamRetry.failed(screen, stream, removed.remaining);
        return;
      }
      this.logger.warn('Dropped unplayable file from playlist', {
        monitor: screen.monitor.name, path: removed.filename, error: event.file_error
      });
      if (!removed.remaining) {
        this.fileRetry.failed(screen, removed.filename);
      }
    } catch (error) {
      this.logger.warn('Failed to drop unplayable file', { monitor: screen.monitor.name, error: error.message });
    }
  }

  // An entry playing a reversed or smoothed copy failed, as when the copies were deleted under the daemon: the library's
  // own file takes its place and the copy is made again. Resolves to whether it did.
  async playOriginal(screen, entry, event) {
    const media = this.database.getMediaByPath(entryPath(entry.filename));
    if (!media || !await fs.pathExists(media.path) || !await replaceEntry(screen.client, entry.id, media, screen.monitor)) return false;
    this.logger.warn('A copy did not load, playing the original in its place', {
      monitor: screen.monitor.name, mediaId: media.id, path: media.path, error: event.file_error
    });
    this.bounce.want(media);
    if (this.smoothing.enabled) this.smoothing.want(media, { first: true });
    return true;
  }

  // An item played through: a hang it had short of a drop is forgotten
  passedHang(mediaId) {
    try {
      if (this.database.clearPassingHang(mediaId, HANGS_TO_DROP)) this.hangs.delete(mediaId);
    } catch (error) {
      this.logger.warn('Failed to forget a hang', { mediaId, error: error.message });
    }
  }

  // mpv stopped answering IPC while it played screen.media (Health kills it next). A restart resumes the item, since
  // one hang may be passing; the second on the same item within a day drops it from every playlist, kept across
  // restarts in the database, until its files change (recheckHangs) or backdrop retry --hung: a corrupt file needs
  // it, or the restart loads it again and hangs forever.
  onHung(screen) {
    const { media } = screen;
    if (!media) return;
    let hangs;
    try {
      hangs = this.database.recordHang(media.id, itemStamp(media, this.config.get().paths));
    } catch (error) {
      this.logger.warn('Failed to record a hang', { mediaId: media.id, error: error.message });
      hangs = (this.hangs.get(media.id) ?? 0) + 1;
    }
    this.hangs.set(media.id, hangs);
    if (hangs < HANGS_TO_DROP || this.dropped.has(media.id)) return;
    this.dropped.add(media.id);
    this.logger.error('mpv keeps hanging on an item, dropped it until its file changes or backdrop retry --hung', {
      monitor: screen.monitor.name, mediaId: media.id, path: media.path, filename: screen.filename, hangs
    });
    notifyError(`Dropped #${media.id} from the wallpaper: mpv stopped responding on it ${hangs} times (backdrop retry --hung plays it again)`, { logger: this.logger })
      .catch(() => {});
    for (const other of this.screens.values()) {
      if (other === screen || !other.client) continue;
      dropEntries(other.client, media.path).catch(error => {
        this.logger.warn('Failed to drop a hanging item', { monitor: other.monitor.name, error: error.message });
      });
    }
    this.writeState().catch(error => this.logger.warn('Failed to write state', { error: error.message }));
  }

  async handleExit(screen, code, signal) {
    this.recordPlay(screen, null);
    screen.client?.close();
    this.wallpaperFade.stop(screen);
    this.streamRetry.reset(screen);
    clearTimeout(screen.firstFileTimer);
    screen.exited = { code, signal };
    if (this.stopping || this.screens.get(screen.monitor.name) !== screen) {
      return;
    }
    // xwinwrap gone on its own does not take its mpv with it (an X error kills xwinwrap alone): end the rest of its
    // process group, so a restart does not leave an mpv decoding and holding GPU memory. One the daemon ended was
    // signalled as a group already.
    if (screen.child?.pid && !screen.groupKilled) this.killGroup(screen.child, 'SIGKILL');
    // Still starting: startWallpaper, which waits on it, starts it again
    if (screen.starting) {
      screen.starting.abort(new Error('mpv exited while starting'));
      return;
    }

    if (!await this.restartScreen(screen, code, signal)) {
      await this.writeState().catch(error => this.logger.warn('Failed to write state', { error: error.message }));
      return;
    }
    // Keeps the visualizer above the new wallpaper window (every monitor's, under the span)
    if (screen.monitor.name === SPAN) this.visualizers.restackAll();
    else this.visualizers.restack(screen.monitor.name);
    // Nothing waits for this: a full runtime folder would end the daemon
    await this.writeState().catch(error => this.logger.warn('Failed to write state', { error: error.message }));
  }

  // Starts a dead screen's monitor again after restartDelay, within MAX_RESTARTS a minute; past that it is given up until
  // its retry. Resolves to whether its wallpaper runs.
  async restartScreen(screen, code, signal) {
    const now = Date.now();
    screen.restarts = screen.restarts.filter(time => now - time < RESTART_WINDOW_MS);
    if (screen.restarts.length >= MAX_RESTARTS) {
      this.logger.error('mpv keeps exiting, giving up on monitor', {
        monitor: screen.monitor.name, code, signal, output: screen.output?.lines()
      });
      // Out of screens, so state.json names no dead socket and `start --wallpaper` or the retry can start it again
      this.screens.delete(screen.monitor.name);
      this.scheduleRetry(screen.monitor.name, { exhausted: true });
      const minutes = Math.round(this.giveUpRetry / 60_000);
      // Not waited for: this may run in the daemon's queue
      notifyError(`The wallpaper on ${screen.monitor.name} keeps failing and was given up; it is tried again in ${minutes} minute${minutes === 1 ? '' : 's'}, or with backdrop retry`, { logger: this.logger })
        .catch(() => {});
      return false;
    }
    screen.restarts.push(now);

    this.logger.warn('mpv exited, restarting', { monitor: screen.monitor.name, code, signal, output: screen.output?.lines() });
    await sleep(this.restartDelay);
    // Hotplug may have removed or replaced the monitor during the delay
    if (this.stopping || this.screens.get(screen.monitor.name) !== screen) {
      return this.screens.has(screen.monitor.name);
    }
    // A restart that fails is stopped and tried again later (startWallpaper), not left half started with no client
    if (!await this.startWallpaper(screen.monitor)) return false;
    this.logger.info('mpv restarted', { monitor: screen.monitor.name });
    return true;
  }

  // Tries a given-up monitor again later, through the daemon's queue, unless it came back meanwhile
  // exhausted: its restarts are used up, so a monitor check does not try it before then either
  scheduleRetry(name, { exhausted = false } = {}) {
    clearTimeout(this.retries.get(name));
    const at = Date.now();
    this.givenUp.set(name, { at, retryAt: at + this.giveUpRetry, exhausted });
    const timer = setTimeout(() => {
      this.retries.delete(name);
      this.enqueue(() => this.retryMonitor(name));
    }, this.giveUpRetry);
    timer.unref?.();
    this.retries.set(name, timer);
  }

  // Starts a given-up monitor's wallpaper again: at its retry time, or now (`backdrop retry`). Returns whether it runs.
  async retryMonitor(name) {
    // The span, given up: tried again over the monitors there are now
    if (name === SPAN) {
      this.givenUp.delete(SPAN);
      await this.syncSpan();
      return this.screens.has(SPAN);
    }
    const monitor = this.monitors.get(name);
    if (this.stopping || !monitor || this.screens.has(name) || !this.showsWallpaperOn(name)) {
      if (this.screens.has(name)) this.givenUp.delete(name);
      return this.screens.has(name);
    }
    this.logger.info('Trying a given-up monitor again', { monitor: name });
    // A restart's own give-up schedules the next try, with the time shown
    this.givenUp.delete(name);
    const started = await this.startWallpaper(monitor);
    if (started) this.visualizers.restack(name);
    await this.writeState();
    return Boolean(started);
  }

  // Items earlier runs dropped for hanging mpv stay out while their files are the ones that hung; changed ones are
  // tried again
  loadHangs() {
    try {
      this.dropped = new Set([...this.dropped, ...this.stillHung()]);
      if (this.dropped.size) this.logger.info('Leaving out items mpv hung on before', { mediaIds: [...this.dropped] });
    } catch (error) {
      this.logger.warn('Failed to read the items mpv hung on', { error: error.message });
    }
  }

  // The ids of items dropped for hanging whose files are unchanged; the hangs of changed ones are forgotten
  stillHung() {
    const paths = this.config.get().paths;
    const hung = [];
    for (const row of this.database.hungMedia(HANGS_TO_DROP)) {
      const media = this.database.getMedia(row.media_id);
      const now = media ? itemStamp(media, paths) : { size: null, mtimeMs: null };
      if (now.size !== row.size || now.mtimeMs !== row.mtime_ms) this.database.clearHangs([row.media_id]);
      else hung.push(row.media_id);
    }
    return hung;
  }

  // While running (each day, and after an import): an item dropped for hanging whose files changed comes back
  async recheckHangs() {
    if (!this.dropped.size) return;
    try {
      const hung = new Set(this.stillHung());
      const back = [...this.dropped].filter(id => !hung.has(id));
      if (!back.length) return;
      for (const id of back) {
        this.dropped.delete(id);
        this.hangs.delete(id);
      }
      this.logger.info('Items dropped for hanging changed and are tried again', { mediaIds: back });
      for (const screen of [...this.screens.values()]) {
        try {
          await this.syncScreenPlaylist(screen);
        } catch (error) {
          this.logger.warn('Failed to update the playlist', { monitor: screen.monitor.name, error: error.message });
        }
      }
      await this.writeState();
    } catch (error) {
      this.logger.warn('Failed to check the items mpv hung on', { error: error.message });
    }
  }

  // `backdrop retry [MONITOR]`: the given-up monitors (or that one) tried now, their restart counts cleared

  // `backdrop retry --hung`: the CLI forgot the hangs in the database; the items dropped for them come back into the
  // playlists
  async clearHung() {
    if (!this.dropped.size && !this.hangs.size) return;
    this.dropped.clear();
    this.hangs.clear();
    this.logger.info('Items dropped for hanging mpv are tried again');
    for (const screen of [...this.screens.values()]) {
      try {
        await this.syncScreenPlaylist(screen);
      } catch (error) {
        this.logger.warn('Failed to update the playlist', { monitor: screen.monitor.name, error: error.message });
      }
    }
    await this.writeState();
  }

  async retryNow(name = null) {
    const names = name ? [name] : [...this.givenUp.keys()];
    const started = this.visualizers.retryFailed?.(name) ?? 0;
    if (started && (!names.length || !this.givenUp.has(name ?? names[0]))) return;
    if (name && !this.givenUp.has(name)) {
      throw new Error(this.monitors.has(name) ? `${name} was not given up` : `No monitor ${name}; the daemon shows ${[...this.monitors.keys()].join(', ') || 'none'}`);
    }
    if (!names.length) throw new Error('No wallpaper or visualizer was given up');
    for (const each of names) {
      clearTimeout(this.retries.get(each));
      this.retries.delete(each);
      if (!await this.retryMonitor(each) && !this.givenUp.has(each)) throw new Error(`${each} did not start; see the log`);
    }
  }

  // A visualizer instance's colors from the item its monitor shows, or null (its configured colors) while
  // nothing is known: no wallpaper runs, or the item is not sampled yet, in which case sampling starts and
  // the instance is recolored once it is done
  colorsFor(monitor, instance, geometry) {
    return this.wallpaperColors.colorsFor(monitor, instance, geometry);
  }

  // Samples what a monitor shows (in the background, once per item) and recolors its visualizers
  sampleScreen(name) {
    return this.wallpaperColors.sampleScreen(name);
  }

  // The overlays on a monitor changed: sample its wallpaper for their colors, and write the state
  onOverlays(name) {
    if (this.visualizers.overlaysOn(name).length) this.sampleScreen(name);
    return this.writeState().catch(error => this.logger.warn('Failed to write state', { error: error.message }));
  }

  describeOverlays(monitor) {
    return (this.visualizers.overlaysOn?.(monitor.name) ?? []).map(({ window, name, position, geometry }) => ({
      window, name, position, geometry: formatGeometry(geometry), colors: this.wallpaperColors.overlayColors(monitor, geometry)
    }));
  }

  // Written to a temporary file and renamed, so a CLI command never reads a half-written state.
  // cpu is the monitor's recent average (percent of one core), null until two samples were taken;
  // gpuMemory the bytes of GPU memory its mpv held at the last health check, null when unknown.
  // Writes are queued: the monitors' health checks run at once, and two writes sharing the temporary file
  // would interleave into a state.json that no longer parses. Each takes its snapshot when it runs.
  writeState() {
    const write = (this.stateWrite ?? Promise.resolve()).catch(() => {}).then(() => this.writeStateNow());
    this.stateWrite = write;
    return write;
  }

  async writeStateNow() {
    // A sample finishing during shutdown must not recreate the state file stop() removes
    if (this.stopping) return;
    const monitors = [...this.monitors.values()].map(monitor => {
      const { socketPath = null, recent = [], hwdec = null, gpuMemory = null, stream = null } = this.screenOn(monitor.name) ?? {};
      return {
        ...monitor,
        // null while the wallpaper is off: CLI commands that need mpv say so
        socket: socketPath,
        cpu: cpuPercent(recent.reduce((sum, item) => sum + item.cpuSeconds, 0), recent.reduce((sum, item) => sum + item.seconds, 0)),
        hwdec,
        gpuMemory,
        // The wallpaper preset's stream playing, { url, title, speed }, in place of a library item
        stream,
        // Whether the library plays because none of the preset's streams does
        streams_away: this.streamRetry.away(this.screenOn(monitor.name) ?? {}),
        // The least the wallpaper here is dimmed now, as dim_floor below is for the rest
        dim_floor: this.dims.shownDim(null, this.screenOn(monitor.name)?.monitor.name ?? monitor.name),
        // Whether backdrop is off here (`backdrop stop -m`)
        off: this.monitorsOff.has(monitor.name),
        // The wallpaper given up after failing again and again, and when it is tried again (ISO times), or null
        given_up: this.givenUp.has(monitor.name) && !this.screenOn(monitor.name)
          ? { at: new Date(this.givenUp.get(monitor.name).at).toISOString(), retry_at: new Date(this.givenUp.get(monitor.name).retryAt).toISOString() }
          : null,
        // The visualizer preset given to this monitor alone, and the wallpaper preset in force here
        preset: this.visualizers.settings?.monitorPresets?.[monitor.name] ?? null,
        wallpaper_preset: this.wallpaperPresetOn(monitor.name)?.name ?? null,
        // Every instance on the monitor, and the first as visualizer for readers of 2.20.0-2.24.0 state
        visualizers: this.visualizers.describe(monitor.name),
        visualizer: this.visualizers.describe(monitor.name)[0] ?? null,
        // Windows marked _BACKDROP_OVERLAY on the monitor, bottom to top, with what the wallpaper shows behind them
        overlays: this.describeOverlays(monitor)
      };
    });
    const file = statePath(this.runtimeDir);
    const temporary = `${file}.${process.pid}.tmp`;
    // version tells the CLI this daemon reloads the visualizer on SIGHUP, and control that it applies
    // control requests on SIGUSR1, rather than dying from either signal; handled that it reads one file per request
    await fs.writeJson(temporary, {
      pid: process.pid, started: this.processStarted ??= processStart(process.pid), version, wallpaper: this.wallpaper, monitors_off: [...this.monitorsOff].sort(), wallpaper_preset: this.wallpaperPreset?.name ?? null, load: this.load.summary(), power: this.power.summary(), control: this.controlGeneration, handled: this.handledRequests, failed: this.failedRequests, monitors,
      // The least a wallpaper is dimmed now (the music and night dims), for `backdrop dim`
      dim_floor: this.dims.shownDim(null),
      visualizer: { ...this.visualizers.summary(), styles: this.styles.summary() }, auto: this.autoPreset.summary(), random: this.randomizer.summary(), screensaver: this.screensaver.summary(), smoothing: this.smoothing.summary(), bounce: this.bounce.summary(),
      offload: this.offload.summary(), offload_status: { ...this.offload.hostsSummary?.(), paused: this.encodesPaused },
      // The span's area and monitors while one wallpaper covers them all (backdrop span), else null,
      // whether it is asked for (it waits for a second monitor or something wide enough)
      // with its socket and least width, so the CLI loads the span's playlist there, not a monitor's
      span: this.screens.has(SPAN) ? (({ monitor: { x, y, width, height, monitors: names, minWidth }, socketPath }) => ({ x, y, width, height, monitors: names, minWidth, socket: socketPath, streams_away: this.streamRetry.away(this.screens.get(SPAN)) }))(this.screens.get(SPAN)) : null,
      span_chosen: this.spanChosen(),
      audio: this.audioRelay.summary(), dropped: [...this.dropped],
      // The task holding the daemon's queue past QUEUE_BUSY_MS ({ task, since } with an ISO time), else null
      queue: this.queueTask?.shown ? { task: this.queueTask.label, since: new Date(this.queueTask.since).toISOString() } : null
    });
    await fs.rename(temporary, file);
    // Not awaited: drawing it takes a moment, and placing it writes the state again
    this.infoLabel.update();
    this.keys.preset.update();
  }

  async stop() {
    if (this.stopping) {
      return this.stopped;
    }
    this.stopping = true;
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.retries.forEach(clearTimeout);
    this.retries.clear();
    this.dims.stopNight();
    clearTimeout(this.configTimer);
    this.configChanges.stopWatching();
    this.configWatcher?.close();
    this.importWatcher.stop();
    this.outputWatcher?.stop();
    this.outputWatcher = null;
    // The queue's last check, but not for ever: one hung task (an X request, a visualizer switch) must not keep the
    // wallpapers up, so a stop or SIGTERM goes on after a while
    if (this.reconciling && !await settlesWithin(this.reconciling, this.stopGrace * 2)) {
      this.logger.warn('Stopping without waiting for the daemon queue: a task in it did not finish', { waitedMs: this.stopGrace * 2, task: this.queueTask?.label ?? null });
    }

    // Each part's stop can end in the queue (a swap, a source change): with a task in it hung, each goes on after a while
    const stopPart = async (name, stopping) => {
      const stopped = Promise.resolve().then(stopping).catch(error => this.logger.warn(`Failed to stop the ${name}`, { error: error.message }));
      if (!await settlesWithin(stopped, this.stopGrace * 2)) {
        this.logger.warn(`Stopping without waiting for the ${name}`, { waitedMs: this.stopGrace * 2, task: this.queueTask?.label ?? null });
      }
    };
    await stopPart('screensaver', () => this.screensaver.leave());
    this.autoPreset.end();
    this.randomizer.end();
    this.measuring.end();
    await stopPart('keys', () => this.keys.end());
    await stopPart('info label', () => this.infoLabel.stop());
    this.nowPlaying.stop();
    await stopPart('audio relay', () => this.audioRelay.stop());
    await stopPart('reversed copies', () => this.bounce.stop());
    await stopPart('smoothed copies', () => this.smoothing.stop());
    await this.visualizers.stop();
    // What a follower left open (each stops its own; this is the last word)
    this.sleevedHub.stop();
    await Promise.all([...this.screens.values()].map(screen => this.stopScreen(screen)));
    this.screens.clear();
    this.monitors.clear();
    if (this.importing && !await settlesWithin(this.importing, this.stopGrace * 2)) {
      this.logger.warn('Stopping without waiting for the import', { waitedMs: this.stopGrace * 2 });
    }
    try {
      this.load.clear();
      this.wallpaperPresets.clear();
      this.schedule.stop();
    } catch (error) {
      this.logger.warn('Failed to clear the load hold', { error: error.message });
    }
    await fs.remove(statePath(this.runtimeDir));
    await fs.remove(nextFiltersPath(this.runtimeDir));
    await this.controls.clear();
    this.children.remove();
    this.instanceLock?.release();

    this.logger.info('Daemon stopped');
    await this.notifyLifecycle('stopped');
    this.resolveStopped?.();
  }

  // A notification that the daemon started or stopped, with its version, so a restart after an install shows which one
  // runs; not with display.notify: off
  notifyLifecycle(what) {
    if (notifyMode(this.config.get().display ?? {}) === 'off') return Promise.resolve();
    return notifyLoad(`backdrop ${version} ${what}`, { logger: this.logger });
  }

  // Ends a screen's processes, once however many ask
  stopScreen(screen) {
    screen.ending ??= this.endScreen(screen);
    return screen.ending;
  }

  async endScreen(screen) {
    screen.starting?.abort(new Error('stopped while starting'));
    this.recordPlay(screen, null);
    const { child, client, socketPath, monitor, firstFileTimer } = screen;
    clearTimeout(firstFileTimer);
    this.wallpaperFade.stop(screen);
    this.streamRetry.reset(screen);
    const exited = child.exitCode !== null || child.signalCode !== null
      ? Promise.resolve()
      : new Promise(resolve => child.once('exit', resolve));

    // mpv may already be gone
    if (client) await settlesWithin(client.command('quit').catch(() => {}), this.quitTimeout);
    client?.close();

    // xwinwrap does not always exit with its child, so signal the whole process group
    this.killGroup(child, 'SIGTERM');
    if (!await settlesWithin(exited, this.stopGrace)) {
      this.killGroup(child, 'SIGKILL');
    }

    // Not the socket of an mpv started in its place meanwhile
    if ((this.screens.get(monitor.name) ?? screen) === screen) await fs.remove(socketPath);
    // The playlist file daemons before 2.42.0 wrote for loadlist
    await fs.remove(path.join(this.runtimeDir, `${monitor.name}.m3u`));
  }

  killGroup(child, signal) {
    for (const screen of this.screens.values()) if (screen.child === child) screen.groupKilled = true;
    try {
      this.kill(-child.pid, signal);
    } catch {
      // already exited
    }
  }

  // Applies saved changes to the config file without a restart (see applyConfigChange). The directory is
  // watched rather than the file, since editors often save by renaming a new file over it; changes are read
  // once the file has been quiet for configSettle.
  watchConfig() {
    return this.configChanges.watch();
  }

  // Applies a saved config file. The whole file is loaded and checked again first: a file that no longer
  // parses, a value that does not check out, or a visualizer section that does not, keeps every running
  // setting and is announced with a desktop notification, since nobody is at a prompt to see it. Then the
  // visualizer restarts when its section changed, and every other changed setting is applied by its kind
  // (LIVE_SETTINGS); ones a running mpv cannot take are announced as needing a restart.
  applyConfigChange() {
    return this.configChanges.apply();
  }

  // Takes the changed settings outside the visualizer section from a checked config and applies each by its
  // kind; returns the keys applied and the ones that need a restart
  applySettings(next) {
    return this.configChanges.applySettings(next);
  }

  // Unknown keys a save added, announced once each: nobody is at a prompt to see the CLI's warnings
  reportConfigWarnings(previous) {
    return this.configChanges.reportWarnings(previous);
  }

  // SIGHUP (`backdrop visualizer reload`): re-reads the visualizer section and restarts only the
  // visualizer. A config file that no longer parses keeps the running visualizer and logs why.
  reloadVisualizer() {
    return this.configChanges.reloadVisualizer();
  }

  // An uncaught error or rejection: stops the children, giving up after a bounded wait, then exits 1
  async crash(error, exit = process.exit) {
    this.logger.error('Daemon crashed, stopping', { error: error?.message ?? String(error), stack: error?.stack });
    await settlesWithin(this.stop().catch(() => {}), this.stopGrace * 2 + 1000);
    exit(1);
  }

  // Signal handlers run one at a time
  // label: what the task is, for the log when it runs too long; by default the file and line that queued it
  enqueue(task, label = queuedFrom(new Error().stack)) {
    this.queue = this.queue.then(() => {
      const running = { label, since: this.now(), at: this.monotonic() };
      this.queueTask = running;
      // Past queueBusy the task goes into state.json (queue), and out again once it ends
      const busy = setTimeout(() => {
        if (this.queueTask !== running) return;
        running.shown = true;
        this.writeState().catch(error => this.logger.warn('Failed to write state', { error: error.message }));
      }, this.queueBusy);
      busy.unref?.();
      return Promise.resolve().then(task).finally(() => {
        clearTimeout(busy);
        if (this.queueTask === running) this.queueTask = null;
        if (running.shown) this.writeState().catch(error => this.logger.warn('Failed to write state', { error: error.message }));
      });
    }).catch(error => this.logger.error('Daemon request failed', { error: error.message, task: label }));
    return this.queue;
  }

  // Says once which task holds the queue past QUEUE_SLOW_MS: every request after it waits, the CLIs time out
  checkQueue() {
    const running = this.queueTask;
    if (!running || running.warned) return;
    const ms = this.monotonic() - running.at;
    if (ms < QUEUE_SLOW_MS) return;
    running.warned = true;
    this.logger.warn('A daemon task has not finished: every request after it waits', { task: running.label, seconds: Math.round(ms / 1000) });
  }

  // Runs until SIGINT/SIGTERM, or until a control request leaves nothing on. An uncaught error stops
  // the wallpapers and visualizers before the process exits, rather than leaving them running.
  async run(options) {
    // SIGUSR1 and SIGHUP are taken before the start: the CLI signals as soon as state.json appears, and Node meets a
    // SIGUSR1 with no listener by opening its debugger on port 9229 rather than ignoring it. One that arrives while
    // the daemon starts is applied once it has started.
    let started = false;
    const early = new Set();
    const reload = () => (started ? this.enqueue(() => this.reloadVisualizer()) : early.add('reload'));
    const control = () => (started ? this.enqueue(() => this.applyControl()) : early.add('control'));
    process.on('SIGHUP', reload);
    process.on('SIGUSR1', control);
    // Taken from before the start, which can last a minute with its wallpapers already up; on, not once, so a second
    // error during the crash's stop is logged rather than ending the process before its children are stopped
    let crashing = false;
    const crash = error => {
      if (crashing) {
        this.logger.error('Error while stopping after a crash', { error: error?.message ?? String(error) });
        return;
      }
      crashing = true;
      this.crash(error);
    };
    process.on('uncaughtException', crash);
    process.on('unhandledRejection', crash);
    // Taken from before the start too, once each (a second one ends the process at once): one that comes while the
    // daemon starts stops it when it has started, so no wallpaper is left running
    let stopEarly = false;
    const shutdown = () => {
      if (started) return this.stop();
      stopEarly = true;
      return undefined;
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    try {
      await this.start(options);
    } catch (error) {
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
      process.off('SIGHUP', reload);
      process.off('SIGUSR1', control);
      process.off('uncaughtException', crash);
      process.off('unhandledRejection', crash);
      throw error;
    }
    started = true;
    if (stopEarly) this.stop().catch(error => this.logger.error('Failed to stop', { error: error.message }));
    if (early.has('reload')) reload();
    if (early.has('control')) control();
    await this.stopped;
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
    process.off('SIGHUP', reload);
    process.off('SIGUSR1', control);
    process.off('uncaughtException', crash);
    process.off('unhandledRejection', crash);
  }
}
