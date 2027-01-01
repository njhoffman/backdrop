// The colors a picture has, by how much of it each covers, and the words that name them: `dark blue`, `pastel`,
// `dark blue + dark green`. Each pixel falls into a cell by its hue, lightness and chroma in OKLCH, where the same lightness
// looks as light in every hue (a yellow and a blue of one HSL lightness do not). Only the cells' shares are kept
// (measures.shares), so what a word takes in can change without reading the files again, as long as the limits below stay.

// Where each hue ends, in OKLCH degrees; the last goes on over 0. From HSL 15, 45, 65, 90, 150, 195, 250, 285 and 345
const HUES = [['red', 38], ['orange', 88], ['yellow', 114], ['lime', 132], ['green', 157], ['teal', 224], ['blue', 282], ['violet', 317], ['pink', 372]];
const PINK_END = 12;
// Lightness 0 to 1 and chroma, each cell going up to its limit; under the first chroma there is no hue to speak of
const LIGHT = [0.25, 0.45, 0.55, 0.65, 0.75, 0.9, Infinity];
const CHROMA = [0.03, 0.09, 0.13, 0.16, Infinity];
const TINY = 0.002;

const linear = Float64Array.from({ length: 256 }, (_, value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));

// { l, c, h } of a color of three bytes
export function oklch(red, green, blue) {
  const [r, g, b] = [linear[red], linear[green], linear[blue]];
  const long = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const medium = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const short = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short;
  const yellow = 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short;
  return { l: 0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short, c: Math.hypot(a, yellow), h: (Math.atan2(yellow, a) * 180 / Math.PI + 360) % 360 };
}

const band = (limits, value) => limits.findIndex(limit => value < limit);

// A color's cell: hue.lightness.chroma, with `none` for the hue of a gray
export function cellOf(red, green, blue) {
  const { l, c, h } = oklch(red, green, blue);
  const chroma = band(CHROMA, c);
  const hue = chroma === 0 ? 'none' : h < PINK_END ? 'pink' : HUES.find(([, end]) => h < end)[0];
  return `${hue}.${band(LIGHT, l)}.${chroma}`;
}

// Cells for one color in 4,096: a picture asks for the same ones over and over
const cells = new Map();
export function countCell(counts, red, green, blue) {
  const key = (red >> 4) << 8 | (green >> 4) << 4 | blue >> 4;
  let cell = cells.get(key);
  if (!cell) cells.set(key, cell = cellOf((red & 0xf0) + 8, (green & 0xf0) + 8, (blue & 0xf0) + 8));
  counts.set(cell, (counts.get(cell) ?? 0) + 1);
}

// Counted cells as { cell: share of the picture }, without the smallest
export function sharesOf(counts) {
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  return Object.fromEntries([...counts].map(([cell, count]) => [cell, Math.round(count / total * 10_000) / 10_000])
    .filter(([, share]) => share >= TINY).sort((a, b) => b[1] - a[1]));
}

// A word takes in the cells whose hue is one of hues (any color without, but never a gray), from lightness band light[0]
// to light[1] and chroma band chroma[0] to chroma[1]
const hue = (name, about, swatch) => [name, { group: 'hue', hues: [name], about, swatch }];
export const COLOR_WORDS = Object.fromEntries([
  hue('red', 'Warm reds and corals', '#d9412f'), hue('orange', 'Oranges and ambers', '#e8902a'), hue('yellow', 'Yellows and golds', '#e6cf3a'),
  hue('lime', 'Chartreuse and lime', '#a5d63a'), hue('green', 'Greens', '#35a852'), hue('teal', 'Teals and cyans', '#23a8a5'),
  hue('blue', 'Sky and true blues', '#3478d8'), hue('violet', 'Indigos and violets', '#7f55d4'), hue('pink', 'Magentas and pinks', '#d9489f'),
  ['warm', { group: 'mix', hues: ['red', 'orange', 'yellow'], about: 'Reds, oranges and yellows', swatch: '#e2703a' }],
  ['cool', { group: 'mix', hues: ['green', 'teal', 'blue', 'violet'], about: 'Greens to violets', swatch: '#3a8fc0' }],
  ['brown', { group: 'mix', hues: ['red', 'orange'], light: [1, 2], chroma: [1, 2], about: 'Browns', swatch: '#7d5535' }],
  ['black', { group: 'neutral', hues: ['none'], light: [0, 0], about: 'Blacks and charcoals', swatch: '#17181a' }],
  ['gray', { group: 'neutral', hues: ['none'], light: [1, 5], about: 'Grays', swatch: '#85888c' }],
  ['white', { group: 'neutral', hues: ['none'], light: [6, 6], about: 'Whites and off-whites', swatch: '#f6f4ef' }],
  ['dark', { group: 'tone', light: [0, 1], about: 'Dark but not gray' }],
  ['jewel', { group: 'tone', light: [1, 2], chroma: [3, 4], about: 'Deep and rich, as ruby or emerald' }],
  ['muted', { group: 'tone', light: [2, 4], chroma: [1, 1], about: 'Dusty, with little color in them' }],
  ['earth', { group: 'tone', hues: ['red', 'orange', 'yellow', 'lime'], light: [1, 4], chroma: [1, 2], about: 'Clay, sand, olive and wood' }],
  ['pastel', { group: 'tone', light: [5, 6], chroma: [1, 2], about: 'Pale and soft' }],
  ['neon', { group: 'tone', light: [4, 6], chroma: [4, 4], about: 'Bright and glowing' }]
]);

const takesIn = ({ hues, light = [0, LIGHT.length - 1], chroma = [0, CHROMA.length - 1] }, [name, l, c]) => (hues ? hues.includes(name) : name !== 'none')
  && l >= light[0] && l <= light[1] && c >= chroma[0] && c <= chroma[1];

// `dark blue + dark green` as lists of words, each list naming one color; throws for a word that names none
export function parseColors(text) {
  const colors = String(text).toLowerCase().split('+').map(part => part.trim().split(/\s+/).filter(Boolean));
  for (const words of colors) {
    if (!words.length) throw new Error('a color on both sides of +');
    for (const word of words) {
      if (!Object.hasOwn(COLOR_WORDS, word)) throw new Error(`no color or measure "${word}" (colors: ${Object.keys(COLOR_WORDS).join(', ')})`);
    }
  }
  return colors;
}

const parsed = new Map();

// How much of a picture ({ cell: share }) is of the colors named, each part of it counted once; 0 without shares
export function colorShare(shares, text) {
  if (!shares) return 0;
  if (!parsed.has(text)) parsed.set(text, parseColors(text));
  const colors = parsed.get(text);
  let sum = 0;
  for (const [cell, share] of Object.entries(shares)) {
    const [name, l, c] = cell.split('.');
    if (colors.some(words => words.every(word => takesIn(COLOR_WORDS[word], [name, Number(l), Number(c)])))) sum += share;
  }
  return Math.min(1, Math.round(sum * 10_000) / 10_000);
}

// What a picture is mostly of, for its details: { name, share, swatch } per hue and gray, the most first
export function mainShares(shares, { least = 0.05 } = {}) {
  return Object.entries(COLOR_WORDS).filter(([, word]) => ['hue', 'neutral'].includes(word.group))
    .map(([name, { swatch }]) => ({ name, share: colorShare(shares, name), swatch })).filter(({ share }) => share >= least).sort((a, b) => b.share - a.share);
}
