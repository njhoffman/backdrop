import { escapeMarkup } from '../utils/notify.js';
import { formatDuration } from '../utils/output.js';
import { moduleFields } from '../visualizer/moduleSettings.js';
import { paletteFields } from '../visualizer/paletteStyles.js';
import { instanceLook, lookInstances } from '../visualizer/settings.js';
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

const SLEEVE_ROWS = {
  now: ['Shows', 'What the page shows: the lyrics alone, or with a song panel'],
  now_position: ['Song panel position', 'Where the song panel stands on the page'],
  now_scale: ['Song panel size', 'The song panel\'s size'],
  lyrics_area: ['Lyrics area', 'The part of the page the lyrics take'],
  lyrics_align: ['Lyrics alignment', 'Which side the lines line up on'],
  background: ['Page background', 'What is behind everything on the page'],
  cover: ['Cover', 'How the album cover is drawn']
};
const PROJECTM_ROWS = {
  fps: ['Frame rate', 'Frames a second'], preset_duration: ['Preset time', 'Seconds each projectM preset shows'], min_rating: ['Lowest rating', 'Presets rated lower are left out'],
  transparency: ['Transparency', 'How far the dark parts let the wallpaper through'], tint: ['Tint', 'How far the look\'s colors tint the preset'], blend: ['Blend', 'Seconds one preset takes to turn into the next'],
  folders: ['Folders', 'The preset folders played'], traits: ['Left out', 'Presets with these traits are left out'], match_colors: ['Match colors', 'Prefers presets in the look\'s colors'],
  pointer: ['Pointer', 'What the mouse pointer does to the picture'], scale: ['Render scale', 'The size it is drawn at, against the monitor\'s']
};

// A visualizer's settings: what each is now and with nothing set for it
function instanceRows(section, options, name, tools) {
  const look = instanceLook(section, options, name);
  const engine = look.engine ?? 'glava';
  const bare = instanceLook({ instances: [{ name, engine, ...(engine === 'glava' ? { module: look.module } : {}) }] }, { preset: null, live: {} }, name);
  const rows = [
    row('Drawn by', engine === 'glava' ? `GLava, ${look.module}` : { sleeve: 'sleeve (lyrics and covers)', projectm: 'projectM', lavfi: 'FFmpeg' }[engine], 'The program that draws this visualizer'),
    row('Opacity', look.opacity, 'How strongly it shows over the wallpaper', bare.opacity),
    row('Position', look.rect ? { area: look.rect } : look.anchor, 'The part of the monitor it takes', bare.anchor)
  ];
  if (look.amplify !== undefined && engine === 'glava') rows.push(row('Amplify', look.amplify, 'How tall the sound is drawn', bare.amplify));
  rows.push(row('Colors from', look.palette.source, 'The config\'s colors, or taken from the wallpaper or the album cover', bare.palette.source));
  if (engine === 'sleeve') {
    const keys = [...new Set([...Object.keys(SLEEVE_ROWS), ...Object.keys(look.sleeve)])].filter(key => SLEEVE_ROWS[key]);
    rows.push(...keys.map(key => row(...[SLEEVE_ROWS[key][0], look.sleeve[key] ?? 'default', SLEEVE_ROWS[key][1], bare.sleeve[key] ?? 'default'])));
  }
  if (engine === 'projectm') rows.push(...Object.entries(PROJECTM_ROWS).map(([key, [label, about]]) => row(label, look.projectm[key], about, bare.projectm[key])));
  const fieldsOf = of => (engine === 'sleeve' ? styleFields(of, tools.sleeveVersion, tools.sleeveDefaults)
    : engine === 'glava' ? [...paletteFields(of, tools.glavaVersion, tools.styles ?? []), ...moduleFields(of, tools.glavaVersion)] : []);
  const standard = new Map(fieldsOf(bare).map(field => [field.id, field.current]));
  for (const field of fieldsOf(look)) {
    // One the installed version lacks has no effect, whatever it says
    if (field.disabled && field.needs) continue;
    rows.push({ ...row(field.label, field.current, field.about, standard.get(field.id) ?? field.current), group: field.group });
  }
  return rows;
}

// A look (options: its preset and live changes): the looks selected, then each visualizer shown with its settings
export function lookSections(section, options, tools = {}, { only = null, heading = true } = {}) {
  const shown = lookInstances(section, options).filter(item => item.visible && (only === null || item.name === only));
  const names = { preset: 'Preset', visualizer: 'Visualizer look', lyrics: 'Lyrics look' };
  const about = { preset: 'The whole backdrop\'s look', visualizer: 'One of GLava\'s gallery looks', lyrics: 'The look of the lyric text' };
  const selected = heading ? lookLines(selectedLooks(section, options, { gallery: tools.gallery ?? [] })).map(([kind, name]) => row(names[kind], name, about[kind])) : [];
  const sections = selected.length ? [{ name: 'selected', rows: selected }] : [];
  for (const item of shown) {
    const groups = new Map();
    for (const entry of instanceRows(section, options, item.name, tools)) {
      const group = entry.group ? `${item.name}: ${entry.group}` : item.name;
      groups.set(group, [...(groups.get(group) ?? []), entry]);
    }
    sections.push(...[...groups].map(([name, rows]) => ({ name, rows })));
  }
  return sections;
}

// The sections as the window's entries; verbose: the settings at their default too. Text is cut to keep the columns.
export function detailEntries(sections, { verbose = false } = {}) {
  const cut = (value, width) => (value.length > width ? `${value.slice(0, width - 1)}…` : value);
  const entries = [];
  let hidden = 0;
  for (const { name, rows } of sections) {
    const shown = rows.filter(item => verbose || item.info || item.changed);
    hidden += rows.length - shown.length;
    if (!shown.length) continue;
    entries.push({ label: name, heading: true, about: escapeMarkup(`${rows.filter(item => item.changed).length} of ${rows.filter(item => !item.info).length} settings changed from their default`),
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
