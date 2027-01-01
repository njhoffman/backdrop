import fsExtra from 'fs-extra';
import os from 'os';
import path from 'path';
import { BLOOM_DEFINES, PIPED_COLORS, glavaFramerate, resolveGeometry } from './settings.js';

// Requests every instance needs to sit transparently between the wallpaper and the windows: an unmanaged
// window stacked low ("!-"), clicks passing through, and "native" (compositor) transparency. "xroot"
// would copy the root pixmap, which backdrop never sets, so it would hide the wallpaper.
const BASE_REQUESTS = [
  'setopacity "native"', 'setbg 00000000', 'setxwintype "!-"', 'setclickthrough true', 'setdecorated false',
  'setfloating false', 'setfocused false', 'setmaximized false', 'setprintframes false'
];

// What each feature of the glava fork (njhoffman/glava) needs; an older glava, or upstream's 1.6, keeps backdrop's
// own way of doing the same. Read once per configure from `glava --version` (readGlavaVersion).
export const GLAVA_FEATURES = {
  // A soft reload keeps the idle state (before, it was forgotten, and no `idle off` came)
  idleKept: [1, 49, 0],
  // `#reload ID` on the pipe, the ID of the last one taken in its reload or reload_failed event
  reloadIds: [1, 49, 0],
  // A pipe line of up to GLAVA_LONG_LINE_MAX bytes, and `#undef NAME`, dropping a define sent before
  longLines: [1, 49, 0],
  pipeUndef: [1, 49, 0],
  // Every line written to --pipe together is applied in the frame it arrives
  batchedPipe: [1, 12, 1],
  // setchannel left|right|mono|both, and --check (compile offscreen and exit 0 or 1)
  setchannel: [1, 13, 0],
  check: [1, 13, 0],
  // --print-window (the window id on stdout once mapped and stacked), setlatency MS
  printWindow: [1, 14, 0],
  setlatency: [1, 14, 0],
  // --config-dir with -D NAME=VALUE: a config directory needs only the files it changes, here none
  configDir: [1, 15, 0],
  // setreference HEIGHT, with the module sizes written as PX(...)
  setreference: [1, 16, 0],
  // exit status 2 for an error in its options, requests, modules or shaders (GLAVA_CONFIG_EXIT), 1 for other failures
  configExit: [1, 17, 0],
  // --pipe=background sets the window's background (1.17.0), which shows behind the modules from 1.17.1
  background: [1, 17, 1],
  // pipe commands: `#request setgeometry|setbg|setidle|... ARGS` applies live, `#define NAME VALUE` and `#reload`; a
  // reload (also SIGUSR1) keeps the window, its GL context and the audio unless the window or audio settings changed
  pipeCommands: [1, 23, 0],
  softReload: [1, 23, 0],
  // every `#request` on the pipe, one that cannot change live (mod, setreference) kept for the next #reload
  reloadRequests: [1, 26, 0],
  // --list=defines -m MODULE: a module's settings with their values and comments (test/visualizer/glavaDefines
  // .integration.test.js holds MODULE_OPTIONS to it)
  listDefines: [1, 18, 0],
  // the modules' numeric settings as --pipe bindings (--pipe=amplify:float, then `amplify = 2.5`), bound only from
  // pipedDefaults (pipesSettings)
  pipedSettings: [1, 19, 0],
  // a piped binding keeps its default until its first value, instead of 0 (nothing drawn)
  pipedDefaults: [1, 21, 0],
  // --status-fd=N: ready (window, geometry), error (file, line, message), audio, reload and exit as JSON lines
  // (VisualizerManager.followStatus); --check --strict fails on a -D that matches no #define
  statusFd: [1, 22, 0],
  strictCheck: [1, 22, 0],
  // COLOR_MODE (HEIGHT, SPECTRUM, LEVEL, CYCLE, HUE), PALETTE of 1-8 colors and PALETTE_PERIOD in every module
  palettes: [1, 24, 0],
  // COLOR_MODE DRIFT
  paletteDrift: [1, 31, 0],
  // COLOR_MODE FLOW and PULSE
  paletteFlow: [1, 48, 0],
  // A soft reload that fails to compile is undone (the running shaders stay, the commands since the last reload are
  // dropped) and --status-fd says so with reload_failed, after the compiler's errors; each good one sends reload
  reloadUndo: [1, 29, 0],
  // A bare --pipe opens the pipe for commands alone on every driver (1.32's default binding failed to compile on NVIDIA)
  barePipe: [1, 33, 0],
  // BLOOM, BLOOM_RADIUS and BLOOM_REACT in every module: a glow pass at the end
  bloom: [1, 34, 0],
  // the vu module: left and right VU meters (MODULE_FEATURES in settings.js)
  vu: [1, 34, 0],
  // the halo module: particles rising off a ring over drifting smoke
  halo: [1, 42, 0],
  // halo's RISE, PARTICLE_SHAPE, SMOKE_SPEED and SMOKE_SCALE
  haloMotion: [1, 43, 0],
  // MIRROR_YX in graph and wave as in bars: drawn along the window's height
  mirrorYX: [1, 34, 0],
  // setmonitor NAME and setgeometry in percent of it: GLava places the window again itself when the monitors change
  // (status events placed and monitor)
  setmonitor: [1, 33, 0],
  // Every module's palette reads @fg (bars, graph and radial @fg2 too), each keeping its default until its first value:
  // fg, fg2 and background are bound always and sent live, so no color change needs a restart (bindsColors)
  colorBindings: [1, 35, 0],
  // #request setframerate on the pipe applies at once (before, it waited for a reload); the status events idle (on,
  // off: drawing paused for silent input, setidle) and monitor present (the monitor setmonitor follows is back)
  liveFramerate: [1, 39, 0],
  idleEvents: [1, 39, 0],
  // BEAT_FLASH in every module, BASS_PULSE in radial and circle
  beatFlash: [1, 27, 0],
  // BLOOM_COLOR in every module, vu's LAYOUT and PEAK_NEEDLE, wave's CHANNEL, DISABLE_MONO beyond bars
  moduleExtras: [1, 36, 0],
  // circle's INNER (the --pipe binding bg), and COLOR_MODE SPECTRUM and LEVEL coloring its line
  circleInner: [1, 39, 0],
  // halo's FIT: the ring and the particles' rise shrink to fit a small window
  haloFit: [1, 44, 0],
  // setautogain LEVEL, setautogainattack and setautogainrelease, live on the pipe (an instance's autogain)
  autogain: [1, 31, 0],
  // CENTER and its settings, BEAT_RING, BASS_SWELL, halo's RING_AMPLIFY, and halo's particles and smoke in radial
  ringEffects: [1, 46, 0],
  // COLOR_MODE CHANNELS: the left channel in the palette's first half, the right in its second
  paletteChannels: [1, 56, 0],
  // wave's BRIGHTEN, which glava had fixed before
  waveBrighten: [1, 54, 0],
  // SAMPLE_LOW_HZ and SAMPLE_HIGH_HZ (smooth_parameters.glsl): the frequencies the spectrum runs from and to
  frequencyRange: [1, 57, 0],
  // the waterfall module: the spectrum's history, scrolling
  waterfall: [1, 58, 0]
};

