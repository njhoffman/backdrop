import { lyricLooksProblem } from './lyricText.js';
import { regionOf } from './regions.js';
import { seconds } from '../config/schema.js';
import { CHANNELS } from './channels.js';
import { BUILTIN_PRESETS, LISTED_PRESETS } from './presets.js';
import { withBackground } from './backgrounds.js';
import { ruleProblem, timeRange } from './autoRules.js';
import { VEIL_KINDS, veilStrength } from './palette.js';

// The visualizer config section, checked and normalized. Errors name the key, since the daemon only logs
// them and `backdrop visualizer reload` prints them.

export const ENGINES = ['glava', 'sleeve', 'projectm', 'lavfi'];
export const SLEEVE_NOW = ['lyrics', 'minimal', 'full', 'card', 'strip'];
export const SLEEVE_POSITIONS = ['top-left', 'top-center', 'top-right', 'center-left', 'center', 'center-right', 'bottom-left', 'bottom-center', 'bottom-right'];
export const SLEEVE_ALIGNS = ['left', 'center', 'right'];
// Line under line, or the whole song in one row moving right to left (sleeve 0.97.0)
export const SLEEVE_DIRECTIONS = ['vertical', 'horizontal'];
// A lyrics area of none leaves the lyrics out (sleeve 0.54.0), for a preset showing only the panel or the cover
export const SLEEVE_NO_LYRICS = 'none';
// The lyric text's names in `--style` (sleeve 0.56.0) and the lyrics background's (0.57.0); an older sleeve refuses
// them, so they go only to one that takes them (SleeveVisualizer)
export const SLEEVE_TEXT_STYLE = /^--lyrics-(?:scale|color|color-coming|weight|current-weight|current-glow|fade-top|fade-bottom|clear-top|clear-bottom)$/;
export const SLEEVE_BACKGROUND_STYLE = /^--lyrics-(?:background|art|flow|swirl)-[a-z][a-z0-9-]*$/;
// The color and glow of the words being sung (sleeve 0.68.0), apart from the rest of the current line
export const SLEEVE_SUNG_STYLE = /^--lyrics-sung-(?:color|glow)$/;
// The current line's own color, and the word being sung's color, glow, size and lift, with two effects' sizes (sleeve
// 0.77.0)
export const SLEEVE_WORD_STYLE = /^--lyrics-(?:current-color|word-color|word-glow|word-scale|word-lift|pulse-glow|swell-size)$/;
// Effects over the word style (sleeve 0.77.0), any of them together; none for none
export const SLEEVE_WORD_EFFECTS = ['pulse', 'ripple', 'wave', 'swell', 'spotlight', 'bounce', 'rise', 'trail', 'flicker', 'jitter', 'type', 'focus'];
// The effects a sleeve takes only from 0.101.0; an older one refuses the whole list, and the page would not start
export const SLEEVE_LATER_EFFECTS = ['flicker', 'jitter', 'type', 'focus'];
// How the words being sung show (sleeve 0.67.0) and how the fill moves through each (0.69.0): the page's own options,
// like the alignment
export const SLEEVE_WORDS = ['fill', 'word', 'pop', 'underline', 'none'];
export const SLEEVE_WORD_EASES = ['linear', 'ease-out', 'ease-in-out', 'steps'];
// The stylesheet variables sleeve (0.46.0) takes from `--style`, by its own rules (docs/specs/sleeve.md, Style): the
// cover and its animation, the scrim behind the lyrics, the now-playing panel's size and margin (0.49.0), all but the two it works out itself; values that cannot
// leave a CSS declaration or load anything
// The lyric text (0.56.0): its size, colors, weights, the current line's glow and the edge fades; and the lyrics
// background's cover and edge (0.57.0), --lyrics-art-* and the like standing for the window's --art-* on that layer
const SLEEVE_STYLE_NAME = new RegExp([
  '^--(?:art|flow|swirl)-[a-z][a-z0-9-]*$', '^--lyrics-scrim(?:-[a-z][a-z0-9-]*)?$', '^--now-(?:scale|margin)$',
  // Each part's opacity (0.78.0)
  '^--(?:lyrics(?:-current|-coming|-past|-glow|-background)?|now(?:-cover|-text)?|background)-opacity$',
  // A soft pill behind each row of the lyrics (0.79.0); the background's shape and blur go with its other names
  '^--lyrics-halo(?:-size)?$',
  // The count-in before a line after a break (0.70.0), a row of lyrics' gap and side fades (0.97.0), and the backing vocals' size and opacity (0.72.0)
  '^--lyrics-count-in$', '^--lyrics-row-gap$', '^--lyrics-fade-side$', '^--lyrics-backing-(?:size|opacity)$',
  // The now panel's own styling (0.80.0)
  '^--now-(?:text-scale|cover-scale|color|color-dim|glow|weight|title-weight|halo|halo-size)$', '^--song-fade$', '^--now-background(?:-padding|-radius|-edge|-shape)?$',
  // The containers, the lettering, the rest of the opacities and the panel's font and cover (0.100.0)
  '^--now-background-(?:opacity|mask|falloff|gradient|shadow|inner-shadow|border|blur|saturate|brightness)$',
  '^--now-(?:title|artist|album|source|seek|track|times|badge|shadow)-opacity$', '^--now-(?:font|letter-spacing|cover-radius|cover-shadow|cover-spin)$',
  '^--lyrics-(?:sung|word|ahead|effects|translation|count-in|message|shadow)-opacity$',
  // What the panel's cover place shows, the cover or the artist's portrait (0.110.0)
  '^--now-art$',
  '^--lyrics-(?:mask|mask-edge|margin|anchor|font|font-style|case|letter-spacing|line-gap|outline|rest-scale|rest-blur|current-background|tilt)$',
  `^(?:${SLEEVE_TEXT_STYLE.source.slice(1, -1)})$`, `^(?:${SLEEVE_BACKGROUND_STYLE.source.slice(1, -1)})$`,
  `^(?:${SLEEVE_SUNG_STYLE.source.slice(1, -1)})$`, `^(?:${SLEEVE_WORD_STYLE.source.slice(1, -1)})$`
].join('|'));
const SLEEVE_STYLE_COMPUTED = ['--art-layer-opacity', '--lyrics-scrim-alpha', '--lyrics-veil', '--swirl-tint-color'];
const SLEEVE_STYLE_VALUE = /^[a-z0-9 .,%()#+-]{0,100}$/i;
// sleeve's cover looks by name (`sleeve.cover`): each sets every variable that makes the look, so a switch from one
// to another leaves nothing of the first, and `style` lays over it. blurred is sleeve's own default, its swirl
// variables too (used by the swirl alone).
const BLURRED_COVER = {
  '--art-animation': 'none', '--art-size': '64', '--art-blur': '6', '--art-scale': '1.6', '--art-opacity': '0.6', '--art-dim': '0.45', '--art-saturation': '1.3',
  '--swirl-period': '60', '--swirl-size': '2',
  // sleeve's own defaults for the swirls' other names, set so that every cover sets the same names and a switch from a
  // Sunamu cover leaves none of its own behind
  '--swirl-delay': '10', '--swirl-brightness': '0.5', '--swirl-timing': 'ease-in-out', '--swirl-blur': '180px', '--swirl-tint': 'none',
  // The soft focus and the blends of sleeve 0.116.0 (slots.js SOFT_FOCUS_SINCE; not sent to an older one), off
  '--swirl-blend': 'exclusion', '--flow-zoom': '1.4', '--flow-resolution': '0.25', '--art-soft': '0', '--art-soft-second': 'auto', '--art-soft-to': 'none',
  '--art-soft-period': '40', '--art-soft-phase': '0', '--art-soft-repeat': 'infinite', '--art-soft-shape': 'even', '--art-soft-edge': '0.8'
};
const SWIRL_COVER = {
  ...BLURRED_COVER, '--art-animation': 'sleeve-art-swirl', '--art-opacity': '1', '--art-dim': '0', '--art-saturation': '1.5',
  '--art-size': '160', '--art-blur': '2', '--swirl-period': '35', '--swirl-size': '1.2'
};
// Sunamu's background (sleeve's CSS port): two copies of the cover twice the window, blurred 180px at half brightness,
// turning opposite ways once a minute, the second 10 s behind
const SUNAMU_COVER = {
  ...BLURRED_COVER, '--art-animation': 'sleeve-art-swirl-css', '--swirl-size': '2', '--swirl-period': '60', '--swirl-delay': '10',
  '--swirl-timing': 'ease-in-out', '--art-dim': '0', '--swirl-tint': 'none', '--swirl-blur': '180px', '--swirl-brightness': '0.5',
  '--art-saturation': '1.5', '--art-opacity': '1'
};
// Less blurred and brighter: soft shapes with edges that keep forming
const SOFT_COVER = { ...SUNAMU_COVER, '--swirl-blur': '50px', '--swirl-brightness': '0.75', '--art-saturation': '1.25', '--art-opacity': '0.75' };
// Unblurred copies turning evenly: the cover's own shapes in an exclusion collage
const SHARP_SUNAMU_COVER = { ...SUNAMU_COVER, '--swirl-blur': '0px', '--swirl-brightness': '1', '--art-saturation': '1', '--art-opacity': '0.5', '--swirl-timing': 'linear' };
// Soft focus (sleeve 0.116.0): the cover is given sharp to the shader, which blurs it as it draws, so the blur can move
// and differ between the copies and over the picture. At most 0.36 ms of a GTX 960 a frame at 1440p (2026-12-31). An
// older sleeve leaves the focus out and shows the sharp copies turning or warping
const SHARP_DRAWN = { '--art-size': '1024', '--art-blur': '0', '--flow-resolution': '0.5', '--art-opacity': '1', '--art-dim': '0.1', '--art-saturation': '1.2' };
const TURNING_FOCUS = { ...BLURRED_COVER, ...SHARP_DRAWN, '--art-animation': 'sleeve-art-swirl', '--swirl-size': '1.2' };
const FLOWING_FOCUS = { ...BLURRED_COVER, ...SHARP_DRAWN, '--art-animation': 'sleeve-art-flow', '--flow-zoom': '1.2' };
export const SLEEVE_COVERS = {
  blurred: BLURRED_COVER,
  // The blurred cover warping slowly (WebGL)
  flow: { ...BLURRED_COVER, '--art-animation': 'sleeve-art-flow' },
  // Sunamu's background: two copies of the cover turning opposite ways, blended so their colors keep mixing, with no
  // extra veil. Sunamu's own sizes (layers twice the window, the cover drawn at 64 and blurred, a turn a minute) left
  // a still, even wash of a pale cover's colors (2026-11-27): smaller layers and a sharper cover show its shapes, and a
  // turn in 35 s moves visibly without hurry, at the same cost
  swirl: SWIRL_COVER,
  // The cover itself, sharp and still across the window; sleeve lays a scrim behind the lyrics over a busy one
  sharp: { ...BLURRED_COVER, '--art-size': '512', '--art-blur': '0', '--art-scale': '1', '--art-opacity': '1', '--art-dim': '0.25' },
  // The swirl turning once a minute, as lyrics-blurred-slow has it
  'slow-swirl': { ...SWIRL_COVER, '--swirl-period': '60' },
  // Sunamu's background and the presets' variations on it (presets.js, `sunamu`), as covers any page can take
  sunamu: SUNAMU_COVER,
  'sunamu-tinted': { ...SUNAMU_COVER, '--swirl-tint': 'cover' },
  soft: SOFT_COVER,
  'soft-tinted': { ...SOFT_COVER, '--swirl-tint': 'cover' },
  offset: { ...SUNAMU_COVER, '--swirl-delay': '30' },
  vivid: { ...SUNAMU_COVER, '--art-saturation': '2.5' },
  'sharp-tinted': { ...SHARP_SUNAMU_COVER, '--swirl-tint': 'cover' },
  collage: { ...SHARP_SUNAMU_COVER, '--swirl-brightness': '1.4' },
  'collage-tinted': { ...SHARP_SUNAMU_COVER, '--swirl-brightness': '1.4', '--swirl-tint': 'cover' },
  duotone: { ...SHARP_SUNAMU_COVER, '--swirl-tint': '#4a6a9a' },
  // Both copies coming into focus and melting into color again
  'focus-pull': { ...TURNING_FOCUS, '--swirl-brightness': '0.7', '--art-soft': '0.8', '--art-soft-to': '0' },
  // One copy sharpening as the other melts
  'focus-trade': { ...TURNING_FOCUS, '--swirl-blend': 'average', '--swirl-brightness': '1.1', '--art-soft': '0.75', '--art-soft-to': '0', '--art-soft-phase': '0.5' },
  // One copy sharp and one soft, held so, in four blends: contrast, light, shade, and whichever is lighter
  'sharp-over-soft': { ...TURNING_FOCUS, '--swirl-blend': 'overlay', '--swirl-brightness': '1', '--art-soft': '0.7', '--art-soft-second': '0' },
  'sharp-in-haze': { ...TURNING_FOCUS, '--swirl-blend': 'screen', '--swirl-brightness': '0.6', '--art-soft': '0.75', '--art-soft-second': '0.05' },
  'sharp-in-shadow': { ...TURNING_FOCUS, '--swirl-blend': 'multiply', '--swirl-brightness': '1.3', '--art-soft': '0.6', '--art-soft-second': '0.1' },
  bokeh: { ...TURNING_FOCUS, '--swirl-blend': 'lighten', '--swirl-brightness': '0.8', '--art-soft': '0.7', '--art-soft-second': '0.1' },
  // Sharp around the edges and soft in the middle, where the lyrics are; and the reverse
  'focus-rim': { ...TURNING_FOCUS, '--swirl-blend': 'average', '--swirl-brightness': '1', '--art-soft-shape': 'rim', '--art-soft-edge': '0.85' },
  'focus-lens': { ...FLOWING_FOCUS, '--art-soft-shape': 'lens', '--art-soft-edge': '0.85' },
  // A band of focus crossing the soft cover
  'focus-sweep': { ...FLOWING_FOCUS, '--art-soft-shape': 'sweep', '--art-soft-period': '30' },
  // Each song's cover starts as its colors and sharpens over 15 s, then stays
  develop: { ...FLOWING_FOCUS, '--art-soft': '1', '--art-soft-to': '0', '--art-soft-repeat': 'once', '--art-soft-period': '30' }
};
// Whether an instance's look (instanceLook) draws the cover, so that its cover can be picked: a veil or a
// see-through page shows none
// The artist's picture (sleeve 0.110.0) stands where the cover does, and takes the same looks
export const coverShown = look => look.engine === 'sleeve' && /^(?:cover|artist)(@|$)/.test(String(look.sleeve?.background ?? ''));
export const MODULES = ['bars', 'graph', 'radial', 'circle', 'wave', 'vu', 'halo', 'waterfall'];
// Modules that need a newer glava than the rest: module -> its GLAVA_FEATURES name (the menu and check go by it)
export const MODULE_FEATURES = { vu: 'vu', halo: 'halo', waterfall: 'waterfall' };
export const AUDIO_BACKENDS = ['pulseaudio', 'fifo'];
export const ANCHORS = ['bottom', 'top', 'left', 'right', 'center', 'fill'];
const DIRECTIONS = { inward: 0, outward: 1 };
// cover: the now-playing song's cover (daemon/NowPlaying.js), the wallpaper's colors without one
export const PALETTE_SOURCES = ['config', 'wallpaper', 'cover', 'cycle'];
// palette.cycle when unset: one full turn of the hue with palette.source: cycle
export const DEFAULT_CYCLE_SECONDS = 300;
export const PALETTE_PICKS = ['vivid', 'dominant', 'complement'];
// palette.mode: how GLava 1.24's modules take their colors from the palette (COLOR_MODE); drift from glava 1.31,
// flow and pulse from 1.48, channels from 1.56
export const PALETTE_MODES = ['height', 'spectrum', 'level', 'cycle', 'hue', 'drift', 'flow', 'pulse', 'channels'];
// palette.period when unset: GLava's own PALETTE_PERIOD default, the seconds cycle and hue take to come round
const DEFAULT_PALETTE_PERIOD = 30;
// The most colors a palette holds (GLava's PALETTE)
export const PALETTE_MAX_COLORS = 8;
// palette.transition when unset: how long piped colors fade to the next wallpaper's or cover's; 0 jumps
export const DEFAULT_TRANSITION_SECONDS = 1.5;
const MAX_TRANSITION_SECONDS = 30;
// palette.tint's named colors, and how far a tint mixes in when it gives no amount
export const TINTS = { warm: '#ff8c3a', cool: '#5a82ff' };
export const DEFAULT_TINT_AMOUNT = 0.25;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Settings shared by every instance, which an instance cannot set for itself
export const SHARED_KEYS = ['enabled', 'wallpaper', 'reference_height', 'audio', 'source', 'glava', 'preset', 'presets', 'instances', 'only_while_playing', 'silence_grace', 'fade_ms', 'wallpaper_dim', 'latency_ms', 'screenshots', 'auto', 'preset_elsewhere', 'monitor_presets', 'lyric_looks'];
// Settings of one visualizer; at the top of the section they are the defaults every instance inherits
export const INSTANCE_KEYS = ['name', 'engine', 'visible', 'sleeve', 'projectm', 'lavfi', 'module', 'monitors', 'placement', 'rect', 'opacity', 'background', 'palette', 'channel', 'autogain', 'sound', 'defines', 'requests', ...MODULES];
// Settings of one engine
export const SLEEVE_KEYS = ['now', 'now_position', 'lyrics_align', 'lyrics_direction', 'lyrics_words', 'lyrics_word_ease', 'lyrics_word_effects', 'lyrics_area', 'now_area', 'background', 'lyrics_background', 'cover', 'style', 'map_below', 'no_sandbox', 'command'];
export const PROJECTM_KEYS = ['fps', 'preset_duration', 'preset_path', 'start', 'next_on_song', 'min_rating', 'transparency', 'tint', 'blend', 'folders', 'traits', 'playlist', 'match_colors', 'pointer', 'scale', 'notify', 'args', 'command'];
export const LAVFI_KEYS = ['bars', 'fps', 'render_scale', 'color', 'command', 'xwinwrap', 'args'];
export const PALETTE_KEYS = ['source', 'pick', 'min_contrast', 'cycle', 'transition', 'tint', 'song_pulse', 'mode', 'colors', 'period'];
// What a preset cannot change
export const PRESET_EXCLUDED = ['enabled', 'preset', 'presets', 'screenshots', 'auto', 'preset_elsewhere', 'monitor_presets', 'lyric_looks'];

// Objects merge recursively; lists and scalars from the override replace the base
export function deepMerge(base, override) {
  const result = { ...base };
  for (const [key, value] of Object.entries(override ?? {})) {
    result[key] = isObject(value) && isObject(base?.[key]) ? deepMerge(base[key], value) : value;
  }
  return result;
}

function fail(key, expected, value) {
  throw new Error(`visualizer.${key} must be ${expected}, not ${JSON.stringify(value)}`);
}

function oneOf(key, value, allowed) {
  if (!allowed.includes(value)) fail(key, allowed.join(', '), value);
  return value;
}

function integer(key, value, { min = 0, max = Infinity } = {}) {
  if (!Number.isInteger(value) || value < min || value > max) {
    fail(key, max === Infinity ? `an integer from ${min}` : `an integer from ${min} to ${max}`, value);
  }
  return value;
}

function text(key, value, expected) {
  if (typeof value !== 'string' || !value.trim() || /["\n\r]/.test(value)) fail(key, expected, value);
  return value.trim();
}

function fraction(key, value) {
  if (typeof value !== 'number' || !(value >= 0 && value <= 1)) fail(key, 'a number from 0 to 1', value);
  return value;
}

function boolean(key, value) {
  if (typeof value !== 'boolean') fail(key, 'true or false', value);
  return value;
}

// A length in pixels or a percentage of the monitor: 360, "25%"
export function length(key, value) {
  if (Number.isInteger(value) && value >= 0) return { px: value };
  const match = typeof value === 'string' && /^(\d+(?:\.\d+)?)%$/.exec(value.trim());
  if (match && Number(match[1]) <= 100) return { percent: Number(match[1]) };
  return fail(key, 'pixels or a percentage such as "25%"', value);
}

export function color(key, value) {
  if (typeof value !== 'string' || !/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) {
    fail(key, 'a color such as "#33aacc" or "#33aacc80"', value);
  }
  return value.toLowerCase();
}

function placement(key, value) {
  if (!isObject(value)) fail(key, 'a mapping with anchor, width, height and margin', value);
  return {
    anchor: oneOf(`${key}.anchor`, value.anchor ?? 'bottom', ANCHORS),
    width: length(`${key}.width`, value.width ?? '100%'),
    height: length(`${key}.height`, value.height ?? '25%'),
    margin: length(`${key}.margin`, value.margin ?? 0)
  };
}

function rect(key, value) {
  if (value === undefined || value === null) return null;
  if (!isObject(value)) fail(key, 'a mapping with x, y, width and height', value);
  return Object.fromEntries(['x', 'y', 'width', 'height'].map(name => {
    if (value[name] === undefined) fail(`${key}.${name}`, 'set when rect is used', undefined);
    return [name, length(`${key}.${name}`, value[name])];
  }));
}

// all, a list of monitor names, or a mapping of names to true or to their own placement/rect
// (A composed look adds `except`: the monitors given to their own preset, where the instance does not run; composeMonitors)
function monitors(value, layout, prefix = '') {
  if (value === 'all') return { all: true, overrides: {} };
  if (Array.isArray(value)) {
    if (!value.every(name => typeof name === 'string' && name)) fail(`${prefix}monitors`, 'all, a list of names or a mapping', value);
    return { all: false, overrides: Object.fromEntries(value.map(name => [name, layout])) };
  }
  if (!isObject(value)) fail(`${prefix}monitors`, 'all, a list of names or a mapping', value);
  const overrides = {};
  for (const [name, entry] of Object.entries(value)) {
    if (entry === false) continue;
    if (entry === true) {
      overrides[name] = layout;
      continue;
    }
    if (!isObject(entry)) fail(`${prefix}monitors.${name}`, 'true, false or a mapping with placement or rect', entry);
    overrides[name] = {
      placement: entry.placement ? placement(`${prefix}monitors.${name}.placement`, { ...entry.placement }) : layout.placement,
      rect: entry.rect !== undefined ? rect(`${prefix}monitors.${name}.rect`, entry.rect) : layout.rect
    };
  }
  return { all: false, overrides };
}

// One color, or two for a gradient across `position` pixels of GRADIENT, as a GLava COLOR. @fg: lets a
// later --pipe binding replace the color live.
function gradientColor(key, value, position) {
  const colors = Array.isArray(value) ? value : [value];
  // More than two make a palette for palette.mode; without one, the first two are the gradient
  if (!colors.length || colors.length > PALETTE_MAX_COLORS) fail(key, `one color, two for a gradient, up to ${PALETTE_MAX_COLORS} for palette.mode`, value);
  colors.forEach((item, index) => color(`${key}[${index}]`, item));
  const [from, to] = colors.slice(0, 2).map((item, index) => color(`${key}[${index}]`, item));
  return to ? `@fg:mix(${from}, ${to}, clamp(${position} / GRADIENT, 0, 1))` : `@fg:${from}`;
}

// A module's PALETTE of one to eight colors, the first two bound as fg and fg2 (halo)
function paletteList(key, value) {
  const colors = (Array.isArray(value) ? value : [value]);
  if (!colors.length || colors.length > PALETTE_MAX_COLORS) fail(key, `one to ${PALETTE_MAX_COLORS} colors`, value);
  // GLava reads a default up to the next whitespace, so a comma right after one would be taken into it
  return colors.map((item, index) => `${index === 0 ? '@fg:' : index === 1 ? '@fg2:' : ''}${color(`${key}[${index}]`, item)}`).join(' , ');
}

// A GLSL float literal
function glslFloat(value) {
  return Number.isInteger(value) ? `${value}.0` : String(value);
}

function number(key, value, { min = -Infinity, max = Infinity, above = null } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (above !== null && value <= above)) {
    const range = max !== Infinity ? `a number from ${min} to ${max}` : min === -Infinity ? 'a number' : `a number from ${min}`;
    fail(key, above !== null ? `a number above ${above}` : range, value);
  }
  return value;
}

// The fade between presets is awaited in the daemon's queue, so a long one holds every control request; waits in
// seconds are timers, which Node cannot set past about 24.8 days. One day is longer than either needs.
const FADE_MAX_MS = 10000;
const GRACE_MAX_S = 86400;

// Converters from a typed option to a #define value, by kind
const OPTION_KINDS = {
  count: (key, value) => integer(key, value, { min: 1 }),
  size: (key, value) => glslFloat(number(key, value, { min: 0 })),
  width: (key, value) => glslFloat(number(key, value, { above: 0 })),
  offset: (key, value) => glslFloat(number(key, value)),
  flag: (key, value) => (boolean(key, value) ? 1 : 0),
  degrees: (key, value) => `(${glslFloat(number(key, value))} * PI / 180.0)`,
  percent: (key, value) => integer(key, value, { min: 0, max: 100 }),
  fraction: (key, value) => glslFloat(number(key, value, { min: 0, max: 1 })),
  foreground: (key, value) => `@fg:${color(key, value)}`,
  background: (key, value) => `@bg:${color(key, value)}`,
  color: (key, value) => color(key, value),
  // A color, or none: vec4(0.0), which glava's glow takes as no tint
  tint: (key, value) => (value === 'none' ? 'vec4(0.0)' : color(key, value))
};

// A choice of words as a #define's value: option value -> the define's; the words are its choices (the menu's)
const choice = values => Object.assign((key, value) => values[oneOf(key, value, Object.keys(values))], { choices: Object.keys(values), values });

// glava 1.46's options of the modules around a ring (halo, radial, circle): what fills the ring's inside, and rings
// thrown off on beats
export const RING_CENTERS = ['none', 'orb', 'ripples', 'wave', 'scope', 'mist', 'sparks', 'minibars'];
const RING_OPTIONS = {
  center: ['CENTER', choice(Object.fromEntries(RING_CENTERS.map(name => [name, name.toUpperCase()])))],
  center_color: ['CENTER_COLOR', 'color'],
  center_opacity: ['CENTER_OPACITY', 'fraction'],
  // How tall wave, scope and minibars are, 1 the usual
  center_amplify: ['CENTER_AMPLIFY', 'size'],
  // A ring thrown off on each beat, in percent (0 off; a #define glava tests with #if, so a change reloads)
  beat_ring: ['BEAT_RING', 'percent']
};
// glava 1.46's BASS_SWELL: how much further the module reaches out at full bass (0.5 is half again)
const BASS_OPTIONS = { bass_swell: ['BASS_SWELL', 'size'] };

// Typed options of the modules other than bars: option name -> [#define, kind or converter]. Only the
// options given are written; the rest keep GLava's defaults.
const MODULE_OPTIONS = {
  graph: {
    amplify: ['VSCALE', 'count'],
    colors: ['COLOR', (key, value) => gradientColor(key, value, 'pos')],
    gradient: ['GRADIENT', 'count'],
    direction: ['DIRECTION', choice({ inward: 1, outward: -1 })],
    outline: ['DRAW_OUTLINE', 'flag'],
    outline_color: ['OUTLINE', 'background'],
    highlight: ['DRAW_HIGHLIGHT', 'flag'],
    anti_alias: ['ANTI_ALIAS', 'flag'],
    join_channels: ['JOIN_CHANNELS', 'flag'],
    flip: ['INVERT', 'flag'],
    // Along the window's height (glava 1.34): down a monitor's left edge, or its right with flip
    vertical: ['MIRROR_YX', 'flag']
  },
  radial: {
    radius: ['C_RADIUS', 'size'],
    // How far the center grows with the bass, in pixels (glava 1.27)
    bass_pulse: ['BASS_PULSE', 'size'],
    line: ['C_LINE', 'size'],
    bars: ['NBARS', 'count'],
    width: ['BAR_WIDTH', 'width'],
    amplify: ['AMPLIFY', 'count'],
    colors: ['COLOR', (key, value) => gradientColor(key, value, 'd')],
    gradient: ['GRADIENT', 'count'],
    rotate: ['ROTATE', 'degrees'],
    // The left and right channels swapped
    flip: ['INVERT', 'flag'],
    outline_color: ['OUTLINE', 'background'],
    offset_x: ['CENTER_OFFSET_X', 'offset'],
    offset_y: ['CENTER_OFFSET_Y', 'offset'],
    // Higher draws sharper, more jagged edges: the bars' and the ring's
    bar_alias: ['BAR_ALIAS_FACTOR', 'width'],
    ring_alias: ['C_ALIAS_FACTOR', 'width'],
    ...RING_OPTIONS,
    // halo's particles and smoke (glava 1.46): particles at each sector (0 off), where on the bars they start (0 the
    // ring, 1 the bars' tips), how far they go, and how bright the spectrum makes them
    particles: ['PARTICLES', Object.assign((key, value) => integer(key, value, { min: 0, max: 4 }), { numeric: true })],
    sectors: ['SECTORS', 'count'],
    particle_lift: ['PARTICLE_LIFT', 'fraction'],
    spread: ['SPREAD', 'size'],
    particle_size: ['PARTICLE_SIZE', 'width'],
    particle_life: ['PARTICLE_LIFE', 'width'],
    particle_gain: ['PARTICLE_GAIN', 'size'],
    beat_swell: ['BEAT_SWELL', 'fraction'],
    particle_shape: ['PARTICLE_SHAPE', choice({ dot: 'DOT', streak: 'STREAK' })],
    particle_color: ['PARTICLE_COLOR', 'color'],
    smoke: ['SMOKE', 'percent'],
    smoke_color: ['SMOKE_COLOR', 'color'],
    smoke_speed: ['SMOKE_SPEED', 'size'],
    smoke_scale: ['SMOKE_SCALE', 'width']
  },
  circle: {
    radius: ['C_RADIUS', 'size'],
    bass_pulse: ['BASS_PULSE', 'size'],
    // The inside of the ring (glava 1.39), transparent by default
    inner: ['INNER', 'background'],
    line: ['C_LINE', 'size'],
    color: ['OUTLINE', 'foreground'],
    amplify: ['AMPLIFY', 'count'],
    rotate: ['ROTATE', 'degrees'],
    fill: ['C_FILL', 'flag'],
    smooth: ['C_SMOOTH', 'flag'],
    // The left and right channels swapped, and the ring moved off the window's center (glava 1.36, as radial's)
    flip: ['INVERT', 'flag'],
    offset_x: ['CENTER_OFFSET_X', 'offset'],
    offset_y: ['CENTER_OFFSET_Y', 'offset'],
    ...RING_OPTIONS,
    // How far a beat ring goes, and the size of center sparks (pixels)
    spread: ['SPREAD', 'size'],
    particle_size: ['PARTICLE_SIZE', 'width']
  },
  wave: {
    color: ['BASE_COLOR', 'foreground'],
    min_thickness: ['MIN_THICKNESS', 'size'],
    max_thickness: ['MAX_THICKNESS', 'size'],
    amplify: ['AMPLIFY', 'count'],
    outline_color: ['OUTLINE', 'background'],
    // How much each pixel from the center line brightens the color (glava 1.54; 0 keeps the color everywhere)
    brighten: ['BRIGHTEN', 'size'],
    // The channel the line follows (glava 1.36): left, right, or both averaged; apart from the instance's channel, the
    // speaker it listens to
    draws: ['CHANNEL', choice({ left: 'LEFT', right: 'RIGHT', mix: 'MIX' })],
    // Along the window's height (glava 1.34), centered in it
    vertical: ['MIRROR_YX', 'flag']
  },
  // glava 1.34's left and right VU meters: analog dials (needle) or LED ladders (leds, colored along the palette)
  vu: {
    style: ['STYLE', choice({ needle: 'NEEDLE', leds: 'LEDS' })],
    // dBFS that reads 0 VU, and where the peak lamp lights
    reference: ['VU_REFERENCE', 'offset'],
    peak_lamp: ['PEAK_LAMP', 'offset'],
    color: ['NEEDLE_COLOR', 'foreground'],
    face: ['FACE', 'background'],
    gap: ['METER_GAP', 'size'],
    scale_width: ['SCALE_WIDTH', 'width'],
    needle_width: ['NEEDLE_WIDTH', 'width'],
    segments: ['SEGMENTS', 'count'],
    segment_gap: ['SEGMENT_GAP', 'size'],
    // The lowest level the LEDs show, VU
    floor: ['LED_FLOOR', 'offset'],
    // auto (glava 1.40: dials side by side in a wide window, LED ladders stacked there), side or stack (glava 1.36)
    layout: ['LAYOUT', choice({ auto: 'AUTO', side: 'SIDE', stack: 'STACK' })],
    // A thin needle at the held peak (glava 1.36), and the dial's colors
    peak_needle: ['PEAK_NEEDLE', 'flag'],
    red_zone: ['RED_ZONE', 'color'],
    peak_color: ['PEAK_COLOR', 'color'],
    scale_color: ['SCALE_COLOR', 'color'],
    // How bright an unlit LED is, 0 to 1
    led_off: ['LED_OFF', 'fraction'],
    // The ladders run from the top (or the right)
    flip: ['FLIP', 'flag'],
    keep_stereo: ['DISABLE_MONO', 'flag']
  },
  // glava 1.42's halo: particles rising off a ring, bright with the spectrum at their angle, swelling on the beat,
  // over smoke drifting outward; its glow is on by default (BLOOM 40)
  halo: {
    radius: ['C_RADIUS', 'size'],
    bass_pulse: ['BASS_PULSE', 'size'],
    line: ['C_LINE', 'size'],
    ring_color: ['RING', 'color'],
    ...RING_OPTIONS,
    // How far the spectrum pushes the ring's line out (pixels, glava 1.46; 0 a plain ring)
    ring_amplify: ['RING_AMPLIFY', 'size'],
    // How far a particle rises (pixels), its size at the ring, and the seconds it takes to rise
    spread: ['SPREAD', 'size'],
    particle_size: ['PARTICLE_SIZE', 'width'],
    particle_life: ['PARTICLE_LIFE', 'width'],
    // Places on the ring particles rise from, and particles at each
    sectors: ['SECTORS', 'count'],
    particles: ['PARTICLES', 'count'],
    // How bright the spectrum makes the particles
    amplify: ['AMPLIFY', 'count'],
    colors: ['PALETTE', (key, value) => paletteList(key, value)],
    beat_swell: ['BEAT_SWELL', 'fraction'],
    // Percent, 0 off (a #define glava tests with #if, so a change reloads)
    smoke: ['SMOKE', 'percent'],
    smoke_color: ['SMOKE_COLOR', 'color'],
    // glava 1.43: which way the particles go and their shape (#if-tested, so a change reloads), how fast the smoke
    // drifts (1 the usual pace, 0 still) and the size of its puffs (pixels)
    rise: ['RISE', choice({ outward: 'OUTWARD', inward: 'INWARD' })],
    particle_shape: ['PARTICLE_SHAPE', choice({ dot: 'DOT', streak: 'STREAK' })],
    smoke_speed: ['SMOKE_SPEED', 'size'],
    smoke_scale: ['SMOKE_SCALE', 'width'],
    rotate: ['ROTATE', 'degrees'],
    flip: ['INVERT', 'flag'],
    offset_x: ['CENTER_OFFSET_X', 'offset'],
    offset_y: ['CENTER_OFFSET_Y', 'offset'],
    // The ring and the particles' rise drawn smaller to fit a small window (glava 1.44; on by default)
    fit: ['FIT', 'flag']
  },
  // glava 1.58's waterfall: the spectrum's history, each moment a row colored by how loud each frequency was
  waterfall: {
    colors: ['PALETTE', (key, value) => paletteList(key, value)],
    // Pixels a second the history moves, scaled with the window
    scroll: ['SCROLL_SPEED', 'size'],
    // The newest sound at the bottom, the history rising (sideways: the newest on the left)
    flip: ['FLIP', 'flag'],
    // Sideways: a spectrogram, low notes at the bottom
    vertical: ['MIRROR_YX', 'flag'],
    direction: ['DIRECTION', choice({ low_first: 0, high_first: 1 })],
    draws: ['CHANNEL', choice({ left: 'LEFT', right: 'RIGHT', mix: 'MIX' })],
    gain: ['GAIN', 'size'],
    // Percent: levels up to it stay transparent, and how far the oldest sound has faded
    floor: ['LEVEL_FLOOR', 'percent'],
    fade: ['FADE', 'percent']
  }
};
MODULE_OPTIONS.graph.keep_stereo = ['DISABLE_MONO', 'flag'];
for (const module of ['graph', 'wave', 'radial', 'circle', 'halo']) Object.assign(MODULE_OPTIONS[module], BASS_OPTIONS);

// glava 1.57's frequency limits, of the modules that draw the spectrum: the lowest and highest shown, in Hz (0 none).
// They are defines of glava's smooth_parameters.glsl, not of a module's own file, so `--list=defines -m` lacks them
const hertz = Object.assign((key, value) => integer(key, value, { min: 0, max: 48000 }), { numeric: true });
const RANGE_OPTIONS = { low_hz: ['SAMPLE_LOW_HZ', hertz], high_hz: ['SAMPLE_HIGH_HZ', hertz] };
export const RANGE_DEFINES = Object.values(RANGE_OPTIONS).map(([define]) => define);
export const SPECTRUM_MODULES = ['bars', 'graph', 'radial', 'circle', 'halo', 'waterfall'];
for (const module of SPECTRUM_MODULES.filter(name => name !== 'bars')) Object.assign(MODULE_OPTIONS[module], RANGE_OPTIONS);

// glava 1.34's glow in every module (GlavaVisualizer leaves these out for an older glava): BLOOM, how strong in
// percent (0 off; a #define glava tests with #if, so a change reloads), its radius in pixels and the share that
// follows the music's level (bindings, so they change live)
export const BLOOM_DEFINES = ['BLOOM', 'BLOOM_RADIUS', 'BLOOM_REACT'];

// The highest frame rate glava.framerate and glava.load_framerate take
export const FRAMERATE_MAX = 1000;

// The frame rate a GLava instance runs at: the configured one, or under load the lower of it and load_framerate
// (0, glava's own limit, counts as unlimited); 0 for glava's own
export function glavaFramerate({ framerate, loadFramerate }, lowered = false) {
  if (!lowered || !loadFramerate) return framerate;
  return framerate ? Math.min(framerate, loadFramerate) : loadFramerate;
}
const BLOOM_OPTIONS = { bloom: ['BLOOM', 'percent'], bloom_radius: ['BLOOM_RADIUS', 'size'], bloom_react: ['BLOOM_REACT', 'percent'] };
// Every module's (GlavaVisualizer leaves each out for a glava without it, DEFINE_FEATURES): the glow's tint (1.36), a
// flash toward white on beats (1.27), and with palette mode drift the colors it drifts between (1.31)
const SHARED_OPTIONS = {
  ...BLOOM_OPTIONS,
  bloom_color: ['BLOOM_COLOR', 'tint'],
  beat_flash: ['BEAT_FLASH', 'fraction'],
  drift: ['DRIFT_STOPS', choice({ random: 0, palette: 1 })]
};
for (const options of Object.values(MODULE_OPTIONS)) Object.assign(options, SHARED_OPTIONS);

// The bars' options beyond barsDefines' own: its outline's color, keeping two halves with setmirror's mono, and the
// left and right channels swapped (its flip is FLIP, the way the bars grow)
const BARS_EXTRA_OPTIONS = {
  ...SHARED_OPTIONS, ...BASS_OPTIONS, ...RANGE_OPTIONS, outline_color: ['BAR_OUTLINE', 'background'], keep_stereo: ['DISABLE_MONO', 'flag'],
  swap_channels: ['INVERT', 'flag']
};
const BARS_OPTIONS = ['width', 'gap', 'outline', 'amplify', 'colors', 'gradient', 'direction', 'flip', 'vertical', ...Object.keys(BARS_EXTRA_OPTIONS)];

// The #defines backdrop writes for a module's typed options (test/visualizer/glavaDefines.integration.test.js holds them
// to `glava --list=defines`): bars' own from barsDefines, the rest from MODULE_OPTIONS
const BARS_DEFINES = ['BAR_WIDTH', 'BAR_GAP', 'BAR_OUTLINE_WIDTH', 'AMPLIFY', 'GRADIENT', 'COLOR', 'DIRECTION', 'FLIP', 'MIRROR_YX'];
// The same read backwards: #define -> [option, kind] (a kind as MODULE_OPTIONS has it), for glava's gallery presets
const BARS_DEFINE_OPTIONS = {
  BAR_WIDTH: ['width', 'count'], BAR_GAP: ['gap', 'size'], BAR_OUTLINE_WIDTH: ['outline', 'size'], AMPLIFY: ['amplify', 'count'],
  GRADIENT: ['gradient', 'count'], DIRECTION: ['direction', choice(DIRECTIONS)], FLIP: ['flip', 'flag'], MIRROR_YX: ['vertical', 'flag']
};
export function moduleDefineOptions(module) {
  const options = module === 'bars' ? BARS_EXTRA_OPTIONS : MODULE_OPTIONS[module] ?? {};
  return {
    ...Object.fromEntries(Object.entries(options).map(([name, [define, kind]]) => [define, [name, kind]])),
    ...(module === 'bars' ? BARS_DEFINE_OPTIONS : {})
  };
}

export function moduleOptionDefines(module) {
  if (module === 'bars') return [...BARS_DEFINES, ...Object.values(BARS_EXTRA_OPTIONS).map(([define]) => define)];
  return Object.values(MODULE_OPTIONS[module] ?? {}).map(([define]) => define);
}

// Rejects keys of a mapping that are not in known, naming what is (key is the mapping's full key)
function knownKeys(key, value, known, what) {
  if (!isObject(value)) fail(key, 'a mapping', value);
  for (const name of Object.keys(value)) {
    if (!known.includes(name)) fail(`${key ? `${key}.` : ''}${name}`, `one of the ${what} (${known.join(', ')})`, name);
  }
}

function moduleDefines(module, value, prefix = '') {
  const options = MODULE_OPTIONS[module];
  knownKeys(`${prefix}${module}`, value, Object.keys(options), `${module} options`);
  return Object.fromEntries(Object.entries(value).map(([name, item]) => {
    const [define, kind] = options[name];
    const convert = typeof kind === 'function' ? kind : OPTION_KINDS[kind];
    return [define, convert(`${prefix}${module}.${name}`, item)];
  }));
}

// Each module's foreground color: its #define, the typed option that sets it, the color when the option is
// not given (backdrop's for bars, GLava's own for the rest) and the gradient's position variable
export const PIPED_COLORS = {
  bars: { define: 'COLOR', option: 'colors', fallback: '#33aacc', position: 'd' },
  graph: { define: 'COLOR', option: 'colors', fallback: ['#802a2a', '#4f4f92'], position: 'pos' },
  radial: { define: 'COLOR', option: 'colors', fallback: ['#cc3333', '#cca0a0'], position: 'd' },
  circle: { define: 'OUTLINE', option: 'color', fallback: '#333333' },
  wave: { define: 'BASE_COLOR', option: 'color', fallback: '#b33373' },
  vu: { define: 'NEEDLE_COLOR', option: 'color', fallback: '#f2f2f2' },
  // Its palette itself: the colors go in as a list (list), not a gradient
  halo: { define: 'PALETTE', option: 'colors', fallback: ['#ffb347', '#ff4f6d'], list: true },
  waterfall: { define: 'PALETTE', option: 'colors', fallback: ['#7030c0', '#ffc070'], list: true }
};

function paletteSettings(value, prefix) {
  const key = name => `${prefix}palette.${name}`;
  knownKeys(`${prefix}palette`, value, PALETTE_KEYS, 'palette settings');
  const minContrast = value.min_contrast ?? 3;
  if (typeof minContrast !== 'number' || !(minContrast >= 1 && minContrast <= 21)) fail(key('min_contrast'), 'a contrast ratio from 1 to 21', minContrast);
  let cycle;
  try {
    cycle = seconds(value.cycle ?? DEFAULT_CYCLE_SECONDS);
  } catch {
    fail(key('cycle'), 'a time such as 90s, 5m or 1h', value.cycle);
  }
  let transition = value.transition ?? DEFAULT_TRANSITION_SECONDS;
  try {
    if (typeof transition !== 'number') transition = seconds(transition);
  } catch {
    transition = NaN;
  }
  if (!(transition >= 0 && transition <= MAX_TRANSITION_SECONDS)) fail(key('transition'), `a time from 0 to ${MAX_TRANSITION_SECONDS}s such as 1.5 or 2s`, value.transition);
  const source = oneOf(key('source'), value.source ?? 'config', PALETTE_SOURCES);
  const tint = tintList(key('tint'), value.tint ?? []);
  const songPulse = fraction(key('song_pulse'), value.song_pulse ?? 0);
  // GLava draws the palette itself (glava 1.24) from the configured colors, which are then not piped: it applies to an
  // instance with source config and no tint or pulse (GlavaVisualizer.palettePlan). Elsewhere it yields rather than
  // fails, since presets lay their own sources over the section's palette.
  const mode = value.mode === undefined || value.mode === null ? null : oneOf(key('mode'), value.mode, PALETTE_MODES);
  // The colors mode draws with, in place of the module's own; any module takes them, those with one color too
  const colors = value.colors ?? null;
  if (colors !== null && (!Array.isArray(colors) || !colors.length || colors.length > PALETTE_MAX_COLORS)) fail(key('colors'), `a list of one to ${PALETTE_MAX_COLORS} colors`, colors);
  let period = value.period ?? DEFAULT_PALETTE_PERIOD;
  try {
    if (typeof period !== 'number') period = seconds(period);
  } catch {
    period = NaN;
  }
  if (!(period > 0)) fail(key('period'), 'a time such as 30, 90s or 5m', value.period);
  return {
    source,
    pick: oneOf(key('pick'), value.pick ?? 'vivid', PALETTE_PICKS),
    minContrast,
    cycle,
    transition,
    tint,
    songPulse,
    mode,
    colors: colors && colors.map((item, index) => color(`${key('colors')}[${index}]`, item).slice(0, 7)),
    period
  };
}

// palette.tint: colors mixed over the palette in hours of the day, the first range that holds winning, as
// { time, color (#rrggbbff), amount }
function tintList(key, value) {
  const expected = 'a list of { time: a range of the day such as 22:00-06:00, tint: warm, cool or a color, amount: 0 to 1 }';
  if (!Array.isArray(value)) fail(key, expected, value);
  return value.map((item, index) => {
    const at = `${key}[${index}]`;
    if (!isObject(item)) fail(at, expected, item);
    knownKeys(at, item, ['time', 'tint', 'amount'], 'tint settings');
    if (!timeRange(item.time)) fail(`${at}.time`, 'a range of the day such as 22:00-06:00', item.time);
    const hex = TINTS[item.tint] ?? (typeof item.tint === 'string' && /^#[0-9a-f]{6}$/i.test(item.tint) ? item.tint
      : fail(`${at}.tint`, `${Object.keys(TINTS).join(', ')} or a color such as #ff8c3a`, item.tint));
    return { time: item.time, color: `${hex.toLowerCase()}ff`, amount: fraction(`${at}.amount`, item.amount ?? DEFAULT_TINT_AMOUNT) };
  });
}

// With palette.source: wallpaper, cover or cycle, the module's foreground #define reads its colors from GLava's stdin
// (--pipe): `@fg:` for one color, `mix(@fg:, @fg2:, ...)` for a gradient, so each end can change. Returns
// that #define and the configured colors as #rrggbbaa, which the visualizer sends as soon as it starts:
// A piped value that never arrives stays unset, so a gradient fades to nothing (the manager sends them again once the window is up).
// Fixed colors are piped as well, so a change needs no restart, when they are set: the rest keep the shader's own
// default, which may be more than one color can say. A raw #define for it stays in the shader.
function configuredColors(module, raw, prefix) {
  const { option } = PIPED_COLORS[module] ?? {};
  const value = option && raw[module]?.[option];
  if (value === undefined || value === null) return null;
  return (Array.isArray(value) ? value : [value]).map((item, index) => color(`${prefix}${module}.${option}[${index}]`, item).slice(0, 7));
}

// The colors a module draws with when none are configured, as piped values ({ fg } or { fg, fg2 }, #rrggbbaa): what
// glava 1.35 is sent for an instance that configures none (GlavaVisualizer.bindsColors)
export function defaultPipe(module) {
  const fallback = PIPED_COLORS[module]?.fallback;
  if (!fallback) return null;
  const [fg, fg2] = (Array.isArray(fallback) ? fallback : [fallback]).map(item => `${item.toLowerCase()}ff`);
  return fg2 ? { fg, fg2 } : { fg };
}

function pipesFixedColors(module, raw) {
  const { define, option } = PIPED_COLORS[module];
  return raw.defines?.[define] === undefined && (module === 'bars' || raw[module]?.[option] !== undefined);
}

function pipedColors(module, raw, prefix, source) {
  const { define, option, fallback, position, list } = PIPED_COLORS[module];
  if (raw.defines?.[define] !== undefined) {
    fail(`${prefix}defines.${define}`, `left out with palette.source: ${source} (set ${module}.${option} instead)`, raw.defines[define]);
  }
  const value = raw[module]?.[option] ?? fallback;
  const colors = (Array.isArray(value) ? value : [value]).map((item, index) => color(`${prefix}${module}.${option}[${index}]`, item));
  const [from, to] = colors;
  const opaque = item => (item.length === 7 ? `${item}ff` : item);
  if (list) return { define: [define, paletteList(`${prefix}${module}.${option}`, colors)], pipe: { fg: opaque(from), fg2: opaque(to ?? from) } };
  return to
    // GLava reads a default up to the next whitespace, so a comma right after one would be taken into it
    ? { define: [define, `mix(@fg:${from} , @fg2:${to} , clamp(${position} / GRADIENT, 0, 1))`], pipe: { fg: opaque(from), fg2: opaque(to) } }
    : { define: [define, `@fg:${from}`], pipe: { fg: opaque(from) } };
}

// Typed options of the bars module as GLava #defines, with backdrop's defaults for the ones not given
function barsDefines(value, prefix = '') {
  const key = name => `${prefix}bars.${name}`;
  knownKeys(`${prefix}bars`, value, BARS_OPTIONS, 'bars options');
  return {
    BAR_WIDTH: integer(key('width'), value.width ?? 20, { min: 1 }),
    BAR_GAP: integer(key('gap'), value.gap ?? 1),
    BAR_OUTLINE_WIDTH: integer(key('outline'), value.outline ?? 0),
    AMPLIFY: integer(key('amplify'), value.amplify ?? 200, { min: 1 }),
    GRADIENT: integer(key('gradient'), value.gradient ?? 80, { min: 1 }),
    COLOR: gradientColor(key('colors'), value.colors ?? '#33aacc', 'd'),
    DIRECTION: DIRECTIONS[oneOf(key('direction'), value.direction ?? 'inward', Object.keys(DIRECTIONS))],
    FLIP: boolean(key('flip'), value.flip ?? false) ? 1 : 0,
    // Along the window's height: bars rising from the left edge, or the right with flip
    ...(value.vertical === undefined ? {} : { MIRROR_YX: boolean(key('vertical'), value.vertical) ? 1 : 0 }),
    // Needed for "native" transparency to fade the bars
    USE_ALPHA: 1,
    ...Object.fromEntries(Object.entries(BARS_EXTRA_OPTIONS).filter(([name]) => value[name] !== undefined)
      .map(([name, [define, kind]]) => [define, typeof kind === 'function' ? kind(key(name), value[name]) : OPTION_KINDS[kind](key(name), value[name])]))
  };
}

function defines(value, prefix = '') {
  if (!isObject(value)) fail(`${prefix}defines`, 'a mapping of #define names to values', value);
  return Object.fromEntries(Object.entries(value).map(([name, item]) => {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) fail(`${prefix}defines.${name}`, 'an upper-case GLSL name', name);
    if (typeof item === 'boolean') return [name, item ? 1 : 0];
    if (typeof item !== 'number' && (typeof item !== 'string' || /[\n\r]/.test(item))) fail(`${prefix}defines.${name}`, 'a number, string or boolean', item);
    return [name, item];
  }));
}

function stringList(key, value) {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string' && !/[\n\r]/.test(item))) {
    fail(key, 'a list of strings', value);
  }
  return value;
}

