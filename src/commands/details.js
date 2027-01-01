import { escapeMarkup } from '../utils/notify.js';
import { formatDuration } from '../utils/output.js';
import { moduleFields } from '../visualizer/moduleSettings.js';
import { paletteFields } from '../visualizer/paletteStyles.js';
import { DEFAULT_CYCLE_SECONDS, DEFAULT_TRANSITION_SECONDS, instanceLook, instanceRaw, lookInstances, lookRaw } from '../visualizer/settings.js';
import { styleFields } from '../visualizer/styleFields.js';
import { lookLines, selectedLooks } from '../visualizer/selectedLooks.js';

// What the menus' details window (Shift+I) shows, as data: sections of rows, each with its value, what it is for and
// whether it is at its default; then as rofi rows, aligned (drawn monospaced) and colored. MenuCommand draws them.

const COLORS = { section: '#ffd166', changed: '#5ff4ff', label: '#c8d0dc', standard: '#7f8896' };
const LABEL_WIDTH = 24;
const VALUE_WIDTH = 60;

const text = value => {
  if (value === null || value === undefined || value === '') return 'none';
  if (value === true) return 'on';
  if (value === false) return 'off';
  if (Array.isArray(value)) return value.map(text).join(', ') || 'none';
  if (typeof value === 'object') return Object.entries(value).map(([key, item]) => `${key} ${text(item)}`).join(', ') || 'none';
  // "default (20)" is 20, whether the config says so or nothing does
  return String(value).replace(/^default \((.*)\)$/, '$1');
};
// standard: the default; a row without one is information, which is always shown
const row = (label, value, about, standard) => ({
  label, value: text(value), about, ...(standard === undefined ? { info: true, changed: false } : { standard: text(standard), changed: text(value) !== text(standard) })
});

// An item playing: what it is, then what was set for it
export function mediaSections(item) {
  if (!item) return [];
  const size = item.width && item.height ? `${item.width}x${item.height}${item.orientation ? ` ${item.orientation}` : ''}` : null;
  const facts = [
    row('File', item.file, 'The file as it was named when it came into the library'),
    row('Kind', item.kind, 'A video or an image'),
    ...(size ? [row('Size', size, 'In pixels, after any rotation')] : []),
    ...(item.duration ? [row('Length', formatDuration(item.duration), 'How long the video runs before it loops')] : []),
    ...(item.fps ? [row('Frame rate', `${Math.round(item.fps * 100) / 100} fps`, 'As mpv measured it')] : []),
    row('Source', item.source, 'Where it came from'),
    ...(item.author ? [row('Author', item.author, 'Who made it, as the source names them')] : []),
    ...(item.tags?.length ? [row('Tags', item.tags, 'For filters such as --tag and the playlist')] : []),
    ...(item.queries?.length ? [row('Searches', item.queries, 'The searches that found it')] : []),
    ...(item.playback?.cpu_percent ? [row('Playing costs', `${item.playback.cpu_percent}% CPU${item.playback.decoder ? `, ${item.playback.decoder}` : ''}`, 'mpv\'s share of one CPU while it plays, and the decoder')] : []),
    ...(item.path ? [row('Path', item.path, 'The file in the library')] : [])
  ];
  const set = [
    row('Rating', item.rating ? `${item.rating.value} star${item.rating.value === 1 ? '' : 's'}` : null, 'Kept items have one to three stars', null),
    ...(item.kind === 'image' ? [] : [row('Speed', item.speed ?? 1, 'How fast the video plays', 1)]),
    row('Dim', `${item.dim ?? 0}%`, 'How much darker it is shown', '0%'),
    ...(item.kind === 'image' ? [] : [row('Bounce', item.bounce ?? 'as configured', 'Plays forward and then backward', 'as configured')])
  ];
  return [{ name: 'playing', rows: facts }, { name: 'set for this item', rows: set }];
}