// The palette modes (COLOR_MODE) whose color reads neither the place in a bar nor its height (util/palette.glsl)
const FLAT_MODES = ['SPECTRUM', 'CYCLE', 'DRIFT', 'FLOW', 'PULSE'];

// The palette modes a glava has only from a feature
export const MODE_FEATURES = { drift: 'paletteDrift', flow: 'paletteFlow', pulse: 'paletteFlow', channels: 'paletteChannels' };

// The defines a glava has only from a feature (DEFINE_FEATURES): left out for an older one, where they would match
// nothing (and fail --check --strict). DISABLE_MONO is bars' own from the start
export const DEFINE_FEATURES = {
  BLOOM: 'bloom', BLOOM_RADIUS: 'bloom', BLOOM_REACT: 'bloom', MIRROR_YX: 'mirrorYX',
  BEAT_FLASH: 'beatFlash', BASS_PULSE: 'beatFlash', DRIFT_STOPS: 'paletteDrift',
  BLOOM_COLOR: 'moduleExtras', LAYOUT: 'moduleExtras', PEAK_NEEDLE: 'moduleExtras', CHANNEL: 'moduleExtras', DISABLE_MONO: 'moduleExtras',
  INNER: 'circleInner',
  BRIGHTEN: 'waveBrighten', SAMPLE_LOW_HZ: 'frequencyRange', SAMPLE_HIGH_HZ: 'frequencyRange',
  RISE: 'haloMotion', PARTICLE_SHAPE: 'haloMotion', SMOKE_SPEED: 'haloMotion', SMOKE_SCALE: 'haloMotion',
  CENTER: 'ringEffects', CENTER_COLOR: 'ringEffects', CENTER_OPACITY: 'ringEffects', CENTER_AMPLIFY: 'ringEffects', BEAT_RING: 'ringEffects',
  BASS_SWELL: 'ringEffects', RING_AMPLIFY: 'ringEffects', PARTICLE_LIFT: 'ringEffects', PARTICLE_GAIN: 'ringEffects', PARTICLE_COLOR: 'ringEffects'
};
// Where a module got a define later than another (halo's, in radial and circle)
const ringEffects = names => Object.fromEntries(names.map(name => [name, 'ringEffects']));
// circle took radial's BASS_PULSE and offsets in 1.36 (moduleExtras)
const MODULE_DEFINE_FEATURES = {
  radial: ringEffects(['PARTICLES', 'SECTORS', 'SPREAD', 'PARTICLE_SIZE', 'PARTICLE_LIFE', 'PARTICLE_SHAPE', 'BEAT_SWELL', 'SMOKE', 'SMOKE_COLOR', 'SMOKE_SPEED', 'SMOKE_SCALE']),
  circle: { ...ringEffects(['SPREAD', 'PARTICLE_SIZE']), BASS_PULSE: 'moduleExtras', CENTER_OFFSET_X: 'moduleExtras', CENTER_OFFSET_Y: 'moduleExtras' },
  halo: { FIT: 'haloFit' }
};
const FROM_START = { MIRROR_YX: ['bars'], DISABLE_MONO: ['bars'] };

// The requests a running GLava (1.26, softReloads) takes on its pipe: these at once (glava's live_requests; the
// autogain ones from 1.31, which brought them), RELOAD_REQUESTS at the next #reload in the same window (setmirror
// starts the audio capture again there). Any other changed or dropped request restarts the instance: the window and
// capture ones would make a new window anyway, and the pipe has no way to take a request back.
export const LIVE_REQUESTS = [
  'setbg', 'setidle', 'setidlehide', 'setchannel', 'setframerate', 'setautogain', 'setautogainattack', 'setautogainrelease',
  'setprintframes', 'setfullscreencheck', 'setforcegeometry', 'setforceraised'
];
export const RELOAD_REQUESTS = ['setgravitystep', 'setsmoothfactor', 'setavgframes', 'setavgwindow', 'setsmoothpass', 'setsmooth', 'setsmoothratio', 'setmirror', 'setinterpolate'];

// Requests by name (`setgravitystep 1.2` -> { setgravitystep: '1.2' }), the last of a name winning as in glava; null for
// a list glava would not read that way (addxwinstate adds one state each time)
function requestsByName(requests) {
  const named = {};
  for (const request of requests) {
    const [name, ...args] = String(request).trim().split(/\s+/);
    if (name === 'addxwinstate') return null;
    named[name] = args.join(' ');
  }
  return named;
}

// glava's own values for the requests backdrop's typed options set (rc.glsl, smooth_parameters.glsl), sent when an
// option is dropped from a running instance
export const TYPED_DEFAULTS = {
  setautogain: '0', setautogainattack: '0.1', setautogainrelease: '4',
  setgravitystep: '4.2', setsmoothfactor: '0.025', setavgframes: '5', setmirror: 'false'
};

// The requests an instance's typed options make (autogain, sound), after its own; autogain only for a glava with it
export function typedRequests(instance, has = () => true) {
  const lines = [];
  const { autogain, sound } = instance;
  if (autogain && has('autogain')) {
    lines.push(`setautogain ${autogain.level}`);
    if (autogain.attack !== undefined) lines.push(`setautogainattack ${autogain.attack}`);
    if (autogain.release !== undefined) lines.push(`setautogainrelease ${autogain.release}`);
  }
  if (sound) {
    if (sound.gravityStep !== undefined) lines.push(`setgravitystep ${sound.gravityStep}`);
    if (sound.smoothFactor !== undefined) lines.push(`setsmoothfactor ${sound.smoothFactor}`);
    if (sound.avgFrames !== undefined) lines.push(`setavgframes ${sound.avgFrames}`);
    if (sound.mirror !== undefined) lines.push(`setmirror ${sound.mirror}`);
  }
  return lines;
}