// The active module's typed options; the sections of the other modules are checked too, so a mistake shows
// before switching to them
function typedDefines(module, section, prefix) {
  const of = name => (name === 'bars' ? barsDefines(section.bars ?? {}, prefix) : moduleDefines(name, section[name] ?? {}, prefix));
  for (const name of MODULES) if (name !== module && section[name] !== undefined) of(name);
  return of(module);
}

// One visualizer from its merged settings
// A part of an area: pixels or a percentage of the window
const AREA_PART = '(\\d+(?:\\.\\d+)?%?)';
const AREA = new RegExp(`^${AREA_PART}x${AREA_PART}\\+${AREA_PART}\\+${AREA_PART}$`);

function area(key, value, none = false) {
  if (none && typeof value === 'string' && value.trim() === SLEEVE_NO_LYRICS) return SLEEVE_NO_LYRICS;
  const match = typeof value === 'string' ? AREA.exec(value.trim()) : null;
  const parts = match?.slice(1) ?? [];
  const sized = parts.length && parseFloat(parts[0]) > 0 && parseFloat(parts[1]) > 0;
  if (!sized || parts.some(part => part.endsWith('%') && parseFloat(part) > 100)) {
    fail(key, `an area such as 33%x100%+0+0 (WxH+X+Y, pixels or percent of the window)${none ? ', or none' : ''}`, value);
  }
  return value.trim();
}