// Every setting a look can have that the menus' own fields (styleFields, moduleFields, paletteFields) do not show: its
// label, what it is for and its default. By the config's keys; test/commands/details.test.js fails for one left out.
export const LOOK_ROWS = {
  wallpaper: ['Wallpaper', 'Whether the wallpaper plays under it, or the wallpaper preset it plays', true],
  wallpaper_dim: ['Wallpaper dim', 'How far the wallpaper is dimmed while music plays, 0 to 100', 0],
  only_while_playing: ['Only while playing', 'Shown only while sound plays', false],
  silence_grace: ['Silence grace', 'Seconds of silence before it goes, when shown only while playing', 10],
  fade_ms: ['Fade', 'How long a switch to another preset fades, in milliseconds', 400],
  reference_height: ['Reference height', 'The monitor height that sizes in pixels are meant for', 1440],
  audio: ['Audio', 'Where the sound comes from: PulseAudio (or PipeWire), or a fifo', 'pulseaudio'],
  source: ['Audio source', 'The sink, device or fifo listened to', 'auto'],
  latency_ms: ['Audio latency', 'The capture latency GLava asks for, in milliseconds', 30]
};
export const GLAVA_ROWS = {
  shader_dir: ['GLava shaders', 'The folder of GLava\'s modules', 'auto'],
  args: ['GLava arguments', 'Passed to GLava as they are', []],
  framerate: ['GLava frame rate', 'Frames a second at most; 0 leaves GLava\'s own limit', 0],
  load_framerate: ['GLava under load', 'Frames a second while the system is busy; 0 keeps the rate', 20]
};
export const PALETTE_ROWS = {
  source: ['Colors from', 'The config\'s colors, or taken from the wallpaper or the album cover', 'config'],
  colors: ['Fixed colors', 'The colors its color mode draws with, in place of the module\'s own', null],
  pick: ['Color pick', 'Which of the wallpaper\'s or cover\'s colors are taken', 'vivid'],
  min_contrast: ['Least contrast', 'How far the colors taken stand out from the wallpaper, 1 to 21', 3],
  transition: ['Color transition', 'Seconds the colors fade to the next ones', DEFAULT_TRANSITION_SECONDS],
  cycle: ['Color cycle', 'How long the colors take to turn once round, when they cycle', DEFAULT_CYCLE_SECONDS],
  tint: ['Tint', 'Colors the ones taken are pulled toward', []],
  song_pulse: ['Song pulse', 'How strongly the colors pulse with the song', 0]
};
export const SLEEVE_ROWS = {
  now: ['Shows', 'What the page shows: the lyrics alone, or with a song panel'],
  now_position: ['Song panel position', 'Where the song panel stands on the page'],
  now_scale: ['Song panel size', 'The song panel\'s size'],
  now_area: ['Song panel area', 'The part of the page the song panel takes'],
  lyrics_area: ['Lyrics area', 'The part of the page the lyrics take'],
  lyrics_align: ['Lyrics alignment', 'Which side the lines line up on'],
  background: ['Page background', 'What is behind everything on the page'],
  cover: ['Cover', 'How the album cover is drawn'],
  map_below: ['Starts below', 'Whether its window opens under the others'],
  no_sandbox: ['No sandbox', 'Runs sleeve without its browser sandbox'],
  command: ['Command', 'The sleeve that is run']
};
// Shown by styleFields, which knows their values
export const SLEEVE_FIELDS = ['lyrics_direction', 'lyrics_words', 'lyrics_word_ease', 'lyrics_word_effects', 'lyrics_background', 'style'];
export const PROJECTM_ROWS = {
  fps: ['Frame rate', 'Frames a second', 30], preset_duration: ['Preset time', 'Seconds each projectM preset shows', 30],
  preset_path: ['Preset folder', 'Where the projectM presets are', null],
  start: ['Starts with', 'The projectM preset it starts with and stays on', null],
  next_on_song: ['Next on song', 'Another projectM preset with each song', true], min_rating: ['Lowest rating', 'Presets rated lower are left out', 0],
  transparency: ['Transparency', 'How far the dark parts let the wallpaper through', 0], tint: ['Tint', 'How far the look\'s colors tint the preset', 0],
  blend: ['Blend', 'Seconds one preset takes to turn into the next', 3], folders: ['Folders', 'The preset folders played', []],
  traits: ['Traits', 'Only presets that look so; a - in front is for those that do not', ['-flashing']],
  playlist: ['Playlist', 'Only the presets of this playlist, made in milkglass-gallery', null],
  match_colors: ['Match colors', 'Prefers presets in the look\'s colors', false], pointer: ['Pointer', 'What the mouse pointer does to the picture', 'ripple'],
  scale: ['Render scale', 'The size it is drawn at, against the monitor\'s', 1], notify: ['Notify', 'A notification for each preset shown', true],
  args: ['Arguments', 'Passed to projectM as they are', []], command: ['Command', 'The program that is run', null]
};
export const LAVFI_ROWS = {
  bars: ['Bars', 'How many bars are drawn', 48], fps: ['Frame rate', 'Frames a second', 60], color: ['Color', 'The bars\' color', '#33aacc'],
  render_scale: ['Render scale', 'The height it is drawn at, against its window\'s', 0.5], command: ['Command', 'The mpv that is run', 'mpv'],
  xwinwrap: ['xwinwrap', 'The xwinwrap that is run', 'xwinwrap'], args: ['Arguments', 'Passed to mpv as they are', []]
};
const PLACEMENT_ROWS = {
  anchor: ['Position', 'The side of the monitor it stands at', 'bottom'], width: ['Width', 'Of the monitor, or in pixels', '100%'],
  height: ['Height', 'Of the monitor, or in pixels', '25%'], margin: ['Margin', 'Its distance from the side it stands at', 0]
};

