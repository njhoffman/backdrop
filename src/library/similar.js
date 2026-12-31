import { decode } from '../visualizer/palette.js';

// Near duplicates: the same picture at another size, encoding or shape, which the content hash cannot tell. Each item
// gets a fingerprint, difference hashes (dHash) of one frame, and pairs whose hashes are close are listed by
// `backdrop doctor`. Nothing is merged or skipped by itself.
//
// 256 bits rather than the usual 64: over the 152 images of a real library (2026-12-31), 64 bits put unrelated
// landscapes 4 apart, closer than a photo and its own crop at 7. With 256, copies at another size or encoding were at
// most 24 apart and unrelated ones 45 or more.
const SIZE = 16;
const WORDS = SIZE * SIZE / 32;
export const NEAR = 28;

// A wallpaper's crop is the middle of the original at another shape, so an item is hashed whole and cropped to each
// common shape: a crop's whole picture is then its original's hash at that shape. Other crops are not found.
export const SHAPES = [21 / 9, 16 / 9, 16 / 10, 3 / 2, 4 / 3];
// Within this of a common shape counts as that one (1366x768)
const SHAPE_SLACK = 0.02;
// Pictures with less contrast than this (standard deviation of the gray levels) hash to noise: black or fog
const MIN_CONTRAST = 6;
// Re-encodes of a video keep its length to within this many seconds
const DURATION_SLACK = 1;

// The frame hashed: a video's middle one
function frameAt(media) {
  return media.kind === 'image' ? [] : ['-ss', String((media.duration || 2) / 2)];
}

function hashBits(pixels, offset) {
  const words = new Uint32Array(WORDS);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const at = offset + y * (SIZE + 1) + x;
      const bit = y * SIZE + x;
      if (pixels[at] > pixels[at + 1]) words[bit >> 5] |= 1 << (bit & 31);
    }
  }
  return [...words].map(word => (word >>> 0).toString(16).padStart(8, '0')).join('');
}

function contrast(pixels, length) {
  let sum = 0;
  let squares = 0;
  for (let at = 0; at < length; at++) {
    sum += pixels[at];
    squares += pixels[at] ** 2;
  }
  return Math.sqrt(squares / length - (sum / length) ** 2);
}

// An item's fingerprint: its hash whole and at each of SHAPES (turned for portrait ones), joined by dots; '' for a
// picture too plain to compare. Rejects when ffmpeg cannot decode it.
export async function fingerprint(media, { exec = decode } = {}) {
  const portrait = media.height > media.width;
  const crops = ['null', ...SHAPES.map(shape => {
    const ratio = portrait ? 1 / shape : shape;
    return `crop='min(iw,ih*${ratio})':'min(ih,iw/${ratio})'`;
  })];
  const labels = letter => crops.map((_, index) => `[${letter}${index}]`);
  const [cut, made] = [labels('a'), labels('b')];
  // Scaled down once first, so the crops cost nothing
  const filter = [`[0:v]scale=640:640:force_original_aspect_ratio=decrease:flags=area,split=${crops.length}${cut.join('')}`,
    ...crops.map((crop, index) => `${cut[index]}${crop},scale=${SIZE + 1}:${SIZE}:flags=area,format=gray${made[index]}`),
    `${made.join('')}vstack=inputs=${crops.length}[out]`].join(';');
  const pixels = await exec('nice', ['-n', '19', 'ffmpeg', '-v', 'error', ...frameAt(media), '-i', media.path,
    '-filter_complex', filter, '-map', '[out]', '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'], { timeout: 60_000 });
  const each = (SIZE + 1) * SIZE;
  if (pixels.length < each * crops.length) throw new Error(`ffmpeg returned ${pixels.length} bytes for a fingerprint`);
  if (contrast(pixels, each) < MIN_CONTRAST) return '';
  return crops.map((_, index) => hashBits(pixels, index * each)).join('.');
}

function bitsApart(a, b) {
  let count = 0;
  for (let index = 0; index < WORDS; index++) {
    let word = a[index] ^ b[index];
    word -= (word >>> 1) & 0x55555555;
    word = (word & 0x33333333) + ((word >>> 2) & 0x33333333);
    count += Math.imul((word + (word >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
  }
  return count;
}

function shapeOf({ width, height }) {
  const ratio = Math.max(width, height) / Math.min(width, height);
  return SHAPES.findIndex(shape => Math.abs(ratio / shape - 1) <= SHAPE_SLACK);
}

// The pairs that look the same among items ({ id, kind, width, height, duration, fingerprint }), closest first:
// [{ larger, smaller, apart }], larger having more pixels (the older of two the same size)
export function similarPairs(items, near = NEAR) {
  const parsed = items.filter(item => item.fingerprint).map(item => ({
    item, still: item.kind === 'image', portrait: item.height > item.width, shape: shapeOf(item),
    hashes: item.fingerprint.split('.').map(hash => Uint32Array.from(hash.match(/.{8}/g), word => parseInt(word, 16)))
  })).filter(({ hashes }) => hashes.length === SHAPES.length + 1);
  const pairs = [];
  for (let first = 0; first < parsed.length; first++) {
    for (let second = first + 1; second < parsed.length; second++) {
      const [a, b] = [parsed[first], parsed[second]];
      if (a.still !== b.still || a.portrait !== b.portrait) continue;
      if (!a.still && !(Math.abs(a.item.duration - b.item.duration) <= DURATION_SLACK)) continue;
      let apart = a.shape === b.shape ? bitsApart(a.hashes[0], b.hashes[0]) : Infinity;
      for (const shape of new Set([a.shape, b.shape])) if (shape >= 0) apart = Math.min(apart, bitsApart(a.hashes[shape + 1], b.hashes[shape + 1]));
      if (apart > near) continue;
      const [larger, smaller] = [a.item, b.item].sort((x, y) => y.width * y.height - x.width * x.height || x.id - y.id);
      pairs.push({ larger, smaller, apart });
    }
  }
  return pairs.sort((x, y) => x.apart - y.apart || x.larger.id - y.larger.id);
}

// Fingerprints an item's file and stores it; a file ffmpeg cannot decode is only logged, and `backdrop rescan` tries
// it again. Returns whether it was stored.
export async function storeFingerprint(database, media, { make = fingerprint, logger } = {}) {
  try {
    database.setFingerprint(media.id, await make(media), media.sha256);
    return true;
  } catch (error) {
    logger?.warn('Could not fingerprint an item for near duplicates', { mediaId: media.id, error: error.message });
    return false;
  }
}