const VEIL_NAMES = Object.keys(VEIL_KINDS).join(', ');

function sleeveBackground(key, value) {
  const blend = typeof value === 'string' ? /^(?:cover|artist)@(\d*\.?\d+)$/.exec(value) : null;
  const veil = veilStrength(value);
  const known = value === 'transparent' || value === 'cover' || value === 'artist' || (veil !== null && veil <= 1) || (typeof value === 'string' && /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value));
  if (!known && !(blend && Number(blend[1]) <= 1)) fail(key, `transparent, a veil from the wallpaper (${VEIL_NAMES}, with a strength such as auto@0.5), #rrggbb, #rrggbbaa, cover, cover@0.6, artist or artist@0.6`, value);
  // The veils a page worked out itself before 3.160.0: display.veil is in the background, under every window
  return veil === null ? value : 'transparent';
}

// A GLava instance's window background (glava 1.17.1's --pipe=background): transparent, a color, or a veil worked
// out from the wallpaper under the window as for sleeve (auto, muted, with a strength such as auto@0.5)
function glavaBackground(key, value) {
  if (typeof value === 'string' && /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return value.length === 7 ? `${value.toLowerCase()}ff` : value.toLowerCase();
  const veil = veilStrength(value);
  if (value === 'transparent' || (veil !== null && veil <= 1)) return value;
  return fail(key, `transparent, a veil from the wallpaper (${VEIL_NAMES}, with a strength such as auto@0.5), #rrggbb or #rrggbbaa`, value);
}

// The word effects as sleeve takes them: none, or the effects named (a list, or words with spaces or commas between) in
// their own order, each once
export function wordEffectsOf(value) {
  const names = (Array.isArray(value) ? value : String(value ?? '').split(/[\s,]+/)).map(name => String(name).trim()).filter(Boolean);
  if (!names.length || (names.length === 1 && names[0] === 'none')) return [];
  return names;
}
function wordEffects(key, value) {
  if (typeof value !== 'string' && !Array.isArray(value)) return fail(key, `none or any of ${SLEEVE_WORD_EFFECTS.join(', ')}`, value);
  const names = wordEffectsOf(value);
  if (names.some(name => !SLEEVE_WORD_EFFECTS.includes(name))) return fail(key, `none or any of ${SLEEVE_WORD_EFFECTS.join(', ')}`, value);
  return SLEEVE_WORD_EFFECTS.filter(name => names.includes(name)).join(' ') || 'none';
}

function lyricsBackground(key, value) {
  const blend = typeof value === 'string' ? /^(?:cover|artist)@(\d*\.?\d+)$/.exec(value) : null;
  const known = value === 'none' || value === 'transparent' || value === 'cover' || value === 'artist' || (typeof value === 'string' && /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value));
  if (!known && !(blend && Number(blend[1]) <= 1)) fail(key, 'none, #rrggbb, #rrggbbaa, cover, cover@0.6, artist or artist@0.6', value);
  return value === 'transparent' ? 'none' : value;
}