// The longest line glava's --pipe reads (its buffer is 128 bytes); a longer one is dropped with a warning
export const GLAVA_PIPE_LINE_MAX = 127;
// The same from 1.49
export const GLAVA_LONG_LINE_MAX = 4095;

// The binding that opens GLava's pipe for commands alone before glava 1.33 (see command), where a bare --pipe's
// default binding broke the shaders on NVIDIA
export const COMMANDS_BINDING = 'backdrop';

// The descriptor GLava writes its --status-fd events to, a pipe the manager opens after stdin, stdout and stderr
export const STATUS_FD = 3;

// glava's exit status for a configuration error: started again unchanged, it fails the same way
export const GLAVA_CONFIG_EXIT = 2;

// Defines a module no longer has in the fork, which -D would warn about on every start: its bars premultiply alpha
// themselves (upstream #198), so USE_ALPHA, which backdrop sets for older bars, does nothing there
const NOT_IN_FORK = { bars: ['USE_ALPHA'] };

// The version in `glava --version` output ('GLava (glava) v1.16.0-10-gf5d2cc4 (stable, ...)' gives '1.16.0'), or null
export function glavaVersion(output) {
  const match = /\bv(\d+\.\d+\.\d+)/.exec(String(output ?? ''));
  return match ? match[1] : null;
}

// The installed glava's version, or null when it cannot be run or says none
export async function readGlavaVersion(exec) {
  try {
    return glavaVersion(await exec('glava', ['--version']));
  } catch {
    return null;
  }
}

// Whether version ('1.16.0') is since ([1, 16, 0]) or later; false for an unknown one
export function glavaAtLeast(version, since) {
  const parts = /^\d+\.\d+\.\d+$/.test(version ?? '') ? version.split('.').map(Number) : null;
  if (!parts) return false;
  for (let i = 0; i < 3; i++) if (parts[i] !== since[i]) return parts[i] > since[i];
  return true;
}

// The window height on a monitor of the reference height that an instance's sizes are written for
export function referenceWindowHeight({ layout }, referenceHeight) {
  const reference = { name: '', x: 0, y: 0, width: Math.round(referenceHeight * 16 / 9), height: referenceHeight };
  return resolveGeometry(reference, layout).height;
}

// Replaces the #define lines of a module's settings file (e.g. bars.glsl) with the given values and
// appends the ones it does not have
export function applyDefines(source, values) {
  const remaining = new Map(Object.entries(values));
  const lines = source.split('\n').map(line => {
    const match = /^(\s*)#define\s+([A-Za-z_]\w*)\b/.exec(line);
    if (!match || !remaining.has(match[2])) return line;
    const value = remaining.get(match[2]);
    remaining.delete(match[2]);
    return `${match[1]}#define ${match[2]} ${value}`;
  });
  const added = [...remaining].map(([name, value]) => `#define ${name} ${value}`);
  return [...lines, ...(added.length ? ['', '/* Added by backdrop */', ...added] : [])].join('\n');
}

// The #define values of a module's settings file, by name, as written
// A module's numeric settings piped by name (glava 1.19 bindings, `PX(@bar_width:5)`): for each #define whose default is
// one binding with a number, its binding name and the default with another number in its place. Colors (fg, fg2, bg,
// background) are piped as colors elsewhere.
const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const COLOR_BINDINGS = ['fg', 'fg2', 'bg', 'background'];

// The modules that read only @fg: glava 1.37 warns at each start and reload of a --pipe binding no shader stage reads, so
// the fg2 backdrop binds for the others is left out for them. A module not named here (a user's own) keeps it.
const FG_ONLY_MODULES = new Set(['circle', 'wave', 'vu']);
// vu's settings only one style reads: the dials' and the LED ladders'
export const VU_STYLE_DEFINES = { NEEDLE: ['PEAK_LAMP', 'SCALE_WIDTH', 'NEEDLE_WIDTH'], LEDS: ['SEGMENT_GAP', 'LED_FLOOR', 'LED_OFF'] };
// The settings a module around a ring (halo, radial, circle) compiles out with what is off, glava 1.46: its center,
// beat ring, particles and smoke, by its defines (an unset one at the module's default)
const CENTER_SPECTRUM = ['WAVE', 'SCOPE', 'MINIBARS'];
export function ringUnread(defines) {
  const center = String(defines.CENTER ?? 'NONE').trim();
  const on = name => Number(defines[name] ?? 0) > 0;
  const particles = on('PARTICLES') || center === 'SPARKS';
  return [
    ...(center === 'NONE' ? ['CENTER_OPACITY'] : []),
    ...(CENTER_SPECTRUM.includes(center) ? [] : ['CENTER_AMPLIFY']),
    ...(on('BEAT_RING') || on('PARTICLES') || on('SMOKE') ? [] : ['SPREAD']),
    ...(on('PARTICLES') ? [] : ['PARTICLE_LIFT']),
    ...(particles ? [] : ['PARTICLE_SIZE', 'PARTICLE_LIFE', 'PARTICLE_GAIN', 'BEAT_SWELL']),
    ...(on('SMOKE') ? [] : ['SMOKE_SPEED', 'SMOKE_SCALE'])
  ];
}
const RING_MODULES = ['halo', 'radial', 'circle'];
export function settingBindings(source) {
  const bindings = {};
  for (const [define, value] of Object.entries(shaderDefines(source))) {
    const match = String(value).trim().match(/^(PX\(\s*)?@([a-z_][a-z0-9_]*):\s*([^\s()]+)\s*(\))?$/i);
    if (!match || COLOR_BINDINGS.includes(match[2]) || !NUMBER.test(match[3]) || Boolean(match[1]) !== Boolean(match[4])) continue;
    const [, px, name] = match;
    // A value goes in only in the binding's own form: PX(n) for a scaled one, a bare number for the rest, since a bare
    // number in PX() would start scaling with the window (backdrop writes the sizes it scales PX(n), referenceDefines)
    const number = value => {
      const text = String(value).trim();
      const inner = text.match(/^PX\(\s*([^\s()]+)\s*\)$/)?.[1];
      return px ? (inner && NUMBER.test(inner) ? inner : null) : (NUMBER.test(text) ? text : null);
    };
    bindings[define] = { name, number, wrap: value => (px ? `PX(@${name}:${value})` : `@${name}:${value}`) };
  }
  return bindings;
}

