import { EVEN_BRIGHTNESS, EVEN_COLOR, presetLevel } from '../display/evening.js';
import os from 'os';
import path from 'path';

// Frames a second milkglass draws at most while the system is busy (the load section), where projectMSDL stops
export const LOAD_FPS = 15;
const PRESETS = '.projectM/presets';
const TEXTURES = '.projectM/textures';
const STATUS_FD = 3;

// milkglass keeps ratings of its presets and skips them (rate, min-rating)
const RATING_VERSION = [0, 2, 0];
// It moves, shows the wallpaper through the dark, tints, hides in silence, deals from folders and blends as it runs
const LOOK_VERSION = [0, 3, 0];
// It draws smaller than its window and stretches that (scale)
const SCALE_VERSION = [0, 4, 0];
// It deals presets by their traits and colors, and ripples under the pointer
const DEAL_VERSION = [0, 6, 0];
// It deals the presets that were too slow again (retry-slow)
const RETRY_VERSION = [0, 7, 0];
// It evens out (level), and says what was measured of a preset
const LEVEL_VERSION = [0, 13, 0];
// It evens out by what it draws as it goes (even)
const EVEN_VERSION = [0, 14, 0];
// It deals the presets of a playlist (playlist)
const PLAYLIST_VERSION = [0, 16, 0];
// Before 0.12 it knew the trait sound by this name, which later ones still take
const OLD_TRAITS = { sound: 'follows the sound', '-sound': '-follows the sound' };
const traitWords = traits => traits.map(trait => OLD_TRAITS[trait] ?? trait).join('|');
// The share of its window milkglass draws at most while the system is busy
export const LOAD_SCALE = 0.5;

const atLeast = (version, wanted) => {
  const part = version.findIndex((number, index) => number !== wanted[index]);
  return part === -1 || version[part] > wanted[part];
};

// Where an instance's presets are: preset_path, or ~/.projectM/presets
export function projectmPresetPath(presetPath, home = os.homedir()) {
  return presetPath ? presetPath.replace(/^~(?=\/|$)/, home) : path.join(home, PRESETS);
}

// What a running milkglass is told, by what the menu asks for
const COMMANDS = { next: 'next', previous: 'previous', lock: 'lock on', unlock: 'lock off', 'retry-slow': 'retry-slow' };

// The lines after which one with no preset to show may have some: they change which it deals
export const REDEALS = /^(traits|playlist|folders|min-rating|rate|retry-slow)\b|^colors$/;

// Whether an instance's settings leave it to milkglass: it is named as the command, or nothing is asked of projectMSDL
// (its own arguments would mean nothing to milkglass)
function mayUseMilkglass({ command, args }) {
  return command ? path.basename(command) === 'milkglass' : args.length === 0;
}

// projectM behind the visualizer adapter: milkglass (github.com/njhoffman/milkglass) when it is installed, which takes
// commands on stdin and writes events, else projectMSDL. projectMSDL has no way to embed or to set its window type, so SDL is
// told to make the window override-redirect, which keeps i3 from tiling it. It also opens centered whatever its
// --left and --top say, so the manager moves it (moves), and its title follows the projectM preset, so the
// window is found by process (search). It is costly on GPU and CPU: fps is the main control.
export class ProjectmVisualizer {
  constructor(settings, instance, { exec } = {}) {
    this.settings = settings;
    this.instance = instance;
    this.exec = exec;
    // milkglass is installed and the settings leave it to it (prepare)
    this.takesCommands = false;
    this.rates = false;
    this.looks = false;
    this.scales = false;
    this.deals = false;
    this.retries = false;
    this.levels = false;
    this.evens = false;
    this.plays = false;
    // Under load (VisualizerManager.setLightened)
    this.lowered = false;
  }

  // milkglass places its own window, says which it is and what it shows
  get moves() {
    return !this.takesCommands;
  }

  get printsWindow() {
    return this.takesCommands;
  }

  get followsStatus() {
    return this.takesCommands;
  }

  // A running milkglass takes a new frame rate at once (VisualizerManager.applyFramerates)
  get liveFramerate() {
    return this.takesCommands;
  }

  framerate() {
    if (!this.takesCommands) return null;
    const { fps } = this.instance.projectm;
    return this.lowered ? Math.min(fps, LOAD_FPS) : fps;
  }

  framerateLine() {
    return `fps ${this.framerate()}`;
  }

  // The share of its window it draws at, at most LOAD_SCALE under load; null for a milkglass that cannot
  scale() {
    if (!this.scales) return null;
    const { scale = 1 } = this.instance.projectm;
    return this.lowered ? Math.min(scale, LOAD_SCALE) : scale;
  }

