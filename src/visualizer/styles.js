import { execFile } from 'node:child_process';
import { pickRated } from './presetRatings.js';
import { pickOther } from './random.js';
import { versionAtLeast } from './SleeveVisualizer.js';

// The styles of the lyric text, picked apart from the preset: how it is colored, its lettering and how its words move,
// one of each kind, as the installed sleeve gives them (docs/specs/sleeve.md, Styles). A preset keeps everything about
// where things are and what is behind the words.
export const STYLE_KINDS = ['colors', 'lettering', 'words'];
export const STYLE_KIND_HELP = {
  colors: 'the colors of the lyrics and the song panel, how they glow and how strong they are',
  lettering: 'the font, its weight and case, the spacing and the outline',
  words: 'how the words show as they are sung'
};
// Kept in the database: { picked: { KIND: NAME }, changes }, the changes as worked out when picked, so that the daemon's
// start waits for no sleeve
export const STYLES_SETTING = 'visualizer_styles';
// The first sleeve that lists which setting is of which kind
export const STYLES_SINCE = [0, 118];

const NO_STYLE = '-';
// How often random styles are ones rated, and the tries for a combination not rated 0
const LIKED_SHARE = 0.5;
const SKIPPED_TRIES = 20;

// A few styles under one name. What a set leaves out is the preset's own.
export const STYLE_SETS = {
  karaoke: { description: 'The words sung filling with gold', colors: 'gold', lettering: 'bold', words: 'sweep' },
  neon: { description: 'Words catching like neon tubes, pink and cyan', colors: 'neon', lettering: 'plain', words: 'flickering' },
  typed: { description: 'Typewriter letters coming one by one as they are sung', colors: 'auto', lettering: 'mono', words: 'typing' },
  film: { description: 'Strong gold capitals, as a film\'s opening titles', colors: 'film-gold', lettering: 'capitals', words: 'lines' },
  depth: { description: 'The line sung sharp, the others small, faint and out of focus', colors: 'faded', lettering: 'depth', words: 'smooth' },
  bounce: { description: 'Each word growing as it is sung, under a bouncing ball', colors: 'glow', lettering: 'heavy', words: 'ball' },
  spotlight: { description: 'The line dimmed but for the word being sung', colors: 'ice', lettering: 'plain', words: 'swelling' },
  sunset: { description: 'Warm words from yellow to orange, rising into place', colors: 'ember', lettering: 'plain', words: 'rising' },
  ocean: { description: 'Letters in light blue, rising and falling', colors: 'sky', lettering: 'plain', words: 'waving' },
  storybook: { description: 'Italic serif letters with room between the lines', colors: 'auto', lettering: 'book', words: 'smooth' },
  whisper: { description: 'Thin letters set wide apart, at part strength', colors: 'faint', lettering: 'spaced', words: 'smooth' }
};

const KEYS = { words: 'lyrics_words', wordEase: 'lyrics_word_ease', wordEffects: 'lyrics_word_effects', background: 'background' };

// A display change of sleeve's as a `sleeve` mapping of the visualizer section, left to the names given
function toSleeve(display = {}, names = null) {
  const wanted = name => names === null || names.includes(name);
  const keys = Object.entries(KEYS).filter(([name]) => display[name] !== undefined && wanted(name)).map(([name, key]) => [key, display[name]]);
  return { ...Object.fromEntries(keys), style: Object.fromEntries(Object.entries(display.style ?? {}).filter(([name]) => wanted(name)).map(([name, value]) => [name, String(value)])) };
}

const askJson = (command, args, exec) => new Promise(resolve => exec(command, args, { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
  try {
    resolve(error ? null : JSON.parse(String(stdout)));
  } catch {
    resolve(null);
  }
}));

