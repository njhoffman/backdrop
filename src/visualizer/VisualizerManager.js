import path from 'path';
import { withX11 } from '../display/x11.js';
import { X11Watcher } from '../display/X11Watcher.js';
import { readGlavaVersion } from './GlavaVisualizer.js';
import { AudioWatcher } from './audio.js';
import { inTimeRange, minuteOfDay, timeRange, untilNextBoundary } from './autoRules.js';
import { PresetShots } from './PresetShots.js';
import { ChannelSources, channelSource } from './channels.js';
import { createVisualizer } from './index.js';
import { DEFAULT_VEIL, scaleVeil, turnHue, veilKind, veilStrength, wallpaperLyrics } from './palette.js';
import { presetAnalysis, presetInfo, presetName } from './presetInfo.js';
import fs from 'node:fs';
import { projectmPresetPath, REDEALS } from './ProjectmVisualizer.js';
import { SleevedWatcher } from './sleeved.js';
import { SleevePages, changedLook, droppedLook, lostStartOption, pictureOf, styleChange } from './SleevePages.js';
import { withoutText } from './lyricText.js';
import { deepMerge, defaultPipe, fileLook, layoutFor, liveTarget, lookInstances, lookOf, lookOfInstance, lookOn, presetsOf, resolveGeometry, visualizerSettings } from './settings.js';
import { notifyLoad, notifyMode } from '../utils/notify.js';
import { settlesWithin } from '../utils/wait.js';

// The most of an unfinished line kept from a visualizer's output, stdout, stderr or status, until its line break
export const MAX_PARTIAL_LINE = 64 * 1024;

// How long sleeve's shell goes on drawing without the GPU before it is believed: Chromium says so as each page starts,
// and has the GPU within a second
const SOFTWARE_DELAY_MS = 3000;
// sleeve shell's stderr lines when Chromium composites in software and when it has the GPU again (sleeve 0.55.0)
export const SOFTWARE_LINE = 'sleeve shell: drawing without the GPU';
export const GPU_AGAIN_LINE = 'sleeve shell: drawing with the GPU again';

const RESTART_WINDOW_MS = 60_000;
const MAX_RESTARTS = 5;
// How long one that keeps exiting waits after its last restart
const GIVE_UP_RETRY_MS = 10 * 60_000;
// Lines of an instance's output kept for the log when it exits; GLava reports little else
const OUTPUT_LINES = 20;
// Polls for an instance's window and the wallpaper's after a start
// How many projectM ratings can be taken back
const PROJECTM_UNDOS = 50;
// The checks in a row (every 30 s, with mpv's) a milkglass leaves unanswered before it is killed, and started again
const FROZEN_CHECKS = 2;
const WINDOW_ATTEMPTS = 50;
const WINDOW_DELAY_MS = 100;
const SLEEVE_WINDOW_FACTOR = 3;
// sleeve exits with this for a bad option, a shell not installed or a blocked sandbox: no use retrying
const SLEEVE_NO_RETRY = 2;
// GLava lowers itself once its window maps, which can come after the window is found, so placement is
// checked again after this long; only while the X watcher (X11Watcher.js) is not connected, as its events tell
const SETTLE_MS = 500;
// Window changes the watcher reports are gathered this long before placing again
const WATCH_DEBOUNCE_MS = 100;
// Placements the watcher asked for: more than this many within the window means something keeps moving the
// windows back (a window manager with its own idea of the order), and the watcher is not followed for a while
const WATCH_LIMIT = 20;
const WATCH_LIMIT_WINDOW_MS = 10000;
const WATCH_PAUSE_MS = 30000;
// GLava before the fork's 1.12.1 takes one line from stdin per read and drops the rest of what arrived together, so
// piped colors are written one line at a time this far apart (several frames); a newer one takes them all at once
const PIPE_GAP_MS = 100;
// A fade's step for a glava that takes every line at once: each step sends all the values together, 25 a second
const FADE_STEP_MS = 40;
// Whether an X request failed for a window that is no longer there
const windowGone = error => /bad window/i.test(error?.message ?? '');
// Whether two { monitor: preset } mappings name the same presets
function sameMapping(a = {}, b = {}) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]);
}

// The keys whose values differ between two mappings, one of them missing it included
function differingKeys(a = {}, b = {}) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => a[key] !== b[key]);
}

// What glava's --print-window prints
const WINDOW_ID = /^0x[0-9a-f]+$/i;
// The engines that record the visualizer's audio source
// How long a route to another sleeved waits for its hello before starting the pages under the local gates
const HELLO_WAIT_MS = 2000;
// How long the look for a song on another device (preset_elsewhere) outlasts the song: the next one starts within it
const ELSEWHERE_GRACE_MS = 10_000;
const SOURCE_ENGINES = ['glava', 'projectm', 'lavfi'];

// How often palette.source: cycle sends the turned colors: a 90-second turn moves 1 degree a step, too little to
// see, and GLava's two lines (PIPE_GAP_MS apart) are written well within it
const CYCLE_STEP_MS = 250;

// How long palette.tint's colors take to fade in or out at the edge of their hours, and a new song's pulse to fade
// back (palette.song_pulse)
const TINT_FADE_SECONDS = 30;
const PULSE_SECONDS = 1.5;
// A tint's timer fires this long after the minute it waits for, so that minute has begun
const TINT_MARGIN_MS = 500;

// A piped color t of the way to another's color, keeping its own alpha (#rrggbbaa)
const towards = (value, color, t) => mixHex(value, `${color.slice(0, 7)}${value.slice(7)}`, t);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// How long after a preset switch a window that appears still fades in (a GLava or sleeve page takes a moment to open
// its window)
const FADE_IN_WINDOW_MS = 5000;

// A --status-fd error event as one line: where (file:line, either when GLava knows it) and the message
export function statusError({ file, line, message }) {
  const where = [file, Number.isInteger(line) ? line : null].filter(value => value !== null && value !== undefined && value !== '').join(':');
  return where ? `${where}: ${message}` : String(message ?? '');
}

// A piped color, #rrggbbaa (pipedColors and the palette give every value this way)
const HEX = /^#[0-9a-f]{8}$/i;

// The color t of the way from a to b (#rrggbbaa), alpha included
export function mixHex(a, b, t) {
  const parts = value => [1, 3, 5, 7].map(at => parseInt(value.slice(at, at + 2), 16));
  const [from, to] = [parts(a), parts(b)];
  return `#${from.map((value, index) => Math.round(value + (to[index] - value) * t).toString(16).padStart(2, '0')).join('')}`;
}

// Whether an instance pulses on a new song: palette.song_pulse, and colors that do not cycle
function pulses(instance) {
  return instance.palette?.songPulse > 0 && instance.palette.source !== 'cycle' && instance.engine !== 'sleeve' && instance.engine !== 'lavfi' && instance.engine !== 'projectm';
}

export function formatGeometry({ x, y, width, height }) {
  return `${width}x${height}+${x}+${y}`;
}

// Whether a window's center lies on the monitor, so a window spanning two monitors belongs to one
export function onMonitor(geometry, monitor) {
  const cx = geometry.x + geometry.width / 2;
  const cy = geometry.y + geometry.height / 2;
  return cx >= monitor.x && cx < monitor.x + monitor.width && cy >= monitor.y && cy < monitor.y + monitor.height;
}

const entryKey = (monitorName, instanceName) => `${monitorName}\t${instanceName}`;

// The settings an instance's adapter works from: for one of a monitor's own preset, that look's silence settings over
// the section's (a GLava or milkglass idling itself follows them)
export function settingsFor(settings, instance) {
  if (!instance?.monitor) return settings;
  const look = lookOfInstance(settings, instance);
  return { ...settings, onlyWhilePlaying: look.onlyWhilePlaying, silenceGrace: look.silenceGrace };
}

// What GLava reads when it starts, so a change to it needs a restart. Left out: each instance's opacity (a
// window property), how colors are picked from the wallpaper (palette.pick and min_contrast, sent over the
// pipe), wallpaper, wallpaper_dim, fade_ms and screenshots, which running instances take as they are, and the preset names. The
// instances named in soft (a glava with reloadRequests) also change module, defines and layout over the pipe
// (takeLive, and sync for the size).
// The instances in bound (glava 1.35, GlavaVisualizer.bindsColors) bind their colors and background whatever the
// settings, so neither what is piped nor whether there is a background is fixed at their start.
// told: the projectM instances' adapters that run milkglass, by name, which takes the settings in liveKeys, and from 0.3
// (looks) its colors and place too, on stdin.
function startSettings(settings, soft = new Set(), bound = new Set(), told = new Map()) {
  // only_while_playing and an instance's visible start and stop instances (sync), restarting none; silence_grace is the
  // audio watcher's, started again for it (watchAudio), and a GLava pausing itself takes it live (takeLive)
  const { preset, presets, instances, wallpaperDim, wallpaper, wallpaperPreset, fadeMs, onlyWhilePlaying, silenceGrace, screenshots, glava, monitorPresets, monitorLooks, ...shared } = settings;
  return JSON.stringify({
    ...shared,
    // The frame rates go live, or decide a restart themselves (runsWith)
    ...(glava ? { glava: withoutKeys(glava, ['framerate', 'loadFramerate']) } : {}),
    // sleeve takes its look over `sleeve ctl display` (changedLook)
    // Piped colors go over stdin: only how many there are is fixed at the start
    // A background's value goes over the pipe too; only whether there is one is fixed (--pipe=background)
    // The configured colors as a palette are a define (GLava 1.24, palettePlan), the piped ones go over stdin
    instances: instances.map(({ opacity, visible, palette, sleeve, pipe, pipeDefine, defines, background, paletteColors, ...rest }) => ({
      // sleeve's window is moved for it (move)
      // A GLava taking pipe commands also takes its requests and channel there (GlavaVisualizer.requestLines)
      ...(sleeve ? withoutKeys(rest, ['layout']) : soft.has(rest.name) ? withoutKeys(rest, ['module', 'scaled', 'layout', 'requests', 'channel', 'autogain', 'sound'])
        : told.get(rest.name)?.looks ? withoutKeys(rest, ['layout']) : rest),
      // A palette mode, or a tint or pulse beside cycle, decides whether GLava draws the colors (palettePlan) and so
      // what is bound; the palette's colors and period are defines
      // sleeve's pipe is always there, and what was sent on it matters only behind a see-through page (staleColors)
      palette: sleeve || told.get(rest.name)?.looks ? null : { source: palette.source, mode: palette.mode ?? null, shifts: Boolean(palette.tint?.length || palette.songPulse > 0) },
      ...(sleeve || bound.has(rest.name) || told.get(rest.name)?.looks ? {} : {
        pipe: pipe && Object.keys(pipe),
        ...(background && background !== 'transparent' ? { background: true } : {})
      }),
      ...(soft.has(rest.name) ? {} : { defines: Object.fromEntries(Object.entries(defines).filter(([name]) => name !== pipeDefine)) }),
      // vu's style decides what it binds (GlavaVisualizer.pipedBindings), so a new one starts it again
      ...(rest.module === 'vu' ? { vuStyle: defines.STYLE ?? null } : {}),
      ...(told.has(rest.name) ? { projectm: withoutKeys(rest.projectm, told.get(rest.name).liveKeys) } : {}),
      ...(sleeve ? { sleeve: { command: sleeve.command, noSandbox: sleeve.noSandbox, mapBelow: sleeve.mapBelow } } : {})
    }))
  });
}

