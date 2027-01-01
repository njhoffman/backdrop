// The sleeve settings the rofi menu's lyrics, words, backing, opacity and song panel menus set, as data for the web
// Visualizer page (docs/specs/web.md): per field its group, label, the name in force, and each choice with the exact
// live changes it sends, so the page draws a select per field and posts a choice's changes as they are. A field the
// installed sleeve does not take yet carries `needs` (the version) and is shown disabled. The rofi menus build their
// entries from these fields too (MenuCommand.fieldEntry), so a new option goes here once.
import { strengthOf, withStrength } from './palette.js';
import { coverShown, SLEEVE_DIRECTIONS, SLEEVE_WORD_EASES, SLEEVE_WORDS, wordEffectsOf } from './settings.js';
import { versionAtLeast } from './SleeveVisualizer.js';
import {
  ARTIST_BACKGROUNDS, ARTIST_SINCE, NOW_ARTS, LYRIC_GRADIENTS_SINCE, LYRICS_BACKGROUNDS, LYRICS_BLURS, LYRICS_COLORS, LYRICS_COMING_COLORS, LYRICS_CORNERS, LYRICS_EDGES,
  LYRICS_GLOWS, LYRICS_HALO_SIZES, LYRICS_HALOS, LYRICS_SHAPES, LYRICS_SIZES, LYRICS_SUNG_COLORS, LYRICS_SUNG_GLOWS,
  LYRICS_WORD_GLOWS, LYRICS_WORD_LIFTS, LYRICS_WORD_SCALES, NOW_BACKGROUNDS, NOW_COLORS, NOW_CORNERS, NOW_COVER_SCALES,
  NOW_DIM_COLORS, NOW_EDGES, NOW_GLOWS, NOW_MARGINS, NOW_HALO_SINCE, NOW_PADDINGS, NOW_SIZES, NOW_STYLE_SINCE, NOW_TEXT_SCALES, NOW_WEIGHTS,
  PART_OPACITIES, PART_OPACITIES_SINCE, SOFT_BACKINGS_SINCE, SONG_FADE_SINCE, SONG_FADES, WORD_LOOKS_SINCE, choiceName,
  partOpacity, songFadeChanges, withGradients, TEXT_STYLE_SINCE, COUNT_IN_SINCE, BACKING_VOCALS_SINCE, LYRICS_WEIGHTS, LYRICS_FADES_SIDE, LYRICS_FADES_TOP, LYRICS_ROW_GAPS, HORIZONTAL_SINCE,
  LYRICS_FADES_BOTTOM, LYRICS_CLEARS, LYRICS_SCRIM_BLURS, LYRICS_SCRIM_EDGES, LYRICS_COUNT_INS, BACKING_VOCAL_SIZES, BACKING_VOCAL_OPACITIES,
  LYRICS_SWELL_SIZES, LYRICS_PULSE_GLOWS, BLENDS_SINCE, BLUR_BRIGHTNESSES, BLUR_SATURATIONS, BORDERS, CONTAINERS_SINCE, FALLOFFS, FONT_STYLES, GRADIENTS,
  INNER_SHADOWS, LETTER_SPACINGS, LYRICS_ANCHORS, LYRICS_BLENDS, LYRICS_CASES, LYRICS_LINE_GAPS, LYRICS_MARGINS, LYRICS_MASKS, MASK_EDGE_AUTO_SINCE, BARE_GRADIENT_SINCE, lyricsMaskEdges, maskEdgeName, partFallback, LYRICS_OUTLINES,
  LYRICS_PLATES, LYRICS_REST_BLURS, LYRICS_REST_SCALES, LYRICS_TILTS, MASKS, NOW_COVER_CORNERS, NOW_COVER_SHADOWS, NOW_COVER_SPINS, SHADOWS, VIGNETTES
} from './slots.js';
import { fontChoices } from './fonts.js';
import { FIELD_HELP } from './fieldHelp.js';