// The installed sleeve's styles, or null from one too old or when it fails:
// { styles: { KIND: [{ name, summary, own, hardToReadWith, sleeve }] }, names: { KIND: [the settings of that kind] }, backgrounds }
// version: the one the pages take options by; a setting that came later is left out.
export async function readLyricStyles(command = 'sleeve', version = null, { exec = execFile } = {}) {
  if (!versionAtLeast(version, STYLES_SINCE)) return null;
  const [listed, properties] = await Promise.all([askJson(command, ['presets', 'styles', '--json'], exec), askJson(command, ['presets', 'properties', '--json'], exec)]);
  if (!Array.isArray(properties) || !STYLE_KINDS.every(kind => Array.isArray(listed?.[kind]))) return null;
  const known = item => !item.since || versionAtLeast(version, String(item.since).split('.').map(Number));
  const namesOf = kind => properties.filter(item => item.kind === kind && known(item)).map(item => item.name);
  const names = Object.fromEntries(STYLE_KINDS.map(kind => [kind, namesOf(kind)]));
  const from = (kind, only) => (listed[kind] ?? []).map(({ name, summary, display, own = false, hardToReadWith = [] }) => ({ name, summary, own, hardToReadWith, sleeve: toSleeve(display, only) }));
  return {
    styles: Object.fromEntries(STYLE_KINDS.map(kind => [kind, from(kind, names[kind])])),
    names,
    backgrounds: { names: namesOf('background'), styles: from('background', namesOf('background')) }
  };
}

const keyOf = name => KEYS[name] ?? name;

// The picks that the catalog has, a kind left out being the preset's own
export function knownPicks(catalog, picked = {}) {
  return Object.fromEntries(STYLE_KINDS.filter(kind => catalog?.styles[kind].some(style => style.name === picked?.[kind])).map(kind => [kind, picked[kind]]));
}

// What the picks lay over a preset's page: each setting of a picked kind, null where the style leaves it out, so none
// of the preset's own of that kind stays. Null with nothing picked.
export function styleChanges(catalog, picked = {}) {
  const kinds = Object.entries(knownPicks(catalog, picked));
  if (!kinds.length) return null;
  const sleeve = { style: {} };
  for (const [kind, name] of kinds) {
    const style = catalog.styles[kind].find(item => item.name === name);
    for (const setting of catalog.names[kind]) {
      if (setting.startsWith('--')) sleeve.style[setting] = style.sleeve.style[setting] ?? null;
      else if (KEYS[setting]) sleeve[keyOf(setting)] = style.sleeve[keyOf(setting)] ?? null;
    }
  }
  return { sleeve };
}

// Live changes ({ instance: changes }) without the settings of those kinds, which would hide a style picked
export function withoutKinds(live = {}, catalog, kinds) {
  const drop = new Set(kinds.flatMap(kind => catalog?.names[kind] ?? []).map(keyOf));
  const left = source => Object.fromEntries(Object.entries(source ?? {}).filter(([name]) => !drop.has(name)));
  return Object.fromEntries(Object.entries(live).flatMap(([instance, changes]) => {
    if (!changes?.sleeve) return [[instance, changes]];
    const { style, ...keys } = left(changes.sleeve);
    const styles = left(style);
    const sleeve = { ...keys, ...(Object.keys(styles).length ? { style: styles } : {}) };
    const { sleeve: _dropped, ...rest } = changes;
    const kept = { ...rest, ...(Object.keys(sleeve).length ? { sleeve } : {}) };
    return Object.keys(kept).length ? [[instance, kept]] : [];
  }));
}

// What is picked apart from the presets and in force, the background (backgrounds.js) too, as visualizerSettings takes it, from
// state.json's visualizer
export function stylesIn(visualizer) {
  const { styles, background } = visualizer ?? {};
  return styles?.changes || background ? { styles: { ...styles?.changes, ...(background ? { background } : {}) } } : {};
}

// The pickers as fields of the web page's sleeve instance (styleFields' shape), each choice with the picks to send; none without a catalog
export function pickerFields(catalog, picked = {}, sleeve = {}) {
  if (!catalog) return [];
  const background = backgroundStyle(catalog, sleeve);
  return STYLE_KINDS.map(kind => ({
    id: `style_${kind}`, group: 'styles', label: kind[0].toUpperCase() + kind.slice(1), current: picked?.[kind] ?? 'as preset',
    about: `${STYLE_KIND_HELP[kind][0].toUpperCase()}${STYLE_KIND_HELP[kind].slice(1)}, for every preset until changed`,
    choices: [{ name: 'as preset', styles: { [kind]: null } }, ...catalog.styles[kind].map(style => ({
      name: style.name, styles: { [kind]: style.name }, title: `${style.summary}${kind === 'colors' && hardToRead(catalog, style, background) ? ' (hard to read here)' : ''}` }))],
    disabled: null, needs: false
  }));
}

