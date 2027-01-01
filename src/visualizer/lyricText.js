// Which of sleeve's settings are the lyric text's, for the saved lyrics looks (lyricLooks.js) and the check of
// visualizer.lyric_looks (settings.js); it imports nothing, since both need it

// sleeve's own settings that are the text's
export const TEXT_KEYS = ['lyrics_words', 'lyrics_word_ease', 'lyrics_word_effects', 'lyrics_background'];
// The style variables that are, without --lyrics-. Margin, anchor, row gap and side fade go with the area and direction.
export const TEXT_STYLES = [
  'font', 'font-style', 'case', 'letter-spacing', 'line-gap', 'outline', 'scale', 'weight', 'current-weight', 'tilt', 'rest-scale', 'rest-blur', 'current-background',
  'color', 'color-coming', 'current-color', 'sung-color', 'word-color', 'current-glow', 'sung-glow', 'word-glow', 'word-scale', 'word-lift',
  'swell-size', 'pulse-glow', 'halo', 'halo-size', 'count-in', 'backing-size', 'fade-top', 'fade-bottom', 'clear-top', 'clear-bottom', 'scrim-blur', 'scrim-edge',
  'background-shape', 'background-edge', 'background-falloff', 'background-radius', 'background-blur', 'background-brightness', 'background-saturate',
  'background-gradient', 'background-mask', 'background-shadow', 'background-border', 'background-blend', 'background-opacity', 'art-dim', 'mask', 'mask-edge',
  'opacity', 'current-opacity', 'coming-opacity', 'past-opacity', 'glow-opacity', 'sung-opacity', 'word-opacity', 'ahead-opacity', 'effects-opacity',
  'translation-opacity', 'count-in-opacity', 'message-opacity', 'shadow-opacity', 'backing-opacity'
].map(name => `--lyrics-${name}`);

// The text of a sleeve mapping alone: its TEXT_KEYS and TEXT_STYLES that are set
export function textOf(sleeve = {}) {
  const set = (source, names) => Object.fromEntries(names.filter(name => (source?.[name] ?? null) !== null).map(name => [name, source[name]]));
  const effects = sleeve?.lyrics_word_effects;
  return { ...set(sleeve, TEXT_KEYS), ...(Array.isArray(effects) ? { lyrics_word_effects: effects.join(' ') } : {}), style: set(sleeve?.style, TEXT_STYLES) };
}

// Live changes without the text's, so that the preset's own text shows again
export function withoutText(changes = {}) {
  if (!changes.sleeve) return changes;
  const { style, ...keys } = changes.sleeve;
  const without = (source, names) => Object.fromEntries(Object.entries(source ?? {}).filter(([name]) => !names.includes(name)));
  const sleeve = { ...without(keys, TEXT_KEYS), ...(Object.keys(without(style, TEXT_STYLES)).length ? { style: without(style, TEXT_STYLES) } : {}) };
  const { sleeve: dropped, ...rest } = changes;
  return Object.keys(sleeve).length ? { ...rest, sleeve } : rest;
}

// What is wrong with visualizer.lyric_looks, or null: names as presets have them, each a mapping of the text's settings
// (and a description); their values are checked as an instance's are (settings.js)
export function lyricLooksProblem(looks) {
  if (looks === undefined || looks === null) return null;
  if (typeof looks !== 'object' || Array.isArray(looks)) return 'must be a mapping of names to lyric looks';
  for (const [name, look] of Object.entries(looks)) {
    if (!/^[A-Za-z0-9_-]+$/.test(name)) return `.${name}: a name is letters, digits, - and _`;
    if (look === null || typeof look !== 'object' || Array.isArray(look)) return `.${name} must be a mapping of sleeve's lyric text settings`;
    const unknown = Object.keys(look).find(key => !['description', 'style', ...TEXT_KEYS].includes(key))
      ?? Object.keys(look.style ?? {}).find(key => !TEXT_STYLES.includes(key));
    if (unknown) return `.${name}: ${unknown} is no setting of the lyric text`;
  }
  return null;
}