// Absolute root-window geometry of an area inside a window ({ x, y, width, height }), clipped to it as sleeve does
// none (no lyrics) is the whole window, which is what the panel stands over then
export function resolveArea(value, window) {
  if (value.trim() === SLEEVE_NO_LYRICS) return { x: window.x, y: window.y, width: window.width, height: window.height };
  const [width, height, x, y] = AREA.exec(value).slice(1);
  const length = (part, total) => (part.endsWith('%') ? Math.round(total * parseFloat(part) / 100) : Number(part));
  const left = Math.min(length(x, window.width), window.width - 1);
  const top = Math.min(length(y, window.height), window.height - 1);
  return {
    x: window.x + left,
    y: window.y + top,
    width: Math.max(1, Math.min(length(width, window.width), window.width - left)),
    height: Math.max(1, Math.min(length(height, window.height), window.height - top))
  };
}

// sleeve's style: { '--art-size': 512, ... }, numbers taken as their text
function sleeveStyle(key, raw) {
  if (!isObject(raw)) fail(key, 'a mapping of sleeve stylesheet variables', raw);
  const style = {};
  for (const [name, value] of Object.entries(raw)) {
    const at = `${key}.${name}`;
    if (!SLEEVE_STYLE_NAME.test(name) || SLEEVE_STYLE_COMPUTED.includes(name)) fail(at, 'a variable sleeve takes (the --art-*, --flow-*, --swirl-*, --lyrics-* and --now-* names in docs/specs/sleeve.md, --background-opacity or --song-fade)', name);
    if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) fail(at, 'a string or a number', value);
    const textValue = String(value).trim();
    if (!SLEEVE_STYLE_VALUE.test(textValue) || /url\s*\(/i.test(textValue)) fail(at, 'letters, digits, spaces and . , % ( ) # + - only', value);
    style[name] = textValue;
  }
  return Object.keys(style).length ? style : null;
}