// A GLSL number for a define: an integer keeps its float point, so it reads as a float either way
function glslNumber(value) {
  return Number.isInteger(value) ? `${value}.0` : String(value);
}

// Whether the user's own #define sets the module's color, whatever the palette's source: nothing is piped into it then
function rawColorDefine(instance) {
  return instance.pipeDefine === null && PIPED_COLORS[instance.module]?.define in (instance.defines ?? {});
}

export function shaderDefines(source) {
  const found = {};
  for (const line of String(source).split('\n')) {
    const match = /^\s*#define\s+([A-Za-z_]\w*)\s+(.*?)\s*$/.exec(line);
    if (match && !(match[1] in found)) found[match[1]] = match[2];
  }
  return found;
}

// Sizes in pixels as GLSL following the window's height, so they look the same on any monitor. One config serves
// every monitor, and each window's shader knows its own height (screen.y), compared with that window's height
// on a monitor of the reference height. A window of a fixed height stays in pixels by this too. A size the
// config leaves unset takes the shader's default from source (the module's settings file); one that is not a
// plain number there, or missing, stays as it is.
export function scaledDefines(defines, { scaled = [], layout }, referenceHeight, source = '') {
  if (!referenceHeight || !scaled.length) return defines;
  const height = referenceWindowHeight({ layout }, referenceHeight);
  const defaults = shaderDefines(source);
  const sizes = scaled.flatMap(name => {
    // Some options are already written as float literals
    const value = Number(defines[name] ?? defaults[name] ?? NaN);
    if (!Number.isFinite(value)) return [];
    const literal = Number.isInteger(value) ? `${value}.0` : String(value);
    return [[name, `(${literal} * float(screen.y) / ${height}.0)`]];
  });
  return { ...defines, ...Object.fromEntries(sizes) };
}

// The sizes as -D values for glava 1.16's setreference: those the config sets, written PX(v) so they scale like the
// module's own; the rest of the defines as they are (a raw define is the user's exact word)
export function referenceDefines(defines, { scaled = [] }) {
  return Object.fromEntries(Object.entries(defines).map(([name, value]) => {
    const number = Number(value);
    return [name, scaled.includes(name) && Number.isFinite(number) && String(value).trim() !== '' ? `PX(${value})` : value];
  }));
}

// GLava behind the visualizer adapter, for one instance of the visualizer section: prepare() builds its
// config root, command() launches it on a monitor. With glava 1.15 (configDir) and shader_dir auto the root is an
// empty directory given with --config-dir, so ~/.config/glava is left alone and the installed shaders fill in, with
// the defines as -D. Otherwise GLava reads $XDG_CONFIG_HOME/glava, pointed at the root, which links every file of the
// installed shaders, as `glava -C` does, except the module's settings file, a copy with backdrop's #defines.
// Where shader_dir: auto looks for GLava's installed shaders, in order: a build into ~/.local (the shell
// repo's glava recipe), one into /usr/local, then the distribution's package
export const glavaShaderDirs = (home = os.homedir()) => [
  path.join(home, '.local/etc/xdg/glava'),
  '/usr/local/etc/xdg/glava',
  '/etc/xdg/glava'
];

export class GlavaVisualizer {
  constructor(settings, instance, { root, fs = fsExtra, shaderDirs = glavaShaderDirs(), glavaVersion = () => null }) {
    this.settings = settings;
    this.instance = instance;
    this.root = root;
    this.fs = fs;
    this.shaderDirs = shaderDirs;
    // What each monitor's GLava holds (stateOn): one adapter serves them all, and one started again holds less than the rest
    this.states = new Map();
    this.latest = undefined;
    // Under load (VisualizerManager.setLightened): the frame rate drops to glava.load_framerate
    this.lowered = false;
    this.glavaVersion = glavaVersion;
  }

  // The installed glava's version, as the manager last read it (null: unknown, so none of the fork's features)
  get version() {
    return this.glavaVersion();
  }

  // The instance's background goes over the pipe (--pipe=background); an older glava keeps it transparent
  get pipesBackground() {
    return this.has('background') && ((this.instance.background ?? 'transparent') !== 'transparent' || this.bindsColors);
  }

  // glava 1.35: fg and fg2 are bound whatever the settings, and colors always sent (the module's own when none are
  // configured), unless GLava draws the palette (palettePlan) or the user's own #define sets the color
  get bindsColors() {
    return this.bindsColorsFor(this.instance);
  }

  bindsColorsFor(instance) {
    return Boolean(this.has('colorBindings') && !this.palettePlan(instance) && !rawColorDefine(instance));
  }

  // Whether an exit with this status means GLava rejects what it was given, so a restart would fail the same way.
  // An older glava exits 1 for everything, a display not there yet included, so it is always restarted.
  exitIsConfigError(code) {
    return code === GLAVA_CONFIG_EXIT && this.has('configExit');
  }

  has(feature) {
    return glavaAtLeast(this.version, GLAVA_FEATURES[feature]);
  }

  // Lines written to the pipe together all count, so no gap between them (VisualizerManager.sendColors)
  get batchesLines() {
    return this.has('batchedPipe');
  }

  // The window id comes once mapped, so no title search (VisualizerManager.findWindow): in the ready event of
  // --status-fd (1.22), else on stdout (--print-window, 1.14)
  get printsWindow() {
    return this.has('printWindow');
  }

  // GLava writes its events to STATUS_FD (1.22): the window once mapped, each error with its file and line, reloads
  get followsStatus() {
    return this.has('statusFd');
  }

  // A one-speaker instance shows its channel itself (setchannel), with no remap source (channels.js)
  get setsChannel() {
    return this.has('setchannel');
  }

  // An empty --config-dir with -D defines; only over the installed shaders, which shader_dir auto means
  get usesConfigDir() {
    return this.has('configDir') && this.settings.glava.shaderDir === 'auto';
  }

  // Module, settings and size change in the running window over the pipe (reloadLines, VisualizerManager.takeLive), so
  // every instance reads stdin. Only with -D defines: a settings file copied into the config root would need writing.
  get softReloads() {
    return this.has('reloadRequests') && this.usesConfigDir;
  }

  // The frame rate to run at (glavaFramerate): lowered while the load is above normal (VisualizerManager sets it)
  framerate() {
    return glavaFramerate(this.settings.glava, this.lowered);
  }

