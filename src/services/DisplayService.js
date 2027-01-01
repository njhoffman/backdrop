import path from 'path';
import { FileLock } from '../utils/fileLock.js';
import { daemonLockPath } from '../display/runtimeFiles.js';
import { OffloadService } from './OffloadService.js';
import { PlaylistService } from './PlaylistService.js';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { HANGS_TO_DROP, chosenPreset, chosenVisualizer, readState } from '../display/state.js';
import { listMonitors, run } from '../display/Monitors.js';
import { reapOrphans } from '../display/children.js';
import { sendControl } from '../display/control.js';
import { DisplayControl } from '../display/DisplayControl.js';
import { readNextFilters, resolveNextFilters } from '../display/nextFilters.js';
import {
  getMode, getChosenMode, getModeHold, displayMode, randomOrder, countPlaylistMatches, describePlaylistFilter, getPlaylistFilter, playlistMatch, getScheduled, setMode
} from '../display/Playlist.js';
import { FILTER_FIELDS } from '../library/filterText.js';
import { matchFilters, matchingMedia } from '../library/match.js';
import { SPAN, setSpan, spanArea, spanSetting } from '../display/span.js';
import { displayPath, formatDecoder } from '../utils/output.js';
import { leaveHandoff, readWebInfo } from '../web/info.js';
import { mediaJson } from '../utils/mediaView.js';
import { notifyCommand } from '../utils/notify.js';
import { visualizerSettings } from '../visualizer/settings.js';

const ENTRY_POINT = fileURLToPath(new URL('../index.js', import.meta.url));
// How long start waits for the daemon's first state.json while its process lives: it gives up at once when the
// process exits, so this only bounds a start slowed by a loaded machine (one took 22 s at a load average near 50)
const START_TIMEOUT_MS = 60_000;
// The user unit `backdrop systemd` prints
const DAEMON_UNIT = 'backdrop.service';
export const PARTS = ['wallpaper', 'visualizer'];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// The daemon and what its monitors play: starting and stopping it or its parts, navigation, the mode, per-item
// speed, dim and bounce, and the status, returning data rather than printing it, for the CLI (DisplayCommand), the
// menu and the web interface (docs/specs/web.md, D6). Commands that switch what plays announce it (display.notify).
// Whether two { monitor: preset } mappings hold the same pairs
function sameMapping(a, b) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]);
}

export class DisplayService {
  constructor({
    config, database, logger, control, offload = null,
    kill = process.kill, spawnProcess = spawn, timeout = START_TIMEOUT_MS, exec = run, sendRequest = sendControl,
    reap = runtimeDir => reapOrphans(runtimeDir, { kill, logger })
  }) {
    this.config = config;
    this.database = database;
    this.logger = logger;
    this.control = control ?? new DisplayControl({ config, database });
    // The workers here and what this daemon sends where (`backdrop offload`); status shows it
    this.offload = offload ?? new OffloadService({ config, database });
    // The named playlists (display.wallpapers)
    this.playlists = new PlaylistService({ config, database, logger });
    this.kill = kill;
    this.spawnProcess = spawnProcess;
    this.exec = exec;
    this.sendRequest = sendRequest;
    this.timeout = timeout;
    this.reap = reap;
  }

  get runtimeDir() {
    return this.config.get().paths.runtime;
  }

  // The parts options names (wallpaper, visualizer), or null for the whole daemon
  parts(options = {}) {
    const named = PARTS.filter(part => options[part]);
    return named.length ? named : null;
  }

