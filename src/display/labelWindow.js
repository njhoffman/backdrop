import { execFile } from 'node:child_process';
import { bounded, connect, closeClient, OVERLAY_PROPERTY, X11 } from './x11.js';

// The info label's drawing (src/display/daemon/InfoLabel.js): pieces of text drawn by ffmpeg, set out in lines on a dark
// rounded backing, and shown in a window of backdrop's own, one per monitor. The window is marked as an overlay, so the
// daemon stacks it right above the visualizers and below every other window, and takes no clicks.

const DIM_COLOR = '0x9aa4b2';
const NOTE_COLOR = '0x727d8c';
const NUMBER_COLOR = '0x9ee6a0';
const NAME_COLORS = { preset: '0xffd166', visualizer: '0x5ff4ff', lyrics: '0xff8fd8' };
// What the machine's figures are marked with: a glyph of a Nerd Font, or the word without one installed
const ICONS = { cpu: '\u{f4bc}', gpu: '\u{f08ae}', memory: '\u{f061a}' };
const BACKING = { red: 10, green: 13, blue: 18, alpha: 0.62 };
const RENDER_TIMEOUT_MS = 15_000;
const BYTES = 4;

// The sizes for a monitor: text that reads the same on any height (20 px on 1440)
export function labelSizes(monitor) {
  const font = Math.max(12, Math.round(monitor.height / 72));
  return { font, line: Math.round(font * 1.5), pad: Math.round(font * 0.75), radius: Math.round(font * 0.6), margin: Math.round(font * 1.2), column: Math.round(font * 5.4),
    // Where the numbers of the frame rates end, how far apart two pieces stand, and the room for a figure after its icon
    number: Math.round(font * 6.6), gap: Math.round(font * 0.5), figure: Math.round(font * 3.4) };
}

// A drawtext value as its filter takes it: no quote can end it, and a colon ends no option
const filterText = text => `'${String(text).replace(/[\0-\x1f]/g, ' ').replace(/\\/g, '/').replace(/'/g, '’').replace(/:/g, '\\:')}'`;