const tableRows = (table, set = {}, group = undefined) => Object.entries(table)
  .map(([key, [label, about, standard = null]]) => ({ ...row(label, set?.[key] ?? standard, about, standard), group }));

// A visualizer's settings: what each is now and with nothing set for it
function instanceRows(section, options, name, tools) {
  const look = instanceLook(section, options, name);
  const raw = instanceRaw(section, options, name);
  const engine = look.engine ?? 'glava';
  const bare = instanceLook({ instances: [{ name, engine, ...(engine === 'glava' ? { module: look.module } : {}) }] }, { preset: null, live: {} }, name);
  const rows = [
    row('Drawn by', engine === 'glava' ? `GLava, ${look.module}` : { sleeve: 'sleeve (lyrics and covers)', projectm: 'projectM', lavfi: 'FFmpeg' }[engine], 'The program that draws this visualizer'),
    row('Shown', look.visible, 'Hidden visualizers stay in the look without being drawn', true),
    row('Opacity', look.opacity, 'How strongly it shows over the wallpaper', bare.opacity)
  ];
  if (look.amplify !== undefined && engine === 'glava') rows.push(row('Amplify', look.amplify, 'How tall the sound is drawn', bare.amplify));
  if (engine === 'glava') {
    rows.push(row('Background', raw.background, 'What GLava\'s window has behind the drawing', null), row('Channel', raw.channel, 'The side of the sound it draws, both without one', null));
  }
  if (engine === 'sleeve') rows.push(...Object.entries(SLEEVE_ROWS).map(([key, [label, about]]) => row(label, look.sleeve[key] ?? raw.sleeve?.[key] ?? 'default', about, bare.sleeve[key] ?? 'default')));
  if (engine === 'projectm') rows.push(...tableRows(PROJECTM_ROWS, raw.projectm));
  if (engine === 'lavfi') rows.push(...tableRows(LAVFI_ROWS, raw.lavfi));
  rows.push(
    ...(raw.rect ? [{ ...row('Area', raw.rect, 'The part of the monitor it takes, in place of a position', null), group: 'placement' }] : tableRows(PLACEMENT_ROWS, raw.placement, 'placement')),
    { ...row('Monitors', raw.monitors ?? 'all', 'The monitors it shows on, some with a placement of their own', 'all'), group: 'placement' },
    ...(engine === 'lavfi' ? [] : tableRows(PALETTE_ROWS, raw.palette, 'palette'))
  );
  const fieldsOf = of => (engine === 'sleeve' ? styleFields(of, tools.sleeveVersion, tools.sleeveDefaults, tools.fonts)
    : engine === 'glava' ? [...paletteFields(of, tools.glavaVersion, tools.styles ?? []), ...moduleFields(of, tools.glavaVersion)] : []);
  const standard = new Map(fieldsOf(bare).map(field => [field.id, field.current]));
  const fields = fieldsOf(look);
  for (const field of fields) {
    // One the installed version lacks has no effect, whatever it says
    if (field.disabled && field.needs) continue;
    rows.push({ ...row(field.label, field.current, field.about, standard.get(field.id) ?? field.current), group: field.group });
  }
  // What no field above shows, as the config has it: options of the module, raw GLava settings and sleeve's own variables
  const written = (values, about) => Object.entries(values ?? {}).filter(([, value]) => value !== null).map(([key, value]) => ({ ...row(key, value, about, null), group: 'as written' }));
  if (engine === 'glava') {
    const known = new Set(['amplify', 'vertical', look.colorOption, ...fields.map(field => field.id)]);
    rows.push(...written(Object.fromEntries(Object.entries(look.settings).filter(([key]) => !known.has(key))), `An option of the module ${look.module}`),
      ...written(raw.defines, 'A GLava #define'), ...(raw.requests ?? []).map(request => ({ ...row('request', request, 'A GLava request', null), group: 'as written' })));
    if (look.colorOption) rows.push({ ...row('Colors', look.colors, 'The module\'s own colors, drawn while they come from the config', bare.colors), group: 'module settings' });
    if (look.vertical) rows.push({ ...row('Vertical', true, 'Drawn along the side of the monitor', false), group: 'module settings' });
  }
  if (engine === 'sleeve') rows.push(...written(raw.sleeve?.style, 'A variable of sleeve\'s stylesheet'));
  return rows;
}