  // Without parts, starts the daemon with the wallpaper and, if visualizer.enabled, the visualizer; with them,
  // starts only those, or turns them on in a running daemon.
  // Returns { action: 'running', state } | { action: 'changed', state } (null state: it stopped) | { action: 'started', state }
  // | { action: 'starting', pid } (a daemon holds daemon.lock but has not written state.json yet: a slow start, or one
  // past the wait, which goes on in the background)
  async start(options = {}) {
    const parts = this.parts(options);
    const running = await readState(this.runtimeDir);
    if (options.monitor !== undefined) {
      if (parts) throw new Error('--monitor turns a whole monitor on, without --wallpaper or --visualizer');
      // A daemon starting now runs on every monitor
      if (running) return { action: 'monitor', state: await this.setMonitorOff(running, options.monitor, false) };
    }
    if (running) {
      if (!parts) return { action: 'running', state: running };
      return { action: 'changed', state: await this.setParts(running, Object.fromEntries(parts.map(part => [part, true]))) };
    }
    const starting = new FileLock(daemonLockPath(this.runtimeDir)).holder();
    if (starting) return { action: 'starting', pid: starting.pid };
    // Checked here so a mistake shows to the caller rather than only in the daemon log
    if (parts?.includes('visualizer')) visualizerSettings(this.config.get().visualizer);
    // An enabled unit starts it, so the daemon is the unit's: `systemctl --user stop` reaches it and its next start is
    // not refused on daemon.lock
    if (this.unitRuntime() && await this.unitEnabled()) return this.startUnit(options, parts);

    const flags = parts
      ? [parts.includes('wallpaper') ? '--wallpaper' : '--no-wallpaper', parts.includes('visualizer') ? '--visualizer' : '--no-visualizer']
      : [];
    // restart: the preset that was in force (null: none)
    if (options.preset !== undefined) flags.push(...(options.preset === null ? ['--no-preset'] : ['--preset', options.preset]));
    if (options.monitorPresets !== undefined) flags.push('--monitor-presets', JSON.stringify(options.monitorPresets));
    if (options.monitorsOff?.length) flags.push('--monitors-off', options.monitorsOff.join(','));
    if (options.live) flags.push('--visualizer-live', JSON.stringify(options.live));
    // Started from a systemd service (`backdrop web` in backdrop-web.service), a detached daemon would still be in that
    // service's cgroup, and stopping or restarting the web server would end it too: a scope of its own instead
    const command = [process.execPath, ENTRY_POINT, 'daemon', ...flags];
    const child = process.env.INVOCATION_ID
      ? this.spawnProcess('systemd-run', ['--user', '--scope', '--quiet', '--collect', '--', ...command], { detached: true, stdio: 'ignore' })
      : this.spawnProcess(command[0], command.slice(1), { detached: true, stdio: 'ignore' });
    child.on?.('error', () => {});
    child.unref();

    const { logfile } = this.config.get().paths;
    const deadline = Date.now() + this.timeout;
    for (;;) {
      const state = await readState(this.runtimeDir);
      if (state) return { action: 'started', state };
      if (child.exitCode !== null || child.signalCode) {
        const how = child.signalCode ? `was killed (${child.signalCode})` : `exited (code ${child.exitCode})`;
        throw new Error(`Daemon ${how} before it started; see ${logfile}`);
      }
      if (Date.now() >= deadline) break;
      await sleep(200);
    }
    return { action: 'starting', pid: child.pid ?? null };
  }

  // Without parts, stops the daemon; with them, turns only those off (the daemon stops itself when neither is left).
  // Returns { action: 'reaped', orphans } | { action: 'not-running' } | { action: 'changed', state } | { action: 'stopped' }
  // | { action: 'stopping', pid } (a daemon still starting, which stops once its start is done)
  async stop(options = {}) {
    const state = await readState(this.runtimeDir);
    if (!state) {
      // Before the orphans: a starting daemon's wallpapers are in children.json too
      const starting = await this.startingDaemon();
      if (starting) return this.stopStarting(starting, options);
      // Wallpapers and visualizers a crashed daemon left running are what a stop is wanted for
      const orphans = await this.reap(this.runtimeDir);
      return orphans.length ? { action: 'reaped', orphans } : { action: 'not-running' };
    }
    const parts = this.parts(options);
    if (options.monitor !== undefined) {
      if (parts) throw new Error('--monitor turns a whole monitor off, without --wallpaper or --visualizer');
      return { action: 'monitor', state: await this.setMonitorOff(state, options.monitor, true) };
    }
    if (parts) return { action: 'changed', state: await this.setParts(state, Object.fromEntries(parts.map(part => [part, false]))) };

    // The unit's daemon through the unit: a SIGTERM ends it cleanly, which Restart=on-failure leaves as it is, but the
    // unit would read as failed or be started again by a later `systemctl --user start` meant for it
    if (this.unitRuntime() && await this.unitPid() === state.pid) {
      await this.exec('systemctl', ['--user', 'stop', DAEMON_UNIT]);
      await this.waitForExit(state.pid);
      return { action: 'stopped', unit: DAEMON_UNIT };
    }
    this.kill(state.pid, 'SIGTERM');
    await this.waitForExit(state.pid);
    return { action: 'stopped' };
  }