export const STYLE_GROUPS = ['styles', 'lyrics', 'text', 'lettering', 'words', 'backing', 'opacity', 'song panel'];
const OPACITY_STEPS = ['0', '0.1', '0.2', '0.3', '0.4', '0.5', '0.6', '0.7', '0.8', '0.9', '1'];
// With sleeve's own value among them, so that it can be picked again
const opacitySteps = fallback => [...new Set([...OPACITY_STEPS, String(fallback)])].sort((one, other) => one - other);
// A part's opacity, whose words come with the part (PART_OPACITIES)
function aboutOpacity(id) {
  const part = PART_OPACITIES.find(item => `opacity_${item.variable.slice(2).replace(/-/g, '_')}` === id);
  return part ? `How strongly this shows, from 0 to 1: ${part.about}` : null;
}
const BACKGROUND_STRENGTHS = ['0.2', '0.4', '0.6', '0.8', '1'];
const style = (name, value) => ({ sleeve: { style: { [name]: value } } });
// Number-like names as pairs: an object would put integer keys such as '1' first
const asChoices = values => values.map(value => [value, value]);

// One field: choices { name: value } (or [name, value] pairs) and how a value becomes changes; the current name, with `own` (no changes, so the
// page cannot send it) for a value the choices do not name
function field(group, id, label, choices, current, toChanges, { since = null, disabled = null } = {}) {
  const list = (Array.isArray(choices) ? choices : Object.entries(choices)).map(([name, value]) => ({ name, value, changes: toChanges(value) }));
  if (!list.some(choice => choice.name === current)) list.unshift({ name: current, value: null, changes: null });
  return { group, id, label, current, choices: list, since, disabled };
}

// A style variable's field: its value named among the choices (fallback when unset)
function styleField(group, id, label, name, choices, look, fallback, options) {
  const current = choiceName(choices, look.sleeve.style?.[name], fallback);
  return field(group, id, label, choices, current, value => style(name, value), options);
}

// A style variable's field whose choices are its values: numbers, or words the stylesheet takes
function valueField(group, id, label, name, values, look, fallback, options) {
  return field(group, id, label, asChoices(values), String(look.sleeve.style?.[name] ?? fallback), value => style(name, value), options);
}

// What the lyrics background (part lyrics) and the song panel's backing (now) both take from sleeve 0.100.0. off: why
// none of it would show; blurOff: why nothing shows through
function containerFields(group, prefix, part, look, { off, blurOff }) {
  const at = name => `--${part}-background-${name}`;
  const label = name => (prefix ? `Backing ${name}` : `${name[0].toUpperCase()}${name.slice(1)}`);
  const options = { since: CONTAINERS_SINCE, disabled: off };
  const through = { since: CONTAINERS_SINCE, disabled: off ?? blurOff };
  return [
    styleField(group, `${prefix}falloff`, label('falloff'), at('falloff'), FALLOFFS, look, 'linear', options),
    styleField(group, `${prefix}mask`, label('mask'), at('mask'), MASKS, look, 'auto', options),
    styleField(group, `${prefix}gradient`, label('gradient'), at('gradient'), GRADIENTS, look, 'none', options),
    styleField(group, `${prefix}shadow`, label('shadow'), at('shadow'), SHADOWS, look, 'none', options),
    styleField(group, `${prefix}inner_shadow`, label('inner shadow'), at('inner-shadow'), INNER_SHADOWS, look, 'none', options),
    styleField(group, `${prefix}border`, label('border'), at('border'), BORDERS, look, 'none', options),
    valueField(group, `${prefix}saturate`, label('blur saturation'), at('saturate'), BLUR_SATURATIONS, look, '1', through),
    valueField(group, `${prefix}brightness`, label('blur brightness'), at('brightness'), BLUR_BRIGHTNESSES, look, '1', through)
  ];
}

