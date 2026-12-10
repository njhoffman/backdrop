import { SLEEVE_COVERS } from './settings.js';

// The visualizer menu's customize slots (2026-12-04): a fixed set of places a look can fill, as a view over the
// instances of the preset in force, which keep their own names. The sleeve instance holds two slots, its background
// (veil) and its lyrics with the now-playing panel; projectM one; GLava instances fill visualizer 1 to 4 in order.
// A slot with no instance behind it is disabled; turning it on adds an instance through a live change naming its
// engine (settings.js addedNames), named for the slot. Disabled is hiding (visible: false), so turning a slot back on
// keeps its settings; the veil and the lyrics are switched within sleeve first, and hide it only when both are off.

export const GLAVA_SLOTS = 4;

// Regions for a GLava or projectM instance, as rects in percent of the monitor; picking one sets the instance's rect
export const REGIONS = {
  'bottom bar': { x: 0, y: '75%', width: '100%', height: '25%' },
  'top bar': { x: 0, y: 0, width: '100%', height: '25%' },
  'full screen': { x: 0, y: 0, width: '100%', height: '100%' },
  'left half': { x: 0, y: 0, width: '50%', height: '100%' },
  'right half': { x: '50%', y: 0, width: '50%', height: '100%' },
  center: { x: '25%', y: '25%', width: '50%', height: '50%' },
  'left third': { x: 0, y: 0, width: '33%', height: '100%' },
  'right strip': { x: '75%', y: 0, width: '25%', height: '100%' },
  // Beside lyrics in the left third (the veil looks' ring and bars)
  'beside lyrics': { x: '33%', y: 0, width: '67%', height: '75%' },
  'below beside lyrics': { x: '33%', y: '75%', width: '67%', height: '25%' }
};

// The region a rect is, by name, or null for one of its own
export function regionOf(rect) {
  if (!rect) return null;
  const same = (a, b) => String(a) === String(b);
  const found = Object.entries(REGIONS).find(([, box]) => ['x', 'y', 'width', 'height'].every(key => same(box[key], rect[key])));
  return found ? found[0] : null;
}

// Sleeve's backgrounds as veils, disabled (see-through) first: the sleeve settings each sets. The shades worked out from
// the wallpaper under them come next (palette.VEIL_KINDS: their tint and strength follow its brightness), then fixed
// shades, then the cover looks, which draw the album cover behind the page in each of the ways SLEEVE_COVERS has; a
// fixed look leaves sleeve's own.
export const VEILS = {
  disabled: { background: 'transparent' },
  'follows brightness': { background: 'auto', cover: null },
  // Neutral over a vivid wallpaper, the hue tint over a muted one (palette.veilBackground's mute)
  muting: { background: 'muted', cover: null },
  'neutral shade': { background: 'neutral', cover: null },
  'rich tint': { background: 'rich', cover: null },
  'complement tint': { background: 'complement', cover: null },
  adaptive: { background: 'adaptive', cover: null },
  'deep shade': { background: 'deep', cover: null },
  'gentle shade': { background: 'gentle', cover: null },
  'light shade': { background: '#00000066', cover: null },
  dark: { background: '#000000b3', cover: null },
  black: { background: '#000000e6', cover: null },
  ...Object.fromEntries(Object.keys(SLEEVE_COVERS).map(cover => [`cover ${cover}`, { background: 'cover', cover }]))
};

// The veil a sleeve's settings are, by name ('disabled' for none or see-through; 'cover' for the cover in sleeve's own
// way), or the background itself for one of its own
// whatever its strength (auto@0.6 is follows brightness, cover@0.5 with the swirl cover swirl); a fixed shade by its color
// and alpha, since those are what tell them apart
export function veilOf(sleeve = {}) {
  const { background, cover } = sleeve ?? {};
  if (background === null || background === undefined || background === 'transparent') return 'disabled';
  const base = String(background).replace(/@\d*\.?\d+$/, '');
  if (base === 'cover') return cover ? `cover ${cover}` : 'cover';
  return Object.entries(VEILS).find(([, value]) => value.background === background || value.background === base)?.[0] ?? background;
}