  // The daemon that holds daemon.lock without a state.json yet, as { pid }, or null
  async startingDaemon() {
    const lock = new FileLock(daemonLockPath(this.runtimeDir));
    // Its pid is null for the moment the lock is being written
    for (let tries = 0; tries < 20; tries++) {
      const holder = lock.holder();
      if (!holder || holder.pid) return holder;
      await sleep(50);
    }
    return null;
  }

  // Ends a daemon still starting. It takes SIGTERM from before it holds the lock (Daemon.run) and stops with its
  // wallpapers when its start is done, which can outlast this wait
  async stopStarting({ pid }, options) {
    if (this.parts(options) || options.monitor !== undefined) {
      throw new Error(`The daemon is still starting (pid ${pid}); try again once backdrop status shows it`);
    }
    const unit = this.unitRuntime() && await this.unitPid() === pid;
    if (unit) await this.exec('systemctl', ['--user', 'stop', DAEMON_UNIT]);
    else this.kill(pid, 'SIGTERM');
    const lock = new FileLock(daemonLockPath(this.runtimeDir));
    const deadline = Date.now() + this.timeout;
    while (lock.holder()?.pid === pid) {
      if (Date.now() >= deadline) return { action: 'stopping', pid };
      await sleep(100);
    }
    return { action: 'stopped', ...(unit ? { unit: DAEMON_UNIT } : {}) };
  }

  // Restarts the daemon and a running `backdrop web` on this checkout's code, so an update (`just install`) takes effect:
  // the daemon with what it had on (wallpaper, visualizer) and a preset switched live, the web server where it ran
  // (its systemd unit, or detached). ifStale: only those running another version than version (web.json without one
  // counts as another). Returns { daemon, web }, each 'not-running', 'current', or { from } (the version it ran).
  async restart({ ifStale = false, version = null } = {}) {
    const result = { daemon: 'not-running', web: 'not-running' };
    const state = await readState(this.runtimeDir);
    if (state) result.daemon = ifStale && state.version === version ? 'current' : await this.restartDaemon(state);
    const web = await readWebInfo(this.runtimeDir);
    if (web) result.web = ifStale && web.version === version ? 'current' : await this.restartWeb(web);
    return result;
  }

  async restartDaemon(state) {
    const { visualizer: section = {} } = this.config.get();
    const wallpaper = state.wallpaper !== false;
    const visualizer = chosenVisualizer(state);
    // The chosen preset, not one laid over it (preset_elsewhere)
    const preset = chosenPreset(state);
    // The monitors' own presets, when they differ from visualizer.monitor_presets (which a new daemon starts on)
    const assigned = state.visualizer?.monitorPresets ?? {};
    const monitorPresets = sameMapping(assigned, section.monitor_presets ?? {}) ? undefined : assigned;
    const monitorsOff = state.monitors_off ?? [];
    // The menu's changes not saved, by instance
    const live = Object.keys(state.visualizer?.live ?? {}).length ? state.visualizer.live : undefined;
    if (await this.unitActive(DAEMON_UNIT)) return this.restartUnit(state, { wallpaper, visualizer, preset, section, monitorPresets, monitorsOff, live });
    // Without parts the start gives the wallpaper and visualizer.enabled; others are named, and a start naming the
    // visualizer refuses a mistake in its section: found before the stop, which would leave no daemon at all. The preset in force goes to
    // the new daemon's command line, which starts on it: no request after the start that a slow switch could outlast.
    const same = wallpaper && visualizer === Boolean(section.enabled);
    if (!same && visualizer) visualizerSettings(section);
    await this.stop({});
    await this.start({
      ...(same ? {} : { wallpaper, visualizer }), ...(visualizer && preset !== (section.preset ?? null) ? { preset } : {}),
      ...(monitorPresets ? { monitorPresets } : {}), ...(monitorsOff.length ? { monitorsOff } : {}), ...(live ? { live } : {})
    });
    return { from: state.version ?? null };
  }

