// Picking the visualizer preset automatically (visualizer auto, `backdrop visualizer auto`): what is known of the
// moment (the screensaver or the desktop, timed lyrics or none, the album art or the wallpaper preferred, and what that
// image is like) matched against an ordered list of rules, the first that fits naming the preset. The user names rules
// as songs and wallpapers come up (2026-11-28); built-in ones are below, and visualizer.auto.rules in the config comes
// first.

// What an image is like, from its RGB pixels (3 bytes each): mean brightness (luma, 0 to 1), mean chroma (the brightest
// channel less the darkest, 0 to 1), and the shares of pixels with any color (chroma over COLORED) and with vivid color
// (over VIVID). Shares, not a mean, tell black and white: a black and white photo with one red band averages as
// colorless; and chroma, not HSL saturation, which rates a pale cream as colorful.
export const COLORED = 0.12;
export const VIVID = 0.3;
export function imageStats(pixels) {
  let luma = 0;
  let chroma = 0;
  let colored = 0;
  let vivid = 0;
  let count = 0;
  for (let at = 0; at + 2 < pixels.length; at += 3) {
    const r = pixels[at] / 255;
    const g = pixels[at + 1] / 255;
    const b = pixels[at + 2] / 255;
    luma += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    chroma += spread;
    if (spread > COLORED) colored++;
    if (spread > VIVID) vivid++;
    count++;
  }
  return count ? { brightness: luma / count, chroma: chroma / count, colored: colored / count, vivid: vivid / count } : null;
}

// Calibrated on covers seen on 2026-11-28 (pixels with chroma over 0.12): a desaturated photo (Indigo Road) 0.1%, a
// black and white photo with a red band (Cold War Kids) 7%, a white cover with a blue drawing (Channo) 10%, a beige one
// (Phoria) 86%. Black and white below 2% colored; colorful above 35% vivid.
export const GRAYSCALE_BELOW = 0.02;
export const COLORFUL_ABOVE = 0.35;
export const DARK_BELOW = 0.25;
export const BRIGHT_ABOVE = 0.6;

// The tags a rule's `image` can name: grayscale, colorful or muted (by color), and dark, bright or mid (by brightness);
// none for an image not known
export function imageTags(stats) {
  if (!stats) return [];
  const color = stats.colored < GRAYSCALE_BELOW ? 'grayscale' : stats.vivid > COLORFUL_ABOVE ? 'colorful' : 'muted';
  const light = stats.brightness < DARK_BELOW ? 'dark' : stats.brightness > BRIGHT_ABOVE ? 'bright' : 'mid';
  return [color, light];
}

// Where the look shows (2026-12-05): in the screensaver, where the other conditions decide, or on the desktop, with
// windows over it or not, where the default stands. fullscreen and background, the names before, still read as these.
// empty (2026-12-12) is the desktop on a monitor whose workspace has no windows (backdrop's own menu workspace never
// counts): a rule for the desktop fits it too, one for empty only it.
export const VIEWS = ['screensaver', 'desktop', 'empty'];
const VIEW_ALIASES = { fullscreen: 'screensaver', background: 'desktop' };
// A rule's view as one of VIEWS (an old name read as its new one); a rule naming none is for the screensaver
export const viewOf = value => VIEW_ALIASES[value] ?? value ?? 'screensaver';
export const PREFERENCES = ['cover', 'wallpaper'];
// Which monitor a rule is for (2026-12-12): xrandr's primary, any other, or any (the same as naming none). Rules are
// checked for each monitor, and each takes its own pick.
export const MONITOR_ROLES = ['primary', 'secondary', 'any'];
export const IMAGE_TAGS = ['grayscale', 'colorful', 'muted', 'dark', 'bright', 'mid'];

