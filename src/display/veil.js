// The veil (display.veil): how bright whatever is the background may get, a wallpaper, a cover, a picture of the artist or a
// projectM preset. A brighter one is darkened until its bright end is there, in proportion, as under a black veil; one that is
// not shows as it is. Each background does it itself (mpv's contrast, sleeve's --art-dim, milkglass's `level`), so it never
// lies over lyrics or visualizers.

// The most the bright end may show, as luma from 0 to 1. White text has a contrast of 5 to 1 over medium's
export const VEIL_LIMITS = { off: 1, light: 0.62, medium: 0.44, strong: 0.28 };
export const VEIL_LEVELS = Object.keys(VEIL_LIMITS);
// A tenth of the pixels may be brighter, so that a small highlight does not darken everything
const BRIGHT_SHARE = 0.9;
// Where only the average is known: what it is of the bright end in a middling picture
const MEAN_SHARE = 0.65;
// How far a normal spread's bright end is over its average, for a measure's contrast (its deviation over a half)
const SPREAD = 0.64;

const limitOf = level => VEIL_LIMITS[level] ?? 1;
const known = new WeakMap();

// The bright end of a sample (palette.js: its pixels one after the other, three bytes each), kept with it
export function brightEnd(sample) {
  if (known.has(sample)) return known.get(sample);
  const { pixels } = sample;
  const lumas = [];
  for (let at = 0; at + 2 < pixels.length; at += 3) lumas.push((0.2126 * pixels[at] + 0.7152 * pixels[at + 1] + 0.0722 * pixels[at + 2]) / 255);
  lumas.sort((a, b) => a - b);
  const bright = lumas.length ? lumas[Math.min(lumas.length - 1, Math.floor(lumas.length * BRIGHT_SHARE))] : null;
  known.set(sample, bright);
  return bright;
}

// The bright end by an item's measure (src/library/measure.js), until its picture is sampled
export const measuredBright = measured => (Number.isFinite(measured?.brightness) ? Math.min(1, measured.brightness + SPREAD * (measured.contrast ?? 0)) : null);

// The dim (0 to 100) that takes a bright end down to the level's limit: 0 for one that is there already, or not known
export function veilDim(bright, level) {
  const limit = limitOf(level);
  return Number.isFinite(bright) && bright > limit ? Math.round(100 * (1 - limit / bright)) : 0;
}

// The share of its light a picture keeps when only its average is known, 1 for all
export function veilShare(mean, level) {
  const limit = limitOf(level);
  if (limit >= 1 || !(mean > limit * MEAN_SHARE)) return 1;
  return Math.round(100 * limit * MEAN_SHARE / mean) / 100;
}
