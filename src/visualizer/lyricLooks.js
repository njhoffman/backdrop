import { instanceRaw } from './settings.js';
import { versionAtLeast } from './SleeveVisualizer.js';
import { TEXT_KEYS, TEXT_STYLES, textOf, withoutText } from './lyricText.js';

export { TEXT_KEYS, TEXT_STYLES, textOf, withoutText } from './lyricText.js';

// The lyrics gallery: looks for the lyric text alone (its font, colors, glow, word effects and what is behind the
// words), to lay over any preset. The song panel, the veil, the wallpaper, where the lyrics are and which way they run
// stay the preset's. Built-in ones first, several of them the text of a built-in preset, then the user's own from
// visualizer.lyric_looks. A look is a `sleeve` mapping of TEXT_KEYS and TEXT_STYLES; what it leaves out is sleeve's default.

const styled = (styles, keys = {}) => ({ ...keys, style: Object.fromEntries(Object.entries(styles).map(([name, value]) => [`--lyrics-${name}`, value])) });

// { description, since (the first sleeve that draws it), sleeve }
export const LYRIC_LOOKS = {
  plain: { description: 'sleeve\'s own text, nothing added', since: [0, 56], sleeve: styled({}) },
  bold: { description: 'Large, heavy letters with a dark outline', since: [0, 100], sleeve: styled({ scale: '1.25', weight: '800', outline: '3px #000000a0' }) },
  halo: { description: 'A soft pill behind each line, readable over any wallpaper', since: [0, 79], sleeve: styled({ halo: '0.45', 'halo-size': '0.6em' }) },
  shade: { description: 'A dark shade with soft edges behind the lyrics', since: [0, 100], sleeve: styled({ 'background-edge': '20%', 'background-falloff': 'smooth' }, { lyrics_background: '#05070cb0' }) },
  frosted: {
    description: 'A pane of frosted glass behind the lyrics; best over a cover', since: [0, 100],
    sleeve: styled({
      'background-radius': '28px', 'background-blur': '16px', 'background-saturate': '1.6', 'background-brightness': '0.8', 'background-border': '1px solid #ffffff40',
      'background-shadow': '0 18px 40px #000000b0', 'background-gradient': 'linear-gradient(160deg, #ffffff30, #ffffff00 45%)', mask: 'on', 'mask-edge': '8%'
    }, { lyrics_background: '#ffffff14' })
  },
  oval: {
    description: 'A soft oval of the cover behind the lyrics', since: [0, 100],
    sleeve: styled({ 'art-dim': '0.35', 'background-shape': 'ellipse', 'background-edge': '40%', 'background-falloff': 'smooth' }, { lyrics_background: 'cover@0.8' })
  },
  karaoke: {
    description: 'White lines, the words sung filling with gold', since: [0, 76],
    sleeve: styled({ color: '#ffffff', 'sung-color': '#ffd166', 'sung-glow': '8px', weight: '700' }, { lyrics_words: 'fill' })
  },
  underline: { description: 'A bar sweeping under the line being sung', since: [0, 67], sleeve: styled({}, { lyrics_words: 'underline' }) },
  neon: {
    description: 'Words catching like neon tubes, pink and cyan', since: [0, 101],
    sleeve: styled({ 'sung-color': '#ff4fd8', 'sung-glow': '14px', 'word-color': '#5ff4ff', 'word-glow': '16px' }, { lyrics_word_effects: 'trail flicker' })
  },
  typed: {
    description: 'Typewriter letters appearing one by one as they are sung', since: [0, 101],
    sleeve: styled({ font: 'ui-monospace, monospace' }, { lyrics_word_ease: 'steps', lyrics_word_effects: 'type' })
  },
  crawl: {
    description: 'Gold capitals leaning back into the distance, like a film\'s opening crawl', since: [0, 100],
    sleeve: styled({ tilt: '28deg', case: 'uppercase', color: '#ffd166', 'letter-spacing': '0.04em', scale: '1.5' })
  },
  focus: { description: 'Lines softer the further they are from the one being sung', since: [0, 101], sleeve: styled({}, { lyrics_word_effects: 'focus' }) },
  depth: {
    description: 'Every line but the one being sung small and out of focus', since: [0, 100],
    sleeve: styled({ scale: '1.2', 'rest-scale': '0.82', 'rest-blur': '3px', 'past-opacity': '0.5', 'coming-opacity': '0.8' })
  },
  bounce: { description: 'Each word hopping and swelling as it is sung', since: [0, 101], sleeve: styled({ 'word-scale': '1.15' }, { lyrics_words: 'pop', lyrics_word_effects: 'swell bounce' }) },
  spotlight: { description: 'A light following the word being sung', since: [0, 77], sleeve: styled({ 'word-glow': '16px', 'coming-opacity': '0.5' }, { lyrics_word_effects: 'spotlight' }) },
  sunset: { description: 'Letters in a warm gradient from peach to pink', since: [0, 76], sleeve: styled({ color: '#ff9a8b #ff6a88 #ff99ac', 'current-glow': '12px' }) },
  ocean: { description: 'Letters in a cool gradient from aqua to blue', since: [0, 76], sleeve: styled({ color: '#89f7fe #66a6ff', 'current-glow': '12px' }) },
  storybook: { description: 'Italic serif letters with room between the lines', since: [0, 100], sleeve: styled({ font: 'Georgia, serif', 'font-style': 'italic', 'line-gap': '0.5em', weight: '500' }) },
  whisper: { description: 'Thin, small, lower-case letters, mostly see-through', since: [0, 100], sleeve: styled({ case: 'lowercase', scale: '0.8', weight: '300', 'letter-spacing': '0.08em', opacity: '0.7' }) }
};

