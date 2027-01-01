// What `backdrop visualizer random` and the menus' randomize share with the daemon (src/display/daemon/Randomizer.js)
export const RANDOM_SETTING = 'visualizer_random';
// What J and K chose for the keys to change (daemon/KeyTargets.js), over what is random; made random, something else takes its place
export const TARGET_SETTING = 'keys_target';
// The backdrop presets, GLava's gallery of presets, the styles of the lyric text and the backgrounds
export const RANDOM_GALLERIES = ['presets', 'glava', 'styles', 'backgrounds'];
// What GLava's and the styles were called before 3.145.0, still taken from the command line and a kept setting
const OLD_NAMES = { gallery: 'glava', lyrics: 'styles' };
const oldName = what => Object.keys(OLD_NAMES).find(old => OLD_NAMES[old] === what);
export const randomName = what => OLD_NAMES[what] ?? what;
// The choices the menus step through; any number of minutes up to a day can be set from the command line
export const RANDOM_CHOICES = ['off', 'song', 1, 5, 10, 15, 30, 60];
const MOST_MINUTES = 1440;

// off, song or whole minutes from what was given or null for anything else
export function randomValue(value) {
  if (value === 'off' || value === 'song') return value;
  const minutes = typeof value === 'string' && !/^\d+$/.test(value) ? NaN : Number(value);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= MOST_MINUTES ? minutes : null;
}

// The setting as kept, off for what it does not say. One thing changes at a time: of several kept on, as before 3.154.0, the first
// in RANDOM_GALLERIES. monitors has the ones whose own preset changes by itself, apart
// from the preset for every monitor: { MONITOR: mode }, without those that are off.
export function randomModes(kept) {
  const monitors = Object.entries(kept?.monitors ?? {}).map(([name, mode]) => [name, randomValue(mode) ?? 'off']).filter(([, mode]) => mode !== 'off');
  let taken = false;
  const modes = {};
  for (const what of RANDOM_GALLERIES) {
    const mode = taken ? 'off' : randomValue(kept?.[what] ?? kept?.[oldName(what)]) ?? 'off';
    modes[what] = mode;
    taken ||= mode !== 'off' || (what === 'presets' && monitors.length > 0);
  }
  return { ...modes, monitors: Object.fromEntries(monitors) };
}

// The mode of a gallery, or of the presets on one monitor
export const randomModeOf = (modes, what, monitor = null) => (monitor === null ? modes[what] : modes.monitors[monitor] ?? 'off');

// The setting with one of its modes changed. Turned on, it takes the place of what else changed; the presets for every monitor and a
// monitor's own are one thing.
export function withRandomMode(modes, what, mode, monitor = null) {
  const others = mode === 'off' ? modes : what === 'presets' ? { presets: modes.presets, monitors: modes.monitors } : {};
  return randomModes(monitor === null ? { ...others, [what]: mode } : { ...others, monitors: { ...others.monitors, [monitor]: mode } });
}

// What changes by itself there, or null for nothing
export const randomThing = modes => (modes.presets !== 'off' || Object.keys(modes.monitors).length ? 'presets' : RANDOM_GALLERIES.find(what => modes[what] !== 'off') ?? null);

export const randomWords = mode => (Number.isInteger(mode) ? `every ${mode === 1 ? 'minute' : `${mode} minutes`}` : mode === 'song' ? 'every song' : 'off');

// One of names at random, other than the current where there is another; null for none
export function pickOther(names, current, random = Math.random) {
  const others = names.filter(name => name !== current);
  return others[Math.floor(random() * others.length)] ?? null;
}