// The built-in rules, first match wins. On the desktop, full screen or behind windows, always the wallpaper video with
// bars (2026-12-05; before, an empty workspace counted as full screen and took the screensaver's looks). In the
// screensaver: with lyrics a look that shows them, without one made for no lyrics.
export const AUTO_RULES = [
  { when: { view: 'desktop' }, preset: 'bars', reason: 'on the desktop: the wallpaper with bars, never lyrics' },
  { when: { view: 'screensaver', lyrics: true, prefer: 'cover', image: 'grayscale' }, preset: 'lyrics-sharp-duotone', reason: 'a black and white cover' },
  // Taken in turn, one a song (2026-12-11); frosted and record need sleeve 0.100.0
  { when: { view: 'screensaver', lyrics: true, prefer: 'cover' }, preset: ['lyrics-blurred-soft-tinted', 'lyrics-frosted', 'lyrics-record'], reason: 'the cover, with lyrics' },
  { when: { view: 'screensaver', lyrics: true, prefer: 'wallpaper' }, preset: 'lyrics-veil', reason: 'the wallpaper under a veil, with lyrics' },
  { when: { view: 'screensaver', lyrics: false, prefer: 'wallpaper' }, preset: 'radials', reason: 'the wallpaper, no lyrics' },
  { when: { view: 'screensaver', lyrics: false, prefer: 'cover' }, preset: 'cover-radials', reason: 'the cover, no lyrics' }
];

const RULE_KEYS = ['view', 'monitor', 'lyrics', 'words', 'music', 'prefer', 'image', 'time'];

// A time of day as HH:MM, in minutes since midnight, or null
function clockMinutes(text) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(text).trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

// A range of the day such as '22:00-06:00' as { from, to } in minutes since midnight (to before from wraps past
// midnight), or null when it is not one
export function timeRange(text) {
  if (typeof text !== 'string') return null;
  const [from, to, ...rest] = text.split('-').map(clockMinutes);
  if (rest.length || from === null || to === null || from === undefined || to === undefined || from === to) return null;
  return { from, to };
}

// Whether a minute of the day falls in a range: from it up to, not including, its end
export function inTimeRange(minute, { from, to }) {
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

// The local minute of the day of a time in ms
export function minuteOfDay(ms) {
  const date = new Date(ms);
  return date.getHours() * 60 + date.getMinutes();
}

// Milliseconds from ms to the next start or end of any time range in ranges (strings as timeRange takes), or null
// with none: when a pick that depends on the time of day may change
export function untilNextBoundary(ranges, ms) {
  const minutes = [...new Set(ranges.map(timeRange).filter(Boolean).flatMap(({ from, to }) => [from, to]))];
  if (!minutes.length) return null;
  const date = new Date(ms);
  const now = date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60 + date.getMilliseconds() / 60000;
  const ahead = Math.min(...minutes.map(minute => ((minute - now) % 1440 + 1440) % 1440 || 1440));
  return Math.round(ahead * 60000);
}

// The time ranges of rules' conditions, for untilNextBoundary
export const ruleTimes = rules => rules.flatMap(rule => (rule?.when?.time === undefined ? [] : [rule.when.time].flat()));

// A rule's problem as a message, or null: config rules are checked like the rest of the visualizer section
export function ruleProblem(rule, presets) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return 'must be a mapping with when and preset';
  const names = rulePresets(rule);
  if (!names.length || names.some(name => typeof name !== 'string' || !presets.includes(name))) {
    return `preset must be one of the presets, or a list of them, not ${JSON.stringify(rule.preset)}`;
  }
  const when = rule.when ?? {};
  if (typeof when !== 'object' || Array.isArray(when)) return 'when must be a mapping';
  for (const key of Object.keys(when)) if (!RULE_KEYS.includes(key)) return `when.${key} is not one of ${RULE_KEYS.join(', ')}`;
  if (when.view !== undefined && !VIEWS.includes(viewOf(when.view))) return `when.view must be ${VIEWS.join(', ')}`;
  if (when.monitor !== undefined && !MONITOR_ROLES.includes(when.monitor)) return `when.monitor must be ${MONITOR_ROLES.join(', ')}`;
  if (when.prefer !== undefined && !PREFERENCES.includes(when.prefer)) return `when.prefer must be ${PREFERENCES.join(' or ')}`;
  if (when.lyrics !== undefined && typeof when.lyrics !== 'boolean') return 'when.lyrics must be true or false';
  if (when.words !== undefined && typeof when.words !== 'boolean') return 'when.words must be true or false';
  if (when.music !== undefined && typeof when.music !== 'boolean') return 'when.music must be true or false';
  const images = when.image === undefined ? [] : [when.image].flat();
  for (const tag of images) if (!IMAGE_TAGS.includes(tag)) return `when.image must be among ${IMAGE_TAGS.join(', ')}`;
  const times = when.time === undefined ? [] : [when.time].flat();
  if (when.time !== undefined && (!times.length || times.some(range => !timeRange(range)))) {
    return 'when.time must be a range of the day such as 22:00-06:00, or a list of them';
  }
  if (rule.reason !== undefined && typeof rule.reason !== 'string') return 'reason must be text';
  return null;
}