function sleeveSettings(given, prefix) {
  const key = `${prefix}sleeve`;
  if (!isObject(given)) fail(key, 'a mapping', given);
  // A key a live change set to null is unset (the menu's lyrics slot turned back on); only sleeve's own keys, so a
  // null style variable is still refused
  const raw = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null));
  knownKeys(key, raw, SLEEVE_KEYS, 'sleeve settings');
  const cover = raw.cover === undefined || raw.cover === null ? null : oneOf(`${key}.cover`, raw.cover, Object.keys(SLEEVE_COVERS));
  const style = raw.style === undefined ? null : sleeveStyle(`${key}.style`, raw.style);
  return {
    lyricsArea: raw.lyrics_area === undefined ? null : area(`${key}.lyrics_area`, raw.lyrics_area, true),
    nowArea: raw.now_area === undefined ? null : area(`${key}.now_area`, raw.now_area),
    background: raw.background === undefined ? null : sleeveBackground(`${key}.background`, raw.background),
    // Behind the lyrics area alone (sleeve 0.57.0): none, a color, cover or cover@0.6, artist or artist@0.6 (0.110.0)
    lyricsBackground: raw.lyrics_background === undefined ? null : lyricsBackground(`${key}.lyrics_background`, raw.lyrics_background),
    cover,
    // The cover's variables with style's over them
    style: cover ? { ...SLEEVE_COVERS[cover], ...style } : style,
    // null: on for a window filling its monitor, which would otherwise cover every other window until placed
    mapBelow: raw.map_below === undefined ? null : boolean(`${key}.map_below`, raw.map_below),
    now: raw.now === undefined ? null : oneOf(`${key}.now`, raw.now, SLEEVE_NOW),
    nowPosition: raw.now_position === undefined ? null : oneOf(`${key}.now_position`, raw.now_position, SLEEVE_POSITIONS),
    lyricsAlign: raw.lyrics_align === undefined ? null : oneOf(`${key}.lyrics_align`, raw.lyrics_align, SLEEVE_ALIGNS),
    lyricsDirection: raw.lyrics_direction === undefined ? null : oneOf(`${key}.lyrics_direction`, raw.lyrics_direction, SLEEVE_DIRECTIONS),
    lyricsWords: raw.lyrics_words === undefined ? null : oneOf(`${key}.lyrics_words`, raw.lyrics_words, SLEEVE_WORDS),
    lyricsWordEase: raw.lyrics_word_ease === undefined ? null : oneOf(`${key}.lyrics_word_ease`, raw.lyrics_word_ease, SLEEVE_WORD_EASES),
    lyricsWordEffects: raw.lyrics_word_effects === undefined ? null : wordEffects(`${key}.lyrics_word_effects`, raw.lyrics_word_effects),
    noSandbox: boolean(`${key}.no_sandbox`, raw.no_sandbox ?? false),
    command: raw.command === undefined ? null : text(`${key}.command`, raw.command, 'a path')
  };
}

// What a milkglass that analyzed its presets (--analyze) says of them; a - in front is for those without it
export const PROJECTM_TRAITS = ['calm', 'frantic', 'smooth', 'jerky', 'flashing', 'sound', 'dark', 'bright', 'gray', 'colorful', 'sparse', 'busy', 'symmetric', 'popular pick'];
// The presets dealt unless traits says otherwise: none that flash
const PROJECTM_DEFAULT_TRAITS = ['-flashing'];
export const PROJECTM_POINTERS = ['ripple', 'off'];

function projectmTraits(key, value) {
  // Its name until milkglass 0.12
  const names = stringList(key, value).map(name => name.replace(/^(-?)follows the sound$/, '$1sound'));
  for (const name of names) if (!PROJECTM_TRAITS.includes(name.replace(/^-/, ''))) fail(key, `traits (${PROJECTM_TRAITS.join(', ')}), with a - in front for presets without one`, name);
  return names;
}

// The name of one of milkglass's playlists, or null for none ('' takes back one from elsewhere)
function playlistName(key, value) {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || /^\.|[/\t\r\n]|^\s|\s$/.test(value)) fail(key, 'the name of a playlist made in milkglass-gallery', value);
  return value;
}

// Names for milkglass's folders, which it takes joined by | on one line
function folderNames(key, value) {
  const names = stringList(key, value);
  for (const name of names) if (!name || /[|/\r\n]/.test(name)) fail(key, 'folder names, without | or /', name);
  return names;
}

function projectmSettings(raw, prefix) {
  const key = `${prefix}projectm`;
  knownKeys(key, raw, PROJECTM_KEYS, 'projectm settings');
  return {
    fps: integer(`${key}.fps`, raw.fps ?? 30, { min: 1 }),
    presetDuration: integer(`${key}.preset_duration`, raw.preset_duration ?? 30, { min: 2 }),
    presetPath: raw.preset_path === undefined ? null : text(`${key}.preset_path`, raw.preset_path, 'a path'),
    // The preset it starts with and stays on until another is asked for, as a saved look has it (milkglass)
    start: raw.start === undefined ? null : text(`${key}.start`, raw.start, 'the path of a projectM preset'),
    // Another preset with each new song (milkglass)
    nextOnSong: boolean(`${key}.next_on_song`, raw.next_on_song ?? true),
    // Only presets rated this or higher (milkglass 0.2.0); 0 for all but the skipped
    minRating: integer(`${key}.min_rating`, raw.min_rating ?? 0, { min: 0, max: 3 }),
    // milkglass 0.3.0: how far the wallpaper shows through the dark parts, how strongly presets are tinted toward the
    // cover's (palette.source: cover) or the wallpaper's colors, the seconds between presets, and the folders dealt from
    transparency: fraction(`${key}.transparency`, raw.transparency ?? 0),
    tint: fraction(`${key}.tint`, raw.tint ?? 0),
    blend: number(`${key}.blend`, raw.blend ?? 3, { min: 0, max: 60 }),
    folders: folderNames(`${key}.folders`, raw.folders ?? []),
    // milkglass 0.6.0: only presets that look so, or near the colors the tint is of, and whether the pointer leaves ripples
    traits: projectmTraits(`${key}.traits`, raw.traits ?? PROJECTM_DEFAULT_TRAITS),
    // milkglass 0.16.0: only the presets of this playlist
    playlist: playlistName(`${key}.playlist`, raw.playlist ?? null),
    matchColors: boolean(`${key}.match_colors`, raw.match_colors ?? false),
    pointer: oneOf(`${key}.pointer`, raw.pointer ?? 'ripple', PROJECTM_POINTERS),
    // milkglass 0.4.0: the share of its window it draws at, stretched over it: cheaper and softer
    scale: number(`${key}.scale`, raw.scale ?? 1, { min: 0.1, max: 1 }),
    // A desktop notification for each preset shown (milkglass)
    notify: boolean(`${key}.notify`, raw.notify ?? true),
    args: stringList(`${key}.args`, raw.args ?? []),
    command: raw.command === undefined ? null : text(`${key}.command`, raw.command, 'a path')
  };
}

// engine: lavfi (LavfiVisualizer): FFmpeg's showfreqs bars played by mpv, drawn at render_scale of the window's height
function lavfiSettings(raw, prefix) {
  const key = `${prefix}lavfi`;
  knownKeys(key, raw, LAVFI_KEYS, 'lavfi settings');
  const renderScale = raw.render_scale ?? 0.5;
  if (typeof renderScale !== 'number' || !(renderScale > 0 && renderScale <= 1)) fail(`${key}.render_scale`, 'a number above 0, up to 1', renderScale);
  return {
    bars: integer(`${key}.bars`, raw.bars ?? 48, { min: 4, max: 512 }),
    fps: integer(`${key}.fps`, raw.fps ?? 60, { min: 1, max: 240 }),
    renderScale,
    color: color(`${key}.color`, raw.color ?? '#33aacc').slice(0, 7),
    command: raw.command === undefined ? 'mpv' : text(`${key}.command`, raw.command, 'a path'),
    xwinwrap: raw.xwinwrap === undefined ? 'xwinwrap' : text(`${key}.xwinwrap`, raw.xwinwrap, 'a path'),
    args: stringList(`${key}.args`, raw.args ?? [])
  };
}

// The options in pixels of each module, as #defines, which scale with the window (GlavaVisualizer); one the config
// leaves unset scales from the shader's own default. AMPLIFY and graph's VSCALE turn the audio into pixels.
const SCALED_DEFINES = {
  bars: ['BAR_WIDTH', 'BAR_GAP', 'AMPLIFY', 'GRADIENT', 'BLOOM_RADIUS'],
  graph: ['VSCALE', 'GRADIENT', 'BLOOM_RADIUS'],
  radial: ['C_RADIUS', 'BASS_PULSE', 'C_LINE', 'BAR_WIDTH', 'AMPLIFY', 'GRADIENT', 'SPREAD', 'PARTICLE_SIZE', 'SMOKE_SCALE', 'BLOOM_RADIUS'],
  circle: ['C_RADIUS', 'BASS_PULSE', 'C_LINE', 'AMPLIFY', 'SPREAD', 'PARTICLE_SIZE', 'BLOOM_RADIUS'],
  wave: ['MIN_THICKNESS', 'MAX_THICKNESS', 'AMPLIFY', 'BLOOM_RADIUS'],
  vu: ['METER_GAP', 'SCALE_WIDTH', 'NEEDLE_WIDTH', 'SEGMENT_GAP', 'BLOOM_RADIUS'],
  halo: ['C_RADIUS', 'BASS_PULSE', 'C_LINE', 'RING_AMPLIFY', 'SPREAD', 'PARTICLE_SIZE', 'SMOKE_SCALE', 'BLOOM_RADIUS'],
  waterfall: ['SCROLL_SPEED', 'BLOOM_RADIUS']
};

