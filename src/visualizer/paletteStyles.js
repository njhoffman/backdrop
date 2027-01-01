import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { GLAVA_FEATURES, MODE_FEATURES, glavaAtLeast } from './GlavaVisualizer.js';
import { MODULES, PALETTE_MAX_COLORS, PALETTE_MODES } from './settings.js';

// GLava's palette modes and the color styles it installs (glava 1.48), for the rofi menu's colors and the web
// Visualizer page. A style is a file of a title and a few defines, which backdrop turns into its own settings.

// The palette modes that turn over palette.period
export const PERIOD_MODES = ['cycle', 'hue', 'drift', 'flow'];
const PERIODS = ['5', '10', '20', '30', '60', '120'];
// What the module options a style may set are without one (halo's glow is on by default)
const EXTRA_DEFAULTS = { bloom: module => (module === 'halo' ? 40 : 0), beat_flash: () => 0, drift: () => 'random' };

// The modes a glava of this version draws
export function paletteModes(version) {
  return PALETTE_MODES.filter(mode => glavaAtLeast(version, GLAVA_FEATURES[MODE_FEATURES[mode] ?? 'palettes']));
}

// Where styles are: glava's installed ones, then the user's own from its gallery, which win by name (only ever read)
function styleDirs() {
  const data = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share');
  const config = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return ['/usr/share/glava/styles', '/usr/local/share/glava/styles', path.join(data, 'glava/styles'), path.join(config, 'glava/gallery/styles')];
}

// One style file as { name, title, kind, mode, colors, period, extras }, or null when it is none that backdrop can show
export function parseStyle(name, text) {
  const comment = key => new RegExp(`^#\\s*${key}:\\s*(.+?)\\s*$`, 'm').exec(text)?.[1] ?? null;
  const defines = Object.fromEntries([...text.matchAll(/^-D\s*([A-Z_]+)=(.*?)\s*$/gm)].map(([, key, value]) => [key, value]));
  const mode = defines.COLOR_MODE?.toLowerCase();
  const colors = (defines.PALETTE ?? '').split(',').map(item => item.trim().toLowerCase());
  if (!PALETTE_MODES.includes(mode) || colors.length > PALETTE_MAX_COLORS || !colors.every(item => /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(item))) return null;
  const number = (key, max) => {
    const value = Number(defines[key]);
    return defines[key] !== undefined && value >= 0 && value <= max ? value : null;
  };
  const extras = { bloom: number('BLOOM', 100), beat_flash: number('BEAT_FLASH', 1), drift: { 0: 'random', 1: 'palette' }[defines.DRIFT_STOPS] ?? null };
  if (!Number.isInteger(extras.bloom)) extras.bloom = null;
  return {
    name, title: comment('title') ?? name, kind: comment('kind'), mode, colors: colors.map(item => item.slice(0, 7)),
    period: number('PALETTE_PERIOD', Infinity) || null,
    extras: Object.fromEntries(Object.entries(extras).filter(([, value]) => value !== null))
  };
}

// The styles a glava of this version draws, by name
export async function readStyles(version, dirs = styleDirs()) {
  const modes = paletteModes(version);
  if (!modes.length) return [];
  const found = new Map();
  for (const dir of dirs) {
    const files = await fs.readdir(dir).catch(() => []);
    for (const file of files.filter(item => item.endsWith('.style')).sort()) {
      const name = file.slice(0, -'.style'.length);
      const style = parseStyle(name, await fs.readFile(path.join(dir, file), 'utf8').catch(() => ''));
      if (style && modes.includes(style.mode)) found.set(name, style);
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// The style a look (instanceLook) shows, or null
export function styleOf(look, styles) {
  const { source, mode, colors } = look.palette;
  if (source !== 'config' || !mode || !Array.isArray(colors)) return null;
  const same = styles.filter(style => style.mode === mode && style.colors.join() === colors.join().toLowerCase());
  return same.find(style => Object.entries(style.extras).every(([name, value]) => look.settings?.[name] === value)) ?? same[0] ?? null;
}

// The live changes that give a look a style: its palette, and the module's options it sets. What the style in force set
// and this one does not goes back to the module's default.
export function styleChanges(style, look, styles) {
  const dropped = Object.keys(styleOf(look, styles)?.extras ?? {}).filter(name => !(name in style.extras));
  const extras = { ...Object.fromEntries(dropped.map(name => [name, EXTRA_DEFAULTS[name](look.module)])), ...style.extras };
  return {
    palette: { source: 'config', mode: style.mode, colors: style.colors, ...(style.period ? { period: style.period } : {}) },
    ...(Object.keys(extras).length ? { [look.module]: extras } : {})
  };
}

// Fixed colors picked for a look: a style's palette would cover them, so it goes
export function fixedPalette(look) {
  return { source: 'config', ...(look.palette.colors ? { colors: null, mode: null } : {}) };
}

// The styles, the mode and its period as fields for the web page, in styleFields' form
export function paletteFields(look, version, styles) {
  const modes = paletteModes(version);
  if (!modes.length || !MODULES.includes(look.module)) return [];
  const field = (id, label, about, current, choices) => {
    if (!choices.some(choice => choice.name === current)) choices.unshift({ name: current, value: null, changes: null });
    return { group: 'palette', id, label, about, current, choices, needs: null, disabled: null };
  };
  const fixed = look.palette.source === 'config';
  const mode = fixed ? look.palette.mode ?? 'off' : 'off';
  return [
    ...(styles.length ? [field('style', 'Style', 'One of GLava\'s color styles: several colors and how they move', styleOf(look, styles)?.name ?? 'none',
      styles.map(style => ({ name: style.name, value: style.name, changes: styleChanges(style, look, styles) })))] : []),
    field('palette_mode', 'Mode', 'How GLava spreads the fixed colors over what it draws', mode, ['off', ...modes].map(name => ({ name, value: name, changes: { palette: { source: 'config', mode: name === 'off' ? null : name } } }))),
    ...(PERIOD_MODES.includes(mode) ? [field('palette_period', 'Period in seconds', 'How long the colors take to come round', String(look.palette.period ?? 30),
      PERIODS.map(name => ({ name, value: Number(name), changes: { palette: { period: Number(name) } } })))] : [])
  ];
}
