// The sleeve settings the rofi menu's lyrics, words, backing, opacity and now panel menus set, as data for the web
// Visualizer page (docs/specs/web.md): per field its group, label, the name in force, and each choice with the exact
// live changes it sends, so the page draws a select per field and posts a choice's changes as they are. A field the
// installed sleeve does not take yet carries `needs` (the version) and is shown disabled. The rofi menus build their
// entries from these fields too (MenuCommand.fieldEntry), so a new option goes here once.
import { strengthOf, withStrength } from './palette.js';
import { SLEEVE_DIRECTIONS, SLEEVE_WORD_EASES, SLEEVE_WORDS, wordEffectsOf } from './settings.js';
import { versionAtLeast } from './SleeveVisualizer.js';
import {
  LYRIC_GRADIENTS_SINCE, LYRICS_BACKGROUNDS, LYRICS_BLURS, LYRICS_COLORS, LYRICS_COMING_COLORS, LYRICS_CORNERS, LYRICS_EDGES,
  LYRICS_GLOWS, LYRICS_HALO_SIZES, LYRICS_HALOS, LYRICS_SHAPES, LYRICS_SIZES, LYRICS_SUNG_COLORS, LYRICS_SUNG_GLOWS,
  LYRICS_WORD_GLOWS, LYRICS_WORD_LIFTS, LYRICS_WORD_SCALES, NOW_BACKGROUNDS, NOW_COLORS, NOW_CORNERS, NOW_COVER_SCALES,
  NOW_DIM_COLORS, NOW_EDGES, NOW_GLOWS, NOW_MARGINS, NOW_HALO_SINCE, NOW_PADDINGS, NOW_SIZES, NOW_STYLE_SINCE, NOW_TEXT_SCALES, NOW_WEIGHTS,
  PART_OPACITIES, PART_OPACITIES_SINCE, SOFT_BACKINGS_SINCE, SONG_FADE_SINCE, SONG_FADES, WORD_LOOKS_SINCE, choiceName,
  partOpacity, songFadeChanges, withGradients, TEXT_STYLE_SINCE, COUNT_IN_SINCE, BACKING_VOCALS_SINCE, LYRICS_WEIGHTS, LYRICS_FADES_SIDE, LYRICS_FADES_TOP, LYRICS_ROW_GAPS, HORIZONTAL_SINCE,
  LYRICS_FADES_BOTTOM, LYRICS_CLEARS, LYRICS_SCRIM_BLURS, LYRICS_SCRIM_EDGES, LYRICS_COUNT_INS, BACKING_VOCAL_SIZES, BACKING_VOCAL_OPACITIES,
  LYRICS_SWELL_SIZES, LYRICS_PULSE_GLOWS
} from './slots.js';

export const STYLE_GROUPS = ['lyrics', 'text', 'words', 'backing', 'opacity', 'now panel'];
const OPACITY_STEPS = ['0', '0.1', '0.2', '0.3', '0.4', '0.5', '0.6', '0.7', '0.8', '0.9', '1'];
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

