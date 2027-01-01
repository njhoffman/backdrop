import { decode, hex } from '../visualizer/palette.js';
import { countCell, sharesOf } from './colors.js';

// What each item looks like in numbers, measured once: how light, colorful and detailed it is and how it moves. They say
// the same as milkglass's analysis of projectM's presets (its src/analysis.cpp), so a wallpaper and a shader can be compared.
//
// A video is read at three points, eight frames each from the keyframe before it: the frames between a keyframe and an
// exact time take most of the decoding (12 s of CPU against 3 for a 4K video), and brightness came within 0.02 either way.
export const WIDTH = 96;
export const HEIGHT = 54;
const FRAMES = 8;
const POINTS = [0.2, 0.5, 0.8];
// No brighter than this (of 255) is dark
const DARK = 32;
// Motion is told per frame of a video this fast, so that a 60 fps one does not seem calmer
const MOTION_FPS = 30;
// Colors closer than this are one
const NEAR_COLOR = 90;
const TIMEOUT_MS = 60_000;

// Brightness, contrast, dark (the share that is), color (after Hasler and Süsstrunk) and detail of one frame, its
// colors added to bins and, by the share each has, to cells; and its symmetry, left to right, against how alike it is to itself moved aside: an even picture is not
// symmetric for being even
function look(pixels, at, bins, cells) {
  const count = WIDTH * HEIGHT;
  const lumas = new Float64Array(count);
  let light = 0;
  for (let index = 0; index < count; index++) {
    const p = at + index * 3;
    lumas[index] = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
    light += lumas[index] / count;
  }
  let [square, dark, rg, rg2, yb, yb2, edges, mirrored, shifted] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let index = 0; index < count; index++) {
    const p = at + index * 3;
    const [r, g, b] = [pixels[p], pixels[p + 1], pixels[p + 2]];
    const [a, c] = [r - g, 0.5 * (r + g) - b];
    square += (lumas[index] - light) ** 2;
    rg += a; rg2 += a * a; yb += c; yb2 += c * c;
    if (index % WIDTH) edges += Math.abs(lumas[index] - lumas[index - 1]);
    if (index >= WIDTH) edges += Math.abs(lumas[index] - lumas[index - WIDTH]);
    const [x, y] = [index % WIDTH, Math.floor(index / WIDTH)];
    mirrored += Math.abs(lumas[index] - lumas[y * WIDTH + WIDTH - 1 - x]);
    shifted += Math.abs(lumas[index] - lumas[(y + HEIGHT / 3) % HEIGHT * WIDTH + (x + WIDTH / 3) % WIDTH]);
    countCell(cells, r, g, b);
    const top = Math.max(r, g, b);
    if (top < DARK) {
      dark++;
      continue;
    }
    // Gray says less than a color, and a dim one less than a bright
    const weight = (0.3 + (top - Math.min(r, g, b)) / top) * top / 255;
    const key = (r >> 4) << 8 | (g >> 4) << 4 | b >> 4;
    const bin = bins.get(key) ?? { weight: 0, sum: [0, 0, 0] };
    bin.weight += weight;
    [r, g, b].forEach((value, channel) => { bin.sum[channel] += weight * value; });
    bins.set(key, bin);
  }
  const spread = Math.sqrt(Math.max(0, rg2 / count - (rg / count) ** 2) + Math.max(0, yb2 / count - (yb / count) ** 2));
  return { brightness: light / 255, contrast: Math.sqrt(square / count) / 128, dark: dark / count, color: (spread + 0.3 * Math.hypot(rg / count, yb / count)) / 128, detail: edges / count / 255,
    symmetry: shifted < count ? 0 : Math.max(0, 1 - mirrored / shifted) };
}

// How far two frames after each other are apart, 0 to 1
function change(pixels, before, after) {
  const size = WIDTH * HEIGHT * 3;
  let sum = 0;
  for (let index = 0; index < size; index++) sum += Math.abs(pixels[after + index] - pixels[before + index]);
  return sum / size / 255;
}

// Up to four main colors, the most seen first
function mainColors(bins) {
  let left = [...bins.values()].sort((a, b) => b.weight - a.weight);
  const total = left.reduce((sum, bin) => sum + bin.weight, 0);
  const groups = [];
  while (left.length) {
    const first = left[0].sum.map(value => value / left[0].weight);
    const near = bin => Math.hypot(...bin.sum.map((value, channel) => value / bin.weight - first[channel])) <= NEAR_COLOR;
    const group = { weight: 0, sum: [0, 0, 0] };
    for (const bin of left.filter(near)) {
      group.weight += bin.weight;
      bin.sum.forEach((value, channel) => { group.sum[channel] += value; });
    }
    groups.push(group);
    left = left.filter(bin => !near(bin));
  }
  return groups.filter(group => group.weight >= total * 0.05).sort((a, b) => b.weight - a.weight).slice(0, 4)
    .map(group => hex(group.sum.map(value => Math.round(value / group.weight))));
}

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const rounded = value => Math.round(value * 10_000) / 10_000;

