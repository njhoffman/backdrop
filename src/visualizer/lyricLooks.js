import { instanceRaw } from './settings.js';
import { TEXT_KEYS, TEXT_STYLES, textOf, withoutText } from './lyricText.js';

export { TEXT_KEYS, TEXT_STYLES, textOf, withoutText } from './lyricText.js';

// The user's own looks of the lyric text, visualizer.lyric_looks: its font, colors, glow, word effects and what is behind
// the words, saved from the menu to lay over any preset. The song panel, the veil, the wallpaper, where the lyrics are and which
// way they run stay the preset's. A look is a `sleeve` mapping of TEXT_KEYS and TEXT_STYLES; what it leaves out is sleeve's
// default. The looks to pick without saving any are sleeve's styles (styles.js).

const same = (a, b) => {
  const flat = text => JSON.stringify(Object.entries({ ...text, ...text.style, style: null }).map(([key, value]) => [key, String(value)]).sort());
  return flat(a) === flat(b);
};

// The looks of a section: [{ name, description, sleeve }]
export function lyricLooks(section = {}) {
  return Object.entries(section?.lyric_looks ?? {}).map(([name, { description = null, ...sleeve }]) => ({ name, description: description ?? 'Saved from the menu', sleeve }));
}

// The changes that lay a look over an instance: every text setting, null for the ones it leaves out, so nothing of the
// preset's or the last look's text stays, whatever preset comes after
export function lyricLookChanges(look) {
  const text = textOf(look.sleeve);
  const all = (names, source) => Object.fromEntries(names.map(name => [name, source[name] ?? null]));
  return { sleeve: { ...all(TEXT_KEYS, text), style: all(TEXT_STYLES, text.style) } };
}

// The look an instance's text has: its name, null for the preset's own text, or 'custom'
export function lyricLookOf(section, options, instance, looks = lyricLooks(section)) {
  const text = textOf(instanceRaw(section, options, instance).sleeve);
  const live = options?.live?.[instance] ?? {};
  // No change to the text at all is the preset's own, even where a saved look has the same
  if (same(textOf(live.sleeve), textOf({})) && JSON.stringify(withoutText(live)) === JSON.stringify(live)) return null;
  return looks.find(look => same(textOf(look.sleeve), text))?.name ?? 'custom';
}

// The look as a field of the web page's sleeve instance (styleFields' shape): every look as a choice, and the preset's
// own text again by what is null in the changes made over it
export function lyricLookFields(section, options, instance) {
  const looks = lyricLooks(section);
  if (!looks.length) return [];
  const current = lyricLookOf(section, options, instance, looks);
  return [{
    id: 'lyric_look', group: 'lyrics', label: 'Saved look', current: current ?? 'as preset',
    about: 'A whole look for the lyric text: font, colors, glow, effects and what is behind the words',
    choices: [...(current && current !== 'custom' ? [] : [{ name: current ?? 'as preset' }]), ...looks.map(look => ({ name: look.name, changes: lyricLookChanges(look) }))],
    disabled: null, needs: false
  }];
}