// ffmpeg's arguments to draw pieces of text ({ text, color, font }, font a file or none for Sans), one under another, as raw
// RGBA on a transparent canvas
export function textArguments(pieces, sizes) {
  const canvas = { width: sizes.font * 60, height: sizes.line * pieces.length };
  // A glyph of an icon font is centered by its own height, text by its font's
  const filters = pieces.map(({ text, color, font }, row) => `drawtext=expansion=none:${font
    ? `fontfile=${filterText(font)}:fontsize=${Math.round(sizes.font * 1.15)}:y=${row * sizes.line}+(${sizes.line}-text_h)/2`
    : `font=Sans:fontsize=${sizes.font}:y=${row * sizes.line}+(${sizes.line}-${sizes.font})/2-${Math.round(sizes.font / 6)}:y_align=font`}:fontcolor=${color}:x=0:text=${filterText(text)}`);
  return {
    ...canvas,
    args: ['-v', 'error', '-f', 'lavfi', '-i', `color=c=black@0:s=${canvas.width}x${canvas.height},format=rgba,${filters.join(',')}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']
  };
}

// The file of an installed Nerd Font with the icons, or null
export const findIconFont = (run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 5000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
})) => run('fc-match', ['-f', '%{family}|%{file}', `:charset=${ICONS.gpu.codePointAt(0).toString(16)}`])
  // fc-match always names a font, whether or not it has the glyph
  .then(text => (/Nerd Font|\bNF\b/.test(text.split('|')[0]) ? text.split('|')[1]?.trim() || null : null), () => null);
let iconFont;

// The pieces each line is made of, each with the x it starts at (or, for right, ends at) or null to follow the one before:
// [kind, name] a look's; ['fps', number, name] a frame rate, its number ending where the others' do and the name dimmed (kind
// null under the first); ['usage', { cpu, gpu, memory }] the machine's figures after their icons, each in a room of its own
function piecesOf(line, sizes, font) {
  const [kind, value, note] = line;
  if (kind === 'usage') {
    let x = 0;
    return Object.entries(value).flatMap(([name, figure]) => {
      const mark = font ? { text: ICONS[name], color: DIM_COLOR, font, x } : { text: name, color: DIM_COLOR, x };
      const at = x + (font ? Math.round(sizes.font * 1.6) : Math.round(sizes.font * (name.length * 0.62 + 0.5)));
      x = at + sizes.figure;
      return [mark, { text: figure, color: NUMBER_COLOR, x: at }];
    });
  }
  const label = kind ? [{ text: kind, color: DIM_COLOR, x: 0 }] : [];
  if (note === undefined) return [...label, { text: value, color: NAME_COLORS[kind] ?? NUMBER_COLOR, x: sizes.column }];
  return [...label, { text: value, color: NUMBER_COLOR, x: sizes.number, right: true }, { text: note, color: NOTE_COLOR, x: sizes.number + sizes.gap }];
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

// The label's picture from its lines (piecesOf)
export async function renderLabel(lines, monitor, { draw = drawWithFfmpeg, minWidth = 0, drawn = drawnPieces, icons = findIconFont } = {}) {
  const sizes = labelSizes(monitor);
  if (icons === findIconFont) iconFont ??= findIconFont();
  const font = lines.some(([kind]) => kind === 'usage') ? await (icons === findIconFont ? iconFont : icons()) : null;
  const pieces = lines.flatMap((line, row) => piecesOf(line, sizes, font).map(piece => ({ ...piece, row, key: JSON.stringify([sizes.font, piece.color, piece.font, piece.text]) })));
  const missing = [...new Map(pieces.filter(piece => !drawn.has(piece.key)).map(piece => [piece.key, piece])).values()];
  if (missing.length) {
    const { args, width } = textArguments(missing, sizes);
    const rgba = await draw(args);
    missing.forEach((piece, row) => drawn.set(piece.key, cutPiece(rgba.subarray(row * sizes.line * width * BYTES), width, sizes.line)));
  }
  const placed = pieces.map(piece => {
    const picture = drawn.get(piece.key);
    drawn.delete(piece.key);
    drawn.set(piece.key, picture);
    return { picture, row: piece.row, x: Math.max(0, piece.right ? piece.x - picture.width : piece.x) };
  });
  while (drawn.size > DRAWN_PIECES) drawn.delete(drawn.keys().next().value);
  const canvas = { width: Math.max(...placed.map(({ picture, x }) => x + picture.width)), height: sizes.line * lines.length };
  const text = Buffer.alloc(canvas.width * canvas.height * BYTES);
  for (const { picture, row, x } of placed) {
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
  constructor({ sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
    this.sleep = sleep;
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

  // Another picture in the window a monitor has, which keeps its place among the others; nothing without one
  async update(monitor, image) {
    const id = this.windows.get(monitor.name);
    if (!id || !this.x) return;
    const { client } = this.x;
    const { width, height, margin } = image;
    const used = this.paint(id, image);
    const size = `${width}x${height}`;
    if (this.sizes.get(id) !== size) {
      client.ConfigureWindow(id, { x: monitor.x + monitor.width - width - margin, y: monitor.y + monitor.height - height - margin, width, height });
      this.sizes.set(id, size);
    }
    client.ClearArea(id, 0, 0, 0, 0, 0);
    await this.x.check('drawing the label again');
    this.release(client, used);
  }

  // Shows a picture at the bottom right of a monitor, in place of the one there
  async show(monitor, image) {
    const { width, height, margin } = image;
    await this.open();
    const { client } = this.x;
    const old = this.windows.get(monitor.name);
    const id = client.AllocID();
    const place = { x: monitor.x + monitor.width - width - margin, y: monitor.y + monitor.height - height - margin };
    client.CreateWindow(id, this.root, place.x, place.y, width, height, 0, DEPTH, WINDOW.inputOutput, this.visual,
      { colormap: this.colormap, borderPixel: 0, backgroundPixel: 0, overrideRedirect: 1 });
    const used = this.paint(id, image);
    client.ChangeProperty(WINDOW.replace, id, WINDOW.wmName, WINDOW.string, 8, 'backdrop info label');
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
    this.x.client.DestroyWindow(id);
    await this.x.check('hiding the label');
    if (!this.windows.size) await this.close();
  }

  async close() {
    const { x } = this;
    Object.assign(this, { x: null, windows: new Map(), sizes: new Map() });
    if (x) await closeClient(x.client);
  }
}