// The background style of sleeve's that a page's settings are, or null: one of its own making
export function backgroundStyle(catalog, sleeve = {}) {
  if (!catalog) return null;
  const { names, styles } = catalog.backgrounds;
  const flat = item => JSON.stringify(Object.entries({ background: item.background ?? 'auto', ...Object.fromEntries(Object.entries(item.style ?? {}).filter(([name, value]) => names.includes(name) && value !== null)) })
    .map(([name, value]) => [name, String(value)]).sort());
  return styles.find(style => flat(style.sleeve) === flat(sleeve))?.name ?? null;
}

// Whether a color style is hard to read there. On a background not known, one hard to read on most of them counts as well.
export function hardToRead(catalog, style, background) {
  const hard = style?.hardToReadWith ?? [];
  return background ? hard.includes(background) : hard.length > (catalog?.backgrounds.styles.length ?? 0) / 2;
}

// The picks as one name, which a rating goes by: "gold,bold,sweep", - for a kind left to the preset. Null with none
export const styleName = picked => (styleWords(picked) ? STYLE_KINDS.map(kind => picked[kind] ?? NO_STYLE).join(',') : null);

// The picks of such a name, or of a set's; null for neither
export function stylesNamed(name) {
  if (Object.hasOwn(STYLE_SETS, name)) return Object.fromEntries(STYLE_KINDS.map(kind => [kind, STYLE_SETS[name][kind] ?? null]));
  const parts = name.split(',');
  return parts.length === STYLE_KINDS.length && parts.every(Boolean) ? Object.fromEntries(STYLE_KINDS.map((kind, index) => [kind, parts[index] === NO_STYLE ? null : parts[index]])) : null;
}

const hasStyles = (catalog, picked) => Boolean(picked) && STYLE_KINDS.every(kind => !picked[kind] || catalog.styles[kind].some(style => style.name === picked[kind]));

// The names to step through: the sets, then the other combinations rated
export function styleNames(catalog, ratings = {}) {
  const sets = styleSets(catalog).map(({ picked }) => styleName(picked));
  return [...new Set([...sets, ...Object.keys(ratings).filter(name => hasStyles(catalog, stylesNamed(name))).sort()])];
}

// Half the times one of the combinations rated 1 to 3, by its rating, where there are some; else a random style of each kind, in no
// combination rated 0 (the ones picked stay when there is no other). Other than the ones picked, with colors readable on the background
export function randomStyles(catalog, picked = {}, { background = null, random = Math.random, ratings = {} } = {}) {
  const readable = name => !hardToRead(catalog, catalog.styles.colors.find(style => style.name === stylesNamed(name).colors), background);
  const liked = styleNames(catalog, ratings).filter(name => ratings[name] && name !== styleName(picked) && readable(name));
  if (liked.length && random() < LIKED_SHARE) return stylesNamed(pickRated(liked, null, ratings, random));
  for (let tries = 0; tries < SKIPPED_TRIES; tries++) {
    const styles = randomOfEach(catalog, picked, { background, random });
    if (ratings[styleName(styles)] !== 0) return styles;
  }
  return Object.fromEntries(STYLE_KINDS.map(kind => [kind, picked[kind] ?? null]));
}

function randomOfEach(catalog, picked, { background, random }) {
  return Object.fromEntries(STYLE_KINDS.map(kind => {
    const from = catalog.styles[kind].filter(style => kind !== 'colors' || !hardToRead(catalog, style, background));
    return [kind, pickOther(from.map(style => style.name), picked?.[kind], random) ?? picked?.[kind] ?? null];
  }));
}

// The sets whose styles this sleeve has: [{ name, description, picked }]
export function styleSets(catalog) {
  return Object.entries(STYLE_SETS).map(([name, { description, ...picked }]) => ({ name, description, picked }))
    .filter(({ picked }) => Object.keys(knownPicks(catalog, picked)).length === Object.keys(picked).length);
}

// The set the picks are, or null
export const setOf = picked => Object.entries(STYLE_SETS).find(([, set]) => STYLE_KINDS.every(kind => set[kind] === picked?.[kind]))?.[0] ?? null;

// The picks in words: "gold, mono", or null with none
export const styleWords = (picked = {}) => STYLE_KINDS.map(kind => picked?.[kind]).filter(Boolean).join(', ') || null;