// The fields for a sleeve instance's look, gated on the installed sleeve's version (null when unknown: every gated
// field then needs its version)
export function styleFields(look, sleeveVersion) {
  const css = look.sleeve.style ?? {};
  const gradients = versionAtLeast(sleeveVersion, LYRIC_GRADIENTS_SINCE);
  const textColors = withGradients(LYRICS_COLORS, gradients);
  const comingColors = withGradients(LYRICS_COMING_COLORS, gradients);
  const sungColors = withGradients(LYRICS_SUNG_COLORS, gradients);
  const background = choiceName(LYRICS_BACKGROUNDS, look.sleeve.lyrics_background, 'none');
  const strength = String(strengthOf(look.sleeve.lyrics_background) ?? 1);
  const noBackground = background === 'none' ? 'pick a background first' : null;
  const panelShown = look.sleeve.now === 'lyrics' ? 'the layout lyrics shows no panel' : null;
  const nowBacking = choiceName(NOW_BACKGROUNDS, css['--now-background'], 'none');
  const halo = choiceName(LYRICS_HALOS, css['--lyrics-halo'], 'off');
  const weight = String(css['--lyrics-weight'] ?? '700');
  const effects = wordEffectsOf(look.sleeve.lyrics_word_effects);
  const effectOff = name => (effects.includes(name) ? null : `turn the ${name} word effect on first`);
  // A lyrics background stands in for the scrim
  const scrimOff = background === 'none' ? null : 'a lyrics background stands in for the scrim';
  // A column's fades are at its top and bottom, a row's at its sides
  const direction = look.sleeve.lyrics_direction ?? 'vertical';
  const columnOnly = direction === 'horizontal' ? 'a row of lyrics fades at its sides' : null;
  const rowOnly = direction === 'horizontal' ? null : 'turn the lyrics horizontal first';
  const fields = [
    field('lyrics', 'lyrics_background', 'Background', LYRICS_BACKGROUNDS, background, value => ({ sleeve: { lyrics_background: value } })),
    field('lyrics', 'background_opacity', 'Background opacity', asChoices(BACKGROUND_STRENGTHS), strength,
      value => ({ sleeve: { lyrics_background: withStrength(look.sleeve.lyrics_background, Number(value)) } }), { disabled: noBackground }),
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

    ...PART_OPACITIES.map(part => field(part.now ? 'now panel' : 'opacity', `opacity_${part.variable.slice(2).replace(/-/g, '_')}`,
      `${part.name[0].toUpperCase()}${part.name.slice(1)} opacity`, asChoices(OPACITY_STEPS), String(partOpacity(css[part.variable])),
      value => style(part.variable, value), { since: PART_OPACITIES_SINCE, disabled: part.now ? panelShown : null })),

    field('now panel', 'now_size', 'Size', asChoices(NOW_SIZES), String(css['--now-scale'] ?? '1'), value => style('--now-scale', value), { disabled: panelShown }),
    styleField('now panel', 'now_margin', 'Margin', '--now-margin', NOW_MARGINS, look, 'normal', { disabled: panelShown }),
    field('now panel', 'now_text_size', 'Text size', asChoices(NOW_TEXT_SCALES), String(css['--now-text-scale'] ?? '1'), value => style('--now-text-scale', value), { since: NOW_STYLE_SINCE, disabled: panelShown }),
    field('now panel', 'now_cover_size', 'Cover size', asChoices(NOW_COVER_SCALES), String(css['--now-cover-scale'] ?? '1'), value => style('--now-cover-scale', value), { since: NOW_STYLE_SINCE, disabled: panelShown }),
    styleField('now panel', 'now_color', 'Color', '--now-color', NOW_COLORS, look, 'auto', { since: NOW_STYLE_SINCE, disabled: panelShown }),
    styleField('now panel', 'now_dim_color', 'Dim color', '--now-color-dim', NOW_DIM_COLORS, look, 'auto', { since: NOW_STYLE_SINCE, disabled: panelShown }),
    styleField('now panel', 'now_glow', 'Glow', '--now-glow', NOW_GLOWS, look, 'none', { since: NOW_STYLE_SINCE, disabled: panelShown }),
    field('now panel', 'now_weight', 'Weight', asChoices(NOW_WEIGHTS), String(css['--now-weight'] ?? '400'), value => style('--now-weight', value), { since: NOW_STYLE_SINCE, disabled: panelShown }),
    field('now panel', 'now_title_weight', 'Title weight', asChoices(NOW_WEIGHTS), String(css['--now-title-weight'] ?? '600'), value => style('--now-title-weight', value), { since: NOW_STYLE_SINCE, disabled: panelShown }),
    styleField('now panel', 'now_halo', 'Halo', '--now-halo', LYRICS_HALOS, look, 'off', { since: NOW_HALO_SINCE, disabled: panelShown }),
    styleField('now panel', 'now_halo_size', 'Halo size', '--now-halo-size', LYRICS_HALO_SIZES, look, 'normal',
      { since: NOW_HALO_SINCE, disabled: panelShown ?? (choiceName(LYRICS_HALOS, css['--now-halo'], 'off') === 'off' ? 'turn the halo on first' : null) }),
    field('now panel', 'now_backing', 'Backing', NOW_BACKGROUNDS, nowBacking, value => style('--now-background', value), { since: NOW_STYLE_SINCE, disabled: panelShown }),
    ...[
      ['now_backing_padding', 'Backing padding', '--now-background-padding', NOW_PADDINGS, 'normal'],
      ['now_backing_corners', 'Backing corners', '--now-background-radius', NOW_CORNERS, 'rounded'],
      ['now_backing_edge', 'Backing edge', '--now-background-edge', NOW_EDGES, 'hard'],
      ['now_backing_shape', 'Backing shape', '--now-background-shape', LYRICS_SHAPES, 'rectangle']
    ].map(([id, label, name, choices, fallback]) => styleField('now panel', id, label, name, choices, look, fallback,
      { since: NOW_STYLE_SINCE, disabled: panelShown ?? (nowBacking === 'none' ? 'pick a backing color first' : null) }))
  ];
  return fields.map(({ since, disabled, ...rest }) => {
    const needs = since && !versionAtLeast(sleeveVersion, since) ? `sleeve ${since.join('.')}.0` : null;
    return { ...rest, needs, disabled: needs ? `needs ${needs} or later${sleeveVersion ? ` (found ${sleeveVersion})` : ''}` : disabled };
  });
}