const same = (a, b) => {
  const flat = text => JSON.stringify(Object.entries({ ...text, ...text.style, style: null }).map(([key, value]) => [key, String(value)]).sort());
  return flat(a) === flat(b);
};

// The gallery for a section: [{ name, description, own, sleeve }], the built-in looks the installed sleeve draws, then
// the user's, which take a built-in one's place by name. version null (not read): every one.
export function lyricLooks(section = {}, version = null) {
  const own = section?.lyric_looks ?? {};
  return [
    ...Object.entries(LYRIC_LOOKS).filter(([name, look]) => !own[name] && (!version || versionAtLeast(version, look.since))).map(([name, look]) => ({ name, description: look.description, own: false, sleeve: look.sleeve })),
    ...Object.entries(own).map(([name, { description = null, ...sleeve }]) => ({ name, description: description ?? 'Saved from the menu', own: true, sleeve }))
  ];
}

// The changes that lay a look over an instance: every text setting, null for the ones it leaves out, so nothing of the
// preset's or the last look's text stays, whatever preset comes after
export function lyricLookChanges(look) {
  const text = textOf(look.sleeve);
  const all = (names, source) => Object.fromEntries(names.map(name => [name, source[name] ?? null]));
  return { sleeve: { ...all(TEXT_KEYS, text), style: all(TEXT_STYLES, text.style) } };
}

// The look an instance's text has: the gallery's name, null for the preset's own text, or 'custom'
export function lyricLookOf(section, options, instance, looks = lyricLooks(section)) {
  const text = textOf(instanceRaw(section, options, instance).sleeve);
  const live = options?.live?.[instance] ?? {};
  // No change to the text at all is the preset's own, even where a gallery look has the same
  if (same(textOf(live.sleeve), textOf({})) && JSON.stringify(withoutText(live)) === JSON.stringify(live)) return null;
  return looks.find(look => same(textOf(look.sleeve), text))?.name ?? 'custom';
}

// The look as a field of the web page's sleeve instance (styleFields' shape): every look as a choice, and the preset's
// own text again by what is null in the changes made over it
export function lyricLookFields(section, options, instance, version = null) {
  const looks = lyricLooks(section, version);
  const current = lyricLookOf(section, options, instance, looks);
  return [{
    id: 'lyric_look', group: 'lyrics', label: 'Gallery look', current: current ?? 'as preset',
    about: 'A whole look for the lyric text: font, colors, glow, effects and what is behind the words',
    choices: [...(current && current !== 'custom' ? [] : [{ name: current ?? 'as preset' }]), ...looks.map(look => ({ name: look.name, changes: lyricLookChanges(look) }))],
    disabled: null, needs: false
  }];
}