  // Whether a running GLava takes a frame rate change at once on its pipe (#request setframerate, 1.39), which only a
  // GLava taking pipe commands has open (softReloads)
  get liveFramerate() {
    return this.has('liveFramerate') && this.softReloads;
  }

  // The pipe line that sets the frame rate of a running GLava (liveFramerate)
  framerateLine() {
    return `#request setframerate ${this.framerate()}`;
  }

  // Whether GLava pauses drawing in silence itself and says so (setidle, the idle status event, 1.39), so with
  // only_while_playing it keeps running rather than being stopped and started again (VisualizerManager.idlesItself).
  // Only one taking pipe commands (softReloads), which a change of only_while_playing or silence_grace reaches
  get idlesInSilence() {
    return Boolean(this.settings.onlyWhilePlaying) && this.has('idleEvents') && this.followsStatus && this.softReloads;
  }

  // The requests for that: drawing pauses after silence_grace seconds of silent input (setidle 0 would never pause, so
  // at least 1), hidden meanwhile (setidlehide). Without only_while_playing, glava's own defaults back (rc.glsl's 3
  // and false), for one that had them changed live (idleLines)
  idleRequests() {
    if (!this.settings.onlyWhilePlaying) return ['setidle 3', 'setidlehide false'];
    return [`setidle ${this.settings.silenceGrace || 1}`, 'setidlehide true'];
  }

  // The same as pipe lines for a running GLava, when only_while_playing or silence_grace changed (both apply at once)
  idleLines() {
    return this.has('idleEvents') && this.followsStatus && this.softReloads ? this.idleRequests().map(request => `#request ${request}`) : [];
  }

  // A numeric setting goes to GLava inside its module's binding (settingBindings), bound with --pipe=NAME:float, so a
  // later change is one `name = value` line, with no reload (glava 1.21: a binding keeps its default until a value comes)
  get pipesSettings() {
    return Boolean(this.softReloads && this.has('pipedDefaults'));
  }

  // The module's bindings, read from its settings file once per module (prepare, reloadLines); {} when not piped
  async loadBindings(module) {
    if (!this.pipesSettings) return {};
    this.bindings ??= new Map();
    if (!this.bindings.has(module)) {
      let source = '';
      try {
        source = await this.fs.readFile(path.join(await this.shaderDir(module), `${module}.glsl`), 'utf8');
      } catch {
        // A module without a settings file has nothing to bind
      }
      this.bindings.set(module, settingBindings(source));
      const own = shaderDefines(source);
      (this.bloomDefaults ??= new Map()).set(module, own.BLOOM);
      (this.styleDefaults ??= new Map()).set(module, own.STYLE);
      (this.moduleDefaults ??= new Map()).set(module, own);
    }
    return this.bindings.get(module);
  }

  // The bindings of a module already read, for the synchronous define and argument work
  bindingsOf(module) {
    return (this.pipesSettings && this.bindings?.get(module)) || {};
  }

  // Sizes scaled by glava itself (setreference), when the config scales them at all. Only over the installed shaders,
  // whose defaults are written PX(...) in a glava that has it; a shader_dir of the user's own may hold older ones in
  // pixels, which backdrop scales itself (scaledDefines) from their values
  get scalesItself() {
    return this.has('setreference') && this.usesConfigDir && Boolean(this.settings.referenceHeight);
  }

  // The shader directory to use: shader_dir itself, or for auto the first of shaderDirs with the module
  async shaderDir(module = this.instance.module) {
    const { shaderDir } = this.settings.glava;
    const has = async dir => this.fs.pathExists(path.join(dir, `${module}.glsl`));
    if (shaderDir !== 'auto') {
      if (!await has(shaderDir)) {
        throw new Error(`GLava shaders not found in ${shaderDir} (no ${module}.glsl); set visualizer.glava.shader_dir`);
      }
      return shaderDir;
    }
    for (const dir of this.shaderDirs) {
      if (await has(dir)) return dir;
    }
    throw new Error(`GLava shaders not found in ${this.shaderDirs.join(', ')} (no ${module}.glsl); set visualizer.glava.shader_dir`);
  }

  title(monitor) {
    return `backdrop-visualizer-${monitor.name}-${this.instance.name}`;
  }

  // The defines as written for this glava: PX(v) sizes for setreference, else GLSL over screen.y (scaledDefines)
  defines(source = '', instance = this.instance) {
    // An older glava lacks the defines a later one brought (DEFINE_FEATURES): they would match nothing (and fail --check --strict)
    const missing = Object.entries({ ...DEFINE_FEATURES, ...MODULE_DEFINE_FEATURES[instance.module] })
      .filter(([name, feature]) => !this.has(feature) && !FROM_START[name]?.includes(instance.module)).map(([name]) => name);
    if (missing.length) {
      const defines = Object.fromEntries(Object.entries(instance.defines).filter(([name]) => !missing.includes(name)));
      instance = { ...instance, defines, scaled: (instance.scaled ?? []).filter(name => !missing.includes(name)) };
    }
    const { defines } = instance;
    if (this.scalesItself) return referenceDefines(defines, instance);
    return scaledDefines(defines, instance, this.settings.referenceHeight, source);
  }

  async prepare() {
    const dir = path.join(this.root, 'glava');
    await this.loadBindings(this.instance.module);
    if (this.usesConfigDir) {
      await this.fs.remove(this.root);
      await this.fs.ensureDir(dir);
      return;
    }
    const shaderDir = await this.shaderDir();
    const { module } = this.instance;
    await this.fs.remove(this.root);
    await this.fs.ensureDir(dir);
    for (const entry of await this.fs.readdir(shaderDir)) {
      if (entry === `${module}.glsl`) continue;
      await this.fs.symlink(path.join(shaderDir, entry), path.join(dir, entry));
    }
    const source = await this.fs.readFile(path.join(shaderDir, `${module}.glsl`), 'utf8');
    await this.fs.writeFile(path.join(dir, `${module}.glsl`), applyDefines(source, this.defines(source)));
  }

  // Where the window goes, as requests: from 1.33 its monitor and the box in percent of it (GLava follows the monitor
  // itself), else pixels on the root window. A monitor without a size (visualizer check's) keeps pixels.
  placeRequests(monitor, geometry) {
    const pixels = [`setgeometry ${geometry.x} ${geometry.y} ${geometry.width} ${geometry.height}`];
    if (!this.has('setmonitor') || !monitor?.name || !(monitor.width > 0) || !(monitor.height > 0)) return pixels;
    const percent = (value, of) => `${Number((value / of * 100).toFixed(4))}%`;
    return [
      `setmonitor "${monitor.name}"`,
      `setgeometry ${percent(geometry.x - (monitor.x ?? 0), monitor.width)} ${percent(geometry.y - (monitor.y ?? 0), monitor.height)} `
        + `${percent(geometry.width, monitor.width)} ${percent(geometry.height, monitor.height)}`
    ];
  }