  // The stdin lines that take a running milkglass from an instance's settings to its new ones; the frame rate goes by
  // applyFramerates
  changeLines(before, after) {
    const changed = key => after.projectm[key] !== before.projectm[key];
    return [
      ...(changed('presetDuration') ? [`duration ${after.projectm.presetDuration}`] : []),
      ...(this.rates && changed('minRating') ? [`min-rating ${after.projectm.minRating ?? 0}`] : []),
      ...(this.looks ? [
        ...(changed('transparency') ? [`transparency ${after.projectm.transparency}`] : []),
        ...(changed('blend') ? [`blend ${after.projectm.blend}`] : []),
        ...(JSON.stringify(after.projectm.folders) === JSON.stringify(before.projectm.folders) ? [] : [`folders ${after.projectm.folders.join('|')}`.trim()]),
        // Turned on, the colors come after it (colorLines)
        ...(changed('tint') && !after.projectm.tint ? ['tint off'] : [])
      ] : []),
      ...(this.deals ? [
        ...(JSON.stringify(after.projectm.traits) === JSON.stringify(before.projectm.traits) ? [] : [`traits ${traitWords(after.projectm.traits)}`.trim()]),
        ...(changed('pointer') ? [`pointer ${after.projectm.pointer}`] : []),
        ...(changed('matchColors') && !after.projectm.matchColors ? ['colors'] : [])
      ] : []),
      ...(this.plays && changed('playlist') ? [`playlist ${after.projectm.playlist ?? ''}`.trim()] : [])
    ];
  }

  // The projectm settings a running one takes by changeLines, its frame rate or the next song: no restart for them
  get liveKeys() {
    return ['fps', 'presetDuration', 'nextOnSong', 'minRating', 'notify', ...(this.looks ? ['transparency', 'tint', 'blend', 'folders'] : []), ...(this.scales ? ['scale'] : []), ...(this.deals ? ['traits', 'matchColors', 'pointer'] : []), ...(this.plays ? ['playlist'] : [])];
  }