function instance(raw, prefix) {
  const engine = oneOf(`${prefix}engine`, raw.engine ?? 'glava', ENGINES);
  const layout = { placement: placement(`${prefix}placement`, { ...raw.placement }), rect: rect(`${prefix}rect`, raw.rect) };
  const palette = paletteSettings(raw.palette ?? {}, prefix);
  if (engine === 'sleeve') {
    return {
      name: raw.name,
      engine,
      // false: kept out of the look without removing it (the visualizer menu's hide)
      visible: boolean(`${prefix}visible`, raw.visible ?? true),
      module: 'lyrics',
      opacity: fraction(`${prefix}opacity`, raw.opacity ?? 0.8),
      layout,
      monitors: monitors(raw.monitors ?? 'all', layout, prefix),
      palette,
      // Nothing to wait for or fall back to, unlike GLava: sleeve keeps its own colors until some arrive
      pipe: palette.source === 'wallpaper' || palette.source === 'cover' ? {} : null,
      defines: {},
      requests: [],
      sleeve: sleeveSettings(raw.sleeve ?? {}, prefix)
    };
  }
  if (engine === 'lavfi') {
    // FFmpeg takes its colors at the start: only the configured one (decided 2026-12-08)
    if (palette.source !== 'config') fail(`${prefix}palette.source`, 'config for engine lavfi, whose colors are fixed at its start (set lavfi.color)', palette.source);
    if (palette.tint.length || palette.songPulse > 0) fail(`${prefix}palette`, 'without tint or song_pulse for engine lavfi, whose colors are fixed at its start', raw.palette);
    const lavfi = lavfiSettings(raw.lavfi ?? {}, prefix);
    return {
      name: raw.name,
      engine,
      visible: boolean(`${prefix}visible`, raw.visible ?? true),
      module: 'lavfi',
      opacity: fraction(`${prefix}opacity`, raw.opacity ?? 0.8),
      layout,
      monitors: monitors(raw.monitors ?? 'all', layout, prefix),
      palette,
      pipe: null,
      defines: {},
      requests: [],
      paletteColors: [lavfi.color],
      lavfi
    };
  }
  if (engine === 'projectm') {
    const projectm = projectmSettings(raw.projectm ?? {}, prefix);
    return {
      name: raw.name,
      engine,
      // false: kept out of the look without removing it (the visualizer menu's hide)
      visible: boolean(`${prefix}visible`, raw.visible ?? true),
      module: 'projectm',
      opacity: fraction(`${prefix}opacity`, raw.opacity ?? 1),
      layout,
      monitors: monitors(raw.monitors ?? 'all', layout, prefix),
      // A tint is of sampled colors, and so is what presets match: the cover's when that is the source, else the wallpaper's
      palette: { ...palette, source: !projectm.tint && !projectm.matchColors ? 'config' : palette.source === 'cover' ? 'cover' : 'wallpaper' },
      pipe: projectm.tint || projectm.matchColors ? { fg: '', fg2: '' } : null,
      defines: {},
      requests: [],
      projectm
    };
  }
  const module = oneOf(`${prefix}module`, raw.module ?? 'bars', MODULES);
  // Typed options first, so raw defines can override them
  const allDefines = { ...typedDefines(module, raw, prefix), ...defines(raw.defines ?? {}, prefix) };
  let pipe = null;
  let pipeDefine = null;
  // cycle turns the hue of the configured colors, which are piped like the wallpaper's; a raw #define of the color
  // wins over it, so a preset that cycles never makes the user's own define an error. The same for the wallpaper's
  // colors inside a preset (lyrics-veil's ring and bars, 2026-11-28), where the section's define reaches its
  // instances; with the wallpaper source set beside a define at one level the define is an error, as it says.
  const rawColor = raw.defines?.[PIPED_COLORS[module].define] !== undefined;
  const cycles = palette.source === 'cycle' && !rawColor;
  // The cover's colors are piped as the wallpaper's are
  const wallpaper = (palette.source === 'wallpaper' || palette.source === 'cover') && !(rawColor && /(^|\.)presets\./.test(prefix));
  // A tint or a song's pulse changes the configured colors too, so they are piped
  const shifts = (palette.tint.length > 0 || palette.songPulse > 0) && !rawColor;
  if (wallpaper || cycles || shifts || pipesFixedColors(module, raw)) {
    const piped = pipedColors(module, raw, prefix, palette.source);
    allDefines[piped.define[0]] = piped.define[1];
    pipe = piped.pipe;
    pipeDefine = piped.define[0];
  }
  const background = glavaBackground(`${prefix}background`, raw.background ?? 'transparent');
  // A background goes over the same pipe, beside the colors or alone
  if (background !== 'transparent') pipe ??= {};
  return {
    name: raw.name,
    engine,
    visible: boolean(`${prefix}visible`, raw.visible ?? true),
    module,
    // The window's opacity over the wallpaper, set as _NET_WM_WINDOW_OPACITY for the compositor
    opacity: fraction(`${prefix}opacity`, raw.opacity ?? 0.8),
    layout,
    monitors: monitors(raw.monitors ?? 'all', layout, prefix),
    palette,
    // The values GLava reads from stdin and the configured colors for them ({ fg } or { fg, fg2 }), or null; a fixed palette sends these and never others
    pipe,
    // The #define the piped colors replace; its text holds only their defaults, so changing them needs no restart
    pipeDefine,
    // The colors the config gives the module (#rrggbb, one to eight), for GLava's PALETTE (palette.mode), or null
    paletteColors: palette.colors ?? configuredColors(module, raw, prefix),
    // The window behind the module: transparent, #rrggbbaa, or auto/muted[@strength] from the wallpaper under it;
    // piped as `background` (not one of pipe's colors, which the wallpaper's palette fills), so it changes live
    background,
    // The speakers it follows: both, or one through a remap source (channels.js) with audio: pulseaudio
    channel: oneOf(`${prefix}channel`, raw.channel ?? 'both', CHANNELS),
    defines: allDefines,
    // Raw defines are the user's exact word
    scaled: (SCALED_DEFINES[module] ?? []).filter(name => raw.defines?.[name] === undefined),
    requests: stringList(`${prefix}requests`, raw.requests ?? []),
    // How GLava follows the sound, as its requests (GlavaVisualizer.typedRequests): autogain from glava 1.31
    autogain: autogainOption(`${prefix}autogain`, raw.autogain),
    sound: soundOption(`${prefix}sound`, raw.sound)
  };
}

// glava 1.31's autogain: { level (0 to 1, 0 off; 0.6 when left out), attack, release (seconds) }, or null
function autogainOption(key, value) {
  if (value === undefined || value === null) return null;
  knownKeys(key, value, ['level', 'attack', 'release'], 'autogain settings');
  return {
    level: number(`${key}.level`, value.level ?? 0.6, { min: 0, max: 1 }),
    ...(value.attack === undefined ? {} : { attack: number(`${key}.attack`, value.attack, { above: 0 }) }),
    ...(value.release === undefined ? {} : { release: number(`${key}.release`, value.release, { above: 0 }) })
  };
}

// glava's smoothing: how fast bars fall (gravity_step), how much neighbours blur (smooth_factor), the frames averaged
// (avg_frames) and both channels as one (mirror; keep_stereo counts only with it); null when none is set
function soundOption(key, value) {
  if (value === undefined || value === null) return null;
  knownKeys(key, value, ['gravity_step', 'smooth_factor', 'avg_frames', 'mirror'], 'sound settings');
  const sound = {
    ...(value.gravity_step === undefined ? {} : { gravityStep: number(`${key}.gravity_step`, value.gravity_step, { above: 0 }) }),
    ...(value.smooth_factor === undefined ? {} : { smoothFactor: number(`${key}.smooth_factor`, value.smooth_factor, { min: 0, max: 1 }) }),
    ...(value.avg_frames === undefined ? {} : { avgFrames: integer(`${key}.avg_frames`, value.avg_frames, { min: 1 }) }),
    ...(value.mirror === undefined ? {} : { mirror: boolean(`${key}.mirror`, value.mirror) })
  };
  return Object.keys(sound).length ? sound : null;
}

// The instance settings that run a program or pass one arguments, which the web page may not change
export const COMMAND_SETTINGS = { sleeve: ['command', 'no_sandbox'], projectm: ['command', 'args'], lavfi: ['command', 'xwinwrap', 'args'] };

// The first of those in an instance's changes, as `lavfi.args`, or null
export function commandSetting(changes = {}) {
  for (const [engine, keys] of Object.entries(COMMAND_SETTINGS)) {
    const key = keys.find(name => isObject(changes?.[engine]) && changes[engine][name] !== undefined);
    if (key) return `${engine}.${key}`;
  }
  return null;
}

// visualizer.auto: { rules, song_grace }, the automatic preset's own rules (autoRules.js), each { when, preset, reason },
// checked against the presets there are and tried before the built-in rules, and the seconds a pick waits between songs
function autoRules(auto, presets) {
  if (auto === undefined || auto === null) return;
  knownKeys('auto', auto, ['rules', 'song_grace'], 'automatic preset settings');
  if (auto.song_grace !== undefined) number('auto.song_grace', auto.song_grace, { min: 0, max: GRACE_MAX_S });
  const rules = auto.rules ?? [];
  if (!Array.isArray(rules)) fail('auto.rules', 'a list of rules', rules);
  rules.forEach((rule, index) => {
    const problem = ruleProblem(rule, presets);
    if (problem) throw new Error(`visualizer.auto.rules.${index}: ${problem}`);
  });
}

// visualizer.lyric_looks: the user's own looks of the lyric text (lyricLooks.js), { name: { description, lyrics_*, style } }
function checkLyricLooks(looks) {
  const problem = lyricLooksProblem(looks);
  if (problem) throw new Error(`visualizer.lyric_looks${problem.startsWith('.') ? '' : ' '}${problem}`);
  for (const [name, { description, ...sleeve }] of Object.entries(looks ?? {})) {
    if (description !== undefined && typeof description !== 'string') fail(`lyric_looks.${name}.description`, 'a line of text', description);
    sleeveSettings(sleeve, `lyric_looks.${name}.`);
  }
}

// visualizer.preset_elsewhere: the preset in place of a look with lyrics while a song plays on another device
// Names to choose from, in a message: without the built-in ones that are not listed
const pickable = names => names.filter(name => LISTED_PRESETS.includes(name) || !BUILTIN_PRESETS[name]).join(', ');

function elsewherePreset({ preset_elsewhere: preset = null, audio }, presets) {
  if (preset === null) return;
  if (!presets.includes(preset)) fail('preset_elsewhere', `one of the presets (${pickable(presets)}), or null`, preset);
  if (audio === 'fifo') fail('preset_elsewhere', 'null with audio: fifo (only PulseAudio or PipeWire output can be watched)', preset);
}

// The section with any preset laid over it, normalized; prefix leads every key in an error
function normalize(raw, prefix) {
  knownKeys(prefix.replace(/\.$/, ''), raw, [...SHARED_KEYS, ...INSTANCE_KEYS.filter(key => key !== 'name')], 'visualizer settings');
  const glava = raw.glava ?? {};
  if (!isObject(glava)) fail(`${prefix}glava`, 'a mapping', glava);
  const settings = {
    enabled: boolean(`${prefix}enabled`, raw.enabled ?? false),
    // false for a look that hides the wallpaper anyway, so mpv need not decode what nobody can see
    // true, false (the look needs no wallpaper), or the name of a wallpaper preset (display.wallpapers), which shows it
    // and has the daemon play that preset's media while the look is in force
    wallpaper: typeof raw.wallpaper === 'string' ? Boolean(text(`${prefix}wallpaper`, raw.wallpaper, 'true, false or a wallpaper preset name')) : boolean(`${prefix}wallpaper`, raw.wallpaper ?? true),
    wallpaperPreset: typeof raw.wallpaper === 'string' ? raw.wallpaper.trim() : null,
    engine: oneOf(`${prefix}engine`, raw.engine ?? 'glava', ENGINES),
    audio: oneOf(`${prefix}audio`, raw.audio ?? 'pulseaudio', AUDIO_BACKENDS),
    source: text(`${prefix}source`, raw.source ?? 'auto', 'a device, sink or path, or auto'),
    // Run only while the audio source plays, stopping silenceGrace seconds after it goes quiet
    onlyWhilePlaying: boolean(`${prefix}only_while_playing`, raw.only_while_playing ?? false),
    silenceGrace: number(`${prefix}silence_grace`, raw.silence_grace ?? 10, { min: 0, max: GRACE_MAX_S }),
    // A preset switch fades the visualizer windows out and the new ones in, over this many ms in all; 0 cuts
    fadeMs: number(`${prefix}fade_ms`, raw.fade_ms ?? 400, { min: 0, max: FADE_MAX_MS }),
    // Dims the wallpaper at least this far (0-100, like `backdrop dim`) while the audio source plays
    wallpaperDim: integer(`${prefix}wallpaper_dim`, raw.wallpaper_dim ?? 0, { max: 100 }),
    // The monitor height sizes in pixels are meant for; null leaves them in pixels on every monitor
    referenceHeight: raw.reference_height === null ? null : integer(`${prefix}reference_height`, raw.reference_height ?? 1440, { min: 1 }),
    // The capture latency GLava's streams ask for (PULSE_LATENCY_MSEC): its own 128-frame request pulls the
    // whole PipeWire graph down to a 5 ms quantum, which stutters playback; null or 0 leaves its request alone
    latencyMs: raw.latency_ms === null ? null : integer(`${prefix}latency_ms`, raw.latency_ms ?? 30, { max: 1000 }) || null,
    // Screenshots of each preset in use for the menu and the web page (PresetShots.js)
    screenshots: boolean(`${prefix}screenshots`, raw.screenshots ?? true),
    glava: {
      // auto: the first of ~/.local/etc/xdg/glava, /usr/local/etc/xdg/glava and /etc/xdg/glava with the module
      shaderDir: text(`${prefix}glava.shader_dir`, glava.shader_dir ?? 'auto', 'a path or auto'),
      args: stringList(`${prefix}glava.args`, glava.args ?? []),
      // Frames a second GLava draws at most (setframerate); 0 leaves glava's own limit (its rc.glsl, the monitor's
      // refresh with vsync)
      framerate: integer(`${prefix}glava.framerate`, glava.framerate ?? 0, { max: FRAMERATE_MAX }),
      // The rate GLava drops to while the load is above normal (load section, LoadShedding); 0 keeps the rate
      loadFramerate: integer(`${prefix}glava.load_framerate`, glava.load_framerate ?? 20, { max: FRAMERATE_MAX })
    }
  };
  if (settings.onlyWhilePlaying && settings.audio !== 'pulseaudio') {
    fail(`${prefix}only_while_playing`, 'false with audio: fifo (only PulseAudio or PipeWire output can be watched)', true);
  }
  if (settings.wallpaperDim && settings.audio !== 'pulseaudio') {
    fail(`${prefix}wallpaper_dim`, '0 with audio: fifo (only PulseAudio or PipeWire output can be watched)', settings.wallpaperDim);
  }

  const defaults = Object.fromEntries(Object.entries(raw).filter(([key]) => INSTANCE_KEYS.includes(key)));
  if (raw.instances === undefined) {
    settings.instances = [instance({ ...dropCleared(defaults, {}, { live: false }), name: 'main' }, prefix)];
    return settings;
  }
  if (!Array.isArray(raw.instances) || !raw.instances.length) fail(`${prefix}instances`, 'a list of visualizers', raw.instances);
  const names = new Set();
  settings.instances = raw.instances.map((item, index) => {
    if (!isObject(item)) fail(`${prefix}instances[${index}]`, 'a mapping', item);
    const name = item.name;
    if (typeof name !== 'string' || !/^[A-Za-z0-9_-]+$/.test(name)) fail(`${prefix}instances[${index}].name`, 'a name of letters, digits, - or _', name);
    if (names.has(name)) fail(`${prefix}instances[${index}].name`, 'unique among the instances', name);
    names.add(name);
    const key = `${prefix}instances.${name}.`;
    knownKeys(key.replace(/\.$/, ''), item, INSTANCE_KEYS, 'visualizer instance settings');
    return instance(dropCleared(deepMerge(defaults, item), {}, { live: false }), key);
  });
  return settings;
}

// The section's presets as written, the built-in ones first so the section's can replace them by name, each with
// its description
function describedPresets(section = {}) {
  const own = section.presets ?? {};
  if (!isObject(own)) fail('presets', 'a mapping of preset names to settings', own);
  // A built-in look with lyrics runs only while sound plays, which audio: fifo cannot tell
  const builtin = section.audio === 'fifo'
    ? Object.fromEntries(Object.entries(BUILTIN_PRESETS).map(([name, { only_while_playing: _, ...preset }]) => [name, preset]))
    : BUILTIN_PRESETS;
  return { ...builtin, ...own };
}

// The section's presets as they lay over it: without their descriptions and details, which only the menu and web page show
export function presetsOf(section = {}) {
  return Object.fromEntries(Object.entries(describedPresets(section)).map(([name, preset]) => {
    if (!isObject(preset) || (preset.description === undefined && preset.details === undefined)) return [name, preset];
    const { description: _, details: __, ...settings } = preset;
    return [name, settings];
  }));
}

