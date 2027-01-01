import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { GLAVA_FEATURES, MODE_FEATURES, glavaAtLeast } from './GlavaVisualizer.js';
import { MODULES, MODULE_FEATURES, PALETTE_MAX_COLORS, PALETTE_MODES, checkSection, moduleDefineOptions } from './settings.js';

// GLava's gallery presets (glava 1.25, the user's own from 1.48's preset editor) as looks to pick, for the rofi menu and
// the web Visualizer page. A file is `# title:` and `# shows:` lines, then `-m MODULE`, `-D NAME=VALUE`, `-r REQUEST`
// and `--pipe` lines. backdrop turns one into a live change of its own settings: the module, its typed options
// (moduleDefineOptions read backwards), the palette, and the requests it has options for (autogain, sound). What is the
// gallery window's own (setgeometry, setdecorated, setbg, setreference) and what has no option (a COLOR written in GLSL)
// is left out; a file with --pipe lines needs a writer for its bindings and is not offered.

// Where presets are: glava's installed ones, then the user's own from its gallery, which win by name (only ever read)
function presetDirs() {
  const data = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share');
  const config = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return ['/usr/share/glava/presets', '/usr/local/share/glava/presets', path.join(data, 'glava/presets'), path.join(config, 'glava/gallery/presets')];
}

// The requests a preset may carry that backdrop has an option for: request -> [the instance option, its key]
const REQUEST_OPTIONS = {
  setautogain: ['autogain', 'level'], setautogainattack: ['autogain', 'attack'], setautogainrelease: ['autogain', 'release'],
  setgravitystep: ['sound', 'gravity_step'], setsmoothfactor: ['sound', 'smooth_factor'], setavgframes: ['sound', 'avg_frames'], setmirror: ['sound', 'mirror']
};
// The palette's defines, which become palette.* rather than module options
const PALETTE_DEFINES = ['COLOR_MODE', 'PALETTE', 'PALETTE_PERIOD'];

