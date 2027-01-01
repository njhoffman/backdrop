import { execFile } from 'node:child_process';
import { bounded, connect, closeClient, OVERLAY_PROPERTY, X11 } from './x11.js';

// The info label's drawing (src/display/daemon/InfoLabel.js): pieces of text drawn by ffmpeg, set out in lines on a dark
// rounded backing, and shown in a window of backdrop's own, one per monitor. The window is marked as an overlay, so the
// daemon stacks it right above the visualizers and below every other window, and takes no clicks.

const DIM_COLOR = '0x9aa4b2';
const NOTE_COLOR = '0x727d8c';
const NUMBER_COLOR = '0x9ee6a0';
const NAME_COLORS = { preset: '0xffd166', visualizer: '0x5ff4ff', lyrics: '0xff8fd8', background: '0xc3b4ff', veil: '0xc3b4ff', limited: '0xffb05c' };
// The machine's figures: the word before each, and the room it takes in font sizes
// A key of the panel of keys, its box when lit, and the room for each
const KEY_COLOR = '0xffd166';
const LIT_TEXT = '0x0a0d12';
const WORDS_COLOR = '0xd5dbe5';
const LIT_BOXES = { done: [0x9e, 0xe6, 0xa0], failed: [0xff, 0x7b, 0x72] };
const KEY_ROOM = 1.7;
const KEY_COLUMNS = 4;
// Where the rating and the name of what the keys can change start, in font sizes
const TARGET_ROOMS = [8.5, 13];
// The preset panel's: its name, the room before a fact, and its bars and swatches, in font sizes
const TITLE_COLOR = '0xffd166';
const FACT_ROOM = 6;
const BAR = { width: 11, height: 0.4, full: [0x00, 0xd7, 0xaf, 255], empty: [0xd5, 0xdb, 0xe5, 56] };
const SWATCH = { width: 2.4, height: 0.95, apart: 0.4 };
const FIGURES = { cpu: ['cpu', 2.2], gpu: ['gpu', 2.3], memory: ['mem', 2.9] };
const BACKING = { red: 10, green: 13, blue: 18, alpha: 0.62 };
const RENDER_TIMEOUT_MS = 15_000;
const BYTES = 4;

// The sizes for a monitor: text that reads the same on any height (20 px on 1440)
export function labelSizes(monitor) {
  const font = Math.max(12, Math.round(monitor.height / 72));
  return { font, line: Math.round(font * 1.5), pad: Math.round(font * 0.75), radius: Math.round(font * 0.6), margin: Math.round(font * 1.2), column: Math.round(font * 5.4),
    // Where the numbers of the frame rates end, how far apart two pieces stand, and the room for a figure after its word
    number: Math.round(font * 6.6), gap: Math.round(font * 0.5), figure: Math.round(font * 3.4),
    // A digit's width in Sans, the same for every one
    digit: Math.round(font * 0.572) };
}

// A drawtext value as its filter takes it: no quote can end it, and a colon ends no option
const filterText = text => `'${String(text).replace(/[\0-\x1f]/g, ' ').replace(/\\/g, '/').replace(/'/g, '’').replace(/:/g, '\\:')}'`;