  // A daemon its systemd unit runs is restarted by systemd: stopped and started here, it would end the unit (a clean
  // exit, which Restart=on-failure leaves) and run on in this command's cgroup, out of `systemctl --user stop`'s reach,
  // with the unit's next start refused on daemon.lock. The unit starts it on the config, so the parts and preset in
  // force come back as requests once it runs.
  async restartUnit(state, { wallpaper, visualizer, preset, section, monitorPresets, monitorsOff = [], live }) {
    await this.exec('systemctl', ['--user', 'restart', DAEMON_UNIT]);
    let current = null;
    const deadline = Date.now() + this.timeout;
    while (Date.now() < deadline) {
      current = await readState(this.runtimeDir);
      if (current && current.pid !== state.pid) break;
      current = null;
      await sleep(100);
    }
    if (!current) throw new Error(`${DAEMON_UNIT} restarted, but no daemon came up; see ${displayPath(this.config.get().paths.logfile)}`);
    await this.follow(current, { wallpaper, visualizer, preset, section, monitorPresets, monitorsOff, live });
    return { from: state.version ?? null, unit: DAEMON_UNIT };
  }

  // Starts the daemon through its unit, which starts it on the config, then asks it for the parts, preset and monitors
  // the start was given
  async startUnit(options, parts) {
    await this.exec('systemctl', ['--user', 'start', DAEMON_UNIT]);
    const deadline = Date.now() + this.timeout;
    let current = null;
    while (!(current = await readState(this.runtimeDir)) && Date.now() < deadline) await sleep(200);
    if (!current) {
      const holder = new FileLock(daemonLockPath(this.runtimeDir)).holder();
      return { action: 'starting', pid: holder?.pid ?? null, unit: DAEMON_UNIT };
    }
    const section = this.config.get().visualizer ?? {};
    const wallpaper = parts ? parts.includes('wallpaper') : current.wallpaper !== false;
    const visualizer = parts ? parts.includes('visualizer') : Boolean(current.visualizer?.enabled);
    const preset = options.preset !== undefined ? options.preset : (chosenPreset(current) ?? section.preset ?? null);
    current = await this.follow(current, { wallpaper, visualizer, preset, section, monitorPresets: options.monitorPresets, monitorsOff: options.monitorsOff ?? [], live: options.live });
    return { action: 'started', state: current, unit: DAEMON_UNIT };
  }

  // Asks a daemon its unit started for the parts, preset, monitors off, monitor presets and unsaved changes wanted; returns its state
  async follow(current, { wallpaper, visualizer, preset, section, monitorPresets, monitorsOff = [], live = {} }) {
    const parts = {};
    if ((current.wallpaper !== false) !== wallpaper) parts.wallpaper = wallpaper;
    if (Boolean(current.visualizer?.enabled) !== visualizer) parts.visualizer = visualizer;
    if (Object.keys(parts).length) current = await this.setParts(current, parts);
    if (current && visualizer && preset !== (chosenPreset(current) ?? section.preset ?? null)) current = await this.send(current, { preset });
    for (const monitor of monitorsOff) {
      if (current && !(current.monitors_off ?? []).includes(monitor)) current = await this.send(current, { monitor_off: { monitor, off: true } });
    }
    // Each monitor's own preset as it was: set where it differs, cleared where the config gives one it did not have
    if (current && monitorPresets) {
      const now = current.visualizer?.monitorPresets ?? {};
      for (const monitor of new Set([...Object.keys(now), ...Object.keys(monitorPresets)])) {
        const wanted = monitorPresets[monitor] ?? null;
        if ((now[monitor] ?? null) !== wanted) current = await this.send(current, { monitor_preset: { monitor, preset: wanted } });
      }
    }
    // Last, since they are changes to those presets
    for (const [instance, changes] of Object.entries(live)) {
      if (current) current = await this.send(current, { visualizer_set: { instance, changes } });
    }
    return current;
  }