// Each slot with its instance: [{ slot, label, key, engine, instance: name or null, index }] in menu order. instances
// is lookInstances' list; a second sleeve or projectM instance, or a fifth GLava one, has no slot and stays reachable
// through the preset's own instance menus.
export function slotsOf(instances = []) {
  const first = engine => instances.find(item => item.engine === engine)?.name ?? null;
  // A GLava instance named for a slot (visualizer-2, as enabling that slot names it) holds that slot; the others fill
  // the rest in order, so turning on visualizer 2 with visualizer 1 empty does not land in visualizer 1
  const named = Array.from({ length: GLAVA_SLOTS }, (_, index) => `visualizer-${index + 1}`);
  const own = instances.filter(item => item.engine === 'glava').map(item => item.name);
  const others = own.filter(name => !named.includes(name));
  const glava = named.map(name => (own.includes(name) ? name : others.shift() ?? null));
  const sleeve = first('sleeve');
  return [
    { slot: 'veil', label: 'veil', key: 'v', engine: 'sleeve', instance: sleeve },
    { slot: 'lyrics', label: 'lyrics', key: 'y', engine: 'sleeve', instance: sleeve },
    { slot: 'projectm', label: 'projectM', key: 'p', engine: 'projectm', instance: first('projectm') },
    ...Array.from({ length: GLAVA_SLOTS }, (_, index) => ({
      slot: `visualizer-${index + 1}`, label: `visualizer ${index + 1}`, key: String(index + 1), engine: 'glava', instance: glava[index] ?? null, index
    }))
  ];
}

// A name for an instance the slot adds: the slot's own, or with a number after it when the look has that name
export function slotName(slot, instances = []) {
  const base = slot.engine === 'sleeve' ? 'lyrics' : slot.slot;
  const taken = new Set(instances.map(item => item.name));
  if (!taken.has(base)) return base;
  let number = 2;
  while (taken.has(`${base}-${number}`)) number++;
  return `${base}-${number}`;
}

// The live change that adds an instance for a slot: its engine and enough settings to stand apart from the section's
// own instance settings, which every instance inherits (a rect or a module set there would otherwise apply).
// what: for sleeve, which part turns it on ('veil' with no lyrics, or 'lyrics' with no background).
export function slotInstance(slot, { what = slot.slot } = {}) {
  if (slot.engine === 'sleeve') {
    return {
      engine: 'sleeve', visible: true, opacity: 1, rect: null, placement: { anchor: 'fill' }, palette: { source: 'wallpaper' },
      sleeve: what === 'veil' ? { background: 'auto', lyrics_area: 'none', now: 'lyrics' } : { background: 'transparent', now: 'minimal', now_position: 'top-left' }
    };
  }
  if (slot.engine === 'projectm') {
    return { engine: 'projectm', visible: true, opacity: 0.6, rect: REGIONS['full screen'] };
  }
  const regions = ['bottom bar', 'center', 'top bar', 'right strip'];
  return {
    engine: 'glava', visible: true, module: slot.index === 1 ? 'radial' : 'bars', opacity: 0.8,
    rect: REGIONS[regions[slot.index] ?? 'bottom bar'], palette: { source: 'wallpaper' }
  };
}

// Whether the slot shows: its instance is there and shown, and for the sleeve slots their own part is on
export function slotOn(slot, look) {
  if (!slot.instance || !look || look.visible === false) return false;
  if (slot.slot === 'veil') return veilOf(look.sleeve) !== 'disabled';
  if (slot.slot === 'lyrics') return look.sleeve?.lyrics_area !== 'none';
  return true;
}

