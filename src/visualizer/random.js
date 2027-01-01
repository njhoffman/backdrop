// What `backdrop visualizer random` and the menus' randomize share with the daemon (src/display/daemon/Randomizer.js)
export const RANDOM_SETTING = 'visualizer_random';
// The backdrop presets, GLava's gallery of presets and the styles of the lyric text
export const RANDOM_GALLERIES = ['presets', 'glava', 'styles'];
// What the last two were called before 3.145.0, still taken from the command line and a kept setting
const OLD_NAMES = { gallery: 'glava', lyrics: 'styles' };
export const randomName = what => OLD_NAMES[what] ?? what;
// Which presets the random ones are of: the group of the one shown, one group (presetKind), or all
export const RANDOM_FROM = ['shown', 'lyrics', 'visualizer', 'all'];
export const RANDOM_FROM_WORDS = { shown: 'the group shown', lyrics: 'lyrics presets', visualizer: 'visualizer presets', all: 'all presets' };
// Styles can also change along with each random preset, which is how it starts
export const WITH_PRESET = 'preset';
// The choices the menus step through; any number of minutes up to a day can be set from the command line
export const RANDOM_CHOICES = ['off', 'song', 1, 5, 10, 15, 30, 60];
export const randomChoices = what => (what === 'styles' ? ['off', WITH_PRESET, ...RANDOM_CHOICES.slice(1)] : RANDOM_CHOICES);
const MOST_MINUTES = 1440;

// off, song or whole minutes from what was given (preset too for the styles), or null for anything else
export function randomValue(value, what = null) {
  if (value === WITH_PRESET && what === 'styles') return value;
  if (value === 'off' || value === 'song') return value;
  const minutes = typeof value === 'string' && !/^\d+$/.test(value) ? NaN : Number(value);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= MOST_MINUTES ? minutes : null;
}

// The setting as kept, off for what it does not say. monitors has the ones whose own preset changes by itself, apart
// from the preset for every monitor: { MONITOR: mode }, without those that are off.
export function randomModes(kept) {
  const monitors = Object.entries(kept?.monitors ?? {}).map(([name, mode]) => [name, randomValue(mode) ?? 'off']).filter(([, mode]) => mode !== 'off');
  // Kept before 3.145.0, when random presets always took random styles: off there meant only with the presets
  const styles = kept?.styles ?? (kept?.lyrics === 'off' ? null : kept?.lyrics);
  return {
    presets: randomValue(kept?.presets) ?? 'off', glava: randomValue(kept?.glava ?? kept?.gallery) ?? 'off', styles: randomValue(styles, 'styles') ?? WITH_PRESET,
    from: RANDOM_FROM.includes(kept?.from) ? kept.from : 'shown', monitors: Object.fromEntries(monitors)
  };
}

// The mode of a gallery, or of the presets on one monitor
export const randomModeOf = (modes, what, monitor = null) => (monitor === null ? modes[what] : modes.monitors[monitor] ?? 'off');

// The setting with one of its modes changed
export const withRandomMode = (modes, what, mode, monitor = null) =>
  randomModes(monitor === null ? { ...modes, [what]: mode } : { ...modes, monitors: { ...modes.monitors, [monitor]: mode } });

export const randomWords = mode => (mode === WITH_PRESET ? 'with each preset' : Number.isInteger(mode) ? `every ${mode === 1 ? 'minute' : `${mode} minutes`}` : mode === 'song' ? 'every song' : 'off');

// One of names at random, other than the current where there is another; null for none
export function pickOther(names, current, random = Math.random) {
  const others = names.filter(name => name !== current);
  return others[Math.floor(random() * others.length)] ?? null;
}