  unitActive(unit) {
    return this.exec('systemctl', ['--user', 'is-active', '--quiet', unit]).then(() => true, () => false);
  }

  unitEnabled() {
    return this.exec('systemctl', ['--user', 'is-enabled', '--quiet', DAEMON_UNIT]).then(() => true, () => false);
  }

  // The pid the daemon's unit runs, 0 for none
  async unitPid() {
    const out = await this.exec('systemctl', ['--user', 'show', '--property=MainPID', '--value', DAEMON_UNIT]).catch(() => '0');
    return Number(String(out).trim()) || 0;
  }

  // Whether this is the runtime dir the unit's daemon uses: systemd gives units XDG_RUNTIME_DIR=/run/user/UID. A
  // command run with another (a test's, a scratch one) never starts or stops the unit's daemon.
  unitRuntime() {
    const uid = process.getuid?.();
    return uid !== undefined && this.runtimeDir === path.join('/run/user', String(uid), 'backdrop');
  }

  async restartWeb(web) {
    const unit = 'backdrop-web.service';
    // Pages already open go on with the new server
    await leaveHandoff(this.runtimeDir, web);
    if (await this.unitActive(unit)) {
      await this.exec('systemctl', ['--user', 'restart', unit]);
      return { from: web.version ?? null };
    }
    this.kill(web.pid, 'SIGTERM');
    const deadline = Date.now() + this.timeout;
    while (Date.now() < deadline && await readWebInfo(this.runtimeDir)) await sleep(100);
    const child = this.spawnProcess(process.execPath, [ENTRY_POINT, 'web'], { detached: true, stdio: 'ignore' });
    child.on?.('error', () => {});
    child.unref();
    return { from: web.version ?? null };
  }

  async waitForExit(pid) {
    const deadline = Date.now() + this.timeout;
    while (Date.now() < deadline && await readState(this.runtimeDir)) {
      await sleep(100);
    }
    if (await readState(this.runtimeDir)) {
      throw new Error(`Daemon (pid ${pid}) did not stop`);
    }
  }

  // Asks the running daemon to switch parts on or off ({ wallpaper, visualizer }); returns its state afterwards, or
  // null when it stopped because nothing was left on
  async setParts(state, change) {
    if (change.visualizer) visualizerSettings(this.config.get().visualizer);
    const current = await this.send(state, change);
    if (current && change.visualizer && current.visualizer.error) throw new Error(`Visualizer off: ${current.visualizer.error}`);
    return current;
  }

  // Backdrop off on one monitor (stop -m) or on there again (start -m), for a monitor the daemon shows
  async setMonitorOff(state, monitor, off) {
    const known = (state.monitors ?? []).map(item => item.name);
    if (!known.includes(monitor)) throw new Error(`No monitor ${monitor}; the daemon shows ${known.join(', ') || 'none'}`);
    return this.send(state, { monitor_off: { monitor, off } });
  }

  // `backdrop retry [MONITOR]`: a wallpaper given up after failing again and again, tried now. Returns the new state.
  // hung: the items dropped for hanging mpv are forgotten and play again, with or without a daemon (then only a
  // MONITOR given is retried as well); returns { state, hung: the ids that come back }
  async retry(monitor = null, { hung = false } = {}) {
    const state = await readState(this.runtimeDir);
    if (!hung) {
      if (!state) throw new Error('The daemon is not running (backdrop start)');
      return this.send(state, { retry: monitor ?? true });
    }
    // A monitor needs the daemon: checked before any hang is forgotten
    if (!state && monitor) throw new Error('The daemon is not running (backdrop start)');
    const back = this.database.hungMedia(HANGS_TO_DROP).map(row => row.media_id);
    this.database.clearHangs();
    if (!state) return { state: null, hung: back };
    // From a daemon before 3.118.0 too: it ignores hung_clear, and its dropped items come back at its restart
    const next = await this.send(state, { hung_clear: true, ...(monitor ? { retry: monitor } : {}) });
    return { state: next, hung: [...new Set([...back, ...(state.dropped ?? [])])].sort((a, b) => a - b) };
  }

