// Regions of a monitor for a GLava or projectM instance, as rects in percent; picking one sets the instance's rect. In the
// order the region menu shows them, six a row: the screen and its halves, bars and strips along its sides, thirds, then
// quarters and the two places beside lyrics in the left third (the veil looks' ring and bars)
const box = (x, y, width, height) => ({ x: x && `${x}%`, y: y && `${y}%`, width: `${width}%`, height: `${height}%` });
export const REGIONS = {
  'full screen': box(0, 0, 100, 100),
  'top half': box(0, 0, 100, 50),
  'bottom half': box(0, 50, 100, 50),
  'left half': box(0, 0, 50, 100),
  'right half': box(50, 0, 50, 100),
  center: box(25, 25, 50, 50),

  'top bar': box(0, 0, 100, 25),
  'middle bar': box(0, 37, 100, 26),
  'bottom bar': box(0, 75, 100, 25),
  'left strip': box(0, 0, 25, 100),
  'middle strip': box(37, 0, 26, 100),
  'right strip': box(75, 0, 25, 100),

  'top third': box(0, 0, 100, 33),
  'bottom third': box(0, 67, 100, 33),
  'left third': box(0, 0, 33, 100),
  'middle third': box(33, 0, 34, 100),
  'right third': box(67, 0, 33, 100),
  'wide center': box(10, 20, 80, 60),

  'top left': box(0, 0, 50, 50),
  'top right': box(50, 0, 50, 50),
  'bottom left': box(0, 50, 50, 50),
  'bottom right': box(50, 50, 50, 50),
  'beside lyrics': box(33, 0, 67, 75),
  'below beside lyrics': box(33, 75, 67, 25)
};

// The region a rect is, by name, or null for one of its own
export function regionOf(rect) {
  if (!rect) return null;
  const same = (a, b) => String(a) === String(b);
  const found = Object.entries(REGIONS).find(([, region]) => ['x', 'y', 'width', 'height'].every(key => same(region[key], rect[key])));
  return found ? found[0] : null;
}

// Where a region is, in words ("50% wide, full height, from the middle") and as a small map of the screen, a line per row
const MAP = { columns: 16, rows: 4 };
export function regionAbout(rect) {
  const at = key => Number.parseFloat(rect[key]) || 0;
  const size = (value, whole, word) => (value >= 100 ? `full ${whole}` : `${value}% ${word}`);
  const from = [at('x') ? `${at('x')}% from the left` : null, at('y') ? `${at('y')}% from the top` : null].filter(Boolean);
  return `${[size(at('width'), 'width', 'wide'), size(at('height'), 'height', 'tall'), ...from].join(', ')}`;
}
export function regionMap(rect) {
  const at = key => (Number.parseFloat(rect[key]) || 0) / 100;
  const inside = (index, count, start, length) => (index + 0.5) / count > at(start) && (index + 0.5) / count < at(start) + at(length);
  return Array.from({ length: MAP.rows }, (_, row) => Array.from({ length: MAP.columns }, (__, column) => (
    inside(column, MAP.columns, 'x', 'width') && inside(row, MAP.rows, 'y', 'height') ? '█' : '░')).join(''));
}