// A look (options: its preset and live changes): the looks selected, its own settings, then each visualizer's, the hidden
// ones last. only: one visualizer's alone.
export function lookSections(section, options, tools = {}, { only = null, heading = true } = {}) {
  const all = lookInstances(section, options).filter(item => only === null || item.name === only);
  const names = { preset: 'Preset', visualizer: 'Visualizer look', lyrics: 'Lyrics look' };
  const about = { preset: 'The whole backdrop\'s look', visualizer: 'One of GLava\'s gallery looks', lyrics: 'The look of the lyric text' };
  const selected = heading ? lookLines(selectedLooks(section, options, { gallery: tools.gallery ?? [] })).map(([kind, name]) => row(names[kind], name, about[kind])) : [];
  const sections = selected.length ? [{ name: 'selected', rows: selected }] : [];
  if (only === null) {
    const raw = lookRaw(section, options);
    sections.push({ name: 'the whole look', rows: [...tableRows(LOOK_ROWS, raw), ...(all.some(item => item.engine === 'glava') ? tableRows(GLAVA_ROWS, raw.glava) : [])] });
  }
  for (const item of [...all.filter(one => one.visible), ...all.filter(one => !one.visible)]) {
    const title = item.visible ? item.name : `${item.name} (hidden)`;
    const groups = new Map();
    for (const entry of instanceRows(section, options, item.name, tools)) {
      const group = entry.group ? `${title}: ${entry.group}` : title;
      groups.set(group, [...(groups.get(group) ?? []), entry]);
    }
    sections.push(...[...groups].map(([name, rows]) => ({ name, rows })));
  }
  return sections;
}

// The sections as the window's entries, a heading carrying its section to open alone; changed: without the settings at
// their default. Text is cut to keep the columns.
export function detailEntries(sections, { changed = false } = {}) {
  const cut = (value, width) => (value.length > width ? `${value.slice(0, width - 1)}…` : value);
  const entries = [];
  let hidden = 0;
  for (const part of sections) {
    const { name, rows } = part;
    const shown = rows.filter(item => !changed || item.info || item.changed);
    hidden += rows.length - shown.length;
    if (!shown.length) continue;
    entries.push({ label: name, heading: true, section: part, about: escapeMarkup(`${rows.filter(item => item.changed).length} of ${rows.filter(item => !item.info).length} settings changed from their default. Enter shows this part alone`),
      markup: `<tt><span foreground="${COLORS.section}"><b>${escapeMarkup(name.toUpperCase())}</b></span></tt>` });
    for (const item of shown) {
      const label = escapeMarkup(cut(item.label, LABEL_WIDTH - 2).padEnd(LABEL_WIDTH));
      const value = escapeMarkup(cut(item.value, VALUE_WIDTH));
      const standard = item.changed && item.standard !== 'none' && item.standard !== 'default' ? `  <span alpha="50%">default ${escapeMarkup(cut(item.standard, 20))}</span>` : '';
      entries.push({
        label: `${item.label}: ${item.value}`,
        about: [item.value.length > VALUE_WIDTH ? escapeMarkup(item.value) : null, item.about && escapeMarkup(item.about), item.info ? null : `<span alpha="60%">${item.changed ? `Default ${escapeMarkup(item.standard)}` : 'At its default'}</span>`].filter(Boolean).join('\n'),
        markup: `<tt>  ${item.info || item.changed
          ? `<span foreground="${COLORS.label}">${label}</span><span foreground="${item.info ? '#ffffff' : COLORS.changed}">${value}</span>${standard}`
          : `<span foreground="${COLORS.standard}">${label}${value}</span>`}</tt>`
      });
    }
  }
  return { entries, hidden };
}
