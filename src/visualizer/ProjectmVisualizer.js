import os from 'os';
import path from 'path';

// Frames a second milkglass draws at most while the system is busy (the load section), where projectMSDL stops
export const LOAD_FPS = 15;
const PRESETS = '.projectM/presets';
const TEXTURES = '.projectM/textures';
const STATUS_FD = 3;

// milkglass keeps ratings of its presets and skips them (rate, min-rating)
const RATING_VERSION = [0, 2, 0];

// What a running milkglass is told, by what the menu asks for
const COMMANDS = { next: 'next', previous: 'previous', lock: 'lock on', unlock: 'lock off' };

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

  // The stdin lines that take a running milkglass from an instance's settings to its new ones; the frame rate goes by
  // applyFramerates
  changeLines(before, after) {
    const changed = key => after.projectm[key] !== before.projectm[key];
    return [
      ...(changed('presetDuration') ? [`duration ${after.projectm.presetDuration}`] : []),
      ...(this.rates && changed('minRating') ? [`min-rating ${after.projectm.minRating ?? 0}`] : [])
    ];
  }

  // The stdin line for next, previous, lock or unlock; undefined for anything else
  commandLine(name) {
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
    const { projectm } = this.instance;
    if (!this.exec || !mayUseMilkglass(projectm)) return;
    try {
      const version = /^milkglass (\d+)\.(\d+)\.(\d+)/.exec(String(await this.exec(projectm.command ?? 'milkglass', ['--version'])))?.slice(1).map(Number);
      this.takesCommands = version !== undefined;
      const part = version?.findIndex((number, index) => number !== RATING_VERSION[index]) ?? -1;
      this.rates = this.takesCommands && (part === -1 || version[part] > RATING_VERSION[part]);
    } catch {
      // Not installed
    }
  }

  // What it records: the section's source (the audio relay's while this machine listens to another), or a one-speaker
  // remap source, else what is playing
  get recorded() {
    return this.channelSource ?? (!this.settings.source || this.settings.source === 'auto' ? '@DEFAULT_MONITOR@' : this.settings.source);
  }

  milkglassCommand(monitor, { x, y, width, height }, env) {
    const { command, presetDuration, presetPath, minRating, args } = this.instance.projectm;
    const home = env.HOME ?? os.homedir();
    return {
      file: command ?? 'milkglass',
      args: [
        `--geometry=${width}x${height}+${x}+${y}`, `--fps=${this.framerate()}`, `--duration=${presetDuration}`,
        `--source=${this.recorded}`, ...(this.settings.latencyMs ? [`--latency=${this.settings.latencyMs}`] : []),
        `--title=${this.title(monitor)}`, `--textures=${path.join(home, TEXTURES)}`, '--stdin', `--status-fd=${STATUS_FD}`,
        ...(this.rates && minRating ? [`--min-rating=${minRating}`] : []),
        ...args, presetPath ? presetPath.replace(/^~(?=\/|$)/, home) : path.join(home, PRESETS)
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
        // Otherwise it records from the default capture device, a microphone, rather than what is playing
        SDL_AUDIODRIVER: 'pulseaudio',
        PULSE_SOURCE: this.recorded,
        // Its own 480-frame capture pulls the PipeWire graph down to a 512 quantum (visualizer.latency_ms)
        ...(this.settings.latencyMs ? { PULSE_LATENCY_MSEC: String(this.settings.latencyMs) } : {})
      }
    };
  }
}