  // The stdin lines that tint the presets toward the colors sampled, the darker for their dark parts, and deal those near them
  colorLines(colors, instance = this.instance) {
    const { tint, matchColors } = instance.projectm;
    const found = [colors?.fg, colors?.fg2 ?? colors?.fg].filter(color => /^#[0-9a-f]{6}$/i.test(color ?? ''));
    if (!this.looks || found.length < 2) return [];
    const light = color => [0.299, 0.587, 0.114].reduce((sum, weight, index) => sum + weight * parseInt(color.slice(1 + index * 2, 3 + index * 2), 16), 0);
    found.sort((a, b) => light(a) - light(b));
    return [
      ...(tint ? [`tint ${found.join(' ')} ${tint}\n`] : []),
      ...(this.deals && matchColors ? [`colors ${found.join(' ')}\n`] : [])
    ];
  }

  // The stdin line that evens it out by percent: milkglass does it by what it draws from 0.14, before that by the numbers of
  // the preset showing; null for one that cannot
  levelLine(numbers, percent) {
    if (this.evens) return percent > 0 ? `even ${EVEN_BRIGHTNESS} ${EVEN_COLOR} ${percent / 100}` : 'even off';
    if (!this.levels) return null;
    const { brightness, saturation } = presetLevel(numbers, percent);
    return brightness === 1 && saturation === 1 ? 'level off' : `level ${brightness} ${saturation}`;
  }

  // The stdin lines that move its window
  placeLines(monitor, { x, y, width, height }) {
    return [`geometry ${width}x${height}+${x}+${y}`];
  }

  // With only_while_playing it hides itself in silence rather than being stopped (VisualizerManager.idlesItself)
  get idlesInSilence() {
    return Boolean(this.looks && this.settings.onlyWhilePlaying);
  }

  get idleSeconds() {
    return this.idlesInSilence ? this.settings.silenceGrace || 1 : 0;
  }

  idleLines() {
    return this.looks ? [`idle ${this.idleSeconds}`] : [];
  }

  // The stdin line for next, previous, lock, unlock or retry-slow; undefined for anything else
  commandLine(name) {
    if (name === 'retry-slow' && !this.retries) return undefined;
    return Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  }

  // The stdin line that rates a preset's file 0 (skipped) to 3, or takes its rating back (null)
  rateLine(rating, file) {
    return `rate ${rating ?? 'none'} ${file}`;
  }

  title(monitor) {
    return `projectM ${monitor.name}`;
  }

  search(child) {
    return ['search', '--pid', String(child.pid)];
  }

  async prepare() {
    this.takesCommands = false;
    this.rates = false;
    this.looks = false;
    this.scales = false;
    this.deals = false;
    this.retries = false;
    this.levels = false;
    this.evens = false;
    this.plays = false;
    const { projectm } = this.instance;
    if (!this.exec || !mayUseMilkglass(projectm)) return;
    try {
      const version = /^milkglass (\d+)\.(\d+)\.(\d+)/.exec(String(await this.exec(projectm.command ?? 'milkglass', ['--version'])))?.slice(1).map(Number);
      this.takesCommands = version !== undefined;
      this.rates = this.takesCommands && atLeast(version, RATING_VERSION);
      this.looks = this.takesCommands && atLeast(version, LOOK_VERSION);
      this.scales = this.takesCommands && atLeast(version, SCALE_VERSION);
      this.deals = this.takesCommands && atLeast(version, DEAL_VERSION);
      this.retries = this.takesCommands && atLeast(version, RETRY_VERSION);
      this.levels = this.takesCommands && atLeast(version, LEVEL_VERSION);
      this.evens = this.takesCommands && atLeast(version, EVEN_VERSION);
      this.plays = this.takesCommands && atLeast(version, PLAYLIST_VERSION);
    } catch {
      // Not installed
    }
  }

  // What it records: the section's source (the audio relay's while this machine listens to another), or a one-speaker
  // remap source, else what is playing
  get recorded() {
    return this.channelSource ?? (!this.settings.source || this.settings.source === 'auto' ? '@DEFAULT_MONITOR@' : this.settings.source);
  }

  // What more it is started with, to show what the one before it did
  resumeArgs({ file, locked }) {
    return this.takesCommands ? [`--preset=${file}`, ...(locked ? ['--lock'] : [])] : [];
  }

  milkglassCommand(monitor, { x, y, width, height }, env) {
    const { command, presetDuration, presetPath, minRating, transparency, blend, folders, traits, playlist, pointer, args } = this.instance.projectm;
    const home = env.HOME ?? os.homedir();
    return {
      file: command ?? 'milkglass',
      args: [
        `--geometry=${width}x${height}+${x}+${y}`, `--fps=${this.framerate()}`, `--duration=${presetDuration}`,
        `--source=${this.recorded}`, ...(this.settings.latencyMs ? [`--latency=${this.settings.latencyMs}`] : []),
        `--title=${this.title(monitor)}`, `--textures=${path.join(home, TEXTURES)}`, '--stdin', `--status-fd=${STATUS_FD}`,
        ...(this.rates && minRating ? [`--min-rating=${minRating}`] : []),
        // Transparency even when 0, since the window must be made for it
        ...(this.looks ? [`--transparency=${transparency ?? 0}`, ...(blend === undefined ? [] : [`--blend=${blend}`]),
          ...(folders?.length ? [`--folders=${folders.join('|')}`] : []), ...(this.idleSeconds ? [`--idle=${this.idleSeconds}`] : [])] : []),
        ...(this.deals ? [...(traits?.length ? [`--traits=${traits.join('|')}`] : []), ...(pointer === 'ripple' ? ['--pointer=ripple'] : [])] : []),
        ...(this.plays && playlist ? [`--playlist=${playlist}`] : []),
        ...(this.scales && this.scale() !== 1 ? [`--scale=${this.scale()}`] : []),
        ...args, projectmPresetPath(presetPath, home)
      ],
      env
    };
  }

  // geometry is absolute in the root window: { x, y, width, height }
  command(monitor, geometry, env = process.env) {
    if (this.takesCommands) return this.milkglassCommand(monitor, geometry, env);
    const { x, y, width, height } = geometry;
    const { command, fps, presetDuration, presetPath, args } = this.instance.projectm;
    return {
      file: command ?? 'projectMSDL',
      args: [
        `--left=${x}`, `--top=${y}`, `--width=${width}`, `--height=${height}`, '--fullscreen=0', '--enableSplash=0',
        `--fps=${fps}`, `--presetDuration=${presetDuration}`,
        ...(presetPath ? [`--presetPath=${presetPath}`] : []),
        ...args
      ],
      env: {
        ...env,
        SDL_X11_FORCE_OVERRIDE_REDIRECT: '1',
        // Otherwise SDL resets X's idle clock every 30 s, and neither a screensaver nor the monitor's sleep ever comes
        SDL_VIDEO_ALLOW_SCREENSAVER: '1',
        // Otherwise it records from the default capture device, a microphone, rather than what is playing
        SDL_AUDIODRIVER: 'pulseaudio',
        PULSE_SOURCE: this.recorded,
        // Its own 480-frame capture pulls the PipeWire graph down to a 512 quantum (visualizer.latency_ms)
        ...(this.settings.latencyMs ? { PULSE_LATENCY_MSEC: String(this.settings.latencyMs) } : {})
      }
    };
  }
}