// ffmpeg's arguments to draw pieces of text ({ text, color }), one under another, as raw RGBA on a
// transparent canvas
export function textArguments(pieces, sizes) {
  const canvas = { width: sizes.font * 60, height: sizes.line * pieces.length };
  const filters = pieces.map(({ text, color }, row) => `drawtext=expansion=none:font=Sans:fontsize=${sizes.font}:fontcolor=${color}:x=0:y=${row * sizes.line}+(${sizes.line}-${sizes.font})/2-${Math.round(sizes.font / 6)}:y_align=font:text=${filterText(text)}`);
  return {
    ...canvas,
    args: ['-v', 'error', '-f', 'lavfi', '-i', `color=c=black@0:s=${canvas.width}x${canvas.height},format=rgba,${filters.join(',')}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']
  };
}

// The shuffle icon, two crossing paths with arrowheads in a square of 1, drawn here since the fonts that have one differ
const SHUFFLE_COLOR = [0xff, 0xb0, 0x5c];
const SHUFFLE_STROKES = [
  [[0.04, 0.24], [0.26, 0.24], [0.66, 0.76], [0.94, 0.76]], [[0.04, 0.76], [0.26, 0.76], [0.38, 0.6]], [[0.54, 0.4], [0.66, 0.24], [0.94, 0.24]],
  [[0.76, 0.06], [0.95, 0.24], [0.76, 0.42]], [[0.76, 0.58], [0.95, 0.76], [0.76, 0.94]]
];
const SHUFFLE_WIDTH = 0.11;

const distanceTo = (px, py, [ax, ay], [bx, by]) => {
  const along = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
  return Math.hypot(px - ax - along * (bx - ax), py - ay - along * (by - ay));
};

// As a piece cut to its text: as high as a line, the icon in the middle
export function shuffleIcon({ font, line }) {
  const size = Math.round(font * 0.95);
  const top = Math.round((line - size) / 2);
  const data = Buffer.alloc(size * line * BYTES);
  const segments = SHUFFLE_STROKES.flatMap(points => points.slice(1).map((point, index) => [points[index], point]));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.min(...segments.map(([from, to]) => distanceTo((x + 0.5) / size, (y + 0.5) / size, from, to)));
      const alpha = Math.max(0, Math.min(1, (SHUFFLE_WIDTH / 2 - distance) * size + 0.5));
      if (alpha) data.set([...SHUFFLE_COLOR, Math.round(alpha * 255)], ((top + y) * size + x) * BYTES);
    }
  }
  return { width: size, data };
}

// A piece as high as a line, with boxes in its middle: [{ width, color: [r, g, b, a] }], one over the other from the left
export function boxPiece(boxes, height, line) {
  const width = Math.max(...boxes.map(box => box.width));
  const data = Buffer.alloc(width * line * BYTES);
  const top = Math.round((line - height) / 2);
  for (const box of boxes) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < box.width; x++) if (inRounded(x, y, box.width, height, Math.min(height, box.width) / 4)) data.set(box.color, ((top + y) * width + x) * BYTES);
    }
  }
  return { width, data };
}

// The pieces each line is made of, each with the x it starts at:
// [kind, name] a look's, and with 'shuffle' as its fourth the icon after the name (after the kind for random); ['fps', number, name] a frame rate, its digits under the others' and the name dimmed (kind
// null under the first); ['usage', { cpu, gpu, memory }] the machine's figures after their words, each in a room of its own
// ['keys', [{ text, lit }], words] keys and what they do, a lit one in a box
// ['target', name, text, { rating, chosen }] what the keys can change, the one they do marked
// ['title', text]; ['fact', name, text, color]; ['bar', name, share, text] with a bar filled by its share (0 to 1);
// ['swatches', name, [#rrggbb]]
function piecesOf(line, sizes) {
  const [kind, value, note, mark] = line;
  if (kind === 'keys') {
    const room = Math.round(sizes.font * KEY_ROOM);
    const keys = value.map(({ text, lit }, index) => ({ text, color: lit ? LIT_TEXT : KEY_COLOR, x: index * room + Math.round(sizes.font * 0.4), box: LIT_BOXES[lit] }));
    return [...keys, { text: note, color: WORDS_COLOR, x: value.length ? room * KEY_COLUMNS + sizes.gap : 0 }];
  }
  if (kind === 'target') {
    const color = mark.chosen ? KEY_COLOR : DIM_COLOR;
    return [...(mark.chosen ? [{ text: '>', color, x: 0 }] : []), { text: value, color, x: Math.round(sizes.font * 0.9) },
      { text: mark.rating, color, x: Math.round(sizes.font * TARGET_ROOMS[0]) }, { text: note, color: mark.chosen ? WORDS_COLOR : DIM_COLOR, x: Math.round(sizes.font * TARGET_ROOMS[1]) }];
  }
  if (kind === 'title') return [{ text: value, color: TITLE_COLOR, x: 0 }];
  if (kind === 'fact' || kind === 'bar' || kind === 'swatches') {
    const name = { text: value, color: DIM_COLOR, x: 0 };
    const x = Math.round(sizes.font * FACT_ROOM);
    if (kind === 'fact') return [name, { text: note, color: mark ?? WORDS_COLOR, x }];
    if (kind === 'swatches') {
      const width = Math.round(sizes.font * SWATCH.width);
      const box = color => boxPiece([{ width, color: [...Buffer.from(color.slice(1), 'hex'), 255] }], Math.round(sizes.font * SWATCH.height), sizes.line);
      return [name, ...note.map((color, index) => ({ picture: box(color), x: x + index * (width + Math.round(sizes.font * SWATCH.apart)) }))];
    }
    const width = Math.round(sizes.font * BAR.width);
    const full = Math.round(width * note);
    const picture = boxPiece([{ width, color: BAR.empty }, ...(full ? [{ width: full, color: BAR.full }] : [])], Math.round(sizes.font * BAR.height), sizes.line);
    return [name, { picture, x }, { text: mark, color: NUMBER_COLOR, x: x + width + sizes.gap }];
  }
  if (kind === 'usage') {
    let x = 0;
    return Object.entries(value).flatMap(([name, figure]) => {
      const [word, room] = FIGURES[name];
      const mark = { text: word, color: DIM_COLOR, x };
      const at = x + Math.round(sizes.font * room);
      x = at + sizes.figure;
      return [mark, { text: figure, color: NUMBER_COLOR, x: at }];
    });
  }
  const label = kind ? [{ text: kind, color: DIM_COLOR, x: 0 }] : [];
  if (note === undefined) {
    const name = { text: value, color: NAME_COLORS[kind] ?? NUMBER_COLOR, x: sizes.column };
    // Closer after the word random, where the name's column is near
    const icon = mark === 'shuffle' ? [{ icon: true, after: Math.round(sizes.gap * (kind === 'random' ? 0.5 : 1)) }] : [];
    return kind === 'random' ? [...label, ...icon, name] : [...label, name, ...icon];
  }
  return [...label, { text: value, color: NUMBER_COLOR, x: sizes.number - value.length * sizes.digit }, { text: note, color: NOTE_COLOR, x: sizes.number + sizes.gap }];
}

const drawWithFfmpeg = args => new Promise((resolve, reject) => {
  execFile('ffmpeg', args, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: RENDER_TIMEOUT_MS, killSignal: 'SIGKILL' },
    (error, stdout) => (error ? reject(error) : resolve(stdout)));
});

// Whether a pixel's center lies in a width x height rectangle with rounded corners
function inRounded(x, y, width, height, radius) {
  const dx = Math.max(radius - (x + 0.5), x + 0.5 - (width - radius), 0);
  const dy = Math.max(radius - (y + 0.5), y + 0.5 - (height - radius), 0);
  return dx * dx + dy * dy <= radius * radius;
}

// The label's picture from the drawn text: cut at the last column with anything in it, padded, on the backing, as the
// premultiplied BGRA a 32-bit window takes. minWidth: no narrower than the one before, so it does not jump as numbers change
export function labelImage(rgba, canvas, { pad, radius }, minWidth = 0) {
  let last = 0;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = canvas.width - 1; x > last; x--) {
      if (rgba[(y * canvas.width + x) * BYTES + 3]) { last = x; break; }
    }
  }
  const width = Math.max(minWidth, last + 1 + pad * 2);
  const height = canvas.height + pad * 2;
  const data = Buffer.alloc(width * height * BYTES);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const backing = inRounded(x, y, width, height, radius) ? BACKING.alpha : 0;
      const [column, row] = [x - pad, y - pad];
      const at = column >= 0 && column <= last && row >= 0 && row < canvas.height ? (row * canvas.width + column) * BYTES : null;
      const alpha = at === null ? 0 : rgba[at + 3] / 255;
      const over = (text, back) => Math.round((at === null ? 0 : text) * alpha + back * backing * (1 - alpha));
      const to = (y * width + x) * BYTES;
      data[to] = over(rgba[at + 2], BACKING.blue);
      data[to + 1] = over(rgba[at + 1], BACKING.green);
      data[to + 2] = over(rgba[at], BACKING.red);
      data[to + 3] = Math.round((alpha + backing * (1 - alpha)) * 255);
    }
  }
  return { width, height, data };
}

// Pieces drawn before, cut to their text, the one used longest ago first: the numbers come round again every few seconds,
// and starting ffmpeg for each would cost more than all the measuring
const drawnPieces = new Map();
const DRAWN_PIECES = 400;

// A drawn piece's pixels up to its last column with anything in it
function cutPiece(rgba, width, height) {
  let last = 0;
  for (let y = 0; y < height; y++) {
    for (let x = width - 1; x > last; x--) {
      if (rgba[(y * width + x) * BYTES + 3]) { last = x; break; }
    }
  }
  const data = Buffer.alloc((last + 1) * height * BYTES);
  for (let y = 0; y < height; y++) rgba.copy(data, y * (last + 1) * BYTES, y * width * BYTES, (y * width + last + 1) * BYTES);
  return { width: last + 1, data };
}

// A piece on a filled box with rounded corners, a little wider than its text
function fillBox(rgba, canvas, { picture, x, y, line, around, radius }, color) {
  const width = picture.width + around * 2;
  for (let row = 1; row < line - 1; row++) {
    for (let column = 0; column < width; column++) {
      const left = x - around + column;
      if (left < 0 || left >= canvas.width || !inRounded(column, row - 1, width, line - 2, radius)) continue;
      const from = (row * picture.width + column - around) * BYTES;
      const inside = column >= around && column < around + picture.width;
      const alpha = inside ? picture.data[from + 3] / 255 : 0;
      const to = ((y + row) * canvas.width + left) * BYTES;
      for (let channel = 0; channel < 3; channel++) rgba[to + channel] = Math.round((inside ? picture.data[from + channel] : 0) * alpha + color[channel] * (1 - alpha));
      rgba[to + 3] = 255;
    }
  }
}

// The label's picture from its lines (piecesOf)
export async function renderLabel(lines, monitor, { draw = drawWithFfmpeg, minWidth = 0, drawn = drawnPieces } = {}) {
  const sizes = labelSizes(monitor);
  const pieces = lines.flatMap((line, row) => piecesOf(line, sizes).map(piece => ({ ...piece, row, key: JSON.stringify([sizes.font, piece.color, piece.text]) })));
  const missing = [...new Map(pieces.filter(piece => !piece.icon && !piece.picture && !drawn.has(piece.key)).map(piece => [piece.key, piece])).values()];
  if (missing.length) {
    const { args, width } = textArguments(missing, sizes);
    const rgba = await draw(args);
    missing.forEach((piece, row) => drawn.set(piece.key, cutPiece(rgba.subarray(row * sizes.line * width * BYTES), width, sizes.line)));
  }
  const icon = pieces.some(piece => piece.icon) ? shuffleIcon(sizes) : null;
  // Where the piece before ends, which the icon follows
  let end = 0;
  const placed = pieces.map(piece => {
    if (piece.icon) return { picture: icon, row: piece.row, x: end + piece.after };
    if (piece.picture) return piece;
    const picture = drawn.get(piece.key);
    drawn.delete(piece.key);
    drawn.set(piece.key, picture);
    end = piece.x + picture.width;
    return { picture, row: piece.row, x: piece.x, box: piece.box };
  });
  while (drawn.size > DRAWN_PIECES) drawn.delete(drawn.keys().next().value);
  const canvas = { width: Math.max(...placed.map(({ picture, x }) => x + picture.width)), height: sizes.line * lines.length };
  const text = Buffer.alloc(canvas.width * canvas.height * BYTES);
  for (const { picture, row, x, box } of placed) {
    if (box) {
      fillBox(text, canvas, { picture, x, y: row * sizes.line, line: sizes.line, around: Math.round(sizes.font * 0.4), radius: Math.round(sizes.font * 0.3) }, box);
      continue;
    }
    for (let y = 0; y < sizes.line; y++) picture.data.copy(text, ((row * sizes.line + y) * canvas.width + x) * BYTES, y * picture.width * BYTES, (y + 1) * picture.width * BYTES);
  }
  return { ...labelImage(text, canvas, sizes, minWidth), margin: sizes.margin };
}

const WINDOW = { inputOutput: 1, zPixmap: 2, below: 1, shapeSet: 0, shapeInput: 2, string: 31, replace: 0, wmName: 39, truecolor: 4 };
const DEPTH = 32;
const FADE_STEPS = 10;
const FADE_MS = 500;

// The label windows, one per monitor, over one X connection that lasts while any shows: the windows end with it
export class LabelWindows {
  // title: the windows' name; middle: in the middle of the monitor rather than at its bottom right; above: other LabelWindows, whose
  // window on the same monitor these stand on, following it as it grows, shrinks and goes
  constructor({ sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), title = 'backdrop info label', middle = false, above = null } = {}) {
    Object.assign(this, { sleep, title, middle, above });
    above?.followers.push(this);
    this.followers = [];
    // What shows on each monitor: { monitor, image: { width, height, margin } }
    this.shown = new Map();
    // Called when the connection goes, and every window with it, without close
    this.onLost = () => {};
    this.x = null;
    this.windows = new Map();
    // The size of each window, by its id
    this.sizes = new Map();
  }

  async open() {
    if (this.x) return;
    const display = await connect();
    const { client } = display;
    try {
      const screen = display.screen[0];
      const visual = Object.keys(screen.depths[DEPTH] ?? {}).map(Number).find(id => screen.depths[DEPTH][id].class === WINDOW.truecolor);
      if (!visual) throw new Error('the X screen has no 32-bit visual');
      const shape = await bounded(new Promise((resolve, reject) => client.require('shape', (error, ext) => (error ? reject(error) : resolve(ext)))), 'SHAPE', () => client.terminate?.());
      const atom = await bounded(new Promise((resolve, reject) => client.InternAtom(false, OVERLAY_PROPERTY, (error, id) => (error ? reject(error) : resolve(id)))), 'InternAtom');
      const colormap = client.AllocID();
      client.CreateColormap(colormap, screen.root, visual, 0);
      const x = new X11(client, screen.root);
      await x.check('the label\'s colormap');
      client.on('end', () => {
        if (this.x !== x) return;
        Object.assign(this, { x: null, windows: new Map(), sizes: new Map() });
        this.cleared();
        this.onLost();
      });
      Object.assign(this, { x, root: screen.root, visual, colormap, shape, atom });
    } catch (error) {
      await closeClient(client);
      throw error;
    }
  }

  // The picture is the window's background, so the server draws it again by itself whenever it must. Answers the ids it
  // used, for release once the server has taken the requests: a client has a fixed number, and a label lasts for weeks
  paint(id, { width, height, data }) {
    const { client } = this.x;
    const pixmap = client.AllocID();
    client.CreatePixmap(pixmap, id, DEPTH, width, height);
    const gc = client.AllocID();
    client.CreateGC(gc, pixmap, {});
    client.PutImage(WINDOW.zPixmap, pixmap, gc, width, height, 0, 0, 0, DEPTH, data);
    client.ChangeWindowAttributes(id, { backgroundPixmap: pixmap });
    client.FreeGC(gc);
    client.FreePixmap(pixmap);
    return [gc, pixmap];
  }

  release(client, ids) {
    for (const id of ids) client.ReleaseID(id);
  }

  placeOn(monitor, { width, height, margin }) {
    if (this.middle) return { x: monitor.x + Math.round((monitor.width - width) / 2), y: monitor.y + Math.round((monitor.height - height) / 2) };
    const under = this.above?.shown.get(monitor.name)?.image;
    return { x: monitor.x + monitor.width - width - margin, y: monitor.y + monitor.height - height - margin - (under ? under.height + Math.round(margin / 2) : 0) };
  }

  // Keeps what shows on a monitor (null: nothing), and moves the windows that stand on it
  note(name, now) {
    const before = this.shown.get(name);
    if (now) this.shown.set(name, now);
    else this.shown.delete(name);
    if (before?.image.height !== now?.image.height) for (const follower of this.followers) follower.settle(name);
  }

  cleared() {
    for (const name of [...this.shown.keys()]) this.note(name, null);
  }

  settle(name) {
    const id = this.windows.get(name);
    const now = this.shown.get(name);
    if (id && now && this.x) this.x.client.ConfigureWindow(id, this.placeOn(now.monitor, now.image));
  }

  // Another picture in the window a monitor has, which keeps its place among the others; nothing without one
  async update(monitor, image) {
    const id = this.windows.get(monitor.name);
    if (!id || !this.x) return;
    const { client } = this.x;
    const { width, height } = image;
    const used = this.paint(id, image);
    const size = `${width}x${height}`;
    if (this.sizes.get(id) !== size) {
      client.ConfigureWindow(id, { ...this.placeOn(monitor, image), width, height });
      this.sizes.set(id, size);
    }
    client.ClearArea(id, 0, 0, 0, 0, 0);
    await this.x.check('drawing the label again');
    this.release(client, used);
    this.note(monitor.name, { monitor, image: { width, height, margin: image.margin } });
  }

  // Shows a picture at the bottom right of a monitor, in place of the one there
  async show(monitor, image) {
    const { width, height } = image;
    await this.open();
    const { client } = this.x;
    const old = this.windows.get(monitor.name);
    const id = client.AllocID();
    const place = this.placeOn(monitor, image);
    client.CreateWindow(id, this.root, place.x, place.y, width, height, 0, DEPTH, WINDOW.inputOutput, this.visual,
      { colormap: this.colormap, borderPixel: 0, backgroundPixel: 0, overrideRedirect: 1 });
    const used = this.paint(id, image);
    client.ChangeProperty(WINDOW.replace, id, WINDOW.wmName, WINDOW.string, 8, this.title);
    client.ChangeProperty(WINDOW.replace, id, this.atom, WINDOW.string, 8, 'above');
    // No clicks: they go to what is under it
    this.shape.Rectangles(WINDOW.shapeSet, WINDOW.shapeInput, id, 0, 0, []);
    // At the bottom until the daemon stacks it, rather than over every window for a moment
    client.ConfigureWindow(id, { stackMode: WINDOW.below });
    await this.x.setNoShadow(id);
    client.MapWindow(id);
    if (old) client.DestroyWindow(old);
    await this.x.check('showing the label');
    this.release(client, [...used, ...(old ? [old] : [])]);
    this.windows.set(monitor.name, id);
    this.sizes.delete(old);
    this.sizes.set(id, `${width}x${height}`);
    this.note(monitor.name, { monitor, image: { width, height, margin: image.margin } });
    return id;
  }

  // Takes a monitor's label away; fade: softly, for a compositor
  async hide(name, { fade = false } = {}) {
    const id = this.windows.get(name);
    if (!id || !this.x) return;
    for (let step = FADE_STEPS - 1; fade && step > 0 && this.windows.get(name) === id; step--) {
      await this.x.setOpacity(id, step / FADE_STEPS);
      await this.sleep(FADE_MS / FADE_STEPS);
    }
    // Replaced meanwhile by a newer one, which stays
    if (this.windows.get(name) !== id || !this.x) return;
    this.windows.delete(name);
    this.note(name, null);
    this.x.client.DestroyWindow(id);
    await this.x.check('hiding the label');
    if (!this.windows.size) await this.close();
  }

  async close() {
    const { x } = this;
    Object.assign(this, { x: null, windows: new Map(), sizes: new Map() });
    this.cleared();
    if (x) await closeClient(x.client);
  }
}