// The fields for a sleeve instance's look, gated on the installed sleeve's version (null when unknown: every gated
// field then needs its version). defaults: sleeve's own value of each style variable (`sleeve styles --json`), or null
// fonts: the families installed (installedFonts), which the font fields offer besides the generic ones
export function styleFields(look, sleeveVersion, defaults = null, fonts = null) {
  const css = look.sleeve.style ?? {};
  const gradients = versionAtLeast(sleeveVersion, LYRIC_GRADIENTS_SINCE);
  const textColors = withGradients(LYRICS_COLORS, gradients);
  const comingColors = withGradients(LYRICS_COMING_COLORS, gradients);
  const sungColors = withGradients(LYRICS_SUNG_COLORS, gradients);
  // The artist's pictures from sleeve 0.110.0
  const artist = versionAtLeast(sleeveVersion, ARTIST_SINCE);
  const lyricsBackgrounds = artist ? { ...LYRICS_BACKGROUNDS, ...ARTIST_BACKGROUNDS } : LYRICS_BACKGROUNDS;
  const background = choiceName(lyricsBackgrounds, look.sleeve.lyrics_background, 'none');
  const strength = String(strengthOf(look.sleeve.lyrics_background) ?? 1);
  // The background's strength is its color's; the rest of it also holds a gradient alone, from sleeve 0.102.0
  const noColor = background === 'none' ? 'pick a background first' : null;
  const bareGradient = versionAtLeast(sleeveVersion, BARE_GRADIENT_SINCE) && choiceName(GRADIENTS, css['--lyrics-background-gradient'], 'none') !== 'none';
  const noBackground = bareGradient ? null : noColor;
  const maskEdgeAuto = versionAtLeast(sleeveVersion, MASK_EDGE_AUTO_SINCE);
  const panelShown = look.sleeve.now === 'lyrics' ? 'the layout lyrics shows no panel' : null;
  const nowBacking = choiceName(NOW_BACKGROUNDS, css['--now-background'], 'none');
  // A gradient shows with no backing color under it (sleeve 0.100.0)
  const noBacking = nowBacking === 'none' && choiceName(GRADIENTS, css['--now-background-gradient'], 'none') === 'none' ? 'pick a backing color first' : null;
  const blurred = name => Number.parseFloat(css[name] ?? '0') > 0;
  const halo = choiceName(LYRICS_HALOS, css['--lyrics-halo'], 'off');
  const weight = String(css['--lyrics-weight'] ?? '700');
  const effects = wordEffectsOf(look.sleeve.lyrics_word_effects);
  const effectOff = name => (effects.includes(name) ? null : `turn the ${name} word effect on first`);
  // A lyrics background stands in for the scrim
  const scrimOff = noBackground ? null : 'a lyrics background stands in for the scrim';
  // A column's fades are at its top and bottom, a row's at its sides
  const direction = look.sleeve.lyrics_direction ?? 'vertical';
  const columnOnly = direction === 'horizontal' ? 'a row of lyrics fades at its sides' : null;
  const rowOnly = direction === 'horizontal' ? null : 'turn the lyrics horizontal first';
  const fields = [
    field('lyrics', 'lyrics_background', 'Background', lyricsBackgrounds, background, value => ({ sleeve: { lyrics_background: value } })),
    field('lyrics', 'background_opacity', 'Background opacity', asChoices(BACKGROUND_STRENGTHS), strength,
      value => ({ sleeve: { lyrics_background: withStrength(look.sleeve.lyrics_background, Number(value)) } }), { disabled: noColor }),
    styleField('lyrics', 'edge', 'Edge', '--lyrics-background-edge', LYRICS_EDGES, look, 'hard', { disabled: noBackground }),
    styleField('lyrics', 'corners', 'Corners', '--lyrics-background-radius', LYRICS_CORNERS, look, 'square', { disabled: noBackground }),
    field('lyrics', 'direction', 'Direction', asChoices(SLEEVE_DIRECTIONS), direction, value => ({ sleeve: { lyrics_direction: value } }), { since: HORIZONTAL_SINCE }),
    field('lyrics', 'text_size', 'Text size', asChoices(LYRICS_SIZES), String(css['--lyrics-scale'] ?? '1'), value => style('--lyrics-scale', value)),
    styleField('lyrics', 'text_color', 'Text color', '--lyrics-color', textColors, look, 'auto'),
    styleField('lyrics', 'coming_color', 'Coming color', '--lyrics-color-coming', comingColors, look, 'auto'),
    styleField('lyrics', 'glow', 'Glow', '--lyrics-current-glow', LYRICS_GLOWS, look, 'none'),
    styleField('lyrics', 'line_color', 'Line color', '--lyrics-current-color', textColors, look, 'auto', { since: WORD_LOOKS_SINCE }),
    field('lyrics', 'song_fade', 'Song fade', SONG_FADES, choiceName(SONG_FADES, css['--song-fade'], 'normal'), songFadeChanges, { since: SONG_FADE_SINCE }),

    field('text', 'weight', 'Weight', asChoices(LYRICS_WEIGHTS), weight, value => style('--lyrics-weight', value), { since: TEXT_STYLE_SINCE }),
    field('text', 'current_weight', 'Current line weight', asChoices(LYRICS_WEIGHTS), String(css['--lyrics-current-weight'] ?? weight),
      value => style('--lyrics-current-weight', value), { since: TEXT_STYLE_SINCE }),
    styleField('text', 'fade_top', 'Fade at the top', '--lyrics-fade-top', LYRICS_FADES_TOP, look, 'normal', { since: TEXT_STYLE_SINCE, disabled: columnOnly }),
    styleField('text', 'fade_bottom', 'Fade at the bottom', '--lyrics-fade-bottom', LYRICS_FADES_BOTTOM, look, 'normal', { since: TEXT_STYLE_SINCE, disabled: columnOnly }),
    styleField('text', 'clear_top', 'Clear above', '--lyrics-clear-top', LYRICS_CLEARS, look, 'normal', { since: TEXT_STYLE_SINCE }),
    styleField('text', 'clear_bottom', 'Clear below', '--lyrics-clear-bottom', LYRICS_CLEARS, look, 'none', { since: TEXT_STYLE_SINCE }),
    styleField('text', 'row_gap', 'Row gap', '--lyrics-row-gap', LYRICS_ROW_GAPS, look, 'normal', { since: HORIZONTAL_SINCE, disabled: rowOnly }),
    styleField('text', 'fade_side', 'Fade at the sides', '--lyrics-fade-side', LYRICS_FADES_SIDE, look, 'normal', { since: HORIZONTAL_SINCE, disabled: rowOnly }),
    styleField('text', 'scrim_blur', 'Scrim blur', '--lyrics-scrim-blur', LYRICS_SCRIM_BLURS, look, 'none', { disabled: scrimOff }),
    styleField('text', 'scrim_edge', 'Scrim edge', '--lyrics-scrim-edge', LYRICS_SCRIM_EDGES, look, 'normal', { disabled: scrimOff }),
    styleField('text', 'count_in', 'Count-in', '--lyrics-count-in', LYRICS_COUNT_INS, look, 'normal', { since: COUNT_IN_SINCE }),
    styleField('text', 'backing_size', 'Backing vocals size', '--lyrics-backing-size', BACKING_VOCAL_SIZES, look, 'normal', { since: BACKING_VOCALS_SINCE }),
    field('text', 'backing_opacity', 'Backing vocals opacity', asChoices(BACKING_VOCAL_OPACITIES), String(css['--lyrics-backing-opacity'] ?? '0.7'),
      value => style('--lyrics-backing-opacity', value), { since: BACKING_VOCALS_SINCE }),
    styleField('text', 'swell_size', 'Swell size', '--lyrics-swell-size', LYRICS_SWELL_SIZES, look, 'normal', { since: WORD_LOOKS_SINCE, disabled: effectOff('swell') }),
    styleField('text', 'pulse_glow', 'Pulse glow', '--lyrics-pulse-glow', LYRICS_PULSE_GLOWS, look, 'normal', { since: WORD_LOOKS_SINCE, disabled: effectOff('pulse') }),

    styleField('lettering', 'font', 'Font', '--lyrics-font', fontChoices(fonts, look.sleeve.style?.['--lyrics-font']), look, 'default', { since: CONTAINERS_SINCE }),
    styleField('lettering', 'font_style', 'Font style', '--lyrics-font-style', FONT_STYLES, look, 'normal', { since: CONTAINERS_SINCE }),
    styleField('lettering', 'case', 'Case', '--lyrics-case', LYRICS_CASES, look, 'as written', { since: CONTAINERS_SINCE }),
    styleField('lettering', 'letter_spacing', 'Letter spacing', '--lyrics-letter-spacing', LETTER_SPACINGS, look, 'normal', { since: CONTAINERS_SINCE }),
    styleField('lettering', 'line_gap', 'Line gap', '--lyrics-line-gap', LYRICS_LINE_GAPS, look, 'normal', { since: CONTAINERS_SINCE }),
    styleField('lettering', 'outline', 'Outline', '--lyrics-outline', LYRICS_OUTLINES, look, 'none', { since: CONTAINERS_SINCE }),
    valueField('lettering', 'rest_scale', 'Other lines\' size', '--lyrics-rest-scale', LYRICS_REST_SCALES, look, '0.94', { since: CONTAINERS_SINCE }),
    styleField('lettering', 'rest_blur', 'Other lines\' blur', '--lyrics-rest-blur', LYRICS_REST_BLURS, look, 'none', { since: CONTAINERS_SINCE }),
    styleField('lettering', 'plate', 'Plate', '--lyrics-current-background', LYRICS_PLATES, look, 'none', { since: CONTAINERS_SINCE }),
    styleField('lettering', 'tilt', 'Tilt', '--lyrics-tilt', LYRICS_TILTS, look, 'none', { since: CONTAINERS_SINCE }),
    styleField('lettering', 'margin', 'Margin', '--lyrics-margin', LYRICS_MARGINS, look, 'normal', { since: CONTAINERS_SINCE }),
    styleField('lettering', 'anchor', 'Height', '--lyrics-anchor', LYRICS_ANCHORS, look, 'auto', { since: CONTAINERS_SINCE }),

    field('words', 'words', 'Style', asChoices(SLEEVE_WORDS), look.sleeve.lyrics_words ?? 'fill', value => ({ sleeve: { lyrics_words: value } }), { since: [0, 67] }),
    field('words', 'word_ease', 'Ease', asChoices(SLEEVE_WORD_EASES), look.sleeve.lyrics_word_ease ?? 'linear', value => ({ sleeve: { lyrics_word_ease: value } }),
      { since: [0, 69], disabled: (look.sleeve.lyrics_words ?? 'fill') === 'none' ? 'whole lines show: no word moves' : null }),
    styleField('words', 'sung_color', 'Sung color', '--lyrics-sung-color', sungColors, look, 'auto', { since: [0, 68] }),
    styleField('words', 'sung_glow', 'Sung glow', '--lyrics-sung-glow', LYRICS_SUNG_GLOWS, look, 'none', { since: [0, 68] }),
    styleField('words', 'word_color', 'Word color', '--lyrics-word-color', sungColors, look, 'auto', { since: WORD_LOOKS_SINCE }),
    styleField('words', 'word_glow', 'Word glow', '--lyrics-word-glow', LYRICS_WORD_GLOWS, look, 'none', { since: WORD_LOOKS_SINCE }),
    field('words', 'word_size', 'Word size', asChoices(LYRICS_WORD_SCALES), String(css['--lyrics-word-scale'] ?? '1'), value => style('--lyrics-word-scale', value), { since: WORD_LOOKS_SINCE }),
    styleField('words', 'word_lift', 'Word lift', '--lyrics-word-lift', LYRICS_WORD_LIFTS, look, 'none', { since: WORD_LOOKS_SINCE }),

    styleField('backing', 'shape', 'Shape', '--lyrics-background-shape', LYRICS_SHAPES, look, 'rectangle', { since: SOFT_BACKINGS_SINCE }),
    styleField('backing', 'blur', 'Blur', '--lyrics-background-blur', LYRICS_BLURS, look, 'none',
      { since: SOFT_BACKINGS_SINCE, disabled: noBackground && `${noBackground} (a nearly clear veil does)` }),
    styleField('backing', 'halo', 'Halo', '--lyrics-halo', LYRICS_HALOS, look, 'off', { since: SOFT_BACKINGS_SINCE }),
    styleField('backing', 'halo_size', 'Halo size', '--lyrics-halo-size', LYRICS_HALO_SIZES, look, 'normal',
      { since: SOFT_BACKINGS_SINCE, disabled: halo === 'off' ? 'turn the halo on first' : null }),

    ...containerFields('backing', '', 'lyrics', look, { off: noBackground, blurOff: blurred('--lyrics-background-blur') ? null : 'turn the blur on first' })
      // The gradient is a background by itself from sleeve 0.102.0
      .map(item => (item.id === 'gradient' && versionAtLeast(sleeveVersion, BARE_GRADIENT_SINCE) ? { ...item, disabled: null } : item)),
    valueField('backing', 'blend', 'Blend', '--lyrics-background-blend', LYRICS_BLENDS, look, 'normal', { since: BLENDS_SINCE, disabled: noBackground }),
    styleField('backing', 'lyrics_mask', 'Lyrics mask', '--lyrics-mask', LYRICS_MASKS, look, 'auto', { since: CONTAINERS_SINCE }),
    field('backing', 'lyrics_mask_edge', 'Lyrics mask edge', lyricsMaskEdges(maskEdgeAuto), maskEdgeName(css['--lyrics-mask-edge']),
      value => style('--lyrics-mask-edge', value), { since: CONTAINERS_SINCE, disabled: css['--lyrics-mask'] === 'off' ? 'turn the lyrics mask on first' : null }),
    valueField('backing', 'vignette', 'Cover vignette', '--art-vignette', VIGNETTES, look, '0',
      { since: CONTAINERS_SINCE, disabled: coverShown(look) ? null : 'the page\'s background shows no cover' }),

    ...PART_OPACITIES.map(part => field(part.now ? 'song panel' : 'opacity', `opacity_${part.variable.slice(2).replace(/-/g, '_')}`,
      `${part.name[0].toUpperCase()}${part.name.slice(1)} opacity`, asChoices(opacitySteps(partFallback(part, defaults))), String(partOpacity(css[part.variable], partFallback(part, defaults))),
      value => style(part.variable, value), { since: part.since ?? PART_OPACITIES_SINCE, disabled: part.now ? panelShown : null })),

    field('song panel', 'now_size', 'Size', asChoices(NOW_SIZES), String(css['--now-scale'] ?? '1'), value => style('--now-scale', value), { disabled: panelShown }),
    styleField('song panel', 'now_margin', 'Margin', '--now-margin', NOW_MARGINS, look, 'normal', { disabled: panelShown }),
    field('song panel', 'now_text_size', 'Text size', asChoices(NOW_TEXT_SCALES), String(css['--now-text-scale'] ?? '1'), value => style('--now-text-scale', value), { since: NOW_STYLE_SINCE, disabled: panelShown }),
    field('song panel', 'now_cover_size', 'Cover size', asChoices(NOW_COVER_SCALES), String(css['--now-cover-scale'] ?? '1'), value => style('--now-cover-scale', value), { since: NOW_STYLE_SINCE, disabled: panelShown }),
    styleField('song panel', 'now_color', 'Color', '--now-color', NOW_COLORS, look, 'auto', { since: NOW_STYLE_SINCE, disabled: panelShown }),
    styleField('song panel', 'now_dim_color', 'Dim color', '--now-color-dim', NOW_DIM_COLORS, look, 'auto', { since: NOW_STYLE_SINCE, disabled: panelShown }),
    styleField('song panel', 'now_glow', 'Glow', '--now-glow', NOW_GLOWS, look, 'none', { since: NOW_STYLE_SINCE, disabled: panelShown }),
    field('song panel', 'now_weight', 'Weight', asChoices(NOW_WEIGHTS), String(css['--now-weight'] ?? '400'), value => style('--now-weight', value), { since: NOW_STYLE_SINCE, disabled: panelShown }),
    field('song panel', 'now_title_weight', 'Title weight', asChoices(NOW_WEIGHTS), String(css['--now-title-weight'] ?? '600'), value => style('--now-title-weight', value), { since: NOW_STYLE_SINCE, disabled: panelShown }),
    styleField('song panel', 'now_halo', 'Halo', '--now-halo', LYRICS_HALOS, look, 'off', { since: NOW_HALO_SINCE, disabled: panelShown }),
    styleField('song panel', 'now_halo_size', 'Halo size', '--now-halo-size', LYRICS_HALO_SIZES, look, 'normal',
      { since: NOW_HALO_SINCE, disabled: panelShown ?? (choiceName(LYRICS_HALOS, css['--now-halo'], 'off') === 'off' ? 'turn the halo on first' : null) }),
    styleField('song panel', 'now_art', 'Picture', '--now-art', NOW_ARTS, look, 'cover', { since: ARTIST_SINCE, disabled: panelShown }),
    field('song panel', 'now_backing', 'Backing', NOW_BACKGROUNDS, nowBacking, value => style('--now-background', value), { since: NOW_STYLE_SINCE, disabled: panelShown }),
    ...[
      ['now_backing_padding', 'Backing padding', '--now-background-padding', NOW_PADDINGS, 'normal'],
      ['now_backing_corners', 'Backing corners', '--now-background-radius', NOW_CORNERS, 'rounded'],
      ['now_backing_edge', 'Backing edge', '--now-background-edge', NOW_EDGES, 'hard'],
      ['now_backing_shape', 'Backing shape', '--now-background-shape', LYRICS_SHAPES, 'rectangle']
    ].map(([id, label, name, choices, fallback]) => styleField('song panel', id, label, name, choices, look, fallback,
      { since: NOW_STYLE_SINCE, disabled: panelShown ?? noBacking })),
    styleField('song panel', 'now_backing_blur', 'Backing blur', '--now-background-blur', LYRICS_BLURS, look, 'none', { since: CONTAINERS_SINCE, disabled: panelShown ?? noBacking }),
    ...containerFields('song panel', 'now_backing_', 'now', look, { off: panelShown ?? noBacking, blurOff: blurred('--now-background-blur') ? null : 'turn the backing blur on first' })
      // The gradient is a backing by itself
      .map(item => (item.id === 'now_backing_gradient' ? { ...item, disabled: panelShown } : item)),
    styleField('song panel', 'now_font', 'Font', '--now-font', fontChoices(fonts, look.sleeve.style?.['--now-font']), look, 'default', { since: CONTAINERS_SINCE, disabled: panelShown }),
    styleField('song panel', 'now_letter_spacing', 'Letter spacing', '--now-letter-spacing', LETTER_SPACINGS, look, 'normal', { since: CONTAINERS_SINCE, disabled: panelShown }),
    styleField('song panel', 'now_cover_corners', 'Cover corners', '--now-cover-radius', NOW_COVER_CORNERS, look, 'rounded', { since: CONTAINERS_SINCE, disabled: panelShown }),
    styleField('song panel', 'now_cover_shadow', 'Cover shadow', '--now-cover-shadow', NOW_COVER_SHADOWS, look, 'soft', { since: CONTAINERS_SINCE, disabled: panelShown }),
    styleField('song panel', 'now_cover_spin', 'Cover spin', '--now-cover-spin', NOW_COVER_SPINS, look, 'still', { since: CONTAINERS_SINCE, disabled: panelShown })
  ];
  return fields.map(({ since, disabled, ...rest }) => {
    const needs = since && !versionAtLeast(sleeveVersion, since) ? `sleeve ${since.join('.')}.0` : null;
    return { ...rest, about: FIELD_HELP[rest.id] ?? aboutOpacity(rest.id), needs, disabled: needs ? `needs ${needs} or later${sleeveVersion ? ` (found ${sleeveVersion})` : ''}` : disabled };
  });
}
