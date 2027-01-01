import fs from 'fs-extra';
import { sleeveCommand } from '../visualizer/sleeveVersion.js';
import { readSleevedHello, SLEEVED_PROTOCOL } from '../visualizer/sleeved.js';
import { SleeveVisualizer, olderVersion } from '../visualizer/SleeveVisualizer.js';
import path from 'path';
import { statePath, syncStatusPath } from '../display/runtimeFiles.js';
import { HANGS_TO_DROP, busyWith, readState } from '../display/state.js';
import { findOrphans } from '../display/children.js';
import { I3_MODE } from '../display/daemon/Screensaver.js';
import { withX11 } from '../display/x11.js';
import { run } from '../display/Monitors.js';
import { milkglassData } from '../visualizer/projectmPresets.js';
import { checkVisualizer } from '../visualizer/check.js';
import { enginesOf, followsOneSpeaker, visualizerSettings } from '../visualizer/settings.js';
import { ANIMATED_WEBP } from '../library/probe.js';
import { NVIDIA_DRIVER, PERSISTENCE_QUERY, encodeCounts, listReversed, parsePersistence } from '../library/reverse.js';
import { neededSize } from '../display/bounce.js';
import { canReadKernelLog } from '../display/kernelLog.js';
import { SMOOTH_BELOW, SMOOTH_FPS, SMOOTH_GPU, listSmoothed, rifeModel, smoothedReady, stutters, wantsSmoothing } from '../library/smooth.js';
import { wallpapersOf } from '../display/wallpapers.js';
import { wantsJson } from '../utils/mediaView.js';
import { DisplayControl } from '../display/DisplayControl.js';
import { ImportLock, importLockPath } from '../library/importLock.js';
import { out, fmt, displayPath, formatBytes } from '../utils/output.js';
import { listBackups } from '../database/backup.js';
import { similarPairs } from '../library/similar.js';

// sleeve versions whose `sleeve shell` windows close themselves within 2 s (fixed in 0.92.1)
const BROKEN_SHELL = ['0.91.0', '0.92.0'];

// mpv's IPC socket path limit; the daemon refuses longer ones
const MAX_SOCKET_PATH = 107;
// A long xrandr output name, for the socket path estimate
const LONG_MONITOR_NAME = 'HDMI-A-1-10';
const MISSING_SHOWN = 3;
const SIMILAR_SHOWN = 10;
// A file this new in a library folder may be on its way in (a download moved into place before its row names it)
const STRAY_AGE_MS = 5 * 60_000;
// So many files no item names (at least STRAY_GUARD_MIN, and more than this share of the folders' files) say the
// library's paths changed rather than that strays piled up: --fix moves none of them
const STRAY_GUARD_MIN = 20;
const STRAY_GUARD_SHARE = 0.25;
// How long --fix waits for an import to end before it moves nothing
const FIX_LOCK_WAIT_MS = 30_000;

// What the features that reach another machine are for, as doctor names them
const relays = config => Boolean(config.audio_relay?.enabled);
const offloads = config => Boolean(config.offload?.hosts?.length);
const overSsh = config => [
  relays(config) && config.audio_relay.peer && 'the audio relay', config.sync?.peer && 'rating sync', offloads(config) && 'offloaded encodes'
].filter(Boolean);

// Tools by what needs them (need, or need(settings)) and, where it has another name, the package they come in (from); required ones fail, the others warn when the feature that needs them is on
const TOOLS = [
  { name: 'mpv', need: 'plays the wallpaper', required: true },
  { name: 'xwinwrap', need: 'puts mpv on the desktop', required: true },
  { name: 'ffmpeg', need: 'thumbnails and wallpaper colors', required: true },
  { name: 'ffprobe', need: 'reads media sizes on import', required: true },
  { name: 'xrandr', need: 'finds the monitors', required: true },
  { name: 'xdotool', need: 'finds the monitor under the pointer and the visualizer windows', required: true },
  { name: 'rofi', need: 'backdrop menu', wanted: () => true },
  { name: 'glava', need: 'the visualizer', wanted: config => Boolean(config.visualizer?.enabled) && enginesOf(config.visualizer).has('glava') },
  { name: 'sleeve', command: config => sleeveCommand(config.visualizer), need: 'the sleeve visualizer instances (docs/specs/sleeve.md)', wanted: config => Boolean(config.visualizer?.enabled) && enginesOf(config.visualizer).has('sleeve') },
  { name: 'notify-send', need: 'desktop notifications', wanted: config => config.display?.notify !== 'off' },
  { name: 'playerctl', need: 'audio_relay, to tell a paused player from a playing one', wanted: relays },
  // Either machine can be the client, which plays (pacat), or the server, which records for it (parec)
  { name: 'pacat', need: 'audio_relay, to play the other machine\'s music into the visualizer', from: 'pulseaudio-utils', wanted: relays },
  { name: 'parec', need: 'audio_relay, to send this machine\'s music to the other', from: 'pulseaudio-utils', wanted: relays },
  { name: 'ssh', need: config => `${overSsh(config).join(', ') || 'the other machine'} over SSH`, from: 'openssh-client', wanted: config => overSsh(config).length > 0 },
  { name: 'rsync', need: 'offload.hosts, to carry the files of an encode', wanted: offloads },
  { name: 'pactl', need: 'audio_relay, visualizer.only_while_playing, wallpaper_dim or an instance with channel: left/right', from: 'pulseaudio-utils', wanted: config => Boolean(relays(config) || config.visualizer?.only_while_playing || config.visualizer?.wallpaper_dim || (config.visualizer?.enabled && followsOneSpeaker(config.visualizer, [config.screensaver?.preset, config.screensaver?.preset_without_lyrics]))) },
  { name: 'i3-msg', need: 'menu.workspace', wanted: config => config.menu?.workspace !== false },
  // mpv plays YouTube and similar links through its yt-dlp hook; a direct media link plays without it
  { name: 'yt-dlp', need: 'the streams of a wallpaper preset (display.wallpapers) on YouTube and similar sites', wanted: config => Object.values(wallpapersOf(config.display)).some(look => Array.isArray(look?.streams)) }
];