// What a preset is: lyrics for one with a visible sleeve page that draws them, visualizer for the rest, a page of the song card or
// cover alone among them
export function presetKind(section = {}, name) {
  const { presets: _, preset: __, ...base } = section;
  const preset = presetsOf(section)[name];
  const raw = isObject(preset) ? deepMerge(base, preset) : base;
  const items = (Array.isArray(raw.instances) ? raw.instances : [raw]).filter(isObject);
  return items.some(item => (item.engine ?? raw.engine) === 'sleeve' && (item.visible ?? raw.visible) !== false
    && String(item.sleeve?.lyrics_area ?? raw.sleeve?.lyrics_area ?? '').trim() !== SLEEVE_NO_LYRICS) ? 'lyrics' : 'visualizer';
}

// What each part of a look draws, for a preset without a description
function partName(item, raw) {
  const engine = item.engine ?? raw.engine ?? 'glava';
  if (engine === 'sleeve') return 'lyrics';
  if (engine === 'projectm') return 'projectM';
  if (engine === 'lavfi') return 'bars (lavfi)';
  return item.module ?? raw.module ?? 'bars';
}

// A preset in a few words, made from its instances laid over the section: "bars bottom · lyrics center", with
// "no wallpaper" for a look that hides it; null for one that does not check out
export function presetSummary(section = {}, name) {
  try {
    const base = Object.fromEntries(Object.entries(section).filter(([key]) => key !== 'presets' && key !== 'preset'));
    const preset = name === null ? {} : presetsOf(section)[name];
    if (!isObject(preset)) return null;
    const raw = deepMerge(base, preset);
    const items = Array.isArray(raw.instances) ? raw.instances : [raw];
    const parts = items.filter(isObject).map(item => {
      const anchor = item.placement?.anchor ?? (raw.instances ? raw.placement?.anchor : null) ?? 'bottom';
      const where = item.rect ? regionOf(item.rect) ?? 'own area' : anchor === 'fill' ? 'full screen' : anchor;
      return `${partName(item, raw)} (${where})`;
    });
    // The same part twice reads as one with a count: "radial (own area) ×2"
    const counted = [...new Set(parts)].map(part => {
      const count = parts.filter(other => other === part).length;
      return count > 1 ? `${part} ×${count}` : part;
    });
    if (raw.wallpaper === false) counted.push('no wallpaper');
    return counted.join(' · ') || null;
  } catch {
    return null;
  }
}

// How a preset's moving cover is drawn, as a line, from the style its sleeve instance is sent (cover look and style laid
// over each other): the renderer, the copies' size, blur, brightness, saturation and opacity, the turn and the tint; null
// for a look without a moving cover. Names left unset take sleeve's own defaults (its style.css), as sleeve would.
export function animationInfo(section = {}, name) {
  let style;
  try {
    const settings = visualizerSettings(section, { preset: name });
    style = settings.instances.find(item => item.engine === 'sleeve')?.sleeve?.style ?? null;
  } catch {
    return null;
  }
  const value = (key, fallback) => style?.[key] ?? fallback;
  const animation = value('--art-animation', 'none');
  const turn = () => {
    const timing = value('--swirl-timing', 'ease-in-out');
    const pace = timing === 'linear' ? 'at a constant speed' : timing === 'ease-in-out' ? 'eased, slowing at each end' : timing;
    return `a turn every ${value('--swirl-period', '60')} s ${pace}, the second copy ${value('--swirl-delay', '10')} s behind`;
  };
  const tint = () => {
    const tinted = value('--swirl-tint', 'none');
    return tinted === 'none' ? 'no tint' : tinted === 'cover' ? 'tinted by the cover\'s dark vibrant' : `tinted ${tinted}`;
  };
  const common = () => `layers ${value('--swirl-size', '2')}x the screen, brightness ${value('--swirl-brightness', '0.5')}, saturation ${value('--art-saturation', '1.3')}, opacity ${value('--art-opacity', '0.6')}`;
  if (animation === 'sleeve-art-swirl-css') {
    return `CSS swirl (Sunamu's, full-resolution cover): ${common()}, blur ${value('--swirl-blur', '180px')}, ${turn()}, ${tint()}`;
  }
  // The soft focus: each copy's blur, where it goes and where in the picture it is sharp; '' without one
  const focus = () => {
    const percent = text => `${Math.round(Number(text) * 100)}%`;
    const soft = value('--art-soft', '0');
    const second = value('--art-soft-second', 'auto');
    const to = value('--art-soft-to', 'none');
    const shape = value('--art-soft-shape', 'even');
    const blend = value('--swirl-blend', 'exclusion');
    const parts = [];
    if (second !== 'auto') parts.push(`one copy ${percent(soft)} soft, the other ${percent(second)}`);
    else if (to !== 'none') parts.push(`from ${percent(soft)} soft to ${percent(to)}`);
    else if (Number(soft) > 0) parts.push(`${percent(soft)} soft`);
    if (to !== 'none') {
      const period = Number(value('--art-soft-period', '40'));
      parts.push(value('--art-soft-repeat', 'infinite') === 'once' ? `once a song over ${period / 2} s` : `and back every ${period} s`);
      if (Number(value('--art-soft-phase', '0')) > 0) parts.push('the copies in turn');
    }
    if (shape !== 'even') {
      const where = { lens: 'sharp in the middle', rim: 'sharp at the edges', sweep: `a sharp band crossing every ${value('--art-soft-period', '40')} s` }[shape] ?? shape;
      parts.push(`${where}, ${percent(value('--art-soft-edge', '0.8'))} soft elsewhere`);
    }
    if (animation === 'sleeve-art-swirl' && blend !== 'exclusion') parts.push(`copies mixed by ${blend}`);
    return parts.length ? `; focus: ${parts.join(', ')}` : '';
  };
  const drawn = () => `cover drawn at ${value('--art-size', '64')} px, blurred ${value('--art-blur', '6')}`;
  if (animation === 'sleeve-art-swirl') {
    const resolution = { 0.25: 'a quarter', 0.5: 'half' }[value('--flow-resolution', '0.25')] ?? `${value('--flow-resolution', '0.25')} of the`;
    return `Shader swirl (${drawn()}, at ${resolution} resolution and 30 fps): ${common()}, ${turn()}${focus()}`;
  }
  if (animation === 'sleeve-art-flow') return `Flow: the ${drawn()}, slowly warping${focus()}`;
  return null;
}

// Each preset's description, details, summary and animation, by name: { description (its own, or null), details (lines,
// maybe none), summary, animation (animationInfo, or null) }
export function presetInfo(section = {}) {
  return Object.fromEntries(Object.entries(describedPresets(section)).map(([name, preset]) => [name, {
    description: isObject(preset) && typeof preset.description === 'string' ? preset.description.trim() || null : null,
    details: isObject(preset) && Array.isArray(preset.details) ? preset.details.filter(line => typeof line === 'string' && line.trim()) : [],
    summary: presetSummary(section, name),
    animation: animationInfo(section, name)
  }]));
}

// The styles of the lyric text among what is picked, or null
const textStyles = styles => (styles?.sleeve ? { sleeve: styles.sleeve } : null);

// Changes from the visualizer menu ({ instance name: settings }) laid over the section with its preset: over
// the section itself when it has no instances (its one instance is main), else over each named instance
// styles: what is picked apart from the preset, over the look and under its live changes: { sleeve: the styles of the lyric text
// (styles.js), for each sleeve page, background: a name of backgrounds.js }
export function applyLive(raw, live, styles = null) {
  live ??= {};
  if (!Object.keys(live).length && !styles) return raw;
  if (!isObject(live)) fail('live', 'a mapping of instance names to settings', live);
  for (const [name, changes] of Object.entries(live)) {
    if (!isObject(changes)) fail(`live.${name}`, 'a mapping of settings', changes);
    if (name === LOOK_KEY) knownKeys(`live.${name}`, changes, LOOK_LIVE_KEYS, 'settings of the whole look');
    else knownKeys(`live.${name}`, changes, INSTANCE_KEYS.filter(key => key !== 'name'), 'visualizer instance settings');
  }
  if (styles?.background) raw = withBackground(raw, styles.background);
  if (live[LOOK_KEY]) raw = { ...raw, ...live[LOOK_KEY] };
  const grown = withAdded(raw, live);
  const text = textStyles(styles);
  const over = (item, changes, under) => {
    const styled = text && (changes?.engine ?? item.engine ?? raw.engine) === 'sleeve';
    return styled || changes ? dropCleared(deepMerge(styled ? deepMerge(item, text) : item, changes ?? {}), under) : item;
  };
  if (grown.instances === undefined) return over(grown, live.main);
  if (!Array.isArray(grown.instances)) return grown;
  return { ...grown, instances: grown.instances.map(item => (isObject(item) ? over(item, live[item.name], raw) : item)) };
}

// A null left by the live changes in a module's options or the sound's, or as autogain, takes the setting away: the
// module's default again (a gallery look clears the options of the look before it, galleryPresets.js). under: the settings
// the item is laid over later (the section's own, for an instance), whose value a null has to stay to take away.
// live: false for a preset or section as written, whose sleeve style takes no null.
function dropCleared(item, under = {}, { live = true } = {}) {
  const result = { ...item };
  const left = (values, below) => Object.fromEntries(Object.entries(values).filter(([name, value]) => value !== null || (below?.[name] ?? null) !== null));
  if (result.autogain === null && (under.autogain ?? null) === null) delete result.autogain;
  for (const key of [...MODULES, 'sound']) {
    if (isObject(result[key])) result[key] = left(result[key], under[key]);
  }
  // A style variable cleared is sleeve's default again (a saved lyrics look clears the text of the look before it)
  if (live && isObject(result.sleeve?.style)) result.sleeve = { ...result.sleeve, style: left(result.sleeve.style) };
  return result;
}

// The live entry for settings of the whole look rather than one instance (the menu's wallpaper slot); instance names
// cannot take it. Only these keys.
export const LOOK_KEY = '@look';
const LOOK_LIVE_KEYS = ['wallpaper'];

// What the look in force says of the wallpaper, live changes included: true, false, or a wallpaper preset's name
export function lookWallpaper(section = {}, options = {}) {
  return effectiveRaw(section, options).raw.wallpaper ?? true;
}

// The names of the instances a look has as written: its list's, or main for a section without one
function lookNames(raw) {
  if (raw.instances === undefined) return ['main'];
  return Array.isArray(raw.instances) ? raw.instances.filter(isObject).map(item => item.name) : [];
}

// The live changes that add an instance (the menu's customize slots): ones naming an instance the look does not have
// and their engine. Other changes for a missing name are left out, such as one kept from a preset switched away from.
export function addedNames(raw, live = {}) {
  const names = lookNames(raw);
  return Object.entries(live ?? {}).filter(([name, changes]) => !names.includes(name) && isObject(changes) && typeof changes.engine === 'string').map(([name]) => name);
}

// The look with an entry for each instance the live changes add, after its own; a section without a list gets one,
// main first, which keeps inheriting the section's own instance settings as before
function withAdded(raw, live) {
  const added = addedNames(raw, live);
  if (!added.length || (raw.instances !== undefined && !Array.isArray(raw.instances))) return raw;
  const own = raw.instances === undefined ? [{ name: 'main' }] : raw.instances;
  return { ...raw, instances: [...own, ...added.map(name => ({ name }))] };
}

// A value with the keys set to null left out, at any depth: a live change sets a key to null to unset it (a rect
// given up for an anchor), which a saved preset need not carry, except one over a value of under, the section the preset
// is laid over, which would come back without it
export function withoutNulls(value, under = {}) {
  if (Array.isArray(value)) return value.map(item => withoutNulls(item));
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => item !== null || (under?.[key] ?? null) !== null)
    .map(([key, item]) => [key, key === 'instances' && Array.isArray(item) ? item.map(each => withoutNulls(each, under)) : withoutNulls(item, key === 'style' ? {} : under?.[key])]));
}

// The instances of the look in force, live changes included, in order: { name, engine, module, visible, added }
export function lookInstances(section = {}, options = {}) {
  const { raw } = effectiveRaw(section, { ...options, live: {} });
  const added = new Set(addedNames(raw, options.live));
  const names = [...lookNames(raw), ...added];
  return names.map(name => {
    const item = instanceRaw(section, options, name);
    const engine = item.engine ?? 'glava';
    return { name, engine, module: engine === 'glava' ? item.module ?? 'bars' : engine, visible: item.visible ?? true, added: added.has(name) };
  });
}

// The section as the active preset and the menu's changes make it, before normalizing
function effectiveRaw(section, { preset, live, styles } = {}) {
  const base = Object.fromEntries(Object.entries(section).filter(([key]) => key !== 'presets' && key !== 'preset'));
  const active = preset !== undefined ? preset : section.preset ?? null;
  const presets = presetsOf(section);
  const raw = active !== null && presets[active] ? deepMerge(base, presets[active]) : base;
  return { raw: applyLive(raw, live, styles), active };
}

// The settings of the whole look as written: the section with its preset and the live changes over it
export function lookRaw(section = {}, options = {}) {
  return effectiveRaw(section, options).raw;
}

// The section's active look as it stands in the file, without the menu's changes, to tell whether a saved
// change touched it (a preset saved under a new name does not). null for a section that does not check out.
export function fileLook(section = {}, { preset } = {}) {
  try {
    return JSON.stringify(effectiveRaw(section, { preset, live: {} }).raw);
  } catch {
    return null;
  }
}

// GLava's own amplify for the modules backdrop does not default (bars: backdrop's 200)
const AMPLIFY_DEFAULTS = { bars: 200, graph: 300, radial: 300, circle: 150, wave: 500 };

// One instance's settings as written, before normalizing: the section's own instance keys, the instance's entry over
// them, with the active preset and live changes laid over (the web page's Advanced box shows them)
export function instanceRaw(section = {}, options = {}, name = 'main') {
  const { raw } = effectiveRaw(section, options);
  const defaults = Object.fromEntries(Object.entries(raw).filter(([key]) => INSTANCE_KEYS.includes(key)));
  return dropCleared(raw.instances === undefined ? defaults : deepMerge(defaults, (raw.instances ?? []).find(entry => entry?.name === name) ?? {}));
}