  // `backdrop span [on | off | toggle | reset]`: one wallpaper over every monitor, playing only items about as wide as
  // the monitors together. Without a value it only reports. Returns { chosen, spanning: { x, y, width, height, monitors }
  // or null, wide: how many items could span them in the mode shown, monitors: their names }.
  async span(value) {
    const actions = { on: () => true, off: () => false, toggle: chosen => !chosen, reset: () => null };
    if (value !== undefined && !Object.hasOwn(actions, value)) throw new Error(`span takes ${Object.keys(actions).join(', ')}, not ${value}`);
    const display = this.config.get().display;
    if (value !== undefined) {
      const next = actions[value](spanSetting(this.database, display));
      if (next === null) this.database.deleteSetting('span');
      else setSpan(this.database, next);
    }
    let state = await readState(this.runtimeDir);
    if (state && value !== undefined) state = await this.send(state, { span: true }) ?? state;
    const monitors = state?.monitors?.length ? state.monitors : await listMonitors(this.exec).catch(() => []);
    const area = monitors.length ? spanArea(monitors) : null;
    const mode = area ? displayMode(this.database, area, { allowUpscale: display.allow_upscale }) : getMode(this.database);
    const wide = area ? playlistMatch(this.database, mode, area).media.length : 0;
    return { chosen: spanSetting(this.database, display), spanning: state?.span ?? null, wide, mode, monitors: monitors.map(monitor => monitor.name).filter(name => name !== SPAN), running: Boolean(state) };
  }

  send(state, change) {
    return this.sendRequest(this.runtimeDir, state, change, { kill: this.kill, timeout: this.timeout, logfile: this.config.get().paths.logfile });
  }

  // Stacks marked overlay windows again (`backdrop restack`); returns [{ name, overlays }] per monitor
  async restack() {
    const state = await readState(this.runtimeDir);
    if (!state) throw new Error('The daemon is not running (backdrop start)');
    const current = await this.send(state, { restack: true });
    return (current?.monitors ?? []).map(monitor => ({ name: monitor.name, overlays: monitor.overlays ?? [] }));
  }