// Whether a rule's view fits a monitor's: the desktop takes in an empty workspace
export function viewFits(ruleView, view) {
  const wanted = viewOf(ruleView);
  return wanted === viewOf(view) || (wanted === 'desktop' && view === 'empty');
}

// Whether a rule fits the moment: { view, monitor (primary or secondary), lyrics, music, prefer, image: tags of the
// preferred image }. Lyrics not known
// yet count as none, so a look with lyrics waits for them; music is whether sleeved says a song plays (not known
// counts as silent); every image tag a rule names must be the image's; minute is the local minute of the day, which
// one of a rule's time ranges must hold
export function ruleFits(rule, moment) {
  const when = rule.when ?? {};
  if (!viewFits(when.view, moment.view)) return false;
  if (when.monitor !== undefined && when.monitor !== 'any' && when.monitor !== (moment.monitor ?? 'primary')) return false;
  if (when.prefer !== undefined && when.prefer !== moment.prefer) return false;
  if (when.lyrics !== undefined && when.lyrics !== (moment.lyrics === true)) return false;
  // Word times the source gave (sleeve estimates them otherwise); words: true implies timed lyrics
  if (when.words !== undefined && when.words !== (moment.lyrics === true && moment.words === true)) return false;
  if (when.music !== undefined && when.music !== (moment.music === true)) return false;
  if (when.image !== undefined && ![when.image].flat().every(tag => (moment.image ?? []).includes(tag))) return false;
  if (when.time !== undefined && !(Number.isInteger(moment.minute) && [when.time].flat().some(range => {
    const parsed = timeRange(range);
    return parsed && inTimeRange(moment.minute, parsed);
  }))) return false;
  return true;
}

// A rule's presets: one name, or a list taken in turn, one a song
export function rulePresets(rule) {
  return Array.isArray(rule?.preset) ? rule.preset : rule?.preset === undefined ? [] : [rule.preset];
}

// The preset for the moment: { preset, reason } from the first rule that fits (the config's first, then the
// built-in ones), or null when none does. turn(rule, presets) gives the index into a rule's list (AutoPreset's, one a
// song); the first without it
export function choosePreset(moment, rules = AUTO_RULES, turn = () => 0) {
  const rule = rules.find(item => ruleFits(item, moment));
  if (!rule) return null;
  const presets = rulePresets(rule);
  const index = presets.length > 1 ? ((turn(rule, presets) % presets.length) + presets.length) % presets.length : 0;
  return { preset: presets[index], reason: rule.reason ?? describeWhen(rule.when) };
}

// The key a rule is known by between picks, for the turn it is at
export function ruleKey(rule) {
  return JSON.stringify([rule.when ?? {}, rulePresets(rule)]);
}

// Whether two rules' conditions name the same moment, whatever the order of their keys and image tags
// (a view named the old way, or none, counting as the view it reads as)
export function sameWhen(a = {}, b = {}) {
  const sorted = when => {
    const value = { ...when, view: viewOf(when.view) };
    if (value.monitor === 'any') delete value.monitor;
    return JSON.stringify(Object.keys(value).sort().map(key => [key, [value[key]].flat().sort()]));
  };
  return sorted(a) === sorted(b);
}

// A rule's conditions in words, e.g. "the screensaver, lyrics, music playing"; "always" for none
export function describeWhen(when = {}) {
  const parts = [];
  if (when.view) parts.push({ screensaver: 'the screensaver', desktop: 'the desktop', empty: 'an empty workspace' }[viewOf(when.view)]);
  if (when.monitor && when.monitor !== 'any') parts.push(when.monitor === 'primary' ? 'the primary monitor' : 'a secondary monitor');
  if (when.lyrics !== undefined) parts.push(when.lyrics ? 'lyrics' : 'no lyrics');
  if (when.words !== undefined) parts.push(when.words ? 'word times' : 'no word times');
  if (when.music !== undefined) parts.push(when.music ? 'music playing' : 'silent');
  if (when.prefer) parts.push(`the ${when.prefer === 'cover' ? 'cover' : 'wallpaper'} preferred`);
  if (when.image) parts.push([when.image].flat().join(' and '));
  if (when.time) parts.push([when.time].flat().map(range => range.replace('-', ' to ')).join(' or '));
  return parts.join(', ') || 'always';
}
