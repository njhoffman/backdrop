// What `backdrop visualizer random` and the menus' randomize share with the daemon (src/display/daemon/Randomizer.js)
export const RANDOM_SETTING = 'visualizer_random';
export const RANDOM_GALLERIES = ['presets', 'gallery', 'lyrics'];
// The choices the menus step through; any number of minutes up to a day can be set from the command line
export const RANDOM_CHOICES = ['off', 'song', 1, 5, 10, 15, 30, 60];
const MOST_MINUTES = 1440;

// off, song or whole minutes from what was given, or null for anything else
export function randomValue(value) {
  if (value === 'off' || value === 'song') return value;
  const minutes = typeof value === 'string' && !/^\d+$/.test(value) ? NaN : Number(value);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= MOST_MINUTES ? minutes : null;
}

// The setting as kept, off for what it does not say. monitors has the ones whose own preset changes by itself, apart
// from the preset for every monitor: { MONITOR: mode }, without those that are off.
export function randomModes(kept) {
  const monitors = Object.entries(kept?.monitors ?? {}).map(([name, mode]) => [name, randomValue(mode) ?? 'off']).filter(([, mode]) => mode !== 'off');
  return { ...Object.fromEntries(RANDOM_GALLERIES.map(what => [what, randomValue(kept?.[what]) ?? 'off'])), monitors: Object.fromEntries(monitors) };
}

// The mode of a gallery, or of the presets on one monitor
export const randomModeOf = (modes, what, monitor = null) => (monitor === null ? modes[what] : modes.monitors[monitor] ?? 'off');

// The setting with one of its modes changed
export const withRandomMode = (modes, what, mode, monitor = null) =>
  randomModes(monitor === null ? { ...modes, [what]: mode } : { ...modes, monitors: { ...modes.monitors, [monitor]: mode } });

export const randomWords = mode => (Number.isInteger(mode) ? `every ${mode === 1 ? 'minute' : `${mode} minutes`}` : mode === 'song' ? 'every song' : 'off');

// One of names at random, other than the current where there is another; null for none
export function pickOther(names, current, random = Math.random) {
  const others = names.filter(name => name !== current);
  return others[Math.floor(random() * others.length)] ?? null;
}