  // The daemon, its monitors and what each plays (status --json; format in docs/specs/json.md). cpu_percent, decoder
  // and gpu_memory_bytes are the daemon's recent samples, null until it has them.
  async status() {
    const state = await readState(this.runtimeDir);
    const mode = getMode(this.database);
    const { allow_upscale: allowUpscale } = this.config.get().display;
    const monitors = [];
    for (const monitor of state?.monitors ?? []) {
      const { media, rating } = await this.control.current(monitor.name).catch(() => ({}));
      const playlist = playlistMatch(this.database, displayMode(this.database, monitor, { allowUpscale }), monitor, { allowUpscale, exclude: state.dropped });
      monitors.push({
        name: monitor.name, width: monitor.width, height: monitor.height,
        // backdrop stop -m: nothing of backdrop's there; preset: the visualizer preset it was given alone
        off: Boolean(monitor.off), given_up: monitor.given_up ?? null, preset: monitor.preset ?? null,
        eligible: playlist.media.length,
        // The playlist filter matched nothing this monitor can show, so it plays every eligible item
        playlist_fallback: playlist.fallback,
        cpu_percent: Number.isFinite(monitor.cpu) ? Math.round(monitor.cpu * 10) / 10 : null,
        decoder: formatDecoder(monitor.hwdec) || null,
        gpu_memory_bytes: Number.isFinite(monitor.gpuMemory) ? monitor.gpuMemory : null,
        visualizer: monitor.visualizer ?? null,
        visualizers: monitor.visualizers ?? (monitor.visualizer ? [monitor.visualizer] : []),
        overlays: monitor.overlays ?? [],
        playing: media ? mediaJson(this.database, media, rating, { config: this.config.get() }) : null
      });
    }
    const daemon = {
      running: Boolean(state), pid: state?.pid ?? null,
      wallpaper: state ? state.wallpaper !== false : null,
      visualizer: state ? Boolean(state.visualizer?.enabled && !state.visualizer.error) : null,
      // Whether a compositor ran at the visualizer's last placement; null when not checked
      compositor: state?.visualizer?.compositor ?? null,
      // { level, value, window, limit, resume_below }, or null with the load section off
      load: state?.load ?? null,
      // The power section: { on_battery, since, images, visualizer_off }, or null with it off
      power: state?.power ?? null,
      // { x, y, width, height, monitors } while one wallpaper spans the monitors (backdrop span), else null
      span: state?.span ?? null,
      // The active preset has visualizer.wallpaper: false, so mpv is stopped whatever wallpaper says
      wallpaper_hidden: Boolean(state?.visualizer?.hidesWallpaper),
      // The monitors whose own look hides it (a preset given to one monitor may)
      wallpaper_hidden_on: state?.visualizer?.hiddenWallpapers ?? []
    };
    // The screensaver's state while the daemon runs; the running `backdrop web` (its port, never its token)
    const screensaver = state?.screensaver ?? null;
    // Why mode is not the chosen one: load, battery or preset, or null
    const chosen = getChosenMode(this.database);
    const modeReason = mode === chosen ? null
      : !getModeHold(this.database) ? 'preset' : state?.power?.images ? 'battery' : 'load';
    // Smoothing's device: { enabled, gpu, device, fallback: { reason, at } | null, encoding }, while the daemon runs
    const smoothing = state?.smoothing ?? null;
    const info = await readWebInfo(this.runtimeDir);
    const web = info ? { pid: info.pid, port: info.port } : null;
    // The playlist filter (`backdrop playlist`): { name, query, tag, keywords, where, stars }, or null
    const playlist = getPlaylistFilter(this.database);
    // display.schedule's rule in force: { filter, time }, or null
    const schedule = getScheduled(this.database);
    // `backdrop offload status`: the workers here, the switches and the hosts asked (docs/specs/json.md)
    const offload = await this.offload.status().catch(() => null);
    return { mode, chosen_mode: chosen, mode_reason: modeReason, playlist, schedule, daemon, monitors, screensaver, smoothing, offload, web, config_warnings: this.config.warnings ?? [] };
  }

  // What options.monitor (or the monitor under the pointer) plays: { monitor, path, media, rating }
  current(options = {}) {
    return this.control.current(options.monitor);
  }

  // Plays the next item. --query, --tag, --keywords and --where jump to a matching item instead, the playlist itself staying as
  // it was; filters, order and durations given here stay in effect until next --clear or a daemon restart.
  // Returns { playing, options }, options being the ones in effect.
  async next(options = {}) {
    // Checked before they are stored, so a mistyped query is not kept
    matchFilters(this.database, options);
    options = await resolveNextFilters(this.runtimeDir, options, {
      persist: true, kill: this.kill, timeout: this.timeout, logfile: this.config.get().paths.logfile
    });
    const random = randomOrder(this.config.get().display, options.random);
    const matches = matchingMedia(this.database, options);
    const playing = await this.control.next(options.monitor, matches ? { random, matches } : { random });
    await this.announce(playing);
    return { playing, options };
  }

  async prev(options = {}) {
    const playing = await this.control.prev(options.monitor);
    await this.announce(playing);
    return { playing, options };
  }

  // The image and video durations in force: { image, video } in seconds, each with whether next or the menu set it
  // (until next --clear or a daemon restart) or it is display.*'s
  async durations() {
    const stored = await readNextFilters(this.runtimeDir);
    const { display } = this.config.get();
    return {
      image: { seconds: stored.image_duration ?? display.image_duration, set: stored.image_duration !== undefined },
      video: { seconds: stored.video_duration ?? display.video_duration, set: stored.video_duration !== undefined }
    };
  }

  // Sets the durations as --image-duration and --video-duration do ({ imageDuration, videoDuration }, times such as
  // 90, 5m), or with clear drops them along with next's stored filters; the daemon applies a change at once.
  // Returns durations().
  async setDurations(options) {
    await resolveNextFilters(this.runtimeDir, options, {
      persist: true, kill: this.kill, timeout: this.timeout, logfile: this.config.get().paths.logfile
    });
    return this.durations();
  }