// The lyrics slot's own choices (sleeve 0.56.0 and 0.57.0; an older sleeve is not sent them): what lies behind the
// lyrics area alone (sleeve.lyrics_background), the text's size, the color of the current line and the words sung,
// and that line's glow (sleeve.style)
export const LYRICS_BACKGROUNDS = {
  none: 'none', 'light shade': '#00000060', 'dark veil': '#000000a0', 'deep veil': '#000000d0', 'light veil': '#ffffff24',
  cover: 'cover', 'faded cover': 'cover@0.6', 'soft cover': 'cover@0.35'
};
// How the lyrics background fades in from each side of the lyrics area (--lyrics-background-edge, sleeve 0.57.0; up to
// 50%, where the two sides meet), and how round its corners are (--lyrics-background-radius)
export const LYRICS_EDGES = { hard: '0%', soft: '6%', wide: '14%', 'very wide': '24%', 'fade out': '40%' };
export const LYRICS_CORNERS = { square: '0px', rounded: '12px', round: '28px', pill: '64px' };
// The now-playing panel's own size (--now-scale: its text, cover and progress together, sleeve 0.49.0) and its distance
// from the window's edge (--now-margin), apart from the lyrics' text size
export const NOW_SIZES = ['0.6', '0.8', '1', '1.2', '1.5', '2', '2.5'];
export const NOW_MARGINS = { none: '0px', tight: '12px', normal: '24px', wide: '48px', far: '96px' };
export const LYRICS_SIZES = ['0.8', '1', '1.2', '1.5', '2'];
// Solid colors sleeve takes for the lyric text (#rrggbb): light ones that read over a dark veil or cover, by hue
const LYRIC_PALETTE = {
  white: '#ffffff', cream: '#fff4d6', warm: '#ffd8a8', peach: '#ffb38a', coral: '#ff8a7a', rose: '#ff9eb5', pink: '#ffb3e6',
  lavender: '#d4c2ff', violet: '#b69cff', cool: '#b8dcff', sky: '#8ecbff', aqua: '#7ee7f0', mint: '#9ef0c8', lime: '#d2f58a',
  gold: '#ffd166', silver: '#c8ccd4'
};
// wallpaper: a tint of the wallpaper's hue under the lyrics, worked out by the daemon on each load (palette.lyricColors)
export const LYRICS_COLORS = { auto: 'auto', wallpaper: 'wallpaper', ...LYRIC_PALETTE };
// The lines still to come: auto fades the text color; a fixed one shows as given, so the darker ones read as further off
export const LYRICS_COMING_COLORS = { auto: 'auto', wallpaper: 'wallpaper', ...LYRIC_PALETTE, grey: '#9aa0aa', slate: '#7c8696', dusk: '#8a7fa8' };
export const LYRICS_GLOWS = { none: '0px', soft: '6px', strong: '14px' };
// The words being sung (sleeve 0.68.0): auto keeps --lyrics-color; the glow is in their own color
export const LYRICS_SUNG_COLORS = { auto: 'auto', wallpaper: 'wallpaper', ...LYRIC_PALETTE };
// Gradients for the same three colors, from sleeve 0.76.0: 2 to 4 #rrggbb stops left to right across each row of a
// line, after an optional CSS angle (90deg is left to right). Light stops, as for the solid colors, and names apart
// from theirs. An older sleeve ignores the value and shows auto, so the menu offers them only from that version.
export const LYRIC_GRADIENTS_SINCE = [0, 76];
export const LYRIC_GRADIENTS = {
  sunset: '#ff9a8b #ff6a88 #ff99ac', twilight: '135deg #a18cd1 #fbc2eb', ocean: '#89f7fe #66a6ff',
  aurora: '#a8ff78 #78ffd6 #8ec5fc', ember: '#f9d423 #ff7e5f', candy: '#fbc2eb #a6c1ee', citrus: '#fdfc47 #a8e063',
  frost: '#e0eafc #a1c4fd', opal: '#ffecd2 #fcb69f #c2e9fb', rainbow: '#ff9a9e #fad0c4 #a1c4fd #c2ffd8'
};
// A color's stops: one for #rrggbb, 2 to 4 for a gradient (its angle left out), null for anything else (auto)
export function colorStops(value) {
  if (typeof value !== 'string') return null;
  if (/^#[0-9a-f]{6}$/i.test(value)) return [value.toLowerCase()];
  if (!/^(?:-?\d*\.?\d+deg )?#[0-9a-f]{6}(?: #[0-9a-f]{6}){1,3}$/i.test(value)) return null;
  return value.match(/#[0-9a-f]{6}/gi).map(stop => stop.toLowerCase());
}
// choices with the gradients after them when the sleeve takes them
export const withGradients = (choices, gradients) => (gradients ? { ...choices, ...LYRIC_GRADIENTS } : choices);
export const LYRICS_SUNG_GLOWS = { none: '0px', soft: '6px', strong: '14px' };
// The word being sung's own look (sleeve 0.77.0): its glow, size against the line's and lift
export const WORD_LOOKS_SINCE = [0, 77];
export const LYRICS_WORD_GLOWS = { none: '0px', soft: '8px', strong: '16px', blaze: '28px' };
export const LYRICS_WORD_SCALES = ['1', '1.05', '1.1', '1.15', '1.2'];
export const LYRICS_WORD_LIFTS = { none: '0em', slight: '0.03em', lifted: '0.06em', high: '0.1em' };
// An opacity for each part of the page (sleeve 0.78.0): 0 to 1 or a percentage, 1 by default; an older sleeve refuses
// the names. The lyrics background's (--lyrics-background-opacity) is left to the background opacity entry, which
// sets the veil's strength and works with any sleeve, so the two do not multiply unseen.
export const PART_OPACITIES_SINCE = [0, 78];
export const PART_OPACITIES = [
  { name: 'lyrics', variable: '--lyrics-opacity', about: 'the lyrics as a whole: every line and the count-in dots' },
  { name: 'current line', variable: '--lyrics-current-opacity', about: 'the line being sung (every line for lyrics without timing)' },
  { name: 'coming lines', variable: '--lyrics-coming-opacity', about: 'the lines still to come' },
  { name: 'past lines', variable: '--lyrics-past-opacity', about: 'the lines already sung' },
  { name: 'glow', variable: '--lyrics-glow-opacity', about: 'the glows of the current line, the sung words and the word being sung' },
  { name: 'page background', variable: '--background-opacity', about: 'the window\'s own background under the lyrics; nothing when it is transparent' },
  { name: 'now panel', variable: '--now-opacity', about: 'the now-playing panel as a whole', now: true },
  { name: 'panel cover', variable: '--now-cover-opacity', about: 'the panel\'s cover', now: true },
  { name: 'panel text', variable: '--now-text-opacity', about: 'the panel\'s text, seek bar and times', now: true }
];
// Soft lyrics backings (sleeve 0.79.0, which first draws them; older ones take the names and ignore them): the
// background's shape (an ellipse fading out over the edge, for the scrim too), a blur of what shows behind it (the
// window's cover; nothing on the overlay; costly under a moving cover) and a halo, a soft pill behind each row of the
// text in its shadow color, at an alpha, reaching its size past the words
export const SOFT_BACKINGS_SINCE = [0, 79];
export const LYRICS_SHAPES = { rectangle: 'rect', ellipse: 'ellipse' };
export const LYRICS_BLURS = { none: '0px', light: '4px', frosted: '8px', heavy: '16px' };
export const LYRICS_HALOS = { off: '0', faint: '0.25', soft: '0.45', strong: '0.7', solid: '0.9' };
export const LYRICS_HALO_SIZES = { tight: '0.2em', normal: '0.35em', wide: '0.6em', wider: '0.9em' };

// The lyric text's own settings (the menu's lyrics text): its weights, the fades at the top and bottom and the clear
// strips beyond them (sleeve takes these in --style from 0.56.0, TEXT_STYLE_VERSION), the scrim's blur and edge (any
// sleeve with --style), the count-in before a line after a break (0.70.0), the backing vocals' size and opacity
// (0.72.0) and the swell and pulse effects' sizes (0.77.0). The first of each table's names is the smallest.
export const TEXT_STYLE_SINCE = [0, 56];
export const COUNT_IN_SINCE = [0, 70];
export const BACKING_VOCALS_SINCE = [0, 72];
export const LYRICS_WEIGHTS = ['300', '400', '500', '600', '700', '800'];
export const LYRICS_FADES_TOP = { none: '0%', short: '10%', normal: '20%', long: '35%', longest: '50%' };
export const LYRICS_FADES_BOTTOM = { none: '0%', short: '12%', normal: '24%', long: '36%', longest: '50%' };
export const LYRICS_CLEARS = { none: '0%', small: '4%', normal: '8%', large: '15%', largest: '25%' };
export const LYRICS_SCRIM_BLURS = { none: '0px', light: '6px', frosted: '14px', heavy: '28px' };
export const LYRICS_SCRIM_EDGES = { hard: '0%', normal: '12%', soft: '25%', softest: '40%' };
export const LYRICS_COUNT_INS = { off: 'off', quick: '800ms', short: '2s', normal: '3s', long: '5s' };
export const BACKING_VOCAL_SIZES = { small: '0.65em', normal: '0.8em', full: '1em' };
export const BACKING_VOCAL_OPACITIES = ['0.4', '0.55', '0.7', '0.85', '1'];
export const LYRICS_SWELL_SIZES = { subtle: '0.1', normal: '0.2', big: '0.35', huge: '0.5' };
export const LYRICS_PULSE_GLOWS = { soft: '8px', normal: '14px', strong: '24px', blazing: '36px' };

// The now panel's own styling (sleeve 0.80.0, which first takes the names): its text and cover sizes on top of
// --now-scale, solid colors (the panel's lines end in an ellipsis, which a gradient does not draw), a glow, weights,
// and a backing behind it (a color, with padding, corners, an edge fading in and a shape); its auto colors are worked
// out for the backing
export const NOW_STYLE_SINCE = [0, 80];
export const NOW_TEXT_SCALES = ['0.8', '0.9', '1', '1.15', '1.3', '1.5'];
export const NOW_COVER_SCALES = ['0.6', '0.8', '1', '1.25', '1.5', '2'];
export const NOW_COLORS = { auto: 'auto', ...LYRIC_PALETTE };
export const NOW_DIM_COLORS = { auto: 'auto', ...LYRIC_PALETTE, grey: '#9aa0aa', slate: '#7c8696', dusk: '#8a7fa8' };
export const NOW_GLOWS = { none: '0px', soft: '6px', strong: '14px' };
export const NOW_WEIGHTS = ['300', '400', '500', '600', '700', '800'];
export const NOW_BACKGROUNDS = { none: 'none', shade: '#00000066', dark: '#000000a0', deep: '#000000d0', navy: '#0a0f1ab3', light: '#ffffff33' };
export const NOW_PADDINGS = { tight: '0.4em', normal: '0.75em', roomy: '1.2em', wide: '1.8em' };
export const NOW_CORNERS = { square: '0px', rounded: '8px', round: '16px', pill: '999px' };
export const NOW_EDGES = { hard: '0px', soft: '16px', wide: '32px', 'very wide': '56px' };
// A halo behind each line of the panel's text and its times (sleeve 0.82.0), as --lyrics-halo is for the lyrics: the
// same alphas and sizes
export const NOW_HALO_SINCE = [0, 82];

// The fade on a song change (sleeve 0.81.0, which first takes --song-fade): the now panel dips out and back with its
// text and cover swapped at the bottom, its colors ease and the new lyrics fade in over half of it. The menu sets the
// window's cover crossfade (--art-fade, a CSS time, so 0ms for off) to the same, so they match.
export const SONG_FADE_SINCE = [0, 81];
export const SONG_FADES = { off: '0', quick: '400ms', normal: '800ms', slow: '1.5s', 'very slow': '2.5s' };
export const songFadeChanges = value => ({ sleeve: { style: { '--song-fade': value, '--art-fade': value === '0' ? '0ms' : value } } });

// The lyrics as one row moving right to left (sleeve 0.97.0: --lyrics-direction), with the space between its lines and
// the fade at its sides, which stands in for the top and bottom ones
export const HORIZONTAL_SINCE = [0, 97];
export const LYRICS_ROW_GAPS = { tight: '1em', close: '1.75em', normal: '2.5em', wide: '4em', 'very wide': '6em' };
export const LYRICS_FADES_SIDE = { none: '0%', short: '5%', normal: '10%', long: '20%', longest: '35%' };

// The --style names a sleeve takes only from a version, [name, version] (an older one refuses the whole --style, at
// start and in ctl display alike): the opacities (0.78), the panel's look (0.80), the song fade (0.81) and the panel's
// halo (0.82). The soft backings (0.79) are not here: older sleeves take their names and ignore them. The menu offers
// the same by their fields' since.
export const SLEEVE_STYLE_SINCE = [
  [/^--(?:lyrics|lyrics-current|lyrics-coming|lyrics-past|lyrics-glow|background|now|now-cover|now-text)-opacity$/, PART_OPACITIES_SINCE],
  [/^--now-(?:text-scale|cover-scale|color|color-dim|glow|weight|title-weight|background|background-[a-z-]+)$/, NOW_STYLE_SINCE],
  [/^--song-fade$/, SONG_FADE_SINCE],
  [/^--now-halo(?:-size)?$/, NOW_HALO_SINCE],
  [/^--lyrics-count-in$/, COUNT_IN_SINCE],
  [/^--lyrics-backing-(?:size|opacity)$/, BACKING_VOCALS_SINCE],
  [/^--lyrics-(?:row-gap|fade-side)$/, HORIZONTAL_SINCE]
];

// A part's opacity from its style value (a number, or a percentage), 1 when unset or not a number, as sleeve reads it
export function partOpacity(value) {
  if (value === undefined || value === null || value === '') return 1;
  const text = String(value).trim();
  const number = text.endsWith('%') ? Number(text.slice(0, -1)) / 100 : Number(text);
  return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : 1;
}

// The name of a choice from its value, or 'own' for one the config set otherwise
export function choiceName(choices, value, fallback) {
  if (value === undefined || value === null) return fallback;
  return Object.entries(choices).find(([, candidate]) => candidate === value)?.[0] ?? 'own';
}