// The first sleeve with the contract in docs/specs/sleeve.md
// A version past every sleeve gate, to see what a config asks of sleeve before any is left out
const UNBOUNDED_VERSION = '9999.0.0';
const SLEEVE_MIN = [0, 33];
// And with the wallpaper layer's areas, background and --map-below
const SLEEVE_LAYER_MIN = [0, 36];

function usesSleeveLayer(section) {
  try {
    return visualizerSettings(section).instances.some(({ sleeve }) => sleeve && (sleeve.lyricsArea || sleeve.nowArea || sleeve.background || sleeve.mapBelow));
  } catch {
    return false;
  }
}

// Whether an executable is on $PATH
async function onPath(name, env = process.env) {
  // A path (visualizer sleeve.command pointing at a checkout) is that file
  if (name.includes('/')) return fs.access(name, fs.constants.X_OK).then(() => true, () => false);
  for (const dir of (env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    try {
      await fs.access(path.join(dir, name), fs.constants.X_OK);
      return true;
    } catch {
      // not in this directory
    }
  }
  return false;
}

// Reports what backdrop needs and finds wrong, without changing anything: tools, the X display and a
// compositor, the config, the daemon and processes a crashed one left, and the library (database integrity,
// items whose files are missing). Each problem names the command that fixes it. Fails (exit 1) on any failure;
// warnings do not. --visualizer also runs `visualizer check`.
export class DoctorCommand {
  constructor(config, database, logger, {
    version = null, which = onPath, x11 = withX11, readStateFile = readState, orphans = findOrphans,
    checkVisualizers = checkVisualizer, pathExists = fs.pathExists, exec = run,
    // The GPUs' render nodes (renderD128 and on), one per GPU
    readText = file => fs.readFile(file, 'utf8'),
    renderNodes = () => fs.readdir('/dev/dri').then(names => names.filter(name => name.startsWith('renderD'))).catch(() => []),
    // sleeved's hello on its socket (here, or the relay server's the daemon follows): { running, version, protocol }
    sleevedHello = socket => readSleevedHello(socket ?? undefined),
    // What the daemon wrote to audio.json (AudioCommand's readAudioStatus)
    readAudio = runtimeDir => import('./AudioCommand.js').then(module => module.readAudioStatus(runtimeDir)),
    // The running daemon's playlists, told of a file --fix moved; the lock imports hold, held while it moves
    control = null, importLock = null
  } = {}) {
    Object.assign(this, { config, database, logger, version, which, x11, readStateFile, orphans, checkVisualizers, pathExists, exec, readText, renderNodes, sleevedHello, readAudio, control, importLock });
  }

  async run(options = {}) {
    const { ok, failed, warned, checks } = await this.check(options);
    if (wantsJson(options)) out.json({ ok, failed, warned, checks });
    else this.print(checks, failed, warned);
    if (failed) process.exitCode = 1;
    return checks;
  }

  // Every check as data, nothing printed: { ok, failed, warned, checks: [{ group, name, status, detail, hint? }] },
  // for run and the web interface's Status page
  async check(options = {}) {
    const checks = [];
    const add = (group, name, status, detail, hint) => checks.push({ group, name, status, detail, ...(hint ? { hint } : {}) });
    const settings = this.config.get();

    for (const tool of TOOLS) {
      const need = typeof tool.need === 'function' ? tool.need(settings) : tool.need;
      const hint = `install ${tool.from ? `${tool.from} (${tool.name})` : tool.name}`;
      if (await this.which(tool.command?.(settings) ?? tool.name)) {
        add('tools', tool.name, 'ok', need);
      } else if (tool.required) {
        add('tools', tool.name, 'fail', `not installed; ${need}`, hint);
      } else if (tool.wanted(settings)) {
        add('tools', tool.name, 'warn', `not installed; ${need}`, hint);
      }
    }

    // A check that breaks (on a damaged database, say) is a failure of its own: the others are still made and shown
    const guarded = async (group, name, check) => {
      try {
        return await check();
      } catch (error) {
        this.logger?.error?.('A doctor check failed', { check: name, error: error.message, stack: error.stack });
        add(group, name, 'fail', `could not be checked: ${error.message}`);
      }
    };
    await guarded('display', 'display', () => this.checkDisplay(settings, add));
    await guarded('display', 'graphics card', () => this.checkGpu(add));
    await guarded('visualizer', 'sleeve', () => this.checkSleeve(settings, add));
    await guarded('visualizer', 'milkglass', () => this.checkMilkglass(settings, add));
    await guarded('screensaver', 'screensaver', () => this.checkScreensaver(settings, add));
    await guarded('config', 'config', () => this.checkConfig(settings, add));
    await guarded('daemon', 'daemon', () => this.checkDaemon(settings, add));
    await guarded('audio', 'audio relay', () => this.checkAudio(settings, add));
    await guarded('sync', 'sync', () => this.checkSync(settings, add));
    const broken = await guarded('library', 'library', () => this.checkLibrary(add));
    // --fix moves files by what the database says: not by a damaged one
    if (!broken) await guarded('library', 'library files', () => this.checkStrays(settings, add, Boolean(options.fix)));
    if (options.visualizer) await guarded('visualizer', 'visualizer', () => this.checkVisualizer(settings, add));

    const failed = checks.filter(check => check.status === 'fail').length;
    const warned = checks.filter(check => check.status === 'warn').length;
    return { ok: !failed, failed, warned, checks };
  }

  async checkDisplay(settings, add) {
    if (!process.env.DISPLAY) {
      add('display', 'X display', 'fail', 'DISPLAY is not set', 'run backdrop from your X session, or set DISPLAY');
      return;
    }
    let compositor;
    try {
      compositor = await this.x11(x => x.hasCompositor());
      add('display', 'X display', 'ok', process.env.DISPLAY);
    } catch (error) {
      add('display', 'X display', 'fail', `cannot connect to ${process.env.DISPLAY}: ${error.message}`, 'check DISPLAY and XAUTHORITY');
      return;
    }
    if (compositor) add('display', 'compositor', 'ok', 'running');
    else if (settings.visualizer?.enabled) {
      add('display', 'compositor', 'warn', 'none runs: the area around the visualizer shows black', 'start picom or another compositor');
    }
    const socket = path.join(settings.paths.runtime, `${LONG_MONITOR_NAME}.sock`);
    if (Buffer.byteLength(socket) > MAX_SOCKET_PATH) {
      add('display', 'socket path', 'fail', `${socket} is longer than ${MAX_SOCKET_PATH} bytes`, 'set a shorter paths.runtime or XDG_RUNTIME_DIR');
    }
  }

  // NVIDIA's driver loaded with its userspace upgraded under it: nothing can start OpenGL until a reboot, so mpv, GLava
  // and sleeve started since draw in software or not at all (nvidia-smi says "Driver/library version mismatch")
  async checkGpu(add) {
    if (!await this.pathExists(NVIDIA_DRIVER)) return;
    try {
      const version = (await this.exec('nvidia-smi', ['--query-gpu=driver_version', '--format=csv,noheader'])).trim().split('\n')[0];
      add('display', 'GPU driver', 'ok', `NVIDIA ${version}`);
    } catch (error) {
      if (error.code === 'ENOENT') return;
      const text = `${error.stdout ?? ''}\n${error.stderr ?? ''}\n${error.message}`;
      if (/version mismatch/i.test(text)) {
        const library = /NVML library version:\s*(\S+)/.exec(text)?.[1];
        const loaded = /Kernel Module\s+(\S+)/.exec(await this.readText(NVIDIA_DRIVER).catch(() => ''))?.[1];
        const versions = loaded && library ? ` (kernel module ${loaded}, libraries ${library})` : '';
        add('display', 'GPU driver', 'fail', `NVIDIA's driver and libraries differ${versions}: OpenGL cannot start, so the wallpaper and visualizer draw in software or not at all`,
          'reboot to load the new driver');
      } else {
        const line = text.split('\n').map(item => item.trim()).find(item => item && !item.startsWith('Command failed')) ?? error.message;
        add('display', 'GPU driver', 'warn', `nvidia-smi fails: ${line}`, 'check the NVIDIA driver (nvidia-smi)');
      }
    }
  }

  checkConfig(settings, add) {
    const { errors = [], warnings = [], visualizerError } = this.config;
    if (!errors.length && !warnings.length && !visualizerError) add('config', 'config', 'ok', displayPath(this.config.configPath));
    for (const error of errors) add('config', 'value', 'fail', error, `fix it in ${displayPath(this.config.configPath)}`);
    for (const warning of warnings) add('config', 'unknown key', 'warn', warning);
    if (visualizerError) add('config', 'visualizer', 'warn', `${visualizerError}; the visualizer stays off`);
    const pexels = settings.sources?.pexels;
    if (pexels && !pexels.api_key) {
      add('config', 'Pexels key', 'warn', 'no sources.pexels.api_key or PEXELS_API: search and download cannot reach Pexels', 'set PEXELS_API or sources.pexels.api_key');
    }
  }

  // The audio relay as the daemon sees it: a client whose pipe or lyrics tunnel is down, and why
  async checkAudio(settings, add) {
    if (!settings.audio_relay?.enabled) return;
    const status = await this.readAudio(settings.paths.runtime);
    if (!status.running || !status.enabled) return;
    const why = health => (health.lastError ? `: ${health.lastError.message}` : '');
    if (status.role === 'client' && status.relay) {
      const { relay } = status;
      if (relay.up) add('audio', 'audio relay', 'ok', `client of ${status.server}, relaying${relay.restarts ? ` (started again ${relay.restarts} times)` : ''}`);
      else add('audio', 'audio relay', 'warn', `client of ${status.server}, relay down${why(relay)}`, `it starts again by itself; the log says more, ssh ${status.server} must work without a password`);
    }
    if (status.lyricsTunnel && !status.lyricsTunnel.up) {
      add('audio', 'lyrics tunnel', 'warn', `the way to ${status.peer}'s sleeved is down${why(status.lyricsTunnel)}`, 'it connects again by itself; until then the lyrics pages show this machine\'s sleeved');
    }
    if (status.hold && status.hold !== 'auto') add('audio', 'audio role', 'ok', `held as ${status.hold} (backdrop audio hold auto lets the music decide)`);
  }

  // The last rating sync: failed, long ago, or leaving kept items for later
  async checkSync(settings, add) {
    const { peer, interval_minutes: minutes = 5 } = settings.sync ?? {};
    if (!peer) return;
    const last = await fs.readJson(syncStatusPath(settings.paths.runtime)).catch(() => null);
    if (!last) {
      add('sync', 'rating sync', 'ok', `with ${peer}, none since the login`);
      return;
    }
    const worked = last.ok ? last.at : last.last_ok ?? null;
    const age = worked ? Date.now() - new Date(worked).getTime() : null;
    const said = worked ? `the last that worked was at ${new Date(worked).toLocaleString()}` : 'none has worked since the login';
    if (!last.ok) add('sync', 'rating sync', 'warn', `with ${peer}: ${last.error}; ${said}`, 'it is tried again at every interval; backdrop sync tries now');
    else if (age > Math.max(3 * minutes, 60) * 60_000) add('sync', 'rating sync', 'warn', `with ${peer}: ${said}`, 'the daemon syncs while it runs (backdrop start)');
    else add('sync', 'rating sync', 'ok', `with ${peer}, ${said}`);
    const { kept } = last;
    if (kept?.held) {
      add('sync', 'kept items', 'warn', `${kept.missing} kept elsewhere wait: ${kept.held.free_gb} GB free, sync.min_free_gb is ${kept.held.min_free_gb}`, 'free some space on the disk of the inbox, or lower sync.min_free_gb');
    }
  }

  async checkDaemon(settings, add) {
    const runtime = settings.paths.runtime;
    const state = await this.readStateFile(runtime);
    if (state) {
      const behind = this.version && state.version && state.version !== this.version;
      add('daemon', 'daemon', behind ? 'warn' : 'ok', `running (pid ${state.pid}${state.version ? `, ${state.version}` : ''})`,
        behind ? `it runs ${state.version}, the CLI is ${this.version}: backdrop restart` : undefined);
      const busy = busyWith(state);
      if (busy) add('daemon', 'daemon queue', 'warn', `${busy}: requests wait behind it`, 'the log names the task; backdrop restart ends it');
      const software = state.visualizer?.software ?? [];
      if (software.length) {
        add('daemon', 'visualizer GPU', 'warn', `${software.join(', ')} ${software.length === 1 ? 'draws' : 'draw'} without the GPU, so sleeve's covers stay still`,
          'the GL driver is broken: see the GPU driver check, a reboot usually fixes it');
      }
      for (const monitor of (state.monitors ?? []).filter(item => item.given_up)) {
        const time = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        add('daemon', `wallpaper ${monitor.name}`, 'warn', `given up at ${time(monitor.given_up.at)} after mpv kept exiting, retried at ${time(monitor.given_up.retry_at)}`,
          `the log says why; backdrop retry ${monitor.name} tries now`);
      }
      const host = state.offload;
      if (host?.stale) {
        add('daemon', 'offload host', 'warn', `${host.host} runs backdrop ${host.version ?? 'of unknown version'}, this daemon ${state.version}`,
          `deploy there (just install in its checkout) so it encodes with this version's settings`);
      }
    } else if (await this.pathExists(statePath(runtime))) {
      add('daemon', 'daemon', 'warn', 'not running, but its state file is left from a daemon that did not stop', 'backdrop stop clears it');
    } else {
      add('daemon', 'daemon', 'ok', 'not running');
    }
    const found = this.orphans(runtime);
    if (found?.orphans.length) {
      const names = found.orphans.map(({ command, pid }) => `${command} (pid ${pid})`).join(', ');
      add('daemon', 'left running', 'warn', `${names}, from daemon ${found.daemon}, which exited without stopping`, 'backdrop stop ends them');
    }
  }

  // The newest backup of the database, and how to put it back
  checkBackups(add, broken) {
    const { dbPath } = this.database;
    if (!dbPath || dbPath === ':memory:') return;
    const [newest] = listBackups(dbPath);
    const { backup_days: days } = this.config.get().library;
    const restore = newest && `backdrop stop && rm -f ${displayPath(dbPath)}-wal ${displayPath(dbPath)}-shm && cp ${displayPath(newest.path)} ${displayPath(dbPath)}`;
    if (broken) {
      if (newest) add('library', 'database backup', 'ok', `the newest is from ${new Date(newest.at).toLocaleString()}`, `to restore it: ${restore}`);
      else add('library', 'database backup', 'fail', 'there is none to restore');
      return;
    }
    const age = newest ? Math.floor((Date.now() - newest.at) / (24 * 3600_000)) : null;
    const said = newest ? `the newest is ${age} ${age === 1 ? 'day' : 'days'} old (${displayPath(newest.path)})` : 'none yet';
    if (days && (age === null || age > days * 2)) add('library', 'database backup', 'warn', said, `the daemon makes one every ${days} days (library.backup_days) while it runs`);
    else add('library', 'database backup', 'ok', days || newest ? said : 'off (library.backup_days: 0)');
  }

  async checkLibrary(add) {
    let broken = true;
    try {
      const result = Object.values(this.database.db.prepare('PRAGMA quick_check').get() ?? {})[0];
      broken = result !== 'ok';
      if (!broken) add('library', 'database', 'ok', 'integrity check passed');
      else add('library', 'database', 'fail', `integrity check: ${result}`, 'restore the database from a backup, see database backup below');
    } catch (error) {
      add('library', 'database', 'fail', error.message);
    }
    this.checkBackups(add, broken);
    // The rest asks the database; whether it is damaged
    if (broken) return true;
    this.checkSimilar(add);
    await this.checkAnimatedWebp(add);
    await this.checkBounceCache(add);
    await this.checkEncoder(add);
    await this.checkSmooth(add);
    const hung = this.database.hungMedia(HANGS_TO_DROP);
    if (hung.length) {
      const shown = hung.slice(0, MISSING_SHOWN).map(row => `#${row.media_id}`).join(', ');
      add('library', 'hung items', 'warn', `${hung.length} ${hung.length === 1 ? 'item is' : 'items are'} left out for hanging mpv (${shown}${hung.length > MISSING_SHOWN ? ', ...' : ''})`,
        'a changed file is tried again by itself; backdrop retry --hung tries them now, backdrop remove <id> drops one');
    }
    const items = this.database.findMedia({ downloaded: true }).filter(item => item.path);
    const missing = [];
    for (const item of items) if (!await this.pathExists(item.path)) missing.push(item);
    if (!missing.length) {
      add('library', 'files', 'ok', `${items.length} items, every file present`);
      return;
    }
    const shown = missing.slice(0, MISSING_SHOWN).map(item => `#${item.id}`).join(', ');
    add('library', 'files', 'warn', `${missing.length} of ${items.length} items have no file (${shown}${missing.length > MISSING_SHOWN ? ', ...' : ''})`,
      'backdrop rescan --all lists them; backdrop remove <id> drops one');
  }

  // Items that look the same (similar.js): said, never a warning, since both may be wanted
  checkSimilar(add) {
    const items = this.database.fingerprints();
    const missing = this.database.withoutFingerprint().length;
    const rest = missing ? `; ${missing} not compared yet (backdrop rescan)` : '';
    const pairs = similarPairs(items);
    if (!pairs.length) return add('library', 'near duplicates', 'ok', `none among ${items.length} items${rest}`);
    const named = item => `#${item.id} ${item.width}x${item.height}`;
    const shown = pairs.slice(0, SIMILAR_SHOWN).map(({ larger, smaller }) => `${named(larger)} = ${named(smaller)}`).join(', ');
    add('library', 'near duplicates', 'ok', `${pairs.length} ${pairs.length === 1 ? 'pair looks' : 'pairs look'} the same, the larger first: ${shown}${pairs.length > SIMILAR_SHOWN ? ', ...' : ''} (backdrop remove <id> drops one)${rest}`);
  }

  // The folder of each status: skipped items in the trash, kept ones in the library, new ones in the inbox (local
  // imports in the library, where the importer puts them)
  statusFolder(paths, media) {
    if (media.status === 'skipped') return paths.trash;
    if (media.status === 'kept' || media.source === 'local') return paths.media;
    return paths.inbox;
  }

  // Files in the library folders (media, trash, inbox) that no item names, and items whose file sits in another of
  // those folders than their status's: a failed move back, or a follow into a name already taken, leaves them. With
  // fix, misplaced files move to their status's folder and the rest to a stray folder beside the library, from which
  // backdrop import takes back what is wanted; nothing is deleted.
  // Files are matched to items by their real paths, so a library reached through a symlink or a bind mount is still
  // the same library; and so many unnamed files that the paths must have changed are left where they are.
  async checkStrays(settings, add, fix = false) {
    if (!fix) return this.findStrays(settings, add, false);
    const lock = this.importLock ?? new ImportLock(importLockPath(this.config));
    if (!await lock.acquire({ timeout: FIX_LOCK_WAIT_MS })) {
      add('library', 'library files', 'fail', 'an import is running, so --fix moved nothing', 'run backdrop doctor --fix again once it ends');
      return;
    }
    try {
      await this.findStrays(settings, add, true);
    } finally {
      lock.release();
    }
  }

  async findStrays(settings, add, fix) {
    const { paths } = settings;
    // Each directory's real path, read once
    const realDirs = new Map();
    const realOf = async file => {
      const dir = path.dirname(path.resolve(file));
      if (!realDirs.has(dir)) realDirs.set(dir, await fs.realpath(dir).catch(() => dir));
      return path.join(realDirs.get(dir), path.basename(file));
    };
    const folders = [];
    for (const [name, dir] of [['media', paths.media], ['trash', paths.trash], ['inbox', paths.inbox]]) folders.push([name, await fs.realpath(dir).catch(() => path.resolve(dir))]);
    const byPath = new Map();
    for (const row of this.database.db.prepare('SELECT id, path, status, source FROM media WHERE path IS NOT NULL').all()) byPath.set(await realOf(row.path), row);
    const strays = [];
    const misplaced = [];
    let files = 0;
    const now = Date.now();
    for (const [, dir] of folders) {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith('.') || /\.(partial|tmp)$/.test(entry.name)) continue;
        const file = path.join(dir, entry.name);
        files++;
        const media = byPath.get(file);
        if (!media) {
          const stat = await fs.stat(file).catch(() => null);
          if (stat && now - stat.mtimeMs >= STRAY_AGE_MS) strays.push(file);
        } else if (await realOf(path.join(this.statusFolder(paths, media), entry.name)) !== file && !(media.status === 'new' && dir === folders[0][1])) {
          misplaced.push({ id: media.id, file, path: media.path });
        }
      }
    }
    const strayDir = path.join(path.dirname(path.resolve(paths.media)), 'stray');
    const names = list => `${list.slice(0, MISSING_SHOWN).map(file => path.basename(file)).join(', ')}${list.length > MISSING_SHOWN ? ', ...' : ''}`;
    if (strays.length >= STRAY_GUARD_MIN && strays.length > files * STRAY_GUARD_SHARE) {
      add('library', 'stray files', fix ? 'fail' : 'warn', `${strays.length} of the ${files} files in the library folders are named by no item, too many to be strays (${names(strays)})`,
        'the library\'s paths (paths.media, paths.trash, paths.inbox) may have changed since the items were added; --fix leaves these files where they are');
      strays.length = 0;
    }
    if (!fix) {
      if (misplaced.length) {
        add('library', 'misplaced files', 'warn', `${misplaced.length} ${misplaced.length === 1 ? 'item\'s file is' : 'items\' files are'} in another folder than their status's (${misplaced.slice(0, MISSING_SHOWN).map(item => `#${item.id}`).join(', ')}${misplaced.length > MISSING_SHOWN ? ', ...' : ''})`,
          'backdrop doctor --fix moves them where their status puts them');
      }
      if (strays.length) {
        add('library', 'stray files', 'warn', `${strays.length} ${strays.length === 1 ? 'file' : 'files'} in the library folders that no item names (${names(strays)})`,
          `backdrop doctor --fix moves them to ${displayPath(strayDir)}, where backdrop import takes back what you want`);
      }
      return;
    }
    let moved = 0;
    const failed = [];
    for (const { id, file } of misplaced) {
      // Read again: a rating or a sync may have moved it since
      const media = this.database.getMedia(id);
      if (!media?.path || await realOf(media.path) !== file) continue;
      const target = path.join(this.statusFolder(paths, media), path.basename(file));
      try {
        await fs.move(file, target, { overwrite: false });
        this.database.updateMedia(id, { path: target });
        moved++;
      } catch (error) {
        failed.push(`#${id}: ${error.message}`);
        continue;
      }
      // A playlist holding the item plays it from its new place, rather than failing to load and dropping it
      try {
        await (this.control ??= new DisplayControl({ config: this.config, database: this.database })).refreshMedia(media);
      } catch (error) {
        this.logger.warn('doctor --fix moved a file but its playlist update failed', { mediaId: id, error: error.message });
      }
    }
    let set = 0;
    for (const file of strays) {
      // Named since by an item (a rating or a sync moved it here)
      if (this.database.getMediaByPath(file)) continue;
      try {
        await fs.ensureDir(strayDir);
        let target = path.join(strayDir, path.basename(file));
        for (let n = 1; await fs.pathExists(target); n++) {
          const { name, ext } = path.parse(file);
          target = path.join(strayDir, `${name}-${n}${ext}`);
        }
        await fs.move(file, target, { overwrite: false });
        set++;
      } catch (error) {
        failed.push(`${path.basename(file)}: ${error.message}`);
      }
    }
    if (moved) add('library', 'misplaced files', 'ok', `moved ${moved} ${moved === 1 ? 'file' : 'files'} to their status's folder`);
    if (set) add('library', 'stray files', 'ok', `moved ${set} ${set === 1 ? 'file' : 'files'} no item names to ${displayPath(strayDir)} (backdrop import ${displayPath(strayDir)} takes them back)`);
    if (failed.length) add('library', 'library files', 'fail', `could not move ${failed.length}: ${failed.slice(0, MISSING_SHOWN).join('; ')}`, 'the log and the messages say why');
  }

  // Where NVIDIA's driver is loaded, reversed and smoothed copies try NVENC first (defaultEncoders), which needs the
  // driver's persistence mode: without it each encode spent about 19 s starting CUDA, so the daemon uses libx264
  async checkEncoder(add) {
    if (!await this.pathExists(NVIDIA_DRIVER)) return;
    const persistence = parsePersistence(await this.exec('nvidia-smi', PERSISTENCE_QUERY).catch(() => ''));
    if (persistence) {
      add('library', 'encoder', 'ok', 'NVENC first for reversed and smoothed copies, with persistence mode on');
    } else if (persistence === false) {
      add('library', 'encoder', 'warn', 'NVIDIA persistence mode is off, so copies are encoded with libx264 (NVENC would spend many seconds starting CUDA each time)',
        'sudo nvidia-smi -pm 1; to keep it after a reboot, drop --no-persistence-mode from nvidia-persistenced.service with an override');
    } else {
      add('library', 'encoder', 'warn', 'nvidia-smi gives no persistence mode, so copies try NVENC first, which starts slowly without it',
        'install nvidia-smi (NVIDIA\'s utilities package)');
    }
  }

  // How much of display.bounce_cache_gb the reversed copies use; nothing to show when there are none
  async checkBounceCache(add) {
    const { display, paths } = this.config.get();
    const copies = await listReversed(paths.bounce);
    if (!copies.length) return;
    const used = copies.reduce((sum, copy) => sum + copy.size, 0);
    const limit = (display.bounce_cache_gb ?? 0) * 1024 ** 3;
    const of = limit ? ` of ${formatBytes(limit)}` : ' (no limit)';
    // The daemon prunes after each encode, so being well over means it is not running or cannot delete
    const over = limit && used > limit * 1.1;
    // How often videos are reversed: with a cache far smaller than the videos, about one encode per play
    const { today, yesterday } = encodeCounts(this.database);
    const minutes = seconds => `${Math.round(seconds / 6) / 10} min`;
    const encodes = `; ${today.count} encoded today (${minutes(today.seconds)}), ${yesterday.count} yesterday`;
    add('library', 'bounce cache', over ? 'warn' : 'ok', `${copies.length} reversed ${copies.length === 1 ? 'copy' : 'copies'}, ${formatBytes(used)}${of}${encodes}`,
      over ? `the daemon prunes it to display.bounce_cache_gb; delete ${displayPath(paths.bounce)} to clear it` : undefined);
  }

  // display.smooth_gpu: RIFE on a GPU needs the kernel log to be caught before a hang, and on the only GPU a hang takes
  // the desktop with it (on Charon's i915 it froze the machine); the daemon's move to the CPU, and why
  async checkSmoothGpu(add, display, state) {
    const gpu = display.smooth_gpu ?? SMOOTH_GPU;
    if (!(Number.isInteger(gpu) && gpu >= 0)) return;
    const problems = [];
    const hints = [];
    const fallback = state?.smoothing?.fallback;
    if (fallback) {
      const at = Number.isFinite(fallback.at) ? ` since ${new Date(fallback.at).toTimeString().slice(0, 5)}` : '';
      problems.push(`the daemon smooths on the CPU${at}: ${fallback.reason}`);
      hints.push('restart the daemon to try the GPU again (backdrop stop, then backdrop start)');
    } else if (!await canReadKernelLog({ exec: this.exec })) {
      problems.push('the kernel log cannot be read, so the daemon smooths on the CPU (a GPU hang could not be caught)');
      hints.push('add yourself to the adm group (sudo usermod -aG adm $USER) and log in again');
    }
    const nodes = await this.renderNodes();
    if (nodes.length <= 1) {
      problems.push('RIFE shares the only GPU, the one the desktop draws on: a hang there can freeze the machine');
      hints.push('set display.smooth_gpu: -1 to smooth on the CPU');
    }
    add('library', 'smoothing gpu', problems.length ? 'warn' : 'ok',
      problems.length ? problems.join('; ') : `RIFE on GPU ${gpu} of ${nodes.length}, watched through the kernel log`,
      hints.length ? hints.join('; ') : undefined);
  }

  // display.smooth: RIFE and its model where the config says, and how many slowed videos have their copies
  async checkSmooth(add) {
    const { display, paths } = this.config.get();
    if (!display.smooth) return;
    const binary = display.smooth_rife;
    const found = binary.includes('/') ? await this.pathExists(binary) : await this.which(binary);
    if (!found) {
      add('library', 'smoothing', 'fail', `RIFE not found: ${binary}`, 'install rife-ncnn-vulkan and set display.smooth_rife to it');
      return;
    }
    if (binary.includes('/') && !await this.pathExists(rifeModel(binary))) {
      add('library', 'smoothing', 'fail', `no rife-v4.6 model beside ${binary}`, 'copy the release\'s rife-v4.6 folder next to the binary');
      return;
    }
    // A copy counts only when it covers the daemon's monitors, as when it plays; without a daemon sizes go unchecked
    const state = await this.readStateFile(paths.runtime).catch(() => null);
    await this.checkSmoothGpu(add, display, state);
    const slowed = this.database.findMedia({ kind: ['video', 'gif'], status: ['new', 'kept'], downloaded: true })
      .filter(media => wantsSmoothing(media, display.smooth_fps ?? SMOOTH_FPS)
        && (stutters(media, display.smooth_below ?? SMOOTH_BELOW) || smoothedReady(media, paths.smooth)));
    const monitors = state?.monitors ?? [];
    const ready = slowed.filter(media => smoothedReady(media, paths.smooth, neededSize(media, monitors))).length;
    const small = slowed.filter(media => smoothedReady(media, paths.smooth) && !smoothedReady(media, paths.smooth, neededSize(media, monitors))).length;
    const copies = await listSmoothed(paths.smooth);
    const used = copies.reduce((sum, copy) => sum + copy.size, 0);
    const limit = (display.smooth_cache_gb ?? 0) * 1024 ** 3;
    // The daemon stops the backlog at the limit, so the rest wait rather than come
    const full = limit && used + (copies.length ? used / new Set(copies.map(copy => copy.sha256)).size : 0) > limit;
    const larger = small ? `; ${small} ${small === 1 ? 'copy is' : 'copies are'} smaller than the monitors need, the original plays until a larger one is made` : '';
    const rest = ready < slowed.length ? `${larger}${full ? '; the cache is full, so only what plays now and next is made' : '; the daemon makes the rest'}` : '';
    const cache = copies.length ? `, ${formatBytes(used)}${limit ? ` of ${formatBytes(limit)}` : ' (no limit)'}` : '';
    // The daemon prunes after each copy, so being well over means it is not running or cannot delete
    const over = limit && used > limit * 1.1;
    add('library', 'smoothing', over ? 'warn' : 'ok', `${ready} of ${slowed.length} slowed videos smoothed${cache}${rest}`,
      over ? `the daemon prunes it to display.smooth_cache_gb; delete ${displayPath(paths.smooth)} to clear it` : undefined);
  }

  // Animated WebP in the import folders that this FFmpeg could not decode, still there to convert
  async checkAnimatedWebp(add) {
    const files = [];
    for (const row of this.database.importedFilesWithDetail(ANIMATED_WEBP)) {
      if (await this.pathExists(row.source_path)) files.push(row.source_path);
    }
    if (!files.length) return;
    const shown = files.slice(0, MISSING_SHOWN).map(file => path.basename(file)).join(', ');
    add('library', 'animated WebP', 'warn', `${files.length} not imported: FFmpeg cannot decode them (${shown}${files.length > MISSING_SHOWN ? ', ...' : ''})`,
      'upgrade to FFmpeg 8, and the next import checks them again by itself; or convert each to GIF beside it (magick a.webp a.gif)');
  }

  // What the sleeve engine needs that shows without starting it; a shell not installed or a blocked sandbox only
  // What the projectM instances in use ask of milkglass: the version, and the analysis to deal presets by their look
  async checkMilkglass(settings, add) {
    if (!settings.visualizer?.enabled) return;
    let instances;
    try {
      instances = visualizerSettings(settings.visualizer).instances.filter(({ engine }) => engine === 'projectm');
    } catch {
      // checkConfig says what is wrong with it
      return;
    }
    if (!instances.length) return;
    const command = instances.map(({ projectm }) => projectm.command).find(Boolean) ?? 'milkglass';
    const version = await this.exec(command, ['--version']).then(text => /^milkglass (\d+\.\d+\.\d+)/.exec(text)?.[1] ?? null, () => null);
    if (!version) {
      if (command === 'milkglass' && !await this.which('projectMSDL')) add('visualizer', 'milkglass', 'warn', 'neither it nor projectMSDL is installed; an instance uses projectM', 'install milkglass');
      return;
    }
    const dealt = instances.some(({ projectm }) => projectm.traits.some(trait => !trait.startsWith('-')) || projectm.matchColors);
    const left = [...new Set(instances.flatMap(({ projectm }) => projectm.traits.filter(trait => trait.startsWith('-')).map(trait => trait.slice(1))))];
    const [major, minor] = version.split('.').map(Number);
    if (dealt && !major && minor < 6) add('visualizer', 'milkglass', 'warn', `version ${version}; projectm.traits and match_colors need 0.6.0 or later`, 'update milkglass');
    else if (dealt && !await this.pathExists(path.join(milkglassData(), 'analysis'))) add('visualizer', 'milkglass', 'warn', 'its presets are not analyzed, so projectm.traits and match_colors find none', 'milkglass --analyze ~/.projectM/presets');
    else if (left.length && (major || minor >= 6) && !await this.pathExists(path.join(milkglassData(), 'analysis'))) {
      add('visualizer', 'milkglass', 'warn', `its presets are not analyzed, so the ones projectm.traits leaves out show all the same (${left.join(', ')})`, 'milkglass --analyze ~/.projectM/presets');
    } else add('visualizer', 'milkglass', 'ok', `version ${version}`);
  }

  // What `backdrop screensaver` relies on: the i3 mode that holds Escape, the tools its hooks run, xprintidle for
  // the idle start and projectMSDL for a screensaver look that uses projectM. Only warnings: the mode still works
  // without any of them, less well.
  async checkScreensaver(settings, add) {
    const saver = settings.screensaver ?? {};
    if (await this.which('i3-msg')) {
      // Not running i3 (or an answer that is not the list): nothing to say
      const modes = await this.exec('i3-msg', ['-t', 'get_binding_modes']).then(text => JSON.parse(text)).catch(() => null);
      if (Array.isArray(modes)) {
        if (modes.includes(I3_MODE)) add('screensaver', 'i3 mode', 'ok', `"${I3_MODE}" is defined`);
        else add('screensaver', 'i3 mode', 'warn', `no "${I3_MODE}" mode, so Escape cannot end the screensaver`, `add mode "${I3_MODE}" with Escape bound to backdrop screensaver off (docs/specs/main.md)`);
      }
    }
    const hookTools = new Set([...(saver.on_enter ?? []), ...(saver.on_leave ?? [])]
      .map(command => String(command).trim().split(/\s+/).find(word => !word.includes('=')))
      .filter(Boolean));
    for (const tool of hookTools) {
      if (!await this.which(tool)) add('screensaver', tool, 'warn', 'not installed; run by screensaver.on_enter or on_leave', `install ${tool} or change the hook`);
    }
    const idleUses = [saver.idle && 'screensaver.idle', saver.hint !== false && 'screensaver.hint'].filter(Boolean);
    if (idleUses.length && !await this.which('xprintidle')) {
      add('screensaver', 'xprintidle', 'warn', `not installed; ${idleUses.join(' and ')} need${idleUses.length > 1 ? '' : 's'} it to see input`, 'install xprintidle');
    }
    const looks = [saver.preset, saver.preset_without_lyrics].filter(Boolean);
    const command = settings.visualizer?.projectm?.command;
    const programs = command ? [command] : ['milkglass', 'projectMSDL'];
    if (looks.some(name => enginesOf({ ...settings.visualizer, preset: name }).has('projectm')) && !(await Promise.all(programs.map(name => this.which(name)))).some(Boolean)) {
      add('screensaver', programs.at(-1), 'warn', 'not installed; a screensaver look uses projectM', `install ${programs.join(' or ')}`);
    }
  }

  // shows by starting one, which `--visualizer` does (status 2 with sleeve's advice)
  async checkSleeve(settings, add) {
    const sleeve = sleeveCommand(settings.visualizer);
    if (!settings.visualizer?.enabled || !enginesOf(settings.visualizer).has('sleeve') || !await this.which(sleeve)) return;
    const version = await this.exec(sleeve, ['--version']).then(text => text.trim(), () => null);
    const [major, minor] = (version ?? '').split('.').map(Number);
    const needed = usesSleeveLayer(settings.visualizer) ? SLEEVE_LAYER_MIN : SLEEVE_MIN;
    if (BROKEN_SHELL.includes(version)) add('visualizer', 'sleeve', 'warn', `version ${version} closes every \`sleeve shell\` window within 2 s, so the pages keep restarting`, 'update sleeve to 0.92.1 or later');
    else if (version && (major > needed[0] || (major === needed[0] && minor >= needed[1]))) add('visualizer', 'sleeve', 'ok', `version ${version}`);
    else add('visualizer', 'sleeve', 'warn', `version ${version ?? 'unknown'}; this config needs ${needed.join('.')} or later`, 'update sleeve');
    await this.checkSleeved(settings, add, version);
    const shell = await this.exec('systemctl', ['--user', 'is-active', 'sleeve-shell.service']).then(text => text.trim(), () => 'inactive');
    if (shell === 'active') {
      add('visualizer', 'sleeve overlay', 'warn', 'sleeve-shell.service runs as well as the sleeve engine, so the lyrics draw twice', 'systemctl --user disable --now sleeve-shell.service');
    }
  }

  // sleeved, which the pages load from: whether it runs, whether it was restarted since sleeve was upgraded, and
  // whether the sleeve in use (the older of this one and the sleeved the daemon follows, a relay server's) leaves out
  // options this config sets, which the adapter drops without a word so that the page still starts
  async checkSleeved(settings, add, installed) {
    const state = await this.readStateFile(settings.paths?.runtime).catch(() => null);
    // A relay client's pages load from the server's sleeved, through the tunnel the daemon keeps
    const relayed = state?.visualizer?.sleevedSocket ?? null;
    const hello = await this.sleevedHello(relayed);
    const where = relayed ? ' (the relay server\'s, through the tunnel)' : '';
    if (!hello.running) {
      add('visualizer', 'sleeved', 'warn', relayed ? `not answering${where}: the lyrics pages stay empty` : 'not running: the lyrics pages stay empty until it starts',
        relayed ? 'backdrop audio status' : 'systemctl --user start sleeved.service');
    } else if (hello.protocol !== null && hello.protocol !== undefined && hello.protocol !== SLEEVED_PROTOCOL) {
      add('visualizer', 'sleeved', 'warn', `speaks protocol ${hello.protocol}${where}, where backdrop knows ${SLEEVED_PROTOCOL}: no changes are sent to it`, 'update backdrop or sleeve so they match');
    } else if (relayed) {
      add('visualizer', 'sleeved', 'ok', `runs${hello.version ? `, version ${hello.version}` : ''}${where}`);
    } else if (installed && hello.version && hello.version !== installed && olderVersion(hello.version, installed) === hello.version) {
      add('visualizer', 'sleeved', 'warn', `version ${hello.version}, older than the installed sleeve ${installed}: not restarted since the upgrade`, 'systemctl --user restart sleeved.service');
    } else {
      add('visualizer', 'sleeved', 'ok', `runs${hello.version ? `, version ${hello.version}` : ''}`);
    }
    const followed = state?.visualizer?.sleevedVersion ?? hello.version;
    let section;
    try {
      section = visualizerSettings(settings.visualizer);
    } catch {
      return;
    }
    const dropped = new Set();
    for (const instance of section.instances.filter(item => item.engine === 'sleeve')) {
      const argsFor = (version, sleeved) => {
        const adapter = new SleeveVisualizer(section, instance, { sleevedVersion: () => sleeved });
        adapter.version = version;
        return adapter.command({ name: 'doctor' }, { x: 0, y: 0, width: 1920, height: 1080 }).args
          .filter(arg => arg.startsWith('--')).map(arg => (arg.startsWith('--style=') ? arg.replace(/^(--style=--[^=]+)=.*/, '$1') : arg.replace(/=.*/, '')));
      };
      const all = argsFor(UNBOUNDED_VERSION, null);
      const kept = new Set(argsFor(installed, followed));
      for (const arg of all) if (!kept.has(arg)) dropped.add(arg.replace(/^--style=/, ''));
    }
    if (dropped.size) {
      const inUse = olderVersion(installed, followed);
      add('visualizer', 'sleeve options', 'warn', `sleeve ${inUse ?? '(version unknown)'} leaves out what this config sets: ${[...dropped].join(', ')}`,
        followed && olderVersion(installed, followed) === followed && followed !== installed ? 'update sleeve on the machine whose sleeved the lyrics come from' : 'update sleeve');
    }
  }

  async checkVisualizer(settings, add) {
    const results = await this.checkVisualizers(settings.visualizer ?? {});
    for (const result of results) {
      const name = `${result.preset ?? '(no preset)'} ${result.instance ?? ''}`.trim();
      if (result.ok) add('visualizer', name, 'ok', 'runs');
      else add('visualizer', name, 'fail', result.error ?? `exited with code ${result.code}${result.output?.length ? `: ${result.output.at(-1)}` : ''}`, 'backdrop visualizer check shows its output');
    }
  }

  print(checks, failed, warned) {
    const marks = { ok: fmt.green('ok  '), warn: fmt.yellow('warn'), fail: fmt.red('fail') };
    let group = null;
    for (const check of checks) {
      if (check.group !== group) {
        group = check.group;
        out.heading(group);
      }
      out.print(`  ${marks[check.status]}  ${check.name}: ${check.detail}`);
      if (check.hint && check.status !== 'ok') out.detail(`        ${check.hint}`);
    }
    out.print('');
    if (failed) out.error(`${failed} failed, ${warned} ${warned === 1 ? 'warning' : 'warnings'}`);
    else if (warned) out.warn(`No failures, ${warned} ${warned === 1 ? 'warning' : 'warnings'}`);
    else out.success('Everything checks out');
  }
}