  // The desktop notification for what a monitor plays after a command switched it (display.notify)
  async announce(playing) {
    await notifyCommand(this.config, this.database, playing, { logger: this.logger });
  }

  // The playing item's speed, dim and bounce, applied now and stored for its later plays
  // options.expect: the id of the item the change is for (the menu's), refused when another plays now
  speed(value, options = {}) {
    return this.control.speed(value, options.monitor, { expect: options.expect });
  }

  dim(value, options = {}) {
    return this.control.dim(value, options.monitor, { expect: options.expect });
  }

  bounce(value, options = {}) {
    return this.control.bounce(value, options.monitor, { expect: options.expect });
  }

  // Sets the mode (video, image or toggle). Every monitor showing its wallpaper reloads, and the result has what the
  // target monitor now plays; one showing none (off, hidden by its preset, the load) starts in the mode when it does.
  // Returns { mode, held, counts, running, playing }, playing being null when nothing reloaded.
  async mode(requested, options = {}) {
    const running = await this.control.state({ required: false });
    // Recorded for every monitor either way: with no pointer to ask (over ssh, from cron) it is, and none switches first
    const target = running?.monitors?.length
      ? await this.control.targetMonitor(options.monitor).catch(error => { if (options.monitor) throw error; return null; }) : null;
    const playing = target?.socket ? await this.control.switchTo(target.name, () => this.control.mode(requested, { monitor: target.name })) : null;
    const { mode, held, counts, streams } = playing?.result ?? await this.control.mode(requested, { monitor: options.monitor });
    if (streams) await this.send(running, { reload: streams });
    if (playing) await this.announce(playing);
    return { mode, held, counts, running: Boolean(running), playing };
  }

  // The playlist filter (`backdrop playlist`): with query, tag, keywords, where or stars sets it, with name sets a saved
  // one's (PlaylistService), with clear drops it, and with none only reports it. kind, given or the saved one's, switches the mode as well. A query no search used, or a filter that matches no displayable item at all, is refused
  // before anything changes. Returns { filter, changed, running, monitors: { name: { count, fallback } } }; monitors
  // are reloaded only on a change, and without one hold what each would play (count, fallback) now.
  async playlist(options = {}) {
    const { name, kind, stars } = options;
    const given = FILTER_FIELDS.some(key => options[key]?.length) || Boolean(stars || kind);
    if ((given || name) && options.clear) throw new Error('Give filters or --clear, not both');
    if (given && name) throw new Error('Give the name of a playlist or filters, not both');
    if (given || name) {
      const named = name ? this.playlists.require(name) : null;
      if (given) matchFilters(this.database, options);
      const own = named ? named.filter && { name, ...named.filter } : Object.fromEntries([...FILTER_FIELDS, 'stars'].filter(key => options[key]).map(key => [key, options[key]]));
      const filter = own && Object.keys(own).length ? own : null;
      const mode = named?.mode ?? kind ?? null;
      if (!countPlaylistMatches(this.database, filter, mode)) throw new Error(`No ${mode ?? 'item'} to show matches${filter ? ` ${describePlaylistFilter(filter)}` : ''}`);
      // Before the playlists are loaded, which then hold the new mode's items
      if (mode && mode !== getChosenMode(this.database)) setMode(this.database, mode);
      return { ...(await this.control.playlist(filter)), ...(mode ? { mode } : {}), changed: true };
    }
    if (options.clear) return { ...(await this.control.playlist(null)), changed: true };
    const state = await this.control.state({ required: false });
    const { allow_upscale: allowUpscale } = this.config.get().display;
    const monitors = {};
    for (const monitor of state?.monitors ?? []) {
      const { media, fallback } = playlistMatch(this.database, displayMode(this.database, monitor, { allowUpscale }), monitor, { allowUpscale, exclude: state.dropped });
      monitors[monitor.name] = { count: media.length, fallback };
    }
    return { filter: getPlaylistFilter(this.database), changed: false, running: Boolean(state), monitors };
  }
}