  // geometry is absolute in the root window: { x, y, width, height }
  command(monitor, geometry, env = process.env) {
    const { audio, source, glava, latencyMs, referenceHeight } = this.settings;
    const { module, requests, channel } = this.instance;
    const ownChannel = this.setsChannel && channel && channel !== 'both';
    const state = { started: this.pipedBindings(), instance: this.instance };
    this.states.set(monitor?.name, state);
    this.latest = monitor?.name;
    const latency = latencyMs && audio === 'pulseaudio' && this.has('setlatency');
    const all = [
      ...BASE_REQUESTS,
      ...this.placeRequests(monitor, geometry),
      `settitle "${this.title(monitor)}"`,
      // A one-speaker instance shows its channel itself, or reads its remap source (channels.js) once the manager made it
      `setsource "${ownChannel ? source : this.channelSource ?? source}"`,
      ...(ownChannel ? [`setchannel ${channel}`] : []),
      // GLava's capture fragment, so it stops shrinking the PipeWire graph's quantum (else PULSE_LATENCY_MSEC below)
      ...(latency ? [`setlatency ${latencyMs}`] : []),
      ...(this.scalesItself ? [`setreference ${referenceWindowHeight(this.instance, referenceHeight)}`] : []),
      // Before the instance's own requests, which may set it too; 0 leaves rc.glsl's
      ...(this.framerate() ? [`setframerate ${this.framerate()}`] : []),
      ...(this.idlesInSilence ? this.idleRequests() : []),
      ...requests,
      ...typedRequests(this.instance, feature => this.has(feature))
    ];
    const configDir = this.usesConfigDir;
    return {
      file: 'glava',
      args: [
        `--audio=${audio}`, `--force-mod=${module}`, ...all.flatMap(request => ['-r', request]),
        ...(configDir ? ['--config-dir', path.join(this.root, 'glava'), ...this.defineArgs({ hold: state })] : []),
        // The window id on stdout once it is mapped and stacked (VisualizerManager.findWindow)
        ...(this.printsWindow && !this.followsStatus ? ['--print-window'] : []),
        // Colors from the wallpaper arrive on stdin (VisualizerManager writes them)
        ...this.pipedColorNames().map(name => `--pipe=${name}:vec4`),
        ...(this.pipesBackground ? ['--pipe=background:vec4'] : []),
        ...state.started.map(name => `--pipe=${name}:float`),
        // Pipe commands only (reloadLines) when nothing else is bound: a binding no module has, which nothing sends values
        // to. Not a bare --pipe, whose default binding glava 1.32 fails to compile ("names containing '__'")
        ...(this.softReloads && !this.pipedColorNames().length && !this.pipesBackground && !state.started.length ? [this.has('barePipe') ? '--pipe' : `--pipe=${COMMANDS_BINDING}:float`] : []),
        // The window, errors and whether each reload took (VisualizerManager.followStatus reads fd 3)
        ...(this.followsStatus ? [`--status-fd=${STATUS_FD}`] : []),
        ...glava.args
      ],
      env: {
        ...env,
        // GLava reads $XDG_CONFIG_HOME/glava without --config-dir; PulseAudio keeps its cookie there, so it is pointed
        // back at the user's own
        ...(configDir ? {} : {
          XDG_CONFIG_HOME: this.root,
          PULSE_COOKIE: env.PULSE_COOKIE ?? path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'pulse', 'cookie')
        }),
        // libpulse lays this over GLava's own small fragment size, so its capture stops shrinking the graph's quantum
        ...(latencyMs && !latency ? { PULSE_LATENCY_MSEC: String(latencyMs) } : {})
      }
    };
  }

  // What the GLava started last on a monitor (by default the newest) runs with, as far as it has said: held, confirmed,
  // pendingReloads, sentLive, startDefines, started (its bindings) and instance. Empty before a start.
  stateOn(name = this.latest) {
    if (!this.states.has(name)) this.states.set(name, {});
    return this.states.get(name);
  }

  // The defines as -D NAME=VALUE arguments, less those the fork's module does not have. With hold (a state, stateOn), a
  // start records them there as what GLava holds (reloadLines diffs against that).
  defineArgs({ hold = null } = {}) {
    const values = this.defineValues();
    if (hold) {
      hold.held = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, String(value)]));
      // What GLava runs, as far as its reload events have said: a start is the first, the reloads sent since wait
      hold.confirmed = { held: hold.held, instance: this.instance };
      hold.pendingReloads = [];
      // The live requests and channel sent since, which GLava keeps through a reload that fails (requestLines)
      hold.sentLive = {};
      hold.startDefines = hold.held;
    }
    return Object.entries(values).flatMap(([name, value]) => ['-D', `${name}=${value}`]);
  }

  defineValues(instance = this.instance) {
    const skip = NOT_IN_FORK[instance.module] ?? [];
    const bindings = this.bindingsOf(instance.module);
    const plan = this.palettePlan(instance);
    // A number for a bound setting stays in its binding, as its default (settingBindings); with a palette GLava draws,
    // the piped colors' define is left out (the module's own COLOR reads the palette) and the palette's are added
    // From 1.35 the module's own palette reads the bound colors, so backdrop's define for them is left out too
    const ownColors = plan || this.bindsColorsFor(instance);
    return Object.fromEntries([...Object.entries(this.defines('', instance))
      .filter(([name]) => !skip.includes(name) && !(ownColors && name === instance.pipeDefine))
      .map(([name, value]) => [name, bindings[name]?.number(value) ? bindings[name].wrap(bindings[name].number(value)) : value]),
    ...Object.entries(plan ?? {})]);
  }

  // GLava drawing the palette itself (glava 1.24, COLOR_MODE): palette.mode with the configured colors, or the turning of
  // palette.source cycle as HUE when nothing (a tint, a song's pulse) needs the colors piped. The module's own COLOR
  // (@fg:palette_color(...)) stays, so fg is neither defined nor piped. null to pipe the colors as before.
  palettePlan(instance = this.instance) {
    const palette = instance.palette ?? {};
    if (!this.has('palettes') || instance.engine && instance.engine !== 'glava') return null;
    let mode = null;
    let period = palette.period;
    const shifted = Boolean(palette.tint?.length || palette.songPulse > 0);
    if (palette.mode && palette.source === 'config' && !shifted) mode = palette.mode;
    else if (palette.source === 'cycle' && !shifted && !rawColorDefine(instance)) {
      mode = 'hue';
      period = palette.cycle;
    }
    if (!mode || (MODE_FEATURES[mode] && !this.has(MODE_FEATURES[mode]))) return null;
    return {
      COLOR_MODE: mode.toUpperCase(),
      PALETTE_PERIOD: glslNumber(period),
      ...(instance.paletteColors?.length ? { PALETTE: instance.paletteColors.join(', ') } : {})
    };
  }

  // The manager writes no fg/fg2 to an instance whose palette GLava draws
  get drawsPalette() {
    return Boolean(this.palettePlan());
  }

  // The values bound with --pipe=NAME:vec4: the instance's piped colors and background, without the colors GLava draws
  pipedColorNames(instance = this.instance) {
    if (this.bindsColorsFor(instance)) {
      // vu's LED ladders take their colors from the palette: only its needle reads @fg
      if (instance.module === 'vu' && this.vuStyle(instance.defines) === 'LEDS') return [];
      return FG_ONLY_MODULES.has(instance.module) ? ['fg'] : ['fg', 'fg2'];
    }
    const plan = this.palettePlan(instance);
    return Object.keys(instance.pipe ?? {}).filter(name => !(plan && (name === 'fg' || name === 'fg2')));
  }

  // The bindings GLava is started with: the module's, except one whose define backdrop replaces with a value of its own
  // (an expression), which leaves the binding out of the shader
  // Not the glow's while it is off (BLOOM 0, the modules' default): glava compiles its stage out, so nothing reads them
  // and glava 1.37 warns of the binding at each start. A glow turned on later is a #define BLOOM and a reload, which
  // sends the radius and react in their defines with it (reloadLines), only their later changes then not live.
  // Nor vu's of the style not drawn (VU_STYLE_DEFINES), which its shader compiles out the same way; the style is fixed
  // at the start (startSettings), so its bindings are too. Nor those of a ring's effects that are off (ringUnread).
  pipedBindings(values = this.defineValues()) {
    const module = this.instance.module;
    const glows = Number(values.BLOOM ?? this.bloomDefaults?.get(module) ?? 0) !== 0;
    const unread = module === 'vu' ? Object.entries(VU_STYLE_DEFINES).filter(([style]) => style !== this.vuStyle(values)).flatMap(([, names]) => names)
      : RING_MODULES.includes(module) && this.has('ringEffects') ? ringUnread({ ...this.moduleDefaults?.get(module), ...values }) : [];
    return Object.entries(this.bindingsOf(module))
      .filter(([define, { name }]) => !(define in values) || String(values[define]).includes(`@${name}:`))
      .filter(([define]) => glows || !BLOOM_DEFINES.includes(define))
      .filter(([define]) => !unread.includes(define))
      // A palette mode that reads neither a bar's height nor its level leaves GRADIENT out of the colors (the compiler
      // drops the uniform, and glava 1.38 warns of the binding)
      .filter(([define]) => !(define === 'GRADIENT' && FLAT_MODES.includes(values.COLOR_MODE)))
      .map(([, { name }]) => name);
  }

  // vu's style (NEEDLE or LEDS): the instance's, else the shader's own
  vuStyle(values = this.instance.defines) {
    return String(values?.STYLE ?? this.styleDefaults?.get('vu') ?? 'NEEDLE').trim();
  }

  // The pipe commands that take the GLava running on a monitor (stateOn) from its settings to next without a restart (softReloads): the
  // module, setreference and each changed define, then #reload; [] when nothing GLava draws changed. Defines are
  // diffed against what GLava holds (state.held: its -D values and every define sent since, which it keeps for the
  // life of the process), not against its settings, so one an earlier module left set is reset on coming back. A
  // define next drops goes back to the module's installed default; one the new module does not have stays as it was
  // (glava warns that it matches nothing; from 1.49 one sent since the start is dropped with #undef). null for a restart: a dropped define the same module's settings file lacks
  // (set in another file), or a line longer than glava's pipe reads. The piped colors' define (pipeDefine) holds
  // only their defaults, so a change to it alone sends nothing while the module stays.
  // Sending the lines is the caller's: the state is updated to them.
  async reloadLines(next, monitorName = this.latest) {
    const state = this.stateOn(monitorName);
    const before = state.instance ?? this.instance;
    const lines = [];
    await this.loadBindings(next.module);
    // A bound setting of the module GLava was started with changes by its binding: `name = value`, with no reload
    const bound = next.module === before.module ? this.bindingsOf(next.module) : {};
    const live = [];
    // The defines whose bindings took a new value
    const piped = {};
    if (next.module !== before.module) lines.push(`#request mod ${next.module}`);
    const { referenceHeight } = this.settings;
    if (this.scalesItself && referenceWindowHeight(next, referenceHeight) !== referenceWindowHeight(before, referenceHeight)) {
      lines.push(`#request setreference ${referenceWindowHeight(next, referenceHeight)}`);
    }
    const old = state.held ?? Object.fromEntries(Object.entries(this.defineValues(before)).map(([name, value]) => [name, String(value)]));
    const now = Object.fromEntries(Object.entries(this.defineValues(next)).map(([name, value]) => [name, String(value)]));
    if (next.module === before.module && next.pipeDefine && next.pipeDefine === before.pipeDefine && next.pipeDefine in old) {
      now[next.pipeDefine] = old[next.pipeDefine];
    }
    // One sent since the start is dropped by name (glava 1.49); one given at the start would come back to that value
    const undone = Object.keys(old).filter(name => !(name in now) && this.has('pipeUndef') && state.startDefines && !(name in state.startDefines));
    const dropped = Object.keys(old).filter(name => !(name in now) && !undone.includes(name));
    let defaults = {};
    if (dropped.length) {
      try {
        defaults = shaderDefines(await this.fs.readFile(path.join(await this.shaderDir(next.module), `${next.module}.glsl`), 'utf8'));
      } catch {
        return null;
      }
      if (next.module === before.module && dropped.some(name => !(name in defaults))) return null;
    }
    const held = { ...old, ...now };
    for (const name of undone) {
      lines.push(`#undef ${name}`);
      delete held[name];
    }
    for (const name of dropped.filter(item => item in defaults)) {
      lines.push(`#define ${name} ${defaults[name]}`);
      held[name] = defaults[name];
    }
    for (const [name, value] of Object.entries(now)) {
      if (old[name] === value) continue;
      const binding = bound[name];
      const number = binding && String(value).match(new RegExp(`@${binding.name}:([^\\s()]+)`))?.[1];
      // GLava holds the define as it was (never sent: the module's default, the binding itself), its binding taking the
      // value; a reload keeps piped values (1.16.5)
      if (number && (old[name] === undefined || String(old[name]).includes(`@${binding.name}:`)) && state.started?.includes(binding.name)) {
        live.push(`${binding.name} = ${number}`);
        piped[name] = value;
        continue;
      }
      lines.push(`#define ${name} ${value}`);
    }
    const requests = this.requestLines(before, next, state.sentLive);
    if (requests === null) return null;
    live.push(...requests.live);
    lines.push(...requests.reload);
    if ([...lines, ...live].some(line => Buffer.byteLength(line) > (this.has('longLines') ? GLAVA_LONG_LINE_MAX : GLAVA_PIPE_LINE_MAX))) return null;
    state.held = held;
    if (state.instance) state.instance = next;
    if (state.sentLive) Object.assign(state.sentLive, requests.sent);
    // GLava keeps a piped value through a reload that fails, so what reloadFailed goes back to has it too
    const keepPiped = (entry, item = entry.instance) => ({ ...entry, held: { ...entry.held, ...piped }, instance: item });
    if (Object.keys(piped).length) {
      if (state.confirmed) state.confirmed = keepPiped(state.confirmed);
      state.pendingReloads = state.pendingReloads?.map(entry => keepPiped(entry));
    }
    if (!lines.length) {
      // Taken with no reload: part of the last state sent, which is what GLava runs when none is waiting
      if (state.pendingReloads?.length) state.pendingReloads.push(keepPiped(state.pendingReloads.pop(), next));
      else if (state.confirmed) state.confirmed = { held, instance: next };
      return live;
    }
    const id = this.reloadId = (this.reloadId ?? 0) + 1;
    if (this.followsReloads) state.pendingReloads?.push({ id, held, instance: next });
    return [...live, ...lines, this.has('reloadIds') ? `#reload ${id}` : '#reload'];
  }

  // The changed requests and channel between two settings as pipe lines: { live, reload } (LIVE_REQUESTS, then
  // RELOAD_REQUESTS for the next #reload), or null when one needs a restart. The channel is setchannel's (from 1.13 an
  // instance shows its own, setsChannel); a typed option dropped goes back to glava's default (TYPED_DEFAULTS). Live ones
  // are compared with what was last sent (sentLive), which a failed reload leaves in place; sent is what these add to it.
  requestLines(before, next, live = {}) {
    const has = feature => this.has(feature);
    const old = requestsByName([...(before.requests ?? []), ...typedRequests(before, has)]);
    const now = requestsByName([...(next.requests ?? []), ...typedRequests(next, has)]);
    if (!old || !now) return null;
    const { setchannel: sentChannel, ...sentLive } = live;
    Object.assign(old, sentLive);
    const typed = requestsByName(typedRequests(before, has));
    for (const name of Object.keys(old)) {
      if (name in now) continue;
      if (!(name in typed) && !(name in sentLive && name in TYPED_DEFAULTS)) return null;
      now[name] = TYPED_DEFAULTS[name];
    }
    const lines = { live: [], reload: [], sent: {} };
    for (const [name, args] of Object.entries(now)) {
      if (old[name] === args) continue;
      const line = `#request ${name}${args ? ` ${args}` : ''}`;
      if (LIVE_REQUESTS.includes(name)) {
        lines.live.push(line);
        lines.sent[name] = args;
      } else if (RELOAD_REQUESTS.includes(name)) lines.reload.push(line);
      else return null;
    }
    const channel = item => (item.channel && item.channel !== 'both' ? item.channel : 'both');
    if ((sentChannel ?? channel(before)) !== channel(next)) {
      if (!this.setsChannel) return null;
      lines.live.push(`#request setchannel ${channel(next)}`);
      lines.sent.setchannel = channel(next);
    }
    return lines;
  }

  // A GLava that says whether each reload took (--status-fd, glava 1.29): only with pipe commands to reload by
  get followsReloads() {
    return Boolean(this.softReloads && this.has('reloadUndo'));
  }

  // GLava's reload event: the reload with this id took, and with it those sent before. Without ids (before glava 1.49)
  // every one sent did: several in a frame are one reload, with one event
  reloadConfirmed(id = null, monitorName = this.latest) {
    const state = this.stateOn(monitorName);
    const pending = state.pendingReloads ?? [];
    const at = id === null ? pending.length - 1 : pending.findIndex(item => String(item.id) === String(id));
    // One from before a failed one
    if (at < 0) return;
    state.confirmed = pending[at];
    state.pendingReloads = pending.slice(at + 1);
  }

  // GLava's reload_failed event: a shader did not compile, and GLava undid the reload and dropped every command sent
  // since the last one that took. The adapter goes back to that, so the next change is worked out against what GLava
  // runs (and sends the failing setting again). Returns the settings GLava runs.
  reloadFailed(monitorName = this.latest) {
    const state = this.stateOn(monitorName);
    state.pendingReloads = [];
    if (!state.confirmed) return this.instance;
    state.held = state.confirmed.held;
    state.instance = state.confirmed.instance;
    this.instance = state.confirmed.instance;
    return this.instance;
  }

  // The same command for `visualizer check` with glava 1.13's --check, which compiles the module offscreen and exits 0
  // or 1 with the errors; null for an older glava, which check.js runs in a small window instead
  checkCommand(monitor, geometry, env = process.env) {
    if (!this.has('check')) return null;
    // A check starts no GLava of its own instance, so what the running one holds stays as it was
    const { states, latest } = this;
    this.states = new Map();
    const command = this.command(monitor, geometry, env);
    Object.assign(this, { states, latest });
    // --strict (1.22): a -D that matches no #define of the module fails the check, as a mistyped setting
    return { ...command, args: ['--check', ...(this.has('strictCheck') ? ['--strict'] : []),
      ...command.args.filter(arg => arg !== '--print-window' && !arg.startsWith('--status-fd='))] };
  }
}
