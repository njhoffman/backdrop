import { presetOf } from './galleryPresets.js';
import { lyricLookOf, lyricLooks } from './lyricLooks.js';
import { instanceLook, lookInstances } from './settings.js';

// The names of the looks in force for one look (options: its preset and live changes): the preset, each GLava
// instance's gallery look, and the lyrics gallery's look, null or left out where none is selected. gallery: GLava's
// gallery presets as readPresets gives them.
export function selectedLooks(section, options, { gallery = [], looks = lyricLooks(section) } = {}) {
  const shown = lookInstances(section, options).filter(item => item.visible);
  const visualizers = shown.filter(item => item.engine === 'glava').map(item => presetOf(instanceLook(section, options, item.name), gallery)?.name).filter(Boolean);
  const lyrics = shown.filter(item => item.engine === 'sleeve').map(item => lyricLookOf(section, options, item.name, looks)).find(name => name && name !== 'custom') ?? null;
  return { preset: options.preset ?? null, visualizers: [...new Set(visualizers)], lyrics };
}

// As lines for the info label: [what it is, its name]
export function lookLines({ preset, visualizers, lyrics }) {
  return [...(preset ? [['preset', preset]] : []), ...visualizers.map(name => ['visualizer', name]), ...(lyrics ? [['lyrics', lyrics]] : [])];
}