// A define's number: 12, -3.5, PX(20), (PI / 2), (-PI / 2), PI; null for anything else (GLSL)
function defineNumber(text) {
  const value = text.trim();
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  const px = /^PX\((-?\d+(?:\.\d+)?)\)$/.exec(value);
  if (px) return Number(px[1]);
  const pi = /^\(?\s*(-?)PI(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*\)?$/.exec(value);
  if (pi) return (pi[1] ? -1 : 1) * Math.PI / Number(pi[2] ?? 1);
  return null;
}

const HEX = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i;

// A define's value as its typed option takes it, or undefined when it has none (a color written in GLSL)
function optionValue(kind, text) {
  const value = text.trim();
  if (typeof kind === 'function') {
    if (kind.values) return Object.entries(kind.values).find(([, item]) => String(item).toLowerCase() === value.toLowerCase())?.[0];
    if (kind.numeric) return defineNumber(value) ?? undefined;
    return undefined;
  }
  if (['foreground', 'background', 'color', 'tint'].includes(kind)) return HEX.test(value) ? value.toLowerCase() : undefined;
  const number = defineNumber(value);
  if (number === null) return undefined;
  if (kind === 'flag') return number !== 0;
  if (kind === 'degrees') return Math.round(number * 180 / Math.PI);
  return number;
}

// One preset file as { name, title, shows, module, options, palette, autogain, sound, dropped }, or null when it is
// none that backdrop can show (no module of its own, or --pipe bindings)
export function parsePreset(name, text) {
  const comment = key => new RegExp(`^#\\s*${key}:\\s*(.+?)\\s*$`, 'm').exec(text)?.[1] ?? null;
  const lines = text.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  if (lines.some(line => line.startsWith('--pipe'))) return null;
  const module = lines.map(line => /^-m\s+(\S+)$/.exec(line)?.[1]).find(Boolean);
  if (!MODULES.includes(module)) return null;
  const defines = Object.fromEntries(lines.map(line => /^-D\s*([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line)).filter(Boolean).map(([, key, value]) => [key, value.trim()]));
  const requests = lines.map(line => /^-r\s+(\S+)\s*(.*)$/.exec(line)).filter(Boolean);
  const known = moduleDefineOptions(module);
  const options = {};
  const dropped = [];
  for (const [define, value] of Object.entries(defines)) {
    if (PALETTE_DEFINES.includes(define)) continue;
    const [option, kind] = known[define] ?? [];
    const converted = option === undefined ? undefined : optionValue(kind, value);
    if (converted === undefined) dropped.push(define);
    else options[option] = converted;
  }
  // Each option checked as the config would be, one at a time, so a value backdrop refuses drops only itself
  for (const [option, value] of Object.entries(options)) {
    try {
      checkSection({ module, [module]: { [option]: value } });
    } catch {
      delete options[option];
      dropped.push(known[Object.keys(known).find(define => known[define][0] === option)]?.[0] ?? option);
    }
  }
  const mode = defines.COLOR_MODE?.toLowerCase();
  const colors = (defines.PALETTE ?? '').split(',').map(item => item.trim().replace(/^@\w+:/, '').toLowerCase()).filter(Boolean);
  let palette = null;
  if ((mode && PALETTE_MODES.includes(mode)) || (colors.length && colors.length <= PALETTE_MAX_COLORS && colors.every(item => HEX.test(item)))) {
    const ownColors = colors.length && colors.length <= PALETTE_MAX_COLORS && colors.every(item => HEX.test(item));
    const period = defineNumber(defines.PALETTE_PERIOD ?? '');
    palette = {
      source: 'config',
      // GLava's own mode without one: HEIGHT, the module's colors as it draws them
      mode: mode && PALETTE_MODES.includes(mode) ? mode : 'height',
      colors: ownColors ? colors.map(item => item.slice(0, 7)) : null,
      ...(period > 0 ? { period } : {})
    };
  } else if (defines.COLOR_MODE || defines.PALETTE) dropped.push(...['COLOR_MODE', 'PALETTE'].filter(define => defines[define] !== undefined));
  const settings = {};
  for (const [, request, args] of requests) {
    const [scope, key] = REQUEST_OPTIONS[request] ?? [];
    if (!scope) continue;
    const value = key === 'mirror' ? args.trim() === 'true' : Number(args);
    if (key !== 'mirror' && !Number.isFinite(value)) continue;
    (settings[scope] ??= {})[key] = value;
  }
  return {
    name, title: comment('title') ?? name, shows: comment('shows'), module, options, palette,
    autogain: settings.autogain ?? null, sound: settings.sound ?? null, dropped: [...new Set(dropped)]
  };
}

// Where an imported preset of each module goes; along the bottom, any other
const CENTERED = { circle: ['50%', '80%'], radial: ['50%', '80%'], halo: ['50%', '80%'], vu: ['50%', '40%'], wave: ['100%', '50%'] };

// A preset file as a preset for the config's visualizer.presets, { preset, dropped }: what backdrop has an option for
// as that, any other define as GLava's own (`defines`), and placed as its module usually is. dropped names what it does
// not take. Throws for a file that is none (parsePreset).
export function importPreset(name, text) {
  const look = parsePreset(name, text);
  if (!look) throw new Error('Not a preset backdrop can show: it needs a "-m MODULE" line of a module backdrop has, and no --pipe lines');
  const values = Object.fromEntries([...text.matchAll(/^\s*-D\s*([A-Z_][A-Z0-9_]*)=(.*)$/gm)].map(([, key, value]) => [key, value.trim()]));
  const [width, height] = CENTERED[look.module] ?? ['100%', '30%'];
  const instance = {
    name: look.module, module: look.module,
    placement: { anchor: CENTERED[look.module] ? 'center' : 'bottom', width, height },
    ...(Object.keys(look.options).length ? { [look.module]: look.options } : {}),
    // null: the module's own colors
    ...(look.palette ? { palette: Object.fromEntries(Object.entries(look.palette).filter(([, value]) => value !== null)) } : {}),
    ...(look.autogain ? { autogain: look.autogain } : {}),
    ...(look.sound ? { sound: look.sound } : {})
  };
  const description = look.shows ? `${look.title}: ${look.shows}` : look.title;
  const dropped = [];
  for (const define of look.dropped) {
    const defines = { ...instance.defines, [define]: values[define] };
    try {
      checkSection({ instances: [{ ...instance, defines }] });
      instance.defines = defines;
    } catch {
      dropped.push(define);
    }
  }
  return { preset: { description, instances: [instance] }, dropped };
}

// The presets a glava of this version draws (its modules and palette modes), by name; none before 1.36, whose
// gallery's defines and colors bindings (1.35) the reading assumes
// What was read is kept until a file of theirs changes; not to be changed by a caller
export async function readPresets(version, dirs = presetDirs()) {
  if (!glavaAtLeast(version, GLAVA_FEATURES.moduleExtras)) return [];
  const listed = [];
  for (const dir of dirs) {
    const files = (await fs.readdir(dir).catch(() => [])).filter(item => item.endsWith('.preset')).sort();
    const stats = await Promise.all(files.map(file => fs.stat(path.join(dir, file)).catch(() => null)));
    listed.push({ dir, files, stamps: stats.map(stat => stat && [stat.mtimeMs, stat.size]) });
  }
  const key = JSON.stringify([version, listed]);
  if (read?.key !== key) {
    const entry = { key, presets: parsePresets(version, listed) };
    read = entry;
    entry.presets.catch(() => { if (read === entry) read = null; });
  }
  return read.presets;
}
let read = null;

async function parsePresets(version, listed) {
  const found = new Map();
  for (const { dir, files } of listed) {
    for (const file of files) {
      // A turn for whatever else waits: each file is some ms of work
      await new Promise(resolve => setImmediate(resolve));
      const name = file.slice(0, -'.preset'.length);
      const preset = parsePreset(name, await fs.readFile(path.join(dir, file), 'utf8').catch(() => ''));
      if (!preset) continue;
      if (MODULE_FEATURES[preset.module] && !glavaAtLeast(version, GLAVA_FEATURES[MODULE_FEATURES[preset.module]])) continue;
      if (preset.palette && MODE_FEATURES[preset.palette.mode] && !glavaAtLeast(version, GLAVA_FEATURES[MODE_FEATURES[preset.palette.mode]])) continue;
      found.set(name, preset);
    }
  }
  const presets = [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
  // One that is another's look once what backdrop has no option for is left out (bars-glsl, its color written in GLSL)
  // would show as that one: only the other is offered
  const drawn = new Map(presets.map(preset => [preset, JSON.stringify([preset.module, Object.entries(preset.options).sort(), preset.palette, preset.autogain, preset.sound])]));
  const whole = new Set();
  const shown = new Set();
  for (const preset of [...presets].sort((a, b) => a.dropped.length - b.dropped.length || a.name.length - b.name.length)) {
    if (shown.has(drawn.get(preset))) continue;
    shown.add(drawn.get(preset));
    whole.add(preset.name);
  }
  return presets.filter(preset => whole.has(preset.name));
}

// Options for where a visualizer is, which way it is turned and how large it is drawn: no part of which preset a look
// shows, so a preset moved or resized is still that preset, and the next one picked stays where the last was put
export const ARRANGEMENT = ['offset_x', 'offset_y', 'radius', 'amplify', 'fit', 'rotate', 'flip', 'vertical', 'layout'];
const SOUND_KEYS = ['gravity_step', 'smooth_factor', 'avg_frames', 'mirror'];

const samePalette = (palette, own) => palette?.source === 'config' && palette.mode === own.mode
  && JSON.stringify(palette.colors ?? null) === JSON.stringify(own.colors);

// The live changes that give a look (instanceLook) a preset: its module and options, every other option the look set
// dropped (null: the settings' defaults), its palette when it has one, and its autogain and sound, or none. How the look
// was moved, turned or resized from the preset it shows (one of presets) stays.
export function presetChanges(preset, look, presets = []) {
  const set = (look.module === preset.module ? look.settings : look.others?.[preset.module]) ?? {};
  const cleared = Object.fromEntries(Object.keys(set).map(name => [name, null]));
  const shown = presetOf(look, presets);
  const known = new Set(Object.values(moduleDefineOptions(preset.module)).map(([option]) => option));
  const moved = shown ? Object.fromEntries(Object.entries(look.settings ?? {})
    .filter(([name, value]) => ARRANGEMENT.includes(name) && known.has(name) && value !== (shown.options[name] ?? null))) : {};
  const sound = Object.fromEntries(SOUND_KEYS.map(name => [name, preset.sound?.[name] ?? null]));
  return {
    module: preset.module,
    [preset.module]: { ...cleared, ...preset.options, ...moved },
    ...(preset.palette ? { palette: preset.palette } : {}),
    autogain: preset.autogain,
    sound
  };
}

// The preset a look shows, or null: the same module, its options but for the ARRANGEMENT ones, and its palette. Of
// several (one that only hangs bars-hanging from the top, say) the closest: by those options, palette, autogain and sound.
export function presetOf(look, presets) {
  const settings = look.settings ?? {};
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  let best = null;
  for (const preset of presets) {
    if (preset.module !== look.module || (preset.palette && !samePalette(look.palette, preset.palette))) continue;
    const names = [...new Set([...Object.keys(settings), ...Object.keys(preset.options)])];
    const differing = names.filter(name => !same(settings[name], preset.options[name]));
    if (differing.some(name => !ARRANGEMENT.includes(name))) continue;
    const heard = ['level', 'attack', 'release'].filter(name => !same(look.autogain?.[name], preset.autogain?.[name])).length
      + SOUND_KEYS.filter(name => !same(look.sound?.[name], preset.sound?.[name])).length;
    const distance = differing.length * 10 + (preset.palette ? 0 : 5) + Math.min(heard, 4);
    if (!best || distance < best.distance) best = { preset, distance };
  }
  return best?.preset ?? null;
}

// What makes a look larger, denser or another color but not another look
const SIZES = [...ARRANGEMENT, 'width', 'gap', 'bars', 'outline', 'spread', 'gradient', 'direction', 'color', 'colors', 'outline_color', 'ring_amplify'];

// The preset a look comes closest to, by what sets looks apart (not SIZES) and its palette, then by everything; null
// when none is of its module
export function nearestPreset(look, presets) {
  const settings = look.settings ?? {};
  let best = null;
  for (const preset of presets) {
    if (preset.module !== look.module) continue;
    const differing = [...new Set([...Object.keys(settings), ...Object.keys(preset.options)])]
      .filter(name => JSON.stringify(settings[name] ?? null) !== JSON.stringify(preset.options[name] ?? null));
    const apart = differing.filter(name => !SIZES.includes(name)).length + (preset.palette && !samePalette(look.palette, preset.palette) ? 1 : 0);
    const distance = apart * 100 + differing.length;
    if (!best || distance < best.distance) best = { preset, distance };
  }
  return best?.preset ?? null;
}

// The presets as a field for the web page, in styleFields' form
export function presetFields(look, presets) {
  if (!presets.length || !MODULES.includes(look.module)) return [];
  const current = presetOf(look, presets)?.name ?? 'none';
  const choices = presets.map(preset => ({ name: preset.name, value: preset.name, changes: presetChanges(preset, look, presets) }));
  if (current === 'none') choices.unshift({ name: 'none', value: null, changes: null });
  return [{ group: 'gallery', id: 'gallery', label: 'Gallery look', about: 'A whole look from GLava\'s gallery: its module, settings and colors', current, choices, needs: null, disabled: null }];
}
