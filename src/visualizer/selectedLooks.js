import { strengthOf } from './palette.js';
import { nearestPreset, presetOf } from './galleryPresets.js';
import { lyricLookOf, lyricLooks } from './lyricLooks.js';
import { instanceLook, lookInstances } from './settings.js';
import { slotOn, slotsOf, veilOf } from './slots.js';

// The names of the looks in force for one look (options: its preset and live changes): the preset, each GLava
// instance's gallery look, and the saved lyrics look, null or left out where none is selected. gallery: GLava's
// gallery presets as readPresets gives them. named: a GLava look that is no gallery one goes by
// the one it comes closest to, as "halo-nova (changed)".
export function selectedLooks(section, options, { gallery = [], looks = lyricLooks(section), named = false } = {}) {
  const shown = lookInstances(section, options).filter(item => item.visible);
  const visualizers = shown.filter(item => item.engine === 'glava').map(item => {
    const look = instanceLook(section, options, item.name);
    return presetOf(look, gallery)?.name ?? (named ? `${nearestPreset(look, gallery)?.name ?? look.module} (changed)` : null);
  }).filter(Boolean);
  const lyrics = shown.filter(item => item.engine === 'sleeve').map(item => lyricLookOf(section, options, item.name, looks)).find(name => name && name !== 'custom') ?? null;
  return { preset: options.preset ?? null, visualizers: [...new Set(visualizers)], lyrics };
}

// As lines for the info label: [what it is, its name]
export function lookLines({ preset, visualizers, lyrics }) {
  return [...(preset ? [['preset', preset]] : []), ...visualizers.map(name => ['visualizer', name]), ...(lyrics ? [['lyrics', lyrics]] : [])];
}

// What a look has for its background, as the customize menu names it, with its strength when that is not full and the name does
// not say it: "cover swirl 60%"; null for the wallpaper itself
export function veilName(section, options) {
  const slot = slotsOf(lookInstances(section, options)).find(item => item.slot === 'veil');
  const look = slot?.instance ? instanceLook(section, options, slot.instance) : null;
  if (!slotOn(slot, look)) return null;
  const { background } = look.sleeve;
  const strength = String(background).startsWith('#') ? 1 : strengthOf(background) ?? 1;
  return `${veilOf(look.sleeve)}${strength < 1 ? ` ${Math.round(strength * 100)}%` : ''}`;
}