// Whether a sleeve page would pick its text for colors no longer sent: told some behind its window, which it cannot be
// made to forget, it goes on taking them for what a see-through page lies on. One with its own background ignores them.
function staleColors(entry, instance) {
  if (!entry.told || !instance?.sleeve || instance.pipe) return false;
  return !/^(cover|artist|#[0-9a-f]{6}(ff)?)$/i.test(instance.sleeve.background ?? '');
}

function withoutKeys(object, keys) {
  return Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
}

// Whether a sleeve page draws a veil (a shade, color or cover over its window)
const drawsVeil = instance => Boolean(instance.sleeve?.background) && instance.sleeve.background !== 'transparent';

// A monitor's instances bottom to top: the section's order, but a page with a veil under the visualizers, wherever the
// list has it (one added live goes last). projectM fills its window, so a page with lyrics stays above it, to be read;
// a veil alone goes under that too.
export function layerOrder(instances) {
  const level = instance => {
    if (!drawsVeil(instance)) return instance.engine === 'projectm' ? 1 : 3;
    return instance.sleeve.lyricsArea === 'none' ? 0 : 2;
  };
  if (!instances.some(drawsVeil)) return [...instances];
  return instances.map((instance, index) => ({ instance, index, level: level(instance) }))
    .sort((a, b) => a.level - b.level || a.index - b.index).map(item => item.instance);
}

// The visualizer section's instances on each monitor they name, above that monitor's wallpaper. GLava stacks
// itself at the bottom when its window maps, below the wallpaper, so a monitor's instances are placed once
// their windows exist: each given its opacity and stacked above the wallpaper in the section's order, the
// first lowest, below every other window (place()). The daemon calls configure() and sync() once the
// wallpapers run, sync() after monitor changes, restack() after it starts a wallpaper, reload() on SIGHUP and
// config changes, setEnabled() for `backdrop start/stop --visualizer`, setPreset() for `backdrop visualizer
// preset`, and stop() on shutdown. monitors is the daemon's map of monitor name to monitor, kept whether or not
// wallpapers run; screens maps names to running wallpapers ({ client }, mpv's IPC client). With
// visualizer.only_while_playing an AudioWatcher stops the instances while the audio source is silent; with
// visualizer.wallpaper_dim it tells the daemon (onMusicDim) how far to dim the wallpaper while it plays. An
// instance that keeps exiting is given up on until the next reload; a bad visualizer section leaves the
// visualizer off and the wallpaper running.
export class VisualizerManager {
  constructor({
    config, logger, monitors, screens = new Map(), spawn, kill, exec, x11 = withX11,
    audioWatcher = options => new AudioWatcher(options),
    restartDelay = 1000, giveUpRetry = GIVE_UP_RETRY_MS, stopGrace = 2000, softwareDelay = SOFTWARE_DELAY_MS, windowAttempts = WINDOW_ATTEMPTS, windowDelay = WINDOW_DELAY_MS,
    settleDelay = SETTLE_MS, now = Date.now, create = createVisualizer,
    colorsFor = () => null, veilFor = () => null, lyricColorsFor = () => null, pipeGap = PIPE_GAP_MS, onMusicDim = () => {}, evenOut = () => 0, coverBrightness = () => null, onCoverLevels = () => {}, onOverlays = () => {},
    sleevedWatcher = options => new SleevedWatcher(options), onWallpaper = () => {}, onState = () => {}, onWallpaperPreset = () => {}, onCoverColors = () => {}, onSongs = () => {}, onPreset = () => {}, onSoftware = () => {}, beforeShot = () => {}, afterShot = () => {}, cycleStep = CYCLE_STEP_MS, pulseSeconds = PULSE_SECONDS,
    channelSources = options => new ChannelSources(options), presetShots = options => new PresetShots(options),
    windowWatcher = options => new X11Watcher(options), watchDebounce = WATCH_DEBOUNCE_MS, fadeStep = FADE_STEP_MS,
    glavaVersion = readGlavaVersion,
    // The daemon's queue, which sleeved's hello goes through (helloFrom); how long a route change waits for that hello
    enqueue = fn => fn(), helloWait = HELLO_WAIT_MS, elsewhereGrace = ELSEWHERE_GRACE_MS
  }) {
    this.enqueue = enqueue;
    this.helloWait = helloWait;
    this.elsewhereGrace = elsewhereGrace;
    this.helloWaiters = [];
    Object.assign(this, {
      config, logger, monitors, screens, spawn, kill, exec, x11, audioWatcher,
      restartDelay, giveUpRetry, stopGrace, softwareDelay, windowAttempts, windowDelay, settleDelay, now, create, colorsFor, veilFor, lyricColorsFor, pipeGap, onMusicDim, evenOut, coverBrightness, onCoverLevels, onOverlays, sleevedWatcher, onWallpaper, onWallpaperPreset, onCoverColors,
      onSongs, onPreset, onSoftware, beforeShot, afterShot, cycleStep, pulseSeconds, onState
    });
    // The one-speaker remap sources for instances with channel: left or right, and whether any were made
    this.channelSources = channelSources({ exec, logger });
    // sleeve's pages: their look, veil and showing (SleevePages.js)
    this.sleeve = new SleevePages(this);
    // Screenshots of the preset in force, for the menu and the web page (visualizer.screenshots)
    this.shots = presetShots({ manager: this, exec, logger, now });
    this.channelsMade = false;
    // The ratings given to projectM presets, for undo
    this.projectmRated = [];
    // What each milkglass last showed, by entry key as { file, locked, presetPath, start }, for the one started next in its place
    this.projectmKept = new Map();
    // Sends the turned colors of palette.source: cycle while an instance with it runs, turning from when the first
    // of them started, so a look that cycles starts at its configured colors
    this.cycleTimer = null;
    this.cycleStart = null;
    // Windows marked _BACKDROP_OVERLAY by other programs, by monitor, as found at its last placement
    this.overlays = new Map();
    // The X watcher (X11Watcher.js), started by the first configure(): window changes it reports place every monitor
    // again. stacked holds the top-level windows of the last placements (wallpapers, instances, overlays) it watches.
    this.windows = windowWatcher({ logger, watched: id => this.stacked.has(id), onChange: kind => this.windowsChanged(kind) });
    this.windowsStarted = false;
    this.stacked = new Set();
    this.watchDebounce = watchDebounce;
    this.watchTimer = null;
    this.watchPlacements = [];
    this.watchPausedUntil = 0;
    this.fadeStep = fadeStep;
    // The installed glava's version, read on each configure for the fork's features (GLAVA_FEATURES), null if unknown
    this.readGlavaVersion = glavaVersion;
    this.glavaVersion = null;
    // The music dim last reported to onMusicDim
    this.reportedDim = JSON.stringify([0, {}]);
    this.entries = new Map();
    this.adapters = new Map();
    this.settings = null;
    this.error = null;
    // Counts configure() calls, so `backdrop visualizer reload` can tell when its reload has happened
    this.generation = 0;
    // What the programs last said their versions are (SleeveVisualizer.prepare)
    this.versions = new Map();
    // From `backdrop start/stop --visualizer` and `backdrop visualizer preset`, over the config until the
    // daemon exits; undefined preset means visualizer.preset
    this.override = null;
    // Everything is off for the system load (daemon/LoadShedding.js); apart from whether it is enabled
    this.suspended = false;
    // The system is busy but not enough to stop (setLightened), or a sleeve instance draws without the GPU
    // (noteSoftware): sleeve's moving covers give way to a color while either holds (lightened)
    this.loadLightened = false;
    this.shownLightened = false;
    // Whether the user was told a sleeve instance draws without the GPU, once per daemon run
    this.softwareNotified = false;
    // Instance and error pairs already reported by giveUp, until the next reload
    this.failureNotified = new Set();
    this.presetOverride = undefined;
    // Monitors given their own preset ({ monitor: name }; undefined: visualizer.monitor_presets), until the daemon exits,
    // and whether the screensaver holds them off (it shows its look on every monitor)
    this.monitorPresets = undefined;
    this.monitorPresetsHeld = false;
    // The automatic preset's picks for monitors whose pick differs from the primary's (AutoPreset), under the ones given
    // by hand; the screensaver does not hold them off, since its look is the automatic preset's then
    this.autoMonitorPresets = {};
    // Monitors backdrop is off on (`backdrop stop -m`): nothing runs there
    this.monitorsOff = new Set();
    // The relay's sink monitor while this machine is an audio client, over source: auto (setRelaySource)
    this.relaySource = null;
    // The server's sleeved while the audio relay follows its lyrics ({ url, socket, page }), or null (setSleevedRoute)
    this.sleevedRoute = null;
    // The version the watched sleeved said in its hello (the server's with the relay); null until it has
    this.sleevedVersion = null;
    // Changes from the visualizer menu by instance name, over the preset until the daemon exits or a reset
    this.live = {};
    // The picked styles of the lyric text as changes for every page (styles.js), or null; daemon/Styles.js keeps them
    this.styles = null;
    this.prepared = false;
    this.audio = { watcher: null, playing: null };
    // Whether sleeved says a song plays, from its playback messages: in silence (only_while_playing) sleeve stays
    // shown while one does, since a song on another device plays nothing here for GLava but has lyrics
    this.songPlaying = false;
    // The look for a song on another device (visualizer.preset_elsewhere) is laid over the chosen one (elsewhere), or
    // is about to be (elsewhereNext); skipped by a preset picked meanwhile, until that song is over
    this.elsewhere = false;
    this.elsewhereNext = false;
    this.elsewhereSkipped = false;
    this.elsewhereTimer = null;
    // One placement at a time per monitor, so instances starting together stack in order
    this.placing = new Map();
    this.stopping = false;
    // Whether a compositor runs, from the last placement; null until checked. Without one the transparency
    // around the visualizer shows black.
    this.compositor = null;
    // Preset fades: each switch's number (a later one stops an earlier one's steps), and until when a window that
    // appears fades in rather than showing at once
    this.fadeRun = 0;
    this.fadeInUntil = 0;
    this.fadeReloading = false;
  }

  async configure() {
    this.generation++;
    if (!this.windowsStarted && !this.stopping) {
      this.windowsStarted = true;
      this.windows.start().catch(error => this.logger.warn('Cannot watch X for window changes', { error: error.message }));
    }
    this.look = fileLook(this.config.get().visualizer, this.settingsOptions());
    try {
      const settings = this.relayed(visualizerSettings(this.config.get().visualizer, this.settingsOptions()));
      const prepared = this.override ?? settings.enabled;
      const adapters = await this.makeAdapters(settings, settings.instances, prepared);
      Object.assign(this, { settings, adapters, prepared, error: null });
    } catch (error) {
      Object.assign(this, { settings: null, adapters: new Map(), prepared: false, error: error.message });
      this.logger.error('Visualizer disabled', { error: error.message });
    }
    await this.watchAudio();
    this.noteWallpaper();
    this.shots.update();
  }

  // An adapter for each of the instances, by name, prepared to start them
  async makeAdapters(settings, instances, prepared = true) {
    // Read again each time, so a glava installed since is used as it is
    if (instances.some(instance => instance.engine === 'glava')) this.glavaVersion = await this.readGlavaVersion(this.exec);
    const adapters = new Map(instances.map(instance => [instance.name, this.create(settingsFor(settings, instance), instance, {
      runtimeDir: this.config.get().paths.runtime, exec: this.exec, versions: this.versions,
      route: () => this.sleevedRoute, sleevedVersion: () => this.sleevedVersion, glavaVersion: () => this.glavaVersion
    })]));
    if (prepared) for (const adapter of adapters.values()) await adapter.prepare();
    return adapters;
  }

  // Whether the look in use leaves no use for the wallpaper (visualizer.wallpaper: false). An instance that cannot run
  // brings it back, or a missing sleeve would leave a bare desktop.
  // A monitor's own preset (monitorPresets) decides it there: hidesWallpaperOn
  get hidesWallpaper() {
    return this.hidesWallpaperOn(null);
  }

  // The same for one monitor: the look it shows hides the wallpaper, and none of its instances failed; with null,
  // the look for every monitor and any failure
  hidesWallpaperOn(monitor) {
    if (!this.active || lookOn(this.settings, monitor).wallpaper !== false) return false;
    return ![...this.entries.values()].some(entry => entry.failed && (monitor === null || entry.monitor.name === monitor));
  }

  // The monitors whose look hides the wallpaper now, for the daemon
  get hiddenWallpapers() {
    return [...this.monitors.keys()].filter(name => this.hidesWallpaperOn(name)).sort();
  }

  // The wallpaper preset the look in force names (visualizer.wallpaper: <name>), while the visualizer is on; null else
  get wallpaperPreset() {
    return this.active ? this.settings?.wallpaperPreset ?? null : null;
  }

  // The wallpaper presets the monitors' own presets name, by monitor, beside the one for every monitor (wallpaperPreset).
  // Unlike that one, these hold with the visualizer off: a monitor given its own preset keeps its wallpaper (stills on
  // DP-0) whatever the visualizer does.
  get monitorWallpaperPresets() {
    return Object.fromEntries(Object.entries(this.settings?.monitorLooks ?? {}).map(([monitor, look]) => [monitor, look.wallpaperPreset ?? null]));
  }

  // The looks in force: the one for every monitor and each monitor's own
  get looks() {
    return [lookOf(this.settings), ...Object.values(this.settings?.monitorLooks ?? {})];
  }

  // Whether a wanted instance takes its colors from the song's cover (palette.source: cover) while the visualizer is on
  get wantsCoverColors() {
    if (!this.active) return false;
    const monitors = [...this.monitors.values()];
    return (this.settings?.instances ?? []).some(instance => instance.palette?.source === 'cover' && monitors.some(monitor => this.wanted(instance, monitor)));
  }

  // Whether a wanted page draws the cover or the artist's picture, to be evened out (display.even_out)
  get wantsCoverLevels() {
    if (!this.active || !(this.evenOut() > 0)) return false;
    const monitors = [...this.monitors.values()];
    return (this.settings?.instances ?? []).some(instance => pictureOf(instance.sleeve) && monitors.some(monitor => this.wanted(instance, monitor)));
  }

  // Whether a wanted GLava instance pulses on a new song (palette.song_pulse) while the visualizer is on, for the daemon
  // to follow songs
  get wantsSongs() {
    if (!this.active) return false;
    const monitors = [...this.monitors.values()];
    return (this.settings?.instances ?? []).some(instance => (pulses(instance) || this.changesOnSong(instance)) && monitors.some(monitor => this.wanted(instance, monitor)));
  }

  // Whether an instance shows another projectM preset with each new song (projectm.next_on_song), which milkglass can
  changesOnSong(instance) {
    return Boolean(instance.projectm?.nextOnSong && this.adapters.get(instance.name)?.takesCommands);
  }

  // A new song plays: another preset on those
  nextOnSong() {
    for (const instance of this.settings?.instances ?? []) {
      if (this.changesOnSong(instance)) this.projectm({ instance: instance.name, command: 'next' });
    }
  }

  // The menu's and the command line's requests for an instance's projectM presets, on every monitor it runs on; whether
  // any took it. command: next, previous, lock, unlock, rate (with rating: 0, skipped, to 3, or null for none, and the
  // preset's file, since each monitor shows another), undo, which takes back the last rating, or preset (with a file to
  // show, on monitor alone when named)
  projectm({ instance, command, rating = null, file, monitor } = {}) {
    const told = [...this.entries.values()].filter(entry => entry.instance.name === instance && entry.adapter.takesCommands && this.current(entry));
    if (!told.length) return false;
    const { adapter } = told[0];
    const send = line => { for (const entry of told) this.sendCommands(entry, [line]); };
    const named = typeof file === 'string' && file !== '' && !/[\r\n]/.test(file);
    if (command === 'preset') {
      const here = told.filter(entry => !monitor || entry.monitor.name === monitor);
      if (!named || !here.length) return false;
      for (const entry of here) this.sendCommands(entry, [`preset ${file}`]);
      return true;
    }
    if (command === 'rate') {
      if (!adapter.rates || !(rating === null || [0, 1, 2, 3].includes(rating)) || !named) return false;
      const showing = told.filter(entry => entry.projectm?.file === file);
      this.projectmRated.push({ instance, file, rating, before: showing[0]?.projectm.rating ?? null, shownBy: showing.map(entry => entry.key) });
      this.projectmRated.splice(0, Math.max(0, this.projectmRated.length - PROJECTM_UNDOS));
      send(adapter.rateLine(rating, file));
      return true;
    }
    if (command === 'undo') {
      const last = this.projectmRated.findLast(item => item.instance === instance);
      if (!last || !adapter.rates) return false;
      this.projectmRated.splice(this.projectmRated.indexOf(last), 1);
      send(adapter.rateLine(last.before, last.file));
      // A skipped one comes back where it was showing
      if (last.rating === 0) for (const entry of told) if (last.shownBy.includes(entry.key)) this.sendCommands(entry, [`preset ${last.file}`]);
      return true;
    }
    const line = adapter.commandLine(command);
    if (!line) return false;
    send(line);
    return true;
  }

  // Tells the daemon when hidesWallpaper, wallpaperPreset, wantsCoverColors, wantsCoverLevels or wantsSongs changed
  noteWallpaper() {
    const cover = this.wantsCoverColors;
    if (cover !== (this.reportedCover ?? false)) {
      this.reportedCover = cover;
      this.onCoverColors(cover);
    }
    const levels = this.wantsCoverLevels;
    if (levels !== (this.reportedLevels ?? false)) {
      this.reportedLevels = levels;
      this.onCoverLevels(levels);
    }
    const songs = this.wantsSongs;
    if (songs !== (this.reportedSongs ?? false)) {
      this.reportedSongs = songs;
      this.onSongs(songs);
    }
    this.scheduleTint();
    const preset = this.wallpaperPreset;
    const monitors = this.monitorWallpaperPresets;
    const presets = JSON.stringify([preset, monitors]);
    if (presets !== this.reportedPreset) {
      this.reportedPreset = presets;
      this.onWallpaperPreset(preset, monitors);
    }
    const hides = JSON.stringify(this.hiddenWallpapers);
    if (hides === this.reportedHides) return;
    const first = this.reportedHides === undefined;
    this.reportedHides = hides;
    if (!first) this.onWallpaper(this.hiddenWallpapers);
  }

  // Whether instances should run: switched on, or enabled in the config
  get enabled() {
    return this.override ?? Boolean(this.settings?.enabled);
  }

  // Whether the visualizer is on: enabled, with a section that checked out (silence does not count as off)
  get active() {
    return this.enabled && this.prepared;
  }

  // Stopped because the audio source has been silent past visualizer.silence_grace (the look for every monitor's)
  get silenced() {
    return this.silencedBy(lookOf(this.settings));
  }

  // The same for an instance, by the look it belongs to (a monitor's own preset's, or the one for every monitor)
  silencedFor(instance) {
    return this.silencedBy(lookOfInstance(this.settings, instance));
  }

  silencedBy(look) {
    return Boolean(look.onlyWhilePlaying) && this.audio.playing === false;
  }

  // Whether a look stops its instances in silence (only_while_playing), for the audio watcher
  get followsSilence() {
    return this.looks.some(look => look.onlyWhilePlaying);
  }

  // Whether sleeve's pages show: always with sound, and in silence only while sleeved says a song plays
  get sleeveShown() {
    return !this.silenced || this.songPlaying;
  }

  sleeveShownFor(instance) {
    return !this.silencedFor(instance) || this.songPlaying;
  }

  // How far to dim the wallpaper (0-100) while the visualizer is on and its audio source plays, else 0: the look for
  // every monitor's visualizer.wallpaper_dim (musicDimOn gives a monitor's)
  get musicDim() {
    return this.musicDimOn(null);
  }

  musicDimOn(monitor) {
    const dim = lookOn(this.settings, monitor).wallpaperDim ?? 0;
    return dim && this.active && !this.stopping && this.audio.playing === true ? dim : 0;
  }

  // The music dim of each monitor that has its own preset, for state.json (the others take musicDim)
  get musicDims() {
    return Object.fromEntries(Object.keys(this.settings?.monitorLooks ?? {}).map(monitor => [monitor, this.musicDimOn(monitor)]));
  }

  // Tells the daemon when the music dim changed, on any monitor
  noteMusicDim() {
    const dim = this.musicDim;
    const dims = JSON.stringify([dim, this.musicDims]);
    if (dims === this.reportedDim) return;
    this.reportedDim = dims;
    this.logger.info(dim || Object.values(this.musicDims).some(Boolean) ? 'Music playing, wallpaper dimmed' : 'Wallpaper dim restored', { dim, monitors: this.musicDims });
    const failed = error => this.logger.error('Failed to dim the wallpaper for music', { error: error.message });
    try {
      Promise.resolve(this.onMusicDim(dim)).catch(failed);
    } catch (error) {
      failed(error);
    }
  }

  // Root-window geometry for an instance on a monitor, or null when it does not run there now
  wanted(instance, monitor) {
    // sleeve hides for silence rather than stopping, since a start takes about 2 s
    if (!this.active || this.suspended || this.monitorsOff.has(monitor.name) || !instance.visible || (this.silencedFor(instance) && instance.engine !== 'sleeve' && !this.idlesItself(instance))) return null;
    // The costliest by far, and the first to go under load; milkglass slows down instead (ProjectmVisualizer.framerate)
    if (instance.engine === 'projectm' && this.lightened && !this.adapters.get(instance.name)?.takesCommands) return null;
    const layout = layoutFor(instance, monitor.name);
    return layout ? resolveGeometry(monitor, layout) : null;
  }

  // The monitors backdrop is off on: their instances stop, and start again when they come back
  async setMonitorsOff(names) {
    this.monitorsOff = new Set(names);
    await this.sync();
  }

  // Stops the instances while the system load is high and starts them again after
  async setSuspended(on) {
    this.suspended = on;
    await this.sync();
  }

  // Turns the visualizer on or off until the daemon exits, whatever visualizer.enabled says
  async setEnabled(on) {
    this.override = on;
    if (!on) {
      await this.stopAll();
      await this.watchAudio();
      this.noteWallpaper();
      this.shots.update();
      return;
    }
    if (!this.prepared) await this.configure();
    else await this.watchAudio();
    this.noteWallpaper();
    this.shots.update();
    await this.sync();
  }

  // Whether sleeve's covers are kept still: for the system load, or while an instance draws without the GPU
  get lightened() {
    return this.loadLightened || this.softwareDrawn;
  }

  // Whether a running sleeve instance said it draws without the GPU (sleeve 0.55.0, docs/specs/sleeve.md)
  get softwareDrawn() {
    return [...this.entries.values()].some(entry => entry.software);
  }

  // Sleeve's moving covers give way to a color while the system is busy, and come back after
  async setLightened(on) {
    this.loadLightened = on;
    this.applyFramerates();
    await this.applyLightened();
  }

  // Takes projectM toward the even brightness and color (display.even_out), as its milkglass can (levelLine)
  applyLevel(entry) {
    const line = this.current(entry) ? entry.adapter?.levelLine?.(entry.numbers, this.evenOut()) ?? null : null;
    if (line === null || line === entry.level || (!entry.level && line.endsWith(' off'))) return;
    entry.level = line;
    this.sendCommands(entry, [line]);
  }

  applyLevels() {
    for (const entry of this.entries.values()) this.applyLevel(entry);
    this.noteWallpaper();
    this.relevelCovers();
  }

  // The covers of sleeve's pages, for a new song or another strength
  relevelCovers() {
    for (const entry of this.sleeve.sleeveEntries) if (this.current(entry)) this.sleeve.relevel(entry);
  }

  // Sends each running GLava that takes it live (1.39) the frame rate it should run at, when that changed: the load
  // (glava.load_framerate) or a new glava.framerate. An older GLava keeps its rate under load, and restarts for a new
  // glava.framerate (runsWith)
  applyFramerates() {
    for (const adapter of this.adapters.values()) {
      if (adapter.liveFramerate || adapter.framerate) adapter.lowered = this.loadLightened;
    }
    for (const entry of this.entries.values()) {
      if (!entry.adapter?.liveFramerate || !this.current(entry)) continue;
      // How large milkglass (0.4) draws goes with the load too
      const scale = entry.adapter.scale?.() ?? null;
      if (scale !== null && scale !== entry.scale) {
        entry.scale = scale;
        this.logger.info('Visualizer scale changes', { monitor: entry.monitor.name, instance: entry.instance.name, scale });
        this.sendCommands(entry, [`scale ${scale}`]);
      }
      const rate = entry.adapter.framerate();
      if (rate === entry.framerate) continue;
      entry.framerate = rate;
      this.logger.info('Visualizer frame rate changes', { monitor: entry.monitor.name, instance: entry.instance.name, framerate: rate || 'its own' });
      this.sendCommands(entry, [entry.adapter.framerateLine()]);
    }
  }

  // Tells the pages when lightened changed, and restarts projectM, which does not run lightened. resend: tell them
  // even when it has not, for a restarted instance that started moving before it said it draws without the GPU
  async applyLightened({ resend = false } = {}) {
    const on = this.lightened;
    if (on === this.shownLightened && !(resend && on)) return;
    this.shownLightened = on;
    this.sleeve.lighten(on);
    if (this.settings?.instances.some(instance => instance.engine === 'projectm')) await this.sync();
  }

  // An instance's output lines: sleeve's shell says when Chromium draws in software (a broken GL driver), where a
  // moving cover holds a core and stutters; covers stay still until it draws with the GPU again or exits
  noteOutput(entry, lines) {
    if (entry.instance.engine !== 'sleeve') return;
    for (const line of lines) {
      if (line.includes(SOFTWARE_LINE)) this.awaitGpu(entry, line);
      else if (line.includes(GPU_AGAIN_LINE)) {
        clearTimeout(entry.softwareTimer);
        entry.softwareTimer = null;
        this.noteSoftware(entry, false, line);
      }
    }
  }

  // Takes a shell at its word that it draws without the GPU once it has not said otherwise for softwareDelay
  awaitGpu(entry, line) {
    if (entry.software || entry.softwareTimer) return;
    entry.softwareTimer = setTimeout(() => {
      entry.softwareTimer = null;
      if (!this.stopping) this.noteSoftware(entry, true, line);
    }, this.softwareDelay);
    entry.softwareTimer.unref?.();
  }

  noteSoftware(entry, on, line) {
    if (Boolean(entry.software) === on || this.entries.get(entry.key) !== entry) return;
    entry.software = on;
    const where = { monitor: entry.monitor.name, instance: entry.instance.name };
    if (on) this.logger.warn('sleeve draws without the GPU; covers stay still', { ...where, line });
    else this.logger.info('sleeve draws with the GPU again', where);
    if (on && !this.softwareNotified) {
      this.softwareNotified = true;
      if (notifyMode(this.config.get().display ?? {}) !== 'off') {
        void notifyLoad('The visualizer draws without the GPU, so covers stay still. The GL driver is broken: run backdrop doctor, a reboot usually fixes it.', { logger: this.logger });
      }
    }
    this.onSoftware();
    // In the daemon's queue, as the other callbacks: it may start or stop instances, beside a preset switch otherwise
    void Promise.resolve(this.enqueue(() => (this.stopping ? undefined : this.applyLightened({ resend: on })))).catch(error => this.logger.error('Visualizer failed to follow the GPU', { error: error.message }));
  }

  // An instance's sleeve settings as they should show now (SleevePages)
  shownLook(sleeve, entry) {
    return this.sleeve.shownLook(sleeve, entry);
  }

  // Lays the visualizer menu's changes for one instance over the others it made ({ instance, changes }), or
  // drops them all (null). A change that does not check out is refused and leaves the visualizer as it was.
  // reload: false only records the change, for a caller that reloads next (a preset switch)
  // Opacity and the wallpaper color pick apply to the running instances; any other change restarts them.
  // change.clear: 'lyrics' first drops the instance's changes to the lyric text, so the preset's own (or the look given) shows
  async setLive(change, { reload = true } = {}) {
    const before = change && (change.clear === 'lyrics' ? withoutText(this.live[change.instance]) : this.live[change.instance] ?? {});
    const live = change ? { ...this.live, [change.instance]: deepMerge(before, change.changes ?? {}) } : {};
    const next = this.relayed(visualizerSettings(this.config.get().visualizer, this.settingsOptions(live)));
    this.live = live;
    if (!reload) return;
    if (this.runsWith(next)) await this.takeLive(next);
    else await this.reload();
  }

  // Whether styles check out with the config as it is
  takesStyles(styles) {
    try {
      visualizerSettings(this.config.get().visualizer, { ...this.settingsOptions(), styles });
      return true;
    } catch {
      return false;
    }
  }

  // Lays picked styles over every page (styles: changes, null for the presets' own), with the live changes left beside them (live).
  // Refused as setLive refuses, leaving everything as it was.
  async setStyles(styles, live = this.live) {
    const before = { styles: this.styles, live: this.live };
    this.styles = styles;
    try {
      const next = this.relayed(visualizerSettings(this.config.get().visualizer, this.settingsOptions(live)));
      this.live = live;
      if (this.runsWith(next)) await this.takeLive(next);
      else await this.reload();
    } catch (error) {
      Object.assign(this, before);
      throw error;
    }
  }

  // Before the start: the changes the daemon before had, for the look this one starts on. Changes that no longer go with the
  // config are dropped, since they would keep the whole visualizer off. Whether they were taken.
  keepLive(live) {
    try {
      visualizerSettings(this.config.get().visualizer, this.settingsOptions(live));
    } catch (error) {
      this.logger.warn('The changes not saved before no longer go with the config', { error: error.message });
      return false;
    }
    this.live = live;
    return true;
  }

  // Drops the changes made to a monitor's own preset (NAME@MONITOR), keeping every other change
  async dropMonitorLive(monitor, { reload = true } = {}) {
    const live = Object.fromEntries(Object.entries(this.live).filter(([key]) => liveTarget(key).monitor !== monitor));
    const next = this.relayed(visualizerSettings(this.config.get().visualizer, this.settingsOptions(live)));
    this.live = live;
    if (!reload) return;
    if (this.runsWith(next)) await this.takeLive(next);
    else await this.reload();
  }

  // The options for visualizerSettings: the menu's changes and a preset switched from the command line
  settingsOptions(live = this.live) {
    const elsewhere = this.elsewhere ? this.config.get().visualizer?.preset_elsewhere : null;
    return { ...this.chosenOptions(live), ...(elsewhere ? { preset: elsewhere } : {}) };
  }

  // The same for the look chosen, without the one for a song on another device over it
  chosenOptions(live = this.live) {
    const auto = this.autoMonitorPresets ?? {};
    const monitors = Object.keys(auto).length ? { ...auto, ...(this.monitorPresetsHeld ? {} : this.assignedPresets) }
      : this.monitorPresetsHeld ? {} : this.monitorPresets;
    return { live, ...(this.styles ? { styles: this.styles } : {}), ...(this.presetOverride === undefined ? {} : { preset: this.presetOverride }), ...(monitors === undefined ? {} : { monitorPresets: monitors }) };
  }

  // The monitors given their own preset: by setMonitorPreset, else visualizer.monitor_presets
  get assignedPresets() {
    return this.monitorPresets ?? this.config.get().visualizer?.monitor_presets ?? {};
  }

  // Gives a monitor its own preset (null: the one for every monitor again), until the daemon exits. A preset that does
  // not exist is refused before anything changes. While the screensaver holds them it is kept for after.
  async setMonitorPreset(monitor, name) {
    const next = { ...this.assignedPresets };
    if (name === null) delete next[monitor];
    else next[monitor] = name;
    visualizerSettings(this.config.get().visualizer, { ...this.settingsOptions(), monitorPresets: next });
    if (this.monitorPresetsHeld) {
      this.monitorPresets = next;
      return;
    }
    await this.changePreset(() => { this.monitorPresets = next; }, { monitors: [monitor] });
  }

  // The automatic preset's pick: name for every monitor, and monitors' own picks ({ monitor: preset }) where they
  // differ, in one switch. A preset that does not exist is refused before anything changes.
  async setAutoPresets(name, monitors = {}) {
    if (sameMapping(monitors, this.autoMonitorPresets)) return this.setPreset(name);
    visualizerSettings(this.config.get().visualizer, { ...this.settingsOptions(), preset: name, monitorPresets: { ...monitors, ...this.assignedPresets } });
    this.autoMonitorPresets = { ...monitors };
    await this.setPreset(name);
  }

  // Only the monitors' automatic picks: none when automatic picking ends
  async setAutoMonitorPresets(monitors) {
    if (sameMapping(monitors, this.autoMonitorPresets)) return;
    if (!this.active) {
      this.autoMonitorPresets = { ...monitors };
      return;
    }
    await this.changePreset(() => { this.autoMonitorPresets = { ...monitors }; },
      { monitors: differingKeys(monitors, this.autoMonitorPresets) });
  }

  // The screensaver shows its look on every monitor (held), and the monitors' own presets come back after; switches only
  // when what shows differs, since the screensaver's own preset switch may have taken it in already
  async holdMonitorPresets(held) {
    this.monitorPresetsHeld = held;
    const shows = this.settings?.monitorPresets ?? {};
    const wanted = { ...this.autoMonitorPresets, ...(held ? {} : this.assignedPresets) };
    if (this.active && !sameMapping(shows, wanted)) await this.changePreset(() => {}, { monitors: differingKeys(shows, wanted) });
  }

  // Whether the chosen look gives way to visualizer.preset_elsewhere: it has a sleeve page to follow songs with, so
  // the desktop's bars stay. The section is checked where it is taken in; one that is not right has no such look.
  get elsewhereApplies() {
    const section = this.config.get().visualizer;
    if (!section?.preset_elsewhere || !this.active || this.stopping) return false;
    try {
      return lookInstances(section, this.chosenOptions()).some(instance => instance.engine === 'sleeve' && instance.visible);
    } catch {
      return false;
    }
  }

  // Switches to visualizer.preset_elsewhere while sleeved says a song plays and the output here is silent (a song on
  // another device), and back at once when sound comes back, or once no song has played for elsewhereGrace
  followElsewhere() {
    const fits = this.elsewhereApplies && this.audio.playing === false;
    if (!fits || this.songPlaying) {
      clearTimeout(this.elsewhereTimer);
      this.elsewhereTimer = null;
    }
    if (!fits) {
      this.elsewhereSkipped = false;
      return this.setElsewhere(false);
    }
    if (this.songPlaying) return this.setElsewhere(!this.elsewhereSkipped);
    if (!(this.elsewhereNext || this.elsewhereSkipped) || this.elsewhereTimer) return undefined;
    this.elsewhereTimer = setTimeout(() => {
      this.elsewhereTimer = null;
      this.elsewhereSkipped = false;
      this.setElsewhere(false);
    }, this.elsewhereGrace);
    this.elsewhereTimer.unref?.();
    return undefined;
  }

  // Through the daemon's queue, as onAudio; a change taken back before its turn does nothing
  async setElsewhere(on) {
    if (on === this.elsewhereNext) return;
    this.elsewhereNext = on;
    await this.enqueue(async () => {
      if (this.stopping || this.elsewhere === this.elsewhereNext) return;
      this.logger.info(on ? 'A song plays on another device' : 'No song on another device', { preset: on ? this.config.get().visualizer?.preset_elsewhere : undefined });
      try {
        await this.changePreset(() => { this.elsewhere = this.elsewhereNext; });
        this.onState();
      } catch (error) {
        this.logger.error('Visualizer failed to follow a song on another device', { error: error.message });
      }
    });
  }

  // A preset picked by hand (backdrop visualizer preset, the menu, the web page) wins over the look for a song on
  // another device until that song is over; setPreset follows
  pickedByHand() {
    if (!this.elsewhereNext) return;
    this.elsewhereSkipped = true;
    this.elsewhereNext = false;
    this.elsewhere = false;
  }

  // The instances whose GLava changes module, defines and size over the pipe (GlavaVisualizer.softReloads)
  softInstances() {
    return new Set([...this.adapters].filter(([, adapter]) => adapter.softReloads).map(([name]) => name));
  }

  // Whether the running instances can take these settings without a restart
  runsWith(next, { now = this.settings, entries = [...this.entries.values()] } = {}) {
    const soft = this.softInstances();
    const bound = new Set([...this.adapters].filter(([, adapter]) => adapter.bindsColors).map(([name]) => name));
    const told = new Map([...this.adapters].filter(([, adapter]) => adapter.takesCommands));
    if (!(this.prepared && this.enabled && now) || startSettings(now, soft, bound, told) !== startSettings(next, soft, bound, told)) return false;
    // A new frame rate goes to a GLava that takes it live (applyFramerates); an older one starts again with it
    const rates = settings => settings.glava && [settings.glava.framerate, settings.glava.loadFramerate];
    if (JSON.stringify(rates(now)) !== JSON.stringify(rates(next))
      && [...this.adapters.values()].some(adapter => adapter.framerate && !(adapter.instance?.engine === 'projectm') && !adapter.liveFramerate)) return false;
    return entries.every(entry => {
      const instance = next.instances.find(item => item.name === entry.instance.name);
      return (entry.adapter.replaces || !lostStartOption(entry.startedLook, instance?.sleeve)) && !staleColors(entry, instance);
    });
  }

  // Takes settings that differ only in what applies live: each running instance gets its new opacity and its
  // colors picked again
  // fade goes to recolor: how the colors change (fadeColors)
  async takeLive(next, fade = {}) {
    const idling = settings => [settings?.onlyWhilePlaying, settings?.silenceGrace, settings?.monitorLooks];
    const idleChanged = JSON.stringify(idling(this.settings)) !== JSON.stringify(idling(next));
    this.settings = next;
    // The adapters' settings too, for what they work out live from them (the frame rate, idling)
    for (const [name, adapter] of this.adapters) adapter.settings = settingsFor(next, next.instances.find(instance => instance.name === name));
    this.applyFramerates();
    // A GLava pausing itself in silence (1.39) takes a new only_while_playing or silence_grace at once; turned off, it
    // shows again if it was idle
    if (idleChanged) {
      for (const entry of this.entries.values()) {
        const lines = entry.adapter?.idleLines?.() ?? [];
        if (!lines.length || !this.current(entry)) continue;
        this.sendCommands(entry, lines);
        if (!lookOfInstance(next, entry.instance).onlyWhilePlaying && entry.idle) {
          entry.idle = false;
          this.placeMonitor(entry.monitor.name).catch(error => this.logger.warn('Cannot place the visualizer window', { instance: entry.instance.name, error: error.message }));
        }
      }
    }
    // Module and defines over the pipe, worked out for each GLava from what it holds; one that
    // cannot take them (a dropped define with no default to go back to) restarts
    const reloads = new Map();
    for (const entry of [...this.entries.values()]) {
      const instance = next.instances.find(item => item.name === entry.instance.name);
      if (instance && entry.adapter.softReloads) reloads.set(entry.key, await entry.adapter.reloadLines(instance, entry.monitor.name));
    }
    const changed = new Set();
    // The monitors where a page's veil comes or goes, which moves the page (layerOrder)
    const reordered = new Set();
    for (const entry of this.entries.values()) {
      const instance = next.instances.find(item => item.name === entry.instance.name);
      if (!instance) continue;
      if (drawsVeil(instance) !== drawsVeil(entry.instance) || (drawsVeil(instance) && instance.sleeve.lyricsArea !== entry.instance.sleeve.lyricsArea)) reordered.add(entry.monitor.name);
      const lines = reloads.get(entry.key);
      // One that exited, or was given up on (a define that failed to compile, say), starts again with a change that
      // would reload it, as a restart for that change always did
      const down = entry.failed || entry.child.exitCode !== null || entry.child.signalCode !== null;
      if (lines === null || (down && lines?.length)) {
        this.entries.delete(entry.key);
        await this.stopEntry(entry);
      } else if (lines?.length) {
        this.logger.info(lines.some(line => line.startsWith('#reload')) ? 'Visualizer reloads in its window' : 'Visualizer settings change live',
          { monitor: entry.monitor.name, instance: instance.name, module: instance.module });
        this.sendCommands(entry, lines);
      }
      if (instance.opacity !== entry.instance.opacity) changed.add(entry);
      if (instance.sleeve && changedLook(entry.instance.sleeve, instance.sleeve)) {
        // A veil worked out for another kind (auto, muted) is worked out again
        const kind = veilKind(instance.sleeve.background);
        if (kind && (!entry.veil || entry.veilKind !== kind)) {
          entry.veil = this.veilFor(entry.monitor, entry.geometry, instance.sleeve.lyricsArea, kind);
          entry.veilKind = kind;
        }
        const reset = droppedLook(entry.instance.sleeve, instance.sleeve);
        const style = styleChange(entry.instance.sleeve.style, instance.sleeve.style);
        entry.instance = instance;
        this.sleeve.relyric(entry, { send: false });
        // A setting undone (the menu's reset, say) is not in the look sent, so sleeved would keep it: back to the
        // start options, then the whole look and the page hidden again if it was
        if (entry.replaced || lostStartOption(entry.startedLook, instance.sleeve)) this.sleeve.replace(entry);
        else if (reset) this.display(entry, { reset: true, look: this.shownLook(instance.sleeve, entry), ...(entry.shown === false ? { visible: false } : {}) });
        else this.display(entry, { look: this.sleeve.changedLook(instance.sleeve, style, entry) });
      }
      const told = entry.adapter.takesCommands && this.current(entry) ? entry.adapter.changeLines(entry.instance, instance) : [];
      if (told.length) this.sendCommands(entry, told);
      // A new tint, or matching the colors, sends them again with it (recolor)
      if (['tint', 'matchColors'].some(key => entry.instance.projectm?.[key] !== instance.projectm?.[key])) entry.colors = null;
      entry.instance = instance;
      entry.adapter.instance = instance;
    }
    // A projectM's own frame rate, which its instance carries
    this.applyFramerates();
    for (const name of reordered) this.placeMonitor(name).catch(error => this.logger.warn('Cannot place the visualizer windows', { monitor: name, error: error.message }));
    const withWindow = [...changed].filter(entry => entry.window);
    if (withWindow.length) {
      try {
        await this.x11(async x => {
          for (const entry of withWindow) await x.setOpacity(entry.window, this.opacityOf(entry));
        });
      } catch (error) {
        this.logger.warn('Failed to set visualizer opacity', { error: error.message });
      }
    }
    await Promise.all([...this.monitors.keys()].map(name => this.recolor(name, fade)));
    // wallpaper_dim or only_while_playing may have turned the audio watch on or off, or changed the dim
    await this.watchAudio();
    this.noteWallpaper();
    // An instance shown or hidden, or only_while_playing turned, starts or stops instances
    this.showSleeve();
    await this.sync();
    this.shots.update();
  }

  // After a saved change to the config file: takes it like a menu change when the running instances can,
  // else reloads
  async refresh() {
    this.dropMissingPresets();
    // A saved change to the look in use is the latest word on it, so the menu's changes on top of it go, which
    // would otherwise hide the edit. Other saves leave them, such as a preset saved from the menu under a new name.
    const look = fileLook(this.config.get().visualizer, this.settingsOptions());
    if (look !== this.look && Object.keys(this.live).length) {
      this.logger.info('The active look changed in the file, dropping the menu\'s changes');
      this.live = {};
    }
    this.look = look;
    let next = null;
    try {
      next = this.relayed(visualizerSettings(this.config.get().visualizer, this.settingsOptions()));
    } catch {
      // The reload reports it and turns the visualizer off
    }
    if (next && this.runsWith(next)) {
      this.generation++;
      await this.takeLive(next);
      return;
    }
    await this.reload();
  }

  // Presets the daemon put in force (the menu's or the automatic pick, a monitor's own) that the file no longer has,
  // renamed or deleted there: dropped, so the section's own preset applies rather than the check failing and the
  // visualizer going off
  dropMissingPresets() {
    const known = presetsOf(this.config.get().visualizer ?? {});
    const missing = name => typeof name === 'string' && !Object.hasOwn(known, name);
    if (missing(this.presetOverride)) {
      this.logger.warn('The preset in force is gone from the config, using visualizer.preset', { preset: this.presetOverride });
      this.presetOverride = undefined;
    }
    const kept = (presets, what) => {
      const gone = Object.entries(presets ?? {}).filter(([, name]) => missing(name));
      if (!gone.length) return presets;
      this.logger.warn(`${what} gone from the config, dropped`, { presets: Object.fromEntries(gone) });
      return Object.fromEntries(Object.entries(presets).filter(([, name]) => !missing(name)));
    };
    if (this.monitorPresets) this.monitorPresets = kept(this.monitorPresets, 'Monitor presets');
    if (this.autoMonitorPresets) this.autoMonitorPresets = kept(this.autoMonitorPresets, 'Automatic monitor presets');
  }

  // The section's settings with the relay's source in place of source: auto while this machine is an audio client
  // (daemon/AudioRelay.js); a source the section names stays
  relayed(settings) {
    if (!this.relaySource || settings.audio !== 'pulseaudio' || settings.source !== 'auto') return settings;
    return { ...settings, source: this.relaySource };
  }

  // Reads the relay's sink monitor (null: the section's own source again). GLava and projectM instances restart on
  // their new source, the sleeve pages beside them go on; a look without them (sleeve reads no audio) only moves the audio watch.
  async setRelaySource(source) {
    if (source === this.relaySource) return;
    this.relaySource = source;
    if (this.stopping) return;
    this.logger.info('Visualizer audio source', { source: source ?? 'the section\'s' });
    const engines = (this.settings?.instances ?? []).map(instance => instance.engine ?? this.settings.engine);
    if (this.settings && !engines.some(engine => SOURCE_ENGINES.includes(engine))) {
      this.settings = this.relayed(visualizerSettings(this.config.get().visualizer, this.settingsOptions()));
      await this.watchAudio();
      return;
    }
    await this.switchLook();
  }

  // Moves sleeve's pages to another sleeved (the audio relay's server, through SleevedTunnel) or back here (null):
  // they start again loading from it, and the watch on sleeved follows. Other engines go on as they are.
  async setSleevedRoute(route) {
    if (route?.url === this.sleevedRoute?.url && route?.socket === this.sleevedRoute?.socket) return;
    this.sleevedRoute = route;
    // Another sleeved, whose hello says its own version
    this.sleevedVersion = null;
    if (this.stopping) return;
    this.logger.info('Lyrics from', { sleeved: route?.url ?? 'here' });
    this.sleeved?.stop();
    this.sleeved = null;
    this.songPlaying = false;
    void this.followElsewhere();
    const pages = [...this.entries].filter(([, entry]) => (entry.instance.engine ?? this.settings?.engine) === 'sleeve');
    for (const [key, entry] of pages) {
      this.entries.delete(key);
      await this.stopEntry(entry);
    }
    // The pages start under the new sleeved's gates: its hello, which comes as soon as the watch connects, or the
    // local ones after helloWait (without it a page started for a newer sleeve here restarts again at the hello)
    if (pages.length) {
      const hello = this.helloOrTimeout(this.helloWait);
      this.watchSleeved();
      await hello;
    }
    await this.sync();
  }

  // Lays a preset over the section until the daemon exits (null: none, whatever visualizer.preset says). With
  // visualizer.fade_ms the windows showing fade out first, and those of the new look fade in, ones that appear later
  // (a starting GLava or sleeve) as they are placed; without a compositor opacity does nothing and it is a cut
  // visualizer.preset_elsewhere over the look, the preset only goes under it while it still applies (the automatic
  // preset deciding meanwhile).
  async setPreset(name) {
    if (this.elsewhere) {
      const before = this.presetOverride;
      this.presetOverride = name;
      if (this.elsewhereNext && this.elsewhereApplies && this.audio.playing === false) return;
      this.presetOverride = before;
      this.elsewhere = false;
      this.elsewhereNext = false;
    }
    await this.changePreset(() => { this.presetOverride = name; });
  }

  // Makes a change of preset, fading the windows out before it and in after (visualizer.fade_ms). monitors: the only
  // ones whose look changes (null: any may); a window elsewhere that goes on running stays as it is
  async changePreset(change, { monitors = null } = {}) {
    const fadeMs = this.settings?.fadeMs ?? 0;
    const fading = fadeMs > 0 && this.compositor !== false;
    const run = ++this.fadeRun;
    const elsewhere = entry => monitors !== null && !monitors.includes(entry.monitor.name);
    // One partway through an earlier switch's fade, which this one ends, comes back in with the rest
    const still = new Set([...this.entries.values()].filter(entry => elsewhere(entry) && entry.fadeLevel === undefined));
    if (fading) {
      await this.fade([...this.entries.values()].filter(entry => !elsewhere(entry)), 0, fadeMs / 2, run);
      // Windows placed from here on start unseen; those placed during the reload fade in with the rest below
      this.fadeInUntil = this.now() + FADE_IN_WINDOW_MS;
      this.fadeReloading = true;
    }
    change();
    try {
      await this.switchLook();
    } finally {
      this.fadeReloading = false;
      if (fading) {
        const shown = [...this.entries.values()].filter(entry => entry.window && !still.has(entry));
        // A window of the new look found but not placed yet has no level: it starts from unseen like the rest
        for (const entry of shown) {
          entry.fadedIn = true;
          entry.fadeLevel ??= 0;
        }
        this.fade(shown, 1, fadeMs / 2, run).catch(() => {});
      } else {
        for (const entry of this.entries.values()) delete entry.fadeLevel;
      }
    }
  }

  // Takes the preset just chosen: the instances it shares with the look showing go on running and take its settings live,
  // the others stop and start. A start is most of a switch's time (over a second for a sleeve page). With none to keep,
  // or settings that are not valid, it is a reload.
  async switchLook() {
    let next = null;
    try {
      next = this.relayed(visualizerSettings(this.config.get().visualizer, this.settingsOptions()));
    } catch {
      // The reload reports it and turns the visualizer off
    }
    const kept = next ? this.keptBy(next) : new Set();
    if (!kept.size) return this.reload();
    this.generation++;
    this.failureNotified.clear();
    this.look = fileLook(this.config.get().visualizer, this.settingsOptions());
    const leaving = [...this.entries.values()].filter(entry => !kept.has(entry.instance.name));
    for (const entry of leaving) this.entries.delete(entry.key);
    await Promise.all(leaving.map(entry => this.stopEntry(entry)));
    try {
      const made = await this.makeAdapters(next, next.instances.filter(instance => !kept.has(instance.name)));
      this.adapters = new Map(next.instances.map(({ name }) => [name, made.get(name) ?? this.adapters.get(name)]));
    } catch {
      return this.reload();
    }
    // A look's colors come with it at once: it is unseen for now, or changes shape anyway, and blending into them
    // (palette.transition) would hold up the rest of the switch
    await this.takeLive(next, { seconds: 0 });
  }

  // The names of the instances running now that can go on as next has them: all their windows run, and everything
  // fixed at their start is the same
  keptBy(next) {
    const now = this.settings;
    if (!(this.prepared && this.enabled && now)) return new Set();
    // sleeve reads no sound, so another source is nothing to it
    const alone = (settings, name) => {
      const instances = settings.instances.filter(instance => instance.name === name);
      const hears = instances.some(instance => SOURCE_ENGINES.includes(instance.engine ?? settings.engine));
      return { ...settings, instances, source: hears ? settings.source : null };
    };
    const names = next.instances.map(instance => instance.name).filter(name => now.instances.some(instance => instance.name === name));
    return new Set(names.filter(name => {
      const entries = [...this.entries.values()].filter(entry => entry.instance.name === name);
      const running = entry => !entry.failed && entry.child.exitCode === null && entry.child.signalCode === null;
      return entries.length > 0 && entries.every(running) && this.runsWith(alone(next, name), { now: alone(now, name), entries });
    }));
  }

  // An instance's opacity as shown: its own, times where a fade has it
  opacityOf(entry) {
    // A GLava idling in silence (idlesItself) shows nothing, its background color included, as one stopped would
    if (entry.idle) return 0;
    return Math.round(entry.instance.opacity * (entry.fadeLevel ?? 1) * 1000) / 1000;
  }

  // Whether an instance keeps running in silence with only_while_playing: a GLava that pauses drawing itself and says
  // so (setidle, idle events, 1.39), which a start would cost more than; the rest stop (wanted), sleeve hides
  idlesItself(instance) {
    return ['glava', 'projectm'].includes(instance.engine) && Boolean(this.adapters.get(instance.name)?.idlesInSilence);
  }

  // Steps the entries' windows from where each is to level (0 to 1) over ms, in fadeStep steps, through one X
  // connection; a later switch's run stops it. Level 1 is the instance's own opacity, and leaves no fade behind.
  async fade(entries, level, ms, run) {
    const withWindow = entries.filter(entry => entry.window);
    if (!withWindow.length) return;
    const from = new Map(withWindow.map(entry => [entry, entry.fadeLevel ?? 1]));
    const steps = Math.max(1, Math.round(ms / (this.fadeStep || FADE_STEP_MS)));
    try {
      await this.x11(async x => {
        for (let step = 1; step <= steps; step++) {
          if (run !== this.fadeRun || this.stopping) return;
          for (const entry of withWindow) {
            if (!entry.window) continue;
            entry.fadeLevel = from.get(entry) + (level - from.get(entry)) * (step / steps);
            // A window that closed meanwhile holds up no other
            await x.setOpacity(entry.window, this.opacityOf(entry)).catch(error => { if (!windowGone(error)) throw error; });
          }
          if (step < steps) await sleep(ms / steps);
        }
      });
    } catch (error) {
      this.logger.warn('Visualizer fade failed', { error: error.message });
    }
    if (run === this.fadeRun && level === 1) for (const entry of withWindow) delete entry.fadeLevel;
  }

  // Watches the audio source while only_while_playing or wallpaper_dim applies, or while an instance follows one
  // speaker of the default output (its source has to move with that output), and stops watching otherwise
  async watchAudio() {
    await this.watchAudioSource();
    // Not awaited: the switch goes through the daemon's queue, which a caller here can be holding up
    void this.followElsewhere();
  }

  async watchAudioSource() {
    const followsOutput = this.settings?.audio === 'pulseaudio' && (this.settings?.source ?? 'auto') === 'auto' &&
      this.oneSpeakerInstances(this.settings?.instances ?? []).length > 0;
    // A preset's screenshot waits for sound, so the visualizer has something to draw
    const shots = Boolean(this.settings?.screenshots && this.settings?.preset) && this.settings?.audio === 'pulseaudio';
    const wanted = Boolean(this.followsSilence || this.looks.some(look => look.wallpaperDim) || followsOutput || shots || (this.elsewhereApplies && this.settings?.audio === 'pulseaudio')) && this.active && !this.stopping;
    const { source, silenceGrace } = this.settings ?? {};
    const current = this.audio.watcher;
    if (current && wanted && current.source === source && current.grace === silenceGrace * 1000) {
      this.noteMusicDim();
      return;
    }
    current?.stop();
    this.audio = { watcher: null, playing: null };
    if (!wanted) {
      this.noteMusicDim();
      return;
    }
    const watcher = this.audioWatcher({
      source, grace: silenceGrace * 1000, spawn: this.spawn, exec: this.exec, logger: this.logger,
      onChange: playing => this.onAudio(watcher, playing),
      onSink: sink => this.onSink(watcher, sink)
    });
    this.audio.watcher = watcher;
    this.audio.playing = await watcher.start();
    if (this.audio.playing === false && this.followsSilence) this.logger.info('Audio is silent, visualizer waits for it');
    this.noteMusicDim();
  }

  async onAudio(watcher, playing) {
    if (this.audio.watcher !== watcher || this.stopping) return;
    this.audio.playing = playing;
    this.noteMusicDim();
    // First, so a look that comes or goes with the sound is not stopped and started for it as well
    await this.followElsewhere();
    if (!this.followsSilence) return;
    // Through the daemon's queue, as sleeved's hello: a sync beside a reload or preset switch would start the old
    // look's instances with the old adapters, which the reload's own sync then keeps
    await this.enqueue(async () => {
      if (this.audio.watcher !== watcher || this.stopping || this.audio.playing !== playing || !this.followsSilence) return;
      this.logger.info(playing ? 'Audio playing, visualizer starts' : 'Audio silent, visualizer stops');
      try {
        this.showSleeve();
        await this.sync();
      } catch (error) {
        this.logger.error('Visualizer failed to follow the audio', { error: error.message });
      }
    });
  }

  // The default output changed: the one-speaker sources are made again from its monitor, and the instances reading
  // them restart, stopped first so their streams close before the old sources go
  async onSink(watcher, sink) {
    // Through the daemon's queue, as onAudio
    await this.enqueue(() => this.followSink(watcher, sink));
  }

  async followSink(watcher, sink) {
    if (this.audio.watcher !== watcher || this.stopping) return;
    const following = [...this.entries].filter(([, entry]) => this.oneSpeakerInstances([entry.instance]).length);
    if (!following.length && !this.channelsMade) return;
    this.logger.info('Default output changed, one-speaker sources follow it', { sink });
    try {
      for (const [key, entry] of following) {
        this.entries.delete(key);
        await this.stopEntry(entry);
      }
      await this.sync();
    } catch (error) {
      this.logger.error('Visualizer failed to follow the default output', { error: error.message });
    }
  }

  // Instances that need a remap source for one speaker: a glava with setchannel shows its channel itself
  oneSpeakerInstances(instances) {
    return instances.filter(instance => instance.channel && instance.channel !== 'both' && !this.adapters.get(instance.name)?.setsChannel);
  }

  // sleeved's side of sleeve's pages (SleevePages): watching it, a song playing elsewhere, showing and reminding
  watchSleeved() {
    this.sleeve.watch();
  }

  noteSong(playing) {
    this.sleeve.noteSong(playing);
  }

  showSleeve() {
    this.sleeve.show();
  }

  // sleeved said hello, straight from its socket: its version counts at once (a route change waits for it), and the
  // rest goes through the daemon's queue, so a restart never runs beside a reload or preset switch
  helloFrom(version = null) {
    this.sleevedVersion = version;
    for (const resolve of this.helloWaiters.splice(0)) resolve();
    return this.enqueue(() => this.remindSleeved());
  }

  // The followed sleeved's hello, or nothing after ms; a waiter timed out leaves the list, or each route change with no
  // sleeved there would add one for good
  helloOrTimeout(ms) {
    return new Promise(resolve => {
      const waiter = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => {
        this.helloWaiters = this.helloWaiters.filter(one => one !== waiter);
        resolve();
      }, ms);
      this.helloWaiters.push(waiter);
    });
  }

  // sleeved said hello: it may have forgotten every change, and its version may take fewer options than the pages
  // were started with (the relay's server running an older sleeve), which a restart under the new gates puts right
  async remindSleeved(version = this.sleevedVersion) {
    const pages = [...this.entries].filter(([, entry]) => entry.adapter?.features !== undefined);
    // Another sleeved than the last (an upgrade, say): sleeve itself may be new too, and the pages gate their options
    // on the older of the two, so its version is read again rather than kept from the start
    const changed = this.helloVersion !== undefined && version !== this.helloVersion;
    this.helloVersion = version;
    this.sleevedVersion = version;
    if (changed) {
      const adapters = new Set(pages.map(([, entry]) => entry.adapter).filter(adapter => adapter.readVersion));
      await Promise.all([...adapters].map(adapter => adapter.readVersion()));
    }
    if (!pages.some(([, entry]) => entry.adapter.features !== entry.features)) {
      this.sleeve.remind();
      return;
    }
    if (this.stopping) return;
    this.logger.info('Restarting sleeve pages for the sleeved they load from', { version });
    try {
      for (const [key, entry] of pages) {
        this.entries.delete(key);
        await this.stopEntry(entry);
      }
      await this.sync();
    } catch (error) {
      this.logger.error('Visualizer failed to restart its sleeve pages', { error: error.message });
    }
  }

  // Stops instances whose monitor is gone or moved, or that the settings or silence no longer want, then
  // starts the missing ones in the section's order
  async sync() {
    this.watchSleeved();
    const instances = this.settings?.instances ?? [];
    for (const [key, entry] of [...this.entries]) {
      const monitor = this.monitors.get(entry.monitor.name);
      const instance = instances.find(item => item.name === entry.instance.name);
      const geometry = monitor && instance && this.wanted(instance, monitor);
      if (geometry && formatGeometry(geometry) === formatGeometry(entry.geometry)) {
        // GLava may have moved itself there already (placed): colors and veils go by the monitor as it is now
        entry.monitor = monitor;
        continue;
      }
      if (geometry && this.movesLive(entry)) {
        // The monitor object is replaced when it changes, and colors and veils are sampled through it
        entry.monitor = monitor;
        await this.move(entry, geometry);
        continue;
      }
      this.entries.delete(key);
      await this.stopEntry(entry);
    }
    await this.syncChannels(instances);
    for (const monitor of [...this.monitors.values()]) {
      for (const instance of instances) {
        if (this.stopping || this.entries.has(entryKey(monitor.name, instance.name))) continue;
        const geometry = this.wanted(instance, monitor);
        if (!geometry) continue;
        try {
          this.start(monitor, instance, geometry);
        } catch (error) {
          this.logger.error('Failed to start visualizer', { monitor: monitor.name, instance: instance.name, error: error.message });
        }
      }
    }
    // A stopped instance that drew without the GPU no longer keeps the covers still
    await this.applyLightened();
  }

  // Makes the remap sources the wanted one-speaker instances read, before they start, and drops the rest; an
  // instance whose source could not be made reads the section's source, both speakers
  async syncChannels(instances) {
    const audio = this.settings?.audio;
    const channels = audio === 'pulseaudio' && !this.stopping
      ? this.oneSpeakerInstances(instances).filter(instance => [...this.monitors.values()].some(monitor => this.wanted(instance, monitor)))
        .map(instance => instance.channel)
      : [];
    const firstCheck = audio === 'pulseaudio' && !this.channelsChecked;
    this.channelsChecked ||= firstCheck;
    if (!channels.length && !this.channelsMade) {
      // Once per start: sources a killed daemon left loaded go, quietly when there is no pactl
      if (firstCheck && !this.stopping) await this.channelSources.clear();
      return;
    }
    const ready = await this.channelSources.sync(channels, this.settings?.source ?? 'auto');
    this.channelsMade = ready.size > 0;
    for (const instance of instances) {
      const adapter = this.adapters.get(instance.name);
      if (adapter && !adapter.setsChannel && instance.channel && instance.channel !== 'both') adapter.channelSource = ready.has(instance.channel) ? channelSource(instance.channel) : null;
    }
  }

  // A running GLava that takes pipe commands moves and resizes its window itself (setgeometry), rather than restarting.
  // Not one whose pipe is full: it is not reading, so the move would wait behind it; a restart is sure.
  // sleeve's window, which no window manager has, is moved for it, once it is found.
  movesLive(entry) {
    const runs = !entry.failed && entry.child.exitCode === null && entry.child.signalCode === null;
    if (entry.instance.engine === 'sleeve') return Boolean(entry.window && runs);
    return Boolean((entry.adapter.softReloads || entry.adapter.looks) && entry.child.stdin && !entry.blocked && runs);
  }

  // Sends the move and the colors for the new place without waiting for them, so sync (and the daemon's queue
  // behind it) never waits on GLava reading its pipe, or on a color fade in progress
  move(entry, geometry) {
    this.logger.info('Visualizer moves', { monitor: entry.monitor.name, instance: entry.instance.name, geometry: formatGeometry(geometry) });
    entry.geometry = geometry;
    if (entry.instance.engine === 'sleeve') return this.moveWindow(entry);
    void this.sendCommands(entry, entry.adapter.placeLines?.(entry.monitor, geometry)
      ?? entry.adapter.placeRequests(entry.monitor, geometry).map(request => `#request ${request}`));
    // A background from the wallpaper under the window is worked out for where it is now
    void this.recolor(entry.monitor.name);
  }

  // Moves a sleeve page's window to entry.geometry through X; what its page shows and its colors go by the new place
  async moveWindow(entry) {
    try {
      await this.x11(x => x.moveResize(entry.window, entry.geometry));
    } catch (error) {
      // Its window went as it exits, say, which starts it again in the new place
      this.logger.warn('Cannot move the visualizer window', { monitor: entry.monitor.name, instance: entry.instance.name, error: error.message });
    }
    void this.recolor(entry.monitor.name);
  }

  // Writes pipe commands, one line each, together after any earlier writes; resolves once written, or once the pipe is full (written).
  // While colors fade they go out between two steps, in order, rather than after the fade, which can take 30 s.
  sendCommands(entry, lines) {
    // What it deals changes: milkglass says again when it still has none to show
    if (entry.projectm?.problem && lines.some(line => REDEALS.test(line))) {
      entry.projectm = { ...entry.projectm, problem: null };
      this.onState();
    }
    const write = async () => {
      if (!entry.child.stdin || entry.child.stdin.destroyed) return;
      await this.pipeWrite(entry, lines.map(line => `${line}\n`).join(''));
    };
    if (entry.fades) return this.written(entry, new Promise(resolve => { entry.between.push(() => write().finally(resolve)); }));
    entry.writing = entry.writing.then(write);
    return this.written(entry);
  }

  // Queues a fade (steps: a function making its writes, which calls between() before each), the commands sent from now
  // until its end going out between its steps
  queueFade(entry, steps) {
    entry.fades = (entry.fades ?? 0) + 1;
    entry.between ??= [];
    const between = async () => {
      const sent = entry.between.length > 0;
      while (entry.between.length) await entry.between.shift()();
      return sent;
    };
    entry.writing = entry.writing.then(async () => {
      try {
        await steps(between);
      } finally {
        // Checked and counted down with no wait between, so none is left behind
        while (entry.between.length) await entry.between.shift()();
        entry.fades--;
      }
    });
    return this.written(entry);
  }

  start(monitor, instance, geometry, restarts = []) {
    const adapter = this.adapters.get(instance.name);
    const veilKindNow = veilKind(instance.sleeve?.background);
    const veil = veilKindNow ? this.veilFor(monitor, geometry, instance.sleeve.lyricsArea, veilKindNow) : null;
    // GLava starts at the frame rate for the load now (glava.load_framerate)
    if (instance.engine === 'glava' || adapter.takesCommands) adapter.lowered = this.loadLightened;
    // Only sleeve takes a veil; GLava's third argument is its environment
    const { file, args, env } = veil ? adapter.command(monitor, geometry, veil) : adapter.command(monitor, geometry);
    // GLava reads stdin for piped colors, and for pipe commands (softReloads). sleeve gets one always, written to only
    // with piped colors: from sleeve 0.85.1 its window stops when that pipe ends, so it goes with a daemon that is
    // SIGKILLed or crashes, which leaves no one to stop it by its process group (docs/specs/sleeve.md, Lifetime)
    const piped = Boolean(instance.pipe || adapter.bindsColors || adapter.softReloads || adapter.takesCommands || instance.engine === 'sleeve');
    // GLava 1.22 writes its events to one more pipe (GlavaVisualizer STATUS_FD)
    const stdio = [piped ? 'pipe' : 'ignore', 'pipe', 'pipe', ...(adapter.followsStatus ? ['pipe'] : [])];
    const kept = this.projectmKept.get(entryKey(monitor.name, instance.name));
    const { presetPath, start } = instance.projectm ?? {};
    // The one its look starts with, when it comes with that look; not again after it exited, maybe over it
    if (kept && kept.presetPath === presetPath && kept.start === start) args.push(...(adapter.resumeArgs?.(kept) ?? []));
    else if (start && !restarts.length && fs.existsSync(projectmPresetPath(start))) args.push(...(adapter.resumeArgs?.({ file: projectmPresetPath(start), locked: true }) ?? []));
    const child = this.spawn(file, args, { detached: true, stdio, env });
    const entry = {
      key: entryKey(monitor.name, instance.name), monitor, instance, adapter, geometry, child, restarts, output: [], failed: false, window: null,
      colors: null, writing: Promise.resolve(), startedLook: instance.sleeve ?? null, veil, veilKind: veilKindNow,
      // A sleeve page's gates when started, which a hello's version may change (remindSleeved)
      features: adapter?.features,
      // The frame rate GLava was given, so a change sends only what differs (applyFramerates)
      framerate: adapter?.framerate?.() ?? null,
      scale: adapter?.scale?.() ?? null
    };
    // GLava with --print-window says its window id on stdout once mapped and stacked (findWindow)
    if (adapter.printsWindow) entry.printed = new Promise(resolve => { entry.windowPrinted = resolve; });
    this.entries.set(entry.key, entry);
    if (instance.engine === 'sleeve') this.sleeve.started(entry);
    if (piped) child.stdin?.on('error', () => {});
    if (instance.pipe || adapter.bindsColors) {
      // A piped value that never arrives stays unset: the wallpaper's colors when known, else the configured ones
      this.sendColors(entry, this.pipedColors(entry));
      if (instance.palette?.source === 'cycle' && !adapter.drawsPalette) this.startCycle();
    }
    for (const stream of [child.stdout, child.stderr]) {
      if (!stream) continue;
      // Whole lines: a read can end mid-line (or mid-character), and the window id or sleeve's GPU line cut in two
      // would be missed. The rest waits for the next read, and goes when the stream ends.
      stream.setEncoding?.('utf8');
      let rest = '';
      const take = text => {
        let lines = text.split('\n').filter(Boolean);
        if (entry.windowPrinted && stream === child.stdout) {
          const id = lines.find(line => WINDOW_ID.test(line.trim()));
          if (id) entry.windowPrinted(Number(id.trim()));
          lines = lines.filter(line => !WINDOW_ID.test(line.trim()));
        }
        if (!lines.length) return;
        this.noteOutput(entry, lines);
        entry.output.push(...lines);
        entry.output.splice(0, Math.max(0, entry.output.length - OUTPUT_LINES));
      };
      stream.on('data', chunk => {
        const text = rest + String(chunk);
        const end = text.lastIndexOf('\n');
        // Bounded: an engine writing without line breaks (a \r progress line, a binary dump) would grow it for as long
        // as it runs; the head of a line that long is dropped
        rest = text.slice(end + 1).slice(-MAX_PARTIAL_LINE);
        if (end !== -1) take(text.slice(0, end));
      });
      stream.on('end', () => {
        if (rest) take(rest);
        rest = '';
      });
    }
    if (adapter.followsStatus) this.followStatus(entry, child.stdio?.[3]);
    child.on('error', error => {
      // A program that never started (not installed, no process left) emits no exit: given up on here, or the entry
      // would stay as running, keeping the wallpaper hidden over nothing
      if (child.pid === undefined && !this.stopping && this.entries.get(entry.key) === entry) {
        const reason = error.code === 'ENOENT' ? `${file} is not installed` : error.message;
        entry.output.push(reason);
        this.giveUp(entry, 'Visualizer cannot start, giving up on it until reload', { monitor: monitor.name, instance: instance.name, file, error: error.message }, reason);
        return;
      }
      this.logger.error('Failed to launch visualizer', { monitor: monitor.name, instance: instance.name, file, error: error.message });
    });
    child.on('exit', (code, signal) => {
      entry.windowPrinted?.(null);
      entry.exited = this.handleExit(entry, code, signal);
    });
    this.logger.info('Visualizer started', { monitor: monitor.name, instance: instance.name, module: instance.module, geometry: formatGeometry(geometry) });
    // In the background: the window takes a moment to appear
    entry.placed = this.findAndPlace(entry);
    return entry;
  }

  // GLava's --status-fd events (JSON lines): the window once mapped (ready), each error with its file and line (kept for
  // an exit that gives up, statusError), a reload that took, or one that failed to compile and was undone, which GLava
  // survives, so it is reported here with the compiler's errors (the error events before it)
  followStatus(entry, stream) {
    if (!stream) return;
    // A read can end in the middle of a character
    stream.setEncoding?.('utf8');
    let rest = '';
    const errors = [];
    entry.statusErrors = [];
    stream.on('error', () => {});
    stream.on('data', chunk => {
      const lines = (rest + String(chunk)).split('\n');
      // Bounded as the output's: a line cut short this way is not JSON, and is passed over
      rest = lines.pop().slice(-MAX_PARTIAL_LINE);
      for (const line of lines) {
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event.event === 'ready') {
          const id = Number.parseInt(event.window, 16);
          if (id) entry.windowPrinted?.(id);
        } else if (event.event === 'error') {
          errors.push(statusError(event));
          errors.splice(0, Math.max(0, errors.length - OUTPUT_LINES));
          entry.statusErrors.push(statusError(event));
          // milkglass goes on after one; with no preset to show it is stuck on the one it has, or on nothing
          if (entry.adapter.takesCommands) {
            this.logger.warn('milkglass', { monitor: entry.monitor.name, instance: entry.instance.name, error: statusError(event) });
            if (/^(no presets to show|gave up)/.test(String(event.message ?? ''))) {
              entry.projectm = { ...entry.projectm, problem: event.message };
              this.onState();
            }
          }
          entry.statusErrors.splice(0, Math.max(0, entry.statusErrors.length - OUTPUT_LINES));
        } else if (event.event === 'placed') {
          // GLava (1.33, setmonitor) moved its window itself after a monitor change: that is where it is now, so the
          // daemon's own poll finds nothing to move
          if ([event.x, event.y, event.width, event.height].every(Number.isFinite)) entry.geometry = { x: event.x, y: event.y, width: event.width, height: event.height };
          this.logger.debug('Visualizer placed', { monitor: entry.monitor.name, instance: entry.instance.name, geometry: formatGeometry(entry.geometry) });
        } else if (event.event === 'idle' && (event.state === 'on' || event.state === 'off' || typeof event.on === 'boolean')) {
          // GLava (1.39, setidle) or milkglass (0.3, idle) paused drawing for silent input, or resumed: hidden
          // meanwhile (opacityOf)
          const idle = event.on ?? event.state === 'on';
          if (Boolean(entry.idle) !== idle) {
            entry.idle = idle;
            this.logger.info(idle ? 'Visualizer idles in silence' : 'Visualizer draws again', { monitor: entry.monitor.name, instance: entry.instance.name });
            if (this.current(entry)) {
              this.placeMonitor(entry.monitor.name).catch(error => this.logger.warn('Cannot place the visualizer window', { instance: entry.instance.name, error: error.message }));
            }
          }
        } else if (event.event === 'monitor' && event.state === 'present') {
          // GLava (1.39) found its monitor again and moved its window back (a placed event may follow): it is placed
          // above that monitor's wallpaper again, with its opacity, as after any start
          this.logger.info('GLava found its monitor again', { monitor: event.name ?? entry.monitor.name, instance: entry.instance.name });
          if (this.current(entry)) {
            this.placeMonitor(entry.monitor.name).catch(error => this.logger.warn('Cannot place the visualizer window', { instance: entry.instance.name, error: error.message }));
          }
        } else if (event.event === 'monitor') {
          this.logger.warn('GLava cannot find its monitor; it covers the whole screen until the daemon moves it', {
            monitor: event.name ?? entry.monitor.name, instance: entry.instance.name, state: event.state
          });
        } else if (event.event === 'preset' && typeof event.file === 'string') {
          // milkglass shows another projectM preset
          const name = typeof event.name === 'string' && event.name.trim() ? event.name : null;
          entry.projectm = { ...entry.projectm, file: event.file, name, rating: event.rating ?? null, problem: null };
          entry.numbers = event.numbers ?? null;
          entry.analysis = presetAnalysis(event);
          this.applyLevel(entry);
          this.keepProjectm(entry);
          this.logger.debug('projectM preset', { monitor: entry.monitor.name, instance: entry.instance.name, file: event.file, loadMs: event.load_ms });
          this.onState();
          const { notify, presetPath } = entry.instance.projectm ?? {};
          if (notify) {
            this.onPreset({
              monitor: entry.monitor, rating: event.rating ?? null,
              info: presetInfo(event.file, projectmPresetPath(presetPath), name), ...presetAnalysis(event)
            });
          }
        } else if (event.event === 'stats') {
          entry.unanswered = 0;
          if (Number.isFinite(event.fps)) entry.projectm = { ...entry.projectm, fps: event.fps };
        } else if (event.event === 'paused') {
          // milkglass (0.8) stops drawing where no one sees it, or goes on
          this.logger.debug('Visualizer pauses', { monitor: entry.monitor.name, instance: entry.instance.name, on: event.on, why: event.why });
        } else if (event.event === 'lock') {
          entry.projectm = { ...entry.projectm, locked: event.on === true };
          this.keepProjectm(entry);
          this.onState();
        } else if (event.event === 'rating' && typeof event.file === 'string') {
          if (entry.projectm?.file === event.file) {
            entry.projectm.rating = event.rating ?? null;
            this.onState();
          }
        } else if (event.event === 'slow' || event.event === 'dropped') {
          this.logger.info(event.event === 'slow' ? 'projectM preset too slow, moving on' : 'projectM preset too slow again, not shown any more',
            { monitor: entry.monitor.name, instance: entry.instance.name, file: event.file, frameMs: event.frame_ms });
        } else if (event.event === 'reload') {
          errors.length = 0;
          entry.adapter.reloadConfirmed?.(event.id, entry.monitor.name);
          // Before glava 1.49 a reload forgot that it was idle: no `idle off` follows, and an `on` does if it still is
          if (entry.idle && !entry.adapter.has?.('idleKept')) {
            entry.idle = false;
            this.placeMonitor(entry.monitor.name).catch(error => this.logger.warn('Cannot place the visualizer window', { instance: entry.instance.name, error: error.message }));
          }
        } else if (event.event === 'reload_failed') {
          const running = entry.adapter.reloadFailed?.(entry.monitor.name);
          entry.reloadFailed = { errors: [...errors], module: running?.module };
          this.logger.error('Visualizer settings did not compile; it keeps the ones it had', {
            monitor: entry.monitor.name, instance: entry.instance.name, module: running?.module, errors: [...errors]
          });
          errors.length = 0;
        }
      }
    });
  }

  keepProjectm({ key, projectm, instance }) {
    if (projectm.file) this.projectmKept.set(key, { file: projectm.file, locked: projectm.locked ?? false, presetPath: instance.projectm?.presetPath, start: instance.projectm?.start });
  }

  // Tells a running sleeve page about a change (SleevePages)
  display(entry, change) {
    return this.sleeve.display(entry, change);
  }

  // Writes colors to an instance's stdin, after any earlier writes; resolves once written, or once the pipe is full
  // (written). An adapter's
  // colorLines gives its own lines, which need no pacing; otherwise GLava's, one line per value (see PIPE_GAP_MS).
  sendColors(entry, colors) {
    entry.colors = colors;
    entry.shown = colors;
    // GLava is not reading (one before 1.16.5 stops while hidden): the newest colors go out once it drains
    if (entry.blocked) {
      entry.stale = true;
      return this.written(entry);
    }
    const own = entry.adapter.colorLines?.(colors, entry.instance);
    if (own?.length) entry.told = true;
    const lines = own ?? Object.entries(colors).map(([name, value]) => `${name} = ${value}\n`);
    // A glava that takes lines written together (batchesLines) gets them in one write
    const paced = !own && !entry.adapter.batchesLines;
    entry.writing = entry.writing.then(async () => {
      for (const line of paced ? lines : [lines.join('')].filter(Boolean)) {
        if (!entry.child.stdin || entry.child.stdin.destroyed || entry.colors !== colors) return;
        await this.pipeWrite(entry, line);
        if (paced) await sleep(this.pipeGap);
      }
    });
    return this.written(entry);
  }

  // Sends colors as sendColors does, fading from the ones sent last over the instance's palette.transition: one step
  // of every value per line gap, so about 10 steps a second, 5 for a gradient (fg and fg2). Only GLava's piped colors
  // fade; a newer send or fade cuts it short. Resolves once written, or once the pipe is full.
  // From the colors showing (a fade cut short leaves them partway), over palette.transition unless seconds says
  fadeColors(entry, colors, { seconds = entry.instance.palette?.transition ?? 0, from = entry.shown ?? entry.colors } = {}) {
    const names = Object.keys(colors);
    const fades = seconds > 0 && from && !entry.adapter.colorLines && names.every(name => HEX.test(from[name] ?? '') && HEX.test(colors[name]));
    if (!fades || entry.blocked) return this.sendColors(entry, colors);
    entry.colors = colors;
    const at = (name, step, steps) => (step === steps ? colors[name] : mixHex(from[name], colors[name], step / steps));
    const value = (name, step, steps) => {
      entry.shown = { ...entry.shown, [name]: at(name, step, steps) };
      return `${name} = ${entry.shown[name]}\n`;
    };
    // Every value of a step in one write for a glava that takes them together, FADE_STEP_MS apart; else one line per gap
    if (entry.adapter.batchesLines) {
      const steps = Math.max(1, Math.round((seconds * 1000) / this.fadeStep));
      return this.queueFade(entry, async between => {
        for (let step = 1; step <= steps; step++) {
          await between();
          if (!entry.child.stdin || entry.child.stdin.destroyed || entry.colors !== colors) return;
          await this.pipeWrite(entry, names.map(name => value(name, step, steps)).join(''));
          if (step < steps) await sleep(this.fadeStep);
        }
      });
    }
    const steps = Math.max(1, Math.round((seconds * 1000) / (this.pipeGap * names.length)));
    return this.queueFade(entry, async between => {
      for (let step = 1; step <= steps; step++) {
        for (const name of names) {
          // A GLava before batchesLines reads one line a frame
          if (await between()) await sleep(this.pipeGap);
          if (!entry.child.stdin || entry.child.stdin.destroyed || entry.colors !== colors) return;
          await this.pipeWrite(entry, value(name, step, steps));
          await sleep(this.pipeGap);
        }
      }
    });
  }

  // What a caller of sendColors, fadeColors or sendCommands waits for: the writes queued so far, or only until the
  // pipe is found full. A GLava that stops reading (one before 1.16.5 while hidden) keeps it full for as long as it
  // is hidden, and the callers include the daemon's queue (a song's cover colors, the automatic preset's samples): it
  // must not wait for GLava to show again. The writes still go out in order once it drains, the newest colors last.
  // writes: the ones to wait for, the queue by default
  written(entry, writes = entry.writing) {
    if (entry.blocked) return Promise.resolve();
    return new Promise(resolve => {
      const waiters = (entry.waiters ??= new Set());
      const done = () => {
        waiters.delete(resolve);
        resolve();
      };
      waiters.add(resolve);
      writes.then(done, done);
    });
  }

  // Writes to GLava's pipe. When the pipe is full, Node would queue every later write in memory and GLava would
  // apply the backlog at once, so it waits for the pipe to drain (or close) instead, while sendColors only records
  // the newest colors; once drained, those are sent, and the write that waited sees it was superseded.
  async pipeWrite(entry, text) {
    const { stdin } = entry.child;
    if (stdin.write(text) !== false) return;
    entry.blocked = new Promise(resolve => {
      const done = () => {
        for (const event of ['drain', 'close', 'error']) stdin.off(event, done);
        resolve();
      };
      for (const event of ['drain', 'close', 'error']) stdin.on(event, done);
    });
    // Whoever waits for these writes goes on (written)
    for (const resolve of entry.waiters ?? []) resolve();
    entry.waiters?.clear();
    await entry.blocked;
    entry.blocked = null;
    if (entry.stale) {
      entry.stale = false;
      this.sendColors(entry, entry.colors);
    }
  }

  // What an instance's pipe gets now: the wallpaper's colors when known, else the configured ones; with
  // palette.source: cycle, the configured ones with the hue turned. Every cycling instance turns from the same
  // start, so they show the same hue.
  // A GLava background (glava 1.17.1) goes with them, the cycle's turn left out of it.
  pipedColors(entry) {
    const { instance } = entry;
    let colors;
    if (instance.palette?.source !== 'cycle') colors = this.colorsFor(entry.monitor, instance, entry.geometry) ?? instance.pipe ?? (entry.adapter.bindsColors ? defaultPipe(instance.module) : null);
    else {
      this.cycleStart ??= this.now();
      const period = instance.palette.cycle * 1000;
      colors = turnHue(instance.pipe, (((this.now() - this.cycleStart) % period) / period) * 360);
    }
    // GLava draws the palette itself (GlavaVisualizer.palettePlan): its colors are not written
    if (entry.adapter.drawsPalette) colors = withoutKeys(colors ?? {}, ['fg', 'fg2']);
    // A bound fg2 keeps its last value: one color is sent as both, so going from two colors to one needs no restart
    if (entry.adapter.bindsColors && colors?.fg) {
      // Only to a module that reads it (GlavaVisualizer.pipedColorNames): a value for an unbound name is not taken
      const names = entry.adapter.pipedColorNames?.(instance);
      colors = { ...colors, fg2: colors.fg2 ?? colors.fg };
      if (names) colors = withoutKeys(colors, ['fg', 'fg2'].filter(name => !names.includes(name)));
    }
    const tint = this.tintFor(instance);
    if (tint) colors = Object.fromEntries(Object.entries(colors).map(([name, value]) => [name, HEX.test(value) ? towards(value, tint.color, tint.amount) : value]));
    return entry.adapter.pipesBackground ? { ...colors, background: this.backgroundFor(entry) } : colors;
  }

  // Whether an entry's colors are piped: configured or sampled ones, or (glava 1.35) every GLava instance's
  pipesColors(entry) {
    return Boolean(entry.instance.pipe || entry.adapter.bindsColors);
  }

  // A GLava instance's background as #rrggbbaa: its color, or for auto and muted the veil worked out from the
  // wallpaper under the window (the default veil until that is sampled), with its strength
  backgroundFor(entry) {
    const background = entry.instance.background ?? 'transparent';
    // Bound always from glava 1.35: none is sent as clear, so going back to none needs no restart
    if (background === 'transparent') return '#00000000';
    const strength = veilStrength(background);
    if (strength === null) return background;
    return scaleVeil(this.veilFor(entry.monitor, entry.geometry, null, veilKind(background)) ?? DEFAULT_VEIL, strength);
  }

  // The tint palette.tint gives an instance now ({ color, amount }), or null outside its hours
  tintFor(instance) {
    const minute = minuteOfDay(this.now());
    return instance.palette?.tint?.find(item => inTimeRange(minute, timeRange(item.time))) ?? null;
  }

  // A timer for the next start or end of any instance's tint, fading the colors over TINT_FADE_SECONDS then; set again
  // with every change of what runs (noteWallpaper)
  scheduleTint() {
    clearTimeout(this.tintTimer);
    this.tintTimer = null;
    const ranges = (this.settings?.instances ?? []).flatMap(instance => (instance.palette?.tint ?? []).map(item => item.time));
    const wait = this.active && !this.stopping ? untilNextBoundary(ranges, this.now()) : null;
    if (wait === null) return;
    this.tintTimer = setTimeout(() => this.retint(), wait + TINT_MARGIN_MS);
    this.tintTimer.unref?.();
  }

  // Fades every monitor's colors to the tint that holds now, and sets the timer for the next: at a tint's start or end,
  // and when the daemon finds the clock jumped (after a suspend the timer fires late)
  retint() {
    clearTimeout(this.tintTimer);
    this.tintTimer = null;
    if (!this.active || this.stopping) return;
    Promise.all([...this.monitors.keys()].map(name => this.recolor(name, { seconds: TINT_FADE_SECONDS })))
      .catch(error => this.logger.warn('Visualizer tint failed', { error: error.message }))
      .finally(() => this.scheduleTint());
  }

  // A new song: each running GLava instance with palette.song_pulse brightens by it toward white and fades back to
  // its colors over PULSE_SECONDS (a cycling one is left alone, its steps would cut the pulse short)
  pulse() {
    const pulsing = [...this.entries.values()].filter(entry => this.current(entry) && entry.instance.pipe && pulses(entry.instance) && !entry.adapter.colorLines);
    return Promise.all(pulsing.map(entry => {
      const colors = this.pipedColors(entry);
      const amount = entry.instance.palette.songPulse;
      const bright = Object.fromEntries(Object.entries(colors).map(([name, value]) => [name, name !== 'background' && HEX.test(value) ? towards(value, '#ffffff', amount) : value]));
      this.logger.info('Visualizer song pulse', { monitor: entry.monitor.name, instance: entry.instance.name });
      return this.fadeColors(entry, colors, { from: bright, seconds: this.pulseSeconds });
    }));
  }

  startCycle() {
    if (this.cycleTimer) return;
    this.cycleTimer = setInterval(() => this.cycleColors(), this.cycleStep);
    this.cycleTimer.unref?.();
  }

  // The turn's start stays, so a preset switch between looks that cycle (the screensaver's two) keeps the hue going
  stopCycle() {
    clearInterval(this.cycleTimer);
    this.cycleTimer = null;
  }

  // The next instance that cycles starts again from its configured colors (the screensaver on entering)
  resetCycle() {
    this.cycleStart = null;
  }

  // One step of palette.source: cycle for every instance with it; stops once none runs
  cycleColors() {
    const cycling = [...this.entries.values()].filter(entry => entry.instance.pipe && entry.instance.palette?.source === 'cycle' && !entry.adapter.drawsPalette);
    if (!cycling.length) {
      this.stopCycle();
      return Promise.resolve();
    }
    return Promise.all(cycling.map(entry => this.sendColors(entry, this.pipedColors(entry))));
  }

  // Asks colorsFor again for the instances on a monitor that take their colors from the wallpaper, and any
  // `auto` backgrounds there, after the
  // daemon loads a new item there or samples it; resolves once the new colors are written
  recolor(name, fade = {}) {
    const changed = this.monitorEntries(name).flatMap(entry => {
      // The lyric colors after the veil, which they are worked out against
      const veil = [...this.reveil(entry), ...this.sleeve.relyric(entry)];
      // A cycling instance changes with every step anyway
      if (!this.pipesColors(entry) || entry.instance.palette?.source === 'cycle') return veil;
      const colors = this.pipedColors(entry);
      if (JSON.stringify(colors) === JSON.stringify(entry.colors)) return veil;
      this.logger.info('Visualizer colors', { monitor: name, instance: entry.instance.name, colors });
      return [...veil, this.fadeColors(entry, colors, fade)];
    });
    return Promise.all(changed);
  }

  // Works out a sleeve `auto` background again (SleevePages); a list of what to wait for
  reveil(entry) {
    return this.sleeve.reveil(entry);
  }

  // Whether an instance or an overlay on the monitor takes its colors from the wallpaper (overlays always do): a
  // wallpaper palette, a veil worked out from it (auto, muted), or a cover palette, which falls back to it without a
  // cover and keeps its colors readable over it
  wantsWallpaperColors(name) {
    const monitor = this.monitors.get(name);
    if (!monitor) return false;
    return this.overlaysOn(name).length > 0 || (this.settings?.instances ?? []).some(instance => (['wallpaper', 'cover'].includes(instance.palette?.source) || veilStrength(instance.sleeve?.background) !== null
      || wallpaperLyrics(instance.sleeve)
      || veilStrength(instance.background) !== null) && this.wanted(instance, monitor));
  }

  // Whether an instance on the monitor draws a veil worked out from the wallpaper
  wantsVeil(name) {
    const monitor = this.monitors.get(name);
    if (!monitor || !this.active) return false;
    return (this.settings?.instances ?? []).some(instance => (veilStrength(instance.sleeve?.background) !== null || veilStrength(instance.background) !== null) && this.wanted(instance, monitor));
  }

  // Running instances of a monitor, in the section's order
  monitorEntries(name) {
    return (this.settings?.instances ?? [])
      .map(instance => this.entries.get(entryKey(name, instance.name)))
      .filter(entry => entry && this.current(entry));
  }

  // Finds an instance's window, then places every window of the monitor found so far. Each instance searches by itself,
  // so a slow one (sleeve's takes about twice GLava's, far longer on a busy machine) does not leave the others under the wallpaper.
  async findAndPlace(entry) {
    entry.window = await this.findWindow(entry.adapter.title(entry.monitor), entry);
    entry.searched = true;
    if (entry.window && entry.adapter.moves) {
      await Promise.resolve(this.exec('xdotool', ['windowmove', String(entry.window), String(entry.geometry.x), String(entry.geometry.y)]))
        .catch(error => this.logger.warn('Cannot move the visualizer window', { instance: entry.instance.name, error: error.message }));
    }
    // GLava before 1.12.1 keeps one line of what piled up on stdin before it began reading, so the later values of the
    // first write are lost and would stay unset (a gradient fades to nothing); with its window up it reads them all
    if (entry.window && entry.colors && !entry.adapter.colorLines && !entry.adapter.batchesLines) this.sendColors(entry, entry.colors);
    return this.placeMonitor(entry.monitor.name);
  }

  placeMonitor(name) {
    const previous = this.placing.get(name) ?? Promise.resolve();
    const next = previous.then(() => this.place(name));
    this.placing.set(name, next.catch(() => {}));
    return next;
  }

  // Sets each instance's opacity and stacks the monitor's instances and overlays above its wallpaper, then
  // checks again once GLava has had time to lower itself. The order, bottom to top: the wallpaper, overlays
  // marked 'below', the instances in layerOrder, overlays marked 'above'. Without a running
  // wallpaper GLava stays at the bottom, over the bare root window, and a monitor with sleeve is stacked from
  // the bottom in the same order. Resolves to whether they ended up in order
  // (or no wallpaper runs); false when there is nothing to place.
  async place(name) {
    const entries = this.monitorEntries(name);
    try {
      // Those searched for and not found get another look; ones still being searched for join when they are found
      const lost = entries.filter(entry => entry.searched && !entry.window);
      for (const entry of lost) entry.window = await this.findWindow(entry.adapter.title(entry.monitor), entry);
      const missing = lost.filter(entry => !entry.window && this.current(entry));
      for (const entry of missing) this.logger.warn('Visualizer window not found, cannot place it', { monitor: name, instance: entry.instance.name });
      const placed = entries.filter(entry => entry.window && this.current(entry));
      return await this.x11(async x => {
        const overlays = await this.findOverlays(name, x);
        // Found overlays are watched even where nothing is stacked, so their going is seen
        for (const overlay of overlays) this.stacked.add(overlay.window);
        if (!placed.length && !overlays.length) return false;
        this.noteCompositor(await x.hasCompositor());
        // A window appearing soon after a preset switch starts unseen and fades in with the rest
        const arriving = placed.filter(entry => !entry.fadedIn && this.now() < this.fadeInUntil);
        for (const entry of arriving) {
          entry.fadedIn = true;
          entry.fadeLevel = 0;
        }
        for (const entry of [...placed]) {
          try {
            await x.setOpacity(entry.window, this.opacityOf(entry));
            // A compositor's shadow would outline the window's whole rectangle, not what it draws
            await x.setNoShadow(entry.window);
          } catch (error) {
            // One that closed meanwhile is left out, and looked for again at the next placement
            if (!windowGone(error)) throw error;
            placed.splice(placed.indexOf(entry), 1);
            missing.push(entry);
            entry.window = null;
          }
        }
        // One appearing after the switch's own fade-in began fades in by itself
        if (arriving.length && !this.fadeReloading) this.fade(arriving, 1, (this.settings?.fadeMs ?? 0) / 2, this.fadeRun).catch(() => {});
        const wallpaper = await this.wallpaperWindow(name, x);
        // GLava lowers itself, but sleeve and projectM stay where they map, over every other window, unless it is placed. A
        // wallpaper whose window is not found yet is not the same as none: lowering would put sleeve beneath it.
        if (!wallpaper && (this.screens.has(name) || !placed.some(entry => entry.instance.engine !== 'glava'))) return !missing.length;
        const inOrder = layerOrder(placed.map(entry => entry.instance)).map(instance => placed.find(entry => entry.instance === instance));
        const layers = [
          ...overlays.filter(overlay => overlay.position === 'below').map(overlay => ({ window: overlay.window })),
          ...inOrder.map(entry => ({ window: entry.window, entry })),
          ...overlays.filter(overlay => overlay.position === 'above').map(overlay => ({ window: overlay.window }))
        ];
        const stack = async () => {
          let sibling = wallpaper;
          for (const layer of layers) {
            if (sibling) await x.stackAbove(layer.window, sibling);
            else await x.lower(layer.window);
            sibling = layer.window;
          }
        };
        for (const id of [wallpaper, ...placed.map(entry => entry.window)]) if (id) this.stacked.add(id);
        // With the watcher a later move (GLava lowering itself) comes as an event and places again, so there is no
        // waiting to look; and windows already in order are left alone, since restacking them would be reported
        // as a change too and place again without end
        if (this.windows.connected) {
          if (!await this.inOrder(x, wallpaper, layers)) await stack();
          return !missing.length;
        }
        await stack();
        await sleep(this.settleDelay);
        let sibling = wallpaper;
        for (const layer of layers) {
          if (layer.entry && !this.current(layer.entry)) return false;
          if (sibling && !await x.isAbove(layer.window, sibling)) {
            await stack();
            break;
          }
          sibling = layer.window;
        }
        return !missing.length;
      });
    } catch (error) {
      this.logger.warn('Failed to place the visualizer above the wallpaper', { monitor: name, error: error.message });
      return false;
    }
  }

  // Whether layers already stand bottom to top above the wallpaper, or from the bottom of the stack without one
  async inOrder(x, wallpaper, layers) {
    if (!layers.length) return true;
    if (!wallpaper && !await x.isLowest(layers[0].window)) return false;
    let sibling = wallpaper;
    for (const layer of layers) {
      if (sibling && !await x.isAbove(layer.window, sibling)) return false;
      sibling = layer.window;
    }
    return true;
  }

  // The watcher saw a change ('overlay' or 'layer', X11Watcher.js): every monitor is placed again shortly, looking
  // for overlays on those without instances too, as `backdrop restack` does. Windows of earlier placements are
  // forgotten first, so ones gone or no longer stacked stop being watched.
  windowsChanged(kind) {
    if (this.stopping || this.watchTimer) return;
    if (this.now() < this.watchPausedUntil) return;
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null;
      if (this.stopping) return;
      const now = this.now();
      this.watchPlacements = this.watchPlacements.filter(time => now - time < WATCH_LIMIT_WINDOW_MS);
      this.watchPlacements.push(now);
      if (this.watchPlacements.length > WATCH_LIMIT) {
        this.watchPausedUntil = now + WATCH_PAUSE_MS;
        this.watchPlacements = [];
        this.logger.warn('Windows keep moving out of order; not following window changes for a while', { pause: WATCH_PAUSE_MS, kind });
        return;
      }
      this.stacked = new Set();
      this.restackAll({ scan: true }).catch(error => this.logger.warn('Restacking after a window change failed', { error: error.message }));
    }, this.watchDebounce);
  }

  // Logs when the compositor goes missing or comes back; checked on every placement, since with i3 the
  // compositor often starts after the daemon
  noteCompositor(present) {
    if (present === this.compositor) return;
    if (!present) this.logger.warn('No compositor runs: the visualizer\'s transparency shows black (start picom or another compositor)');
    else if (this.compositor === false) this.logger.info('A compositor runs again');
    this.compositor = present;
  }

  // After the daemon starts a wallpaper. xwinwrap lowers itself, which already leaves the instances above it;
  // placing again keeps that true whatever order the windows mapped in.
  // A monitor without instances is only looked at for overlays when asked to (scan) or when it had some at
  // the last look, so a daemon without visualizers or overlays never opens an X connection.
  restack(name, { scan = false } = {}) {
    if (!this.monitorEntries(name).length && !scan && !this.overlays.get(name)?.length) return Promise.resolve(false);
    return this.placeMonitor(name);
  }

  // scan: also every monitor without instances, for overlays (`backdrop restack`, which overlay programs
  // run when their window maps or moves between above and below)
  restackAll({ scan = false } = {}) {
    const names = new Set([
      ...[...this.entries.values()].map(entry => entry.monitor.name),
      ...[...this.overlays.keys()].filter(name => this.overlays.get(name).length),
      ...(scan ? this.monitors.keys() : [])
    ]);
    return Promise.all([...names].map(name => this.restack(name, { scan })));
  }

  // The overlays whose center lies on the monitor, remembered for overlaysOn(); onOverlays is told when
  // the monitor's set changes (so the daemon samples the wallpaper for their colors and writes its state).
  // A failed look leaves the monitor without overlays.
  async findOverlays(name, x) {
    const monitor = this.monitors.get(name);
    let overlays = [];
    try {
      if (monitor) overlays = (await x.overlays()).filter(overlay => onMonitor(overlay.geometry, monitor));
      // In the order they are stacked (below the instances, then above), not as they happened to map
      overlays = [...overlays.filter(overlay => overlay.position === 'below'), ...overlays.filter(overlay => overlay.position !== 'below')];
    } catch (error) {
      this.logger.warn('Failed to look for overlay windows', { monitor: name, error: error.message });
    }
    const key = list => JSON.stringify(list.map(({ window, position, geometry }) => [window, position, geometry]));
    const previous = this.overlays.get(name) ?? [];
    this.overlays.set(name, overlays);
    if (key(previous) !== key(overlays)) {
      this.logger.info(overlays.length ? 'Overlays found' : 'Overlays gone', {
        monitor: name, overlays: overlays.map(({ window, name: title, position }) => ({ window, name: title, position }))
      });
      try {
        this.onOverlays(name);
      } catch (error) {
        this.logger.warn('Overlay change handling failed', { monitor: name, error: error.message });
      }
    }
    return overlays;
  }

  // The overlays found on a monitor at its last placement, bottom to top: { window, name, position, geometry }
  overlaysOn(name) {
    return this.overlays.get(name) ?? [];
  }

  // Whether entry is still a running instance
  current(entry) {
    return !this.stopping && this.entries.get(entry.key) === entry && !entry.failed
      && entry.child.exitCode === null && entry.child.signalCode === null;
  }

  async findWindow(title, entry) {
    // An adapter that knows its window another way (lavfi: mpv's window-id, inside xwinwrap's top-level window)
    if (entry.adapter.windowOf) {
      for (let attempt = 0; attempt < this.windowAttempts && this.current(entry); attempt++) {
        const id = await entry.adapter.windowOf(entry.monitor);
        const top = id ? await this.x11(x => x.topLevel(id)).catch(() => null) : null;
        if (top) return top;
        await sleep(this.windowDelay);
      }
      return null;
    }
    // What GLava printed, waited for as long as the search would take; without it (an exit, or nothing in that time)
    // the search below, which also serves a later look
    if (entry.printed) {
      const wait = this.windowAttempts * this.windowDelay;
      const id = await Promise.race([entry.printed, sleep(wait).then(() => null)]);
      if (id) return id;
    }
    const pattern = `^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
    // A sleeve start takes about 2 s, twice GLava's, and longer on a busy machine
    const attempts = this.windowAttempts * (entry.instance.engine === 'sleeve' ? SLEEVE_WINDOW_FACTOR : 1);
    for (let attempt = 0; attempt < attempts && this.current(entry); attempt++) {
      try {
        const search = entry.adapter.search?.(entry.child) ?? ['search', '--name', pattern];
        const id = (await this.exec('xdotool', search)).trim().split('\n')[0];
        if (id) return Number(id);
      } catch {
        // xdotool exits 1 until the window exists
      }
      await sleep(this.windowDelay);
    }
    return null;
  }

  // The wallpaper's top-level window on a monitor (xwinwrap's, holding mpv's), or null without a wallpaper
  async wallpaperWindow(name, x) {
    for (let attempt = 0; attempt < this.windowAttempts; attempt++) {
      const { client, window: outer } = this.screens.get(name) ?? {};
      if (!client) return null;
      // xwinwrap's window, which the daemon learns as it starts: mpv opens its own in it with the first frame, and
      // answers nothing for the second that takes
      if (outer > 0 && await x.topLevel(outer).catch(() => null) === outer) return outer;
      const id = await client.getProperty('window-id').catch(() => null);
      if (id) return x.topLevel(id);
      await sleep(this.windowDelay);
    }
    return null;
  }

  async handleExit(entry, code, signal) {
    const { name } = entry.monitor;
    const instance = entry.instance.name;
    if (this.stopping || this.entries.get(entry.key) !== entry) return;
    const now = this.now();
    entry.restarts = entry.restarts.filter(time => now - time < RESTART_WINDOW_MS);
    const output = entry.output.join('\n') || undefined;
    if (entry.instance.engine === 'sleeve' && code === SLEEVE_NO_RETRY) {
      this.giveUp(entry, 'sleeve cannot start, giving up on it until reload', { monitor: name, instance, output });
      return;
    }
    if (entry.adapter.exitIsConfigError?.(code)) {
      // The first error GLava named (--status-fd), with its file and line, over its last line of output
      this.giveUp(entry, 'GLava rejects its settings, giving up on it until reload', { monitor: name, instance, code, output,
        errors: entry.statusErrors?.length ? entry.statusErrors : undefined }, entry.statusErrors?.[0]);
      return;
    }
    if (entry.restarts.length >= MAX_RESTARTS) {
      this.giveUp(entry, 'Visualizer keeps exiting, trying it again later', { monitor: name, instance, code, signal, output, minutes: Math.round(this.giveUpRetry / 60_000) });
      this.retryLater(entry);
      return;
    }
    entry.restarts.push(now);
    // Its preset may be what it exits over
    this.projectmKept.delete(entry.key);
    this.logger.warn('Visualizer exited, restarting', { monitor: name, instance, code, signal, output });
    await sleep(this.restartDelay);
    if (this.stopping || this.entries.get(entry.key) !== entry) return;
    try {
      this.start(entry.monitor, entry.instance, entry.geometry, entry.restarts);
    } catch (error) {
      entry.failed = true;
      this.logger.error('Failed to restart visualizer', { monitor: name, instance, error: error.message });
    }
  }

  // One that kept exiting (a graphics reset, a resume) is started again after giveUpRetry, unless it went meanwhile
  retryLater(entry) {
    setTimeout(() => this.retryEntry(entry), this.giveUpRetry).unref?.();
  }

  retryEntry(entry) {
    if (this.stopping || !entry.failed || this.entries.get(entry.key) !== entry) return false;
    this.logger.info('Starting a visualizer given up on again', { monitor: entry.monitor.name, instance: entry.instance.name });
    try {
      this.start(entry.monitor, entry.instance, entry.geometry);
    } catch (error) {
      this.logger.error('Failed to restart visualizer', { monitor: entry.monitor.name, instance: entry.instance.name, error: error.message });
      this.retryLater(entry);
      return false;
    }
    // A look that hides the wallpaper does again
    this.noteWallpaper();
    return true;
  }

  // `backdrop retry`: every instance given up on, now, on one monitor or all. Returns how many were started.
  retryFailed(monitor = null) {
    return [...this.entries.values()].filter(entry => entry.failed && (monitor === null || entry.monitor.name === monitor))
      .filter(entry => this.retryEntry(entry)).length;
  }

  // An instance that will not run until the settings or the system change, or for a while (retryLater): logged, its last output line kept for
  // state.json as its error, and a desktop notification (display.notify) once per instance and error until reload,
  // since a stopped visualizer otherwise only shows in the daemon's log
  giveUp(entry, message, meta, error = null) {
    entry.failed = true;
    entry.error = error || entry.output.at(-1)?.trim() || message;
    this.logger.error(message, meta);
    this.noteWallpaper();
    const key = `${entry.instance.name}\n${entry.error}`;
    if (this.failureNotified.has(key)) return;
    this.failureNotified.add(key);
    if (notifyMode(this.config.get().display ?? {}) === 'off') return;
    const what = message.replace(/, (giving up on it until reload|trying it again later)$/, '');
    const next = message.endsWith('later') ? 'It is tried again later, or now with backdrop retry.' : 'Fix it, then run backdrop visualizer reload.';
    void notifyLoad(`Visualizer ${entry.instance.name} stopped (${what}): ${entry.error}. ${next}`,
      { logger: this.logger });
  }

  // Callers remove the entry from the map first, so its exit is not taken for a crash
  async stopEntry({ child }) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    this.killGroup(child, 'SIGTERM');
    if (!await settlesWithin(exited, this.stopGrace)) this.killGroup(child, 'SIGKILL');
  }

  killGroup(child, signal) {
    try {
      this.kill(-child.pid, signal);
    } catch {
      // already exited
    }
  }

  // Asks each milkglass how it does, and kills one that did not answer before: hung in its driver or a preset, it would
  // stay on the desktop as a still picture. handleExit starts it again
  checkFrozen() {
    if (this.stopping) return;
    for (const entry of this.entries.values()) {
      if (!entry.adapter.takesCommands || !this.current(entry)) continue;
      if ((entry.unanswered ?? 0) >= FROZEN_CHECKS) {
        this.logger.error('milkglass is not responding, restarting', { monitor: entry.monitor.name, instance: entry.instance.name, file: entry.projectm?.file });
        this.killGroup(entry.child, 'SIGKILL');
        continue;
      }
      entry.unanswered = (entry.unanswered ?? 0) + 1;
      this.sendCommands(entry, ['stats']);
    }
  }

  async stopAll() {
    // sync starts it again if an instance is still wanted
    this.sleeved?.stop();
    this.stopCycle();
    clearTimeout(this.tintTimer);
    this.tintTimer = null;
    const entries = [...this.entries.values()];
    this.entries.clear();
    await Promise.all(entries.map(entry => this.stopEntry(entry)));
  }

  // Re-reads the section (the daemon has already reloaded the config) and starts over; a preset or on/off
  // switched from the command line stays
  async reload() {
    this.failureNotified.clear();
    await this.stopAll();
    await this.configure();
    await this.sync();
  }

  async stop() {
    this.stopping = true;
    this.windows.stop();
    clearTimeout(this.watchTimer);
    this.watchTimer = null;
    this.shots.stop();
    this.audio.watcher?.stop();
    clearTimeout(this.elsewhereTimer);
    this.noteMusicDim();
    await this.stopAll();
    this.resetCycle();
    if (this.channelsMade) {
      await this.channelSources.release(this.settings?.source ?? 'auto');
      this.channelsMade = false;
    }
  }

  // For state.json: the instances on a monitor, in the section's order
  describe(name) {
    return (this.settings?.instances ?? []).flatMap(instance => {
      const entry = this.entries.get(entryKey(name, instance.name));
      if (!entry) return [];
      return [{
        instance: instance.name, engine: instance.engine ?? this.settings.engine, module: instance.module, pid: entry.child.pid,
        running: !entry.failed, ...(entry.failed ? { error: entry.error } : {}), geometry: formatGeometry(entry.geometry),
        // The colors last sent from the wallpaper or the config, with palette.source: wallpaper, or the turned ones with cycle
        // and with a piped background, which changes with the wallpaper under it
        ...(['wallpaper', 'cover', 'cycle'].includes(instance.palette?.source) || entry.adapter.pipesBackground ? { colors: entry.colors } : {}),
        // The projectM preset milkglass shows, which only it says
        ...(entry.adapter.takesCommands ? { projectm: this.describeProjectm(entry) } : {})
      }];
    });
  }

  // The projectM preset milkglass shows on a monitor, with what it found about it: { preset, rating, traits, colors, numbers
  // (null when not analyzed) }; null for none
  projectmOn(name) {
    const entry = (this.settings?.instances ?? []).map(instance => this.entries.get(entryKey(name, instance.name)))
      .find(item => item && !item.failed && item.adapter.takesCommands && item.projectm?.file);
    if (!entry) return null;
    const { traits, colors } = entry.analysis ?? {};
    return { preset: presetName(entry.projectm), rating: entry.projectm.rating ?? null, traits, colors, numbers: entry.numbers ?? null };
  }

  // The files of the projectM presets on a monitor, by the name their instance has in its look: { name: file }
  projectmFiles(monitor) {
    return Object.fromEntries([...this.entries.values()]
      .filter(entry => entry.monitor.name === monitor && !entry.failed && entry.adapter.takesCommands && entry.projectm?.file)
      .map(({ instance, projectm }) => [instance.name.replace(`@${monitor}`, ''), projectm.file]));
  }

  // For state.json: the projectM preset showing and what can be done about it
  describeProjectm({ projectm, adapter, instance }) {
    const file = projectm?.file ?? null;
    return {
      preset: file && presetName(projectm), file, locked: projectm?.locked ?? false,
      ...(projectm?.fps === undefined ? {} : { fps: projectm.fps }),
      ...(projectm?.problem ? { problem: projectm.problem } : {}),
      ...(adapter.looks ? { looks: true } : {}), ...(adapter.scales ? { scales: true } : {}), ...(adapter.deals ? { deals: true } : {}),
      ...(adapter.retries ? { retries: true } : {}), ...(adapter.plays ? { plays: true } : {}),
      ...(adapter.rates ? { rating: projectm?.rating ?? null, undo: this.projectmRated.some(item => item.instance === instance.name) } : {})
    };
  }

  // For state.json: whether the section enables it, its error, preset and instances, whether it waits for
  // sound, and the reload generation
  summary() {
    return {
      enabled: this.enabled, error: this.error, generation: this.generation,
      // The last screenshot asked for (PresetShots.take): { preset, taken, reason }, or null
      shot: this.shots?.last ?? null,
      preset: this.settings?.preset ?? null,
      // The preset chosen, under visualizer.preset_elsewhere's while that shows
      chosen: this.elsewhere ? (this.presetOverride === undefined ? this.config.get().visualizer?.preset ?? null : this.presetOverride) : this.settings?.preset ?? null,
      presets: this.settings?.presets ?? [],
      instances: (this.settings?.instances ?? []).map(instance => instance.name),
      silenced: this.silenced,
      suspended: this.suspended,
      hidesWallpaper: this.hidesWallpaper,
      // The monitors whose look hides the wallpaper (a monitor's own preset may, beside the one for every monitor)
      hiddenWallpapers: this.hiddenWallpapers,
      // The monitors given their own preset (setMonitorPreset, else visualizer.monitor_presets), kept while the
      // screensaver shows its look everywhere; state.json monitors have the preset each shows alone
      monitorPresets: this.assignedPresets,
      autoMonitorPresets: this.autoMonitorPresets,
      compositor: this.compositor,
      // Instances that said they draw without the GPU ("monitor/instance"), for backdrop doctor
      software: [...this.entries.values()].filter(entry => entry.software).map(entry => `${entry.monitor.name}/${entry.instance.name}`),
      // How far the wallpaper is dimmed for music now (visualizer.wallpaper_dim), for `backdrop dim`
      musicDim: this.musicDim,
      musicDims: this.musicDims,
      // The visualizer menu's changes, by instance
      live: this.live,
      // The version the followed sleeved gave (a relay server's), which the menu and web page gate options by too
      sleevedVersion: this.sleevedVersion,
      // The relay server's sleeved socket the pages follow, null for this machine's, so doctor asks the right one
      sleevedSocket: this.sleevedRoute?.socket ?? null
    };
  }
}