// The numbers of frames read at one or more points ([Buffer] of rgb24 frames), moving for a video
export function measureFrames(reads, { fps = null, moving = false } = {}) {
  const size = WIDTH * HEIGHT * 3;
  const bins = new Map();
  const cells = new Map();
  const looks = [];
  const moves = [];
  const jerks = [];
  for (const pixels of reads) {
    const frames = Math.floor(pixels.length / size);
    if (!frames) continue;
    // The first frame says what the others do: eight take a third of a second
    looks.push(look(pixels, 0, bins, cells));
    const steps = Array.from({ length: frames - 1 }, (_, index) => change(pixels, index * size, (index + 1) * size));
    moves.push(...steps);
    jerks.push(...steps.slice(1).map((step, index) => Math.abs(step - steps[index])));
  }
  if (!looks.length) throw new Error('no frame to measure');
  const motion = moves.length ? mean(moves) : 0;
  return {
    ...Object.fromEntries(Object.keys(looks[0]).map(name => [name, rounded(mean(looks.map(item => item[name])))])),
    motion: moving ? rounded(motion * (fps || MOTION_FPS) / MOTION_FPS) : null,
    // How unevenly it moves, against how much
    jerk: moving ? rounded(motion > 0 && jerks.length ? mean(jerks) / motion : 0) : null,
    colors: mainColors(bins),
    // How much of it each color covers (colors.js)
    shares: sharesOf(cells)
  };
}

// An item's numbers, { brightness, contrast, dark, color, detail, symmetry, motion, jerk, colors, shares }; motion and
// jerk are null for an image. Rejects when ffmpeg cannot decode it. signal: ends ffmpeg.
export async function measure(media, { exec = decode, signal } = {}) {
  const moving = media.kind !== 'image';
  const filter = `scale=${WIDTH}:${HEIGHT}:flags=area,format=rgb24`;
  const read = before => exec('nice', ['-n', '19', 'ffmpeg', '-v', 'error', '-threads', '2', ...before, '-i', media.path, '-an',
    ...(moving ? ['-fps_mode', 'passthrough'] : []), '-frames:v', String(moving ? FRAMES : 1), '-vf', filter, '-f', 'rawvideo', 'pipe:1'], { timeout: TIMEOUT_MS, signal });
  if (!moving) return measureFrames([await read([])]);
  const reads = [];
  for (const point of media.duration > 2 ? POINTS : [0]) reads.push(await read(['-noaccurate_seek', '-ss', String((media.duration || 0) * point)]));
  return measureFrames(reads, { fps: media.fps, moving });
}

// What the numbers come to in words, kept as tags (look:dark) so that every tag filter takes them. The limits are from a real
// library (2027-01-01): each holds the outer tenth to quarter of its items.
export const LOOKS = {
  dark: { about: 'Dark on the whole', has: item => item.brightness < 0.25 },
  bright: { about: 'Bright on the whole', has: item => item.brightness > 0.5 },
  gray: { about: 'Gray, or nearly', has: item => item.color < 0.08 },
  colorful: { about: 'Strong or varied colors', has: item => item.color > 0.3 },
  plain: { about: 'Little detail, easy on windows and text over it', has: item => item.detail < 0.025 },
  busy: { about: 'Full of fine detail', has: item => item.detail > 0.09 },
  calm: { about: 'A video that hardly moves', has: item => item.motion !== null && item.motion < 0.0015 },
  lively: { about: 'A video that moves a lot', has: item => item.motion !== null && item.motion > 0.01 },
  jerky: { about: 'A video that moves in jumps', has: item => item.motion !== null && item.motion >= 0.0015 && item.jerk > 0.4 }
};
export const LOOK_PREFIX = 'look:';
export const looksOf = item => Object.keys(LOOKS).filter(name => LOOKS[name].has(item));

// Measures an item and keeps it, for callers to which a failure is no matter (it is tried again by rescan); whether it was
export async function storeMeasure(database, media, { make = measure, logger, signal } = {}) {
  try {
    database.setMeasure(media.id, await make(media, { signal }), media.sha256);
    return true;
  } catch (error) {
    if (!signal?.aborted) logger?.warn('Could not measure an item', { mediaId: media.id, error: error.message });
    return false;
  }
}