// What the visualizer menu shows and steps for one instance: { module, opacity, anchor, palette: { source,
// pick, min_contrast }, amplify, colors (the module's color option, as a list) }
export function instanceLook(section = {}, options = {}, name = 'main') {
  const item = instanceRaw(section, options, name);
  const engine = item.engine ?? 'glava';
  // lavfi's bars: how many, the frame rate and one fixed color
  if (engine === 'lavfi') {
    return {
      engine, module: 'lavfi', visible: item.visible ?? true,
      lavfi: { bars: item.lavfi?.bars ?? 48, fps: item.lavfi?.fps ?? 60, color: item.lavfi?.color ?? '#33aacc' },
      opacity: item.opacity ?? 0.8,
      anchor: item.placement?.anchor ?? 'bottom',
      rect: item.rect ?? null,
      palette: { source: 'config', pick: 'vivid', min_contrast: 3, ...item.palette },
      colors: [],
      colorOption: null
    };
  }
  // projectM draws its own presets: no module, amplify or colors, but a frame rate and how long each preset shows
  if (engine === 'projectm') {
    return {
      engine, module: 'projectm', visible: item.visible ?? true,
      projectm: {
        fps: item.projectm?.fps ?? 30, preset_duration: item.projectm?.preset_duration ?? 30, min_rating: item.projectm?.min_rating ?? 0,
        transparency: item.projectm?.transparency ?? 0, tint: item.projectm?.tint ?? 0, blend: item.projectm?.blend ?? 3,
        folders: item.projectm?.folders ?? [], traits: item.projectm?.traits ?? PROJECTM_DEFAULT_TRAITS, playlist: item.projectm?.playlist || null, match_colors: item.projectm?.match_colors ?? false,
        pointer: item.projectm?.pointer ?? 'ripple', scale: item.projectm?.scale ?? 1, preset_path: item.projectm?.preset_path ?? null
      },
      opacity: item.opacity ?? 1,
      anchor: item.placement?.anchor ?? 'bottom',
      rect: item.rect ?? null,
      palette: { source: 'config', pick: 'vivid', min_contrast: 3, ...item.palette },
      colors: [],
      colorOption: null
    };
  }
  const module = item.module ?? 'bars';
  const { option, fallback } = PIPED_COLORS[module];
  const colors = item[module]?.[option] ?? fallback;
  return {
    ...(engine === 'sleeve' ? { engine, sleeve: { now: 'lyrics', now_position: 'top-left', lyrics_align: 'left', cover: null, ...item.sleeve } } : {}),
    module,
    visible: item.visible ?? true,
    opacity: item.opacity ?? 0.8,
    anchor: item.placement?.anchor ?? 'bottom',
    rect: item.rect ?? null,
    palette: { source: 'config', pick: 'vivid', min_contrast: 3, ...item.palette },
    amplify: item[module]?.amplify ?? AMPLIFY_DEFAULTS[module],
    // glava 1.34's glow, in percent; 0 (off) unless set, but for halo, which glows by default
    bloom: item[module]?.bloom ?? (module === 'halo' ? 40 : 0),
    vertical: item[module]?.vertical ?? false,
    // The module's options as set, for the menu's module settings
    settings: { ...item[module] },
    // The other modules' options set for it, which show once it draws with one of them (a gallery look clears them)
    others: Object.fromEntries(MODULES.filter(name => name !== module && isObject(item[name]) && Object.keys(item[name]).length).map(name => [name, { ...item[name] }])),
    // How GLava follows the sound, as set (moduleSettings' sound group)
    autogain: { ...item.autogain },
    sound: { ...item.sound },
    colors: Array.isArray(colors) ? colors : [colors],
    colorOption: option
  };
}

// The look of the active preset with the menu's changes, as one preset to save: for a section without
// instances the preset's settings with main's changes, else the instances list with each one's changes
export function lookAsPreset(section = {}, { preset, live, styles = null } = {}) {
  const active = preset !== undefined ? preset : section.preset ?? null;
  const asWritten = active !== null ? presetsOf(section)[active] ?? {} : {};
  const text = textStyles(styles);
  const background = styles?.background ? { background: styles.background } : null;
  const { raw } = effectiveRaw(section, { preset, live: {}, styles: background });
  // With a background picked, what it made of the look
  const own = background ? { ...asWritten, ...(raw.wallpaper === undefined ? {} : { wallpaper: raw.wallpaper }), ...(raw.sleeve ? { sleeve: raw.sleeve } : {}) } : asWritten;
  // Added instances the menu then disabled are left out: a hidden one the preset never had is no part of its look
  const dropped = new Set(addedNames(raw, live).filter(name => live[name].visible === false));
  const whole = live?.[LOOK_KEY] ?? {};
  if (raw.instances === undefined && addedNames(raw, live).length === dropped.size) return withoutNulls(deepMerge(text && raw.engine === 'sleeve' ? deepMerge({ ...own, ...whole }, text) : { ...own, ...whole }, live?.main ?? {}), section);
  return withoutNulls({ ...own, ...whole, instances: applyLive(raw, live, text).instances.filter(item => !dropped.has(item.name)) }, section);
}

// The visualizer section normalized, with its active preset laid over it: preset (`backdrop visualizer
// preset`) when given, else visualizer.preset, then the visualizer menu's changes (live). Every preset is
// checked, so a mistake in one shows before it is used. Returns { enabled, engine, audio, source,
// onlyWhilePlaying, silenceGrace, wallpaperDim, latencyMs, glava, instances: [{ name, module, opacity, layout, monitors,
// palette, pipe, defines, requests }], preset, presets }.
// monitorPresets ({ monitor: preset name }, else visualizer.monitor_presets) gives those monitors their own preset
// (composeMonitors). The result has monitorPresets and monitorLooks for them (lookOn reads a monitor's).
export function visualizerSettings(section = {}, { preset, live, styles = null, monitorPresets } = {}) {
  if (!isObject(section)) fail('', 'a mapping', section);
  const base = Object.fromEntries(Object.entries(section).filter(([key]) => !['presets', 'preset', 'monitor_presets'].includes(key)));
  const presets = presetsOf(section);
  const settings = normalize(base, '');
  for (const [name, value] of Object.entries(describedPresets(section))) {
    if (!isObject(value)) fail(`presets.${name}`, 'a mapping of visualizer settings', value);
    if (value.description !== undefined && typeof value.description !== 'string') fail(`presets.${name}.description`, 'a line of text', value.description);
    if (value.details !== undefined && !(Array.isArray(value.details) && value.details.every(line => typeof line === 'string'))) {
      fail(`presets.${name}.details`, 'a list of lines of text', value.details);
    }
    for (const key of PRESET_EXCLUDED) if (value[key] !== undefined) fail(`presets.${name}.${key}`, 'left out of a preset', value[key]);
    normalize(deepMerge(base, presets[name]), `presets.${name}.`);
  }
  autoRules(section.auto, Object.keys(presets));
  checkLyricLooks(section.lyric_looks);
  elsewherePreset(section, Object.keys(presets));
  const assigned = assignedPresets(monitorPresets === undefined ? section.monitor_presets ?? {} : monitorPresets, presets);
  const own = mainLive(live);
  const active = preset !== undefined ? preset : section.preset ?? null;
  let main;
  if (active === null) {
    main = { ...((own && Object.keys(own).length) || styles ? normalize(applyLive(base, own, styles), '') : settings), preset: null, presets: Object.keys(presets) };
  } else {
    if (!presets[active]) fail('preset', `one of the presets (${pickable(Object.keys(presets))})`, active);
    main = { ...normalize(applyLive(deepMerge(base, presets[active]), own, styles), `presets.${active}.`), preset: active, presets: Object.keys(presets) };
  }
  return composeMonitors(main, assigned, monitor => {
    const name = assigned[monitor];
    return normalize(applyLive(deepMerge(base, presets[name]), monitorLive(live, monitor), styles), `presets.${name}.`);
  });
}

// Throws for a section's own values that are not valid, leaving the presets (the built-in ones too) alone: what checking one
// option takes, where visualizerSettings would go through every preset for it
export function checkSection(section) {
  normalize(section, '');
}

// What a look decides for a whole monitor rather than per instance: the wallpaper (shown, hidden or a wallpaper preset),
// the instances stopping in silence and the music dim
export function lookOf(settings) {
  const { preset = null, wallpaper = true, wallpaperPreset = null, onlyWhilePlaying = false, silenceGrace = 10, wallpaperDim = 0 } = settings ?? {};
  return { preset, wallpaper, wallpaperPreset, onlyWhilePlaying, silenceGrace, wallpaperDim };
}

// The look a monitor shows: its own preset's, or the one for every monitor
export function lookOn(settings, monitor) {
  return settings?.monitorLooks?.[monitor] ?? lookOf(settings);
}

// The look an instance belongs to: a monitor's own preset's (its instances carry `monitor`), else the one for every monitor
export function lookOfInstance(settings, instance) {
  return instance?.monitor ? lookOn(settings, instance.monitor) : lookOf(settings);
}

// visualizer.monitor_presets, or the daemon's own: { monitor name: preset name }, each a preset there is
function assignedPresets(value, presets) {
  if (value === null) return {};
  if (!isObject(value)) fail('monitor_presets', 'a mapping of monitor names to presets', value);
  for (const [monitor, name] of Object.entries(value)) {
    if (!monitor.trim() || monitor.includes('@')) fail('monitor_presets', 'monitor names without @', monitor);
    if (typeof name !== 'string' || !presets[name]) fail(`monitor_presets.${monitor}`, `one of the presets (${pickable(Object.keys(presets))})`, name);
  }
  return value;
}

// The menu's live changes are kept by instance name; an instance of a monitor's own preset is NAME@MONITOR, and that
// look's whole-look changes @look@MONITOR. { name, monitor } of a key (monitor null for the look for every monitor).
export function liveTarget(key) {
  const at = key.lastIndexOf('@');
  return at > 0 ? { name: key.slice(0, at), monitor: key.slice(at + 1) } : { name: key, monitor: null };
}

export function mainLive(live) {
  if (!live) return live;
  return Object.fromEntries(Object.entries(live).filter(([key]) => liveTarget(key).monitor === null));
}

// The live changes of a monitor's own preset by their instance names there (NAME@MONITOR as NAME)
export function monitorLive(live, monitor) {
  if (!live) return live;
  return Object.fromEntries(Object.entries(live).flatMap(([key, changes]) => {
    const target = liveTarget(key);
    return target.monitor === monitor ? [[target.name, changes]] : [];
  }));
}

// The look for every monitor with the monitors given their own preset taken out of its instances, and each of those
// presets' instances on its monitor alone, named NAME@MONITOR and carrying `monitor`. The section's own settings (audio,
// fades, GLava's) stay the main look's; what a look decides per monitor is in monitorLooks.
function composeMonitors(main, assigned, settingsOf) {
  const monitors = Object.keys(assigned);
  if (!monitors.length) return { ...main, monitorPresets: {}, monitorLooks: {} };
  const instances = main.instances.map(instance => ({ ...instance, monitors: { ...instance.monitors, except: monitors } }));
  const monitorLooks = {};
  for (const monitor of monitors) {
    const own = settingsOf(monitor);
    monitorLooks[monitor] = lookOf({ ...own, preset: assigned[monitor] });
    for (const instance of own.instances) {
      const layout = layoutFor(instance, monitor);
      if (!layout) continue;
      instances.push({ ...instance, name: `${instance.name}@${monitor}`, monitor, monitors: { all: false, overrides: { [monitor]: layout } } });
    }
  }
  return { ...main, instances, monitorPresets: { ...assigned }, monitorLooks };
}

// The engines the section runs as written, with its chosen preset laid over it. Tolerant, for `backdrop doctor`,
// which reports a section that does not check out by itself.
export function enginesOf(section = {}) {
  if (!isObject(section)) return new Set();
  const preset = section.preset ? presetsOf(section)[section.preset] : null;
  const raw = isObject(preset) ? deepMerge(section, preset) : section;
  const instances = Array.isArray(raw.instances) ? raw.instances : [raw];
  return new Set(instances.map(item => item?.engine ?? raw.engine ?? 'glava'));
}

// Whether an instance follows one speaker (`channel: left` or `right`) in the section as written, its chosen
// preset, or any of the other presets named (the screensaver's). Tolerant, for `backdrop doctor`.
export function followsOneSpeaker(section = {}, presetNames = []) {
  if (!isObject(section)) return false;
  const presets = presetsOf(section);
  const instancesOf = raw => (isObject(raw) && Array.isArray(raw.instances) ? raw.instances : [raw]);
  const layers = [section, ...[section.preset, ...presetNames].filter(Boolean).map(name => presets[name])];
  return layers.some(layer => instancesOf(layer).some(item => item?.channel === 'left' || item?.channel === 'right'));
}

// An instance's layout on a monitor, or null when it does not run there
export function layoutFor(instanceSettings, name) {
  if (instanceSettings.monitors.except?.includes(name)) return null;
  if (instanceSettings.monitors.overrides[name]) return instanceSettings.monitors.overrides[name];
  return instanceSettings.monitors.all ? instanceSettings.layout : null;
}

function resolve(size, total) {
  return size.px !== undefined ? Math.min(size.px, total) : Math.round(total * size.percent / 100);
}

// Absolute root-window geometry { x, y, width, height } for a monitor ({ x, y, width, height })
export function resolveGeometry(monitor, { placement: place, rect: box }) {
  if (box) {
    const width = resolve(box.width, monitor.width);
    const height = resolve(box.height, monitor.height);
    return {
      x: monitor.x + Math.min(resolve(box.x, monitor.width), monitor.width - width),
      y: monitor.y + Math.min(resolve(box.y, monitor.height), monitor.height - height),
      width, height
    };
  }
  // The margin keeps the box off every edge; the anchor then places it inside what is left
  const marginX = Math.min(resolve(place.margin, monitor.width), Math.floor(monitor.width / 2));
  const marginY = Math.min(resolve(place.margin, monitor.height), Math.floor(monitor.height / 2));
  const inner = { x: marginX, y: marginY, width: monitor.width - 2 * marginX, height: monitor.height - 2 * marginY };
  const fill = place.anchor === 'fill';
  const width = fill ? inner.width : resolve(place.width, inner.width);
  const height = fill ? inner.height : resolve(place.height, inner.height);
  const centerX = inner.x + Math.round((inner.width - width) / 2);
  const centerY = inner.y + Math.round((inner.height - height) / 2);
  const position = {
    bottom: [centerX, inner.y + inner.height - height],
    top: [centerX, inner.y],
    left: [inner.x, centerY],
    right: [inner.x + inner.width - width, centerY],
    center: [centerX, centerY],
    fill: [inner.x, inner.y]
  }[place.anchor];
  return { x: monitor.x + position[0], y: monitor.y + position[1], width, height };
}
