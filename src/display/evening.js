// Evening out (display.even_out): every wallpaper and projectM preset taken toward the same brightness and color, by what
// was measured of it (src/library/measure.js, milkglass's analysis). even_out is how far, 0 (off) to 100 (all the way, as
// far as the limits let it).

// What it goes toward: a little under the middle of a real library (2027-01-01), so that text and bars stand out
export const EVEN_BRIGHTNESS = 0.35;
export const EVEN_COLOR = 0.25;
// The exponent's limits on a wallpaper (mpv's gamma), past which a picture looks washed out or sinks into black, and those of a
// saturation. Less than GRAY is no color to strengthen: noise, or a tint no one sees
const EXPONENT = [0.55, 2.4];
const SATURATION = [0.5, 1.6];
const GRAY = 0.04;
// A projectM preset's limits: most are dark with bright lines, and stay so
const PRESET_BRIGHTNESS = [0.35, 2];
// mpv's gamma is 8 to the power of gamma / 100, and a color goes to the power of one over that
const MPV_GAMMA = Math.log(8);

const clamp = (value, [low, high]) => Math.min(high, Math.max(low, value));
const toward = (value, target, percent) => value + (target - value) * percent / 100;
const saturationOf = (color, percent) => (color < GRAY ? 1 : clamp(toward(color, EVEN_COLOR, percent) / color, SATURATION));
const within = brightness => Math.min(0.98, Math.max(0.02, brightness));

export const PLAIN = Object.freeze({ gamma: 0, saturation: 0 });

// mpv's gamma and saturation for a wallpaper measured so; as it is without a measure
export function wallpaperLevel(measured, percent = 0, file = '') {
  if (!measured || !(percent > 0)) return PLAIN;
  const brightness = within(measured.brightness);
  const exponent = clamp(Math.log(toward(brightness, EVEN_BRIGHTNESS, percent)) / Math.log(brightness), EXPONENT);
  // mpv has no saturation for pictures kept as red, green and blue
  const colors = /\.(png|gif|bmp)$/i.test(file) ? 0 : Math.round((saturationOf(measured.color, percent) - 1) * 100) || 0;
  return { gamma: Math.round(-Math.log(exponent) / MPV_GAMMA * 100) || 0, saturation: colors };
}

// The same of a projectM preset, as milkglass's `level` takes it: 1 and 1 are as drawn
export function presetLevel(numbers, percent = 0) {
  if (!Number.isFinite(numbers?.brightness) || !Number.isFinite(numbers?.color) || !(percent > 0)) return { brightness: 1, saturation: 1 };
  const shown = within(numbers.brightness);
  const wanted = toward(shown, EVEN_BRIGHTNESS, percent);
  const brightness = wanted <= shown ? wanted / shown : Math.log(1 - wanted) / Math.log(1 - shown);
  const round = value => Math.round(value * 100) / 100;
  return { brightness: round(clamp(brightness, PRESET_BRIGHTNESS)), saturation: round(saturationOf(numbers.color, percent)) };
}

const exponentOf = gamma => Math.exp(-MPV_GAMMA * gamma / 100);

const levelled = new WeakMap();

// A sample of a wallpaper (palette.js: its pixels one after the other, three bytes each) as mpv shows it at a level. Kept with
// the sample, since a veil and every visualizer ask for it
export function levelSample(sample, { gamma, saturation } = PLAIN) {
  if (!gamma && !saturation) return sample;
  const key = `${gamma},${saturation}`;
  if (levelled.get(sample)?.key === key) return levelled.get(sample).sample;
  const exponent = exponentOf(gamma);
  const share = 1 + saturation / 100;
  const pixels = new Uint8Array(sample.pixels.length);
  for (let at = 0; at + 2 < pixels.length; at += 3) {
    const gray = 0.2126 * sample.pixels[at] + 0.7152 * sample.pixels[at + 1] + 0.0722 * sample.pixels[at + 2];
    for (let channel = at; channel < at + 3; channel++) {
      pixels[channel] = Math.round(255 * (Math.min(255, Math.max(0, gray + (sample.pixels[channel] - gray) * share)) / 255) ** exponent);
    }
  }
  const made = { ...sample, pixels };
  levelled.set(sample, { key, sample: made });
  return made;
}

// What a dim (0 to 100) comes to at a level: mpv darkens first, and the gamma goes over that
export const levelDim = (dim, { gamma } = PLAIN) => (gamma ? 100 * (1 - (1 - dim / 100) ** exponentOf(gamma)) : dim);

// display.even_out in a word
export const evenWords = percent => (percent > 0 ? `${percent}%` : 'off');
