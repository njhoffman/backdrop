import { bounded, connect as connectX11 } from './x11.js';

// The keys pressed while no window has the focus, on an empty workspace. A window manager then gives the focus to a
// window of its own, the one _NET_SUPPORTING_WM_CHECK names (i3 does), and any client may select its key presses. So
// nothing is grabbed: the window manager's bindings, a menu and a lock screen take their keys first, and what is typed
// into a window never comes here. Without such a window manager there are no keys.
const KEY_PRESS = 0x00000001;
const FOCUS_CHANGE = 0x00200000;
const PROPERTY_CHANGE = 0x00400000;
const NAMED = { 0xff1b: 'Escape', 0xffbe: 'F1' };
// A FocusOut's modes that leave the focus where it was: a key or menu grabbed the keyboard, or let go of it
const GRABS = [1, 2];
const ATOM_WINDOW = 33;
const SHIFT = 1;
const CONTROL = 0x04;
// Control, Alt, Super and AltGr (Mod1, Mod3, Mod4, Mod5); Lock and NumLock (Mod2) change nothing
const OTHERS = CONTROL | 0x08 | 0x20 | 0x40 | 0x80;
const RETRY_MS = [1000, 5000, 30000];

const keySettings = { connect: connectX11 };
// Tests swap the connection for none (test/helpers/setup.js), so no test hears the desktop's keys
export function configureFocusKeys({ connect } = {}) {
  keySettings.connect = connect === undefined ? connectX11 : connect;
}

function call(client, request, ...args) {
  return bounded(new Promise((resolve, reject) => {
    client[request](...args, (error, result) => (error ? reject(error) : resolve(result)));
  }), request, () => client.terminate?.());
}

// What a key is by the keyboard's map, for printable Latin keys, Escape and F1: { code: [plain, shifted] }
function readKeys(rows, first) {
  const text = symbol => (NAMED[symbol] ? NAMED[symbol] : symbol > 0x20 && symbol < 0x7f ? String.fromCharCode(symbol) : null);
  return new Map(rows.map((row, index) => [first + index, [text(row[0]), text(row[1])]]));
}

export class FocusKeys {
  // Ctrl-[ is Escape, as in a terminal; no other key with Control, Alt or Super counts
  // onKey({ key, shifted, plain, x, y }): the character typed, whether Shift was held, the character without it, and where the pointer is
  // onLeave(): a window took the focus, so no more keys come
  constructor({ logger, onKey, onLeave = () => {}, connect, retry = RETRY_MS }) {
    Object.assign(this, { logger, onKey, onLeave, retry });
    this.connect = connect ?? (() => keySettings.connect?.() ?? null);
    this.client = null;
    this.window = null;
    this.keys = new Map();
    this.running = false;
    this.failures = 0;
    this.timer = null;
  }

  async start() {
    if (this.running) return;
    this.running = true;
    await this.open();
  }

  async open() {
    let client = null;
    try {
      const display = await this.connect();
      if (!display) return;
      ({ client } = display);
      // A window gone meanwhile answers with an error, as an event; harmless here
      client.on('error', () => {});
      client.on('end', () => this.lost(client));
      client.on('event', event => this.handle(event));
      if (!this.running) {
        client.close?.();
        return;
      }
      Object.assign(this, { client, display, root: display.screen[0].root });
      this.atom = await call(client, 'InternAtom', false, '_NET_SUPPORTING_WM_CHECK');
      await this.readMap();
      client.ChangeWindowAttributes(this.root, { eventMask: PROPERTY_CHANGE });
      await this.find();
      this.failures = 0;
    } catch (error) {
      if (client) {
        if (this.client === client) this.client = null;
        client.close?.();
      }
      this.retryLater(error);
    }
  }

  async readMap() {
    const { client, display } = this;
    const first = display.min_keycode;
    this.keys = readKeys(await call(client, 'GetKeyboardMapping', first, display.max_keycode - first + 1), first);
  }

  // The window manager's window, which is another one after it restarts
  async find() {
    const { client } = this;
    const property = await call(client, 'GetProperty', 0, this.root, this.atom, ATOM_WINDOW, 0, 1).catch(() => null);
    const window = property?.data?.length >= 4 ? property.data.readUInt32LE(0) : null;
    if (this.client !== client || window === this.window) return;
    this.window = window;
    if (window) client.ChangeWindowAttributes(window, { eventMask: KEY_PRESS | FOCUS_CHANGE });
  }

  handle(event) {
    if (!this.client) return;
    const failed = error => this.logger.debug('Keys not read', { error: error.message });
    if (event.name === 'PropertyNotify' && event.atom === this.atom) this.find().catch(failed);
    if (event.name === 'MappingNotify') this.readMap().catch(failed);
    if (event.name === 'FocusOut' && event.wid === this.window && !GRABS.includes(event.mode)) this.onLeave();
    if (event.name !== 'KeyPress' || event.wid !== this.window) return;
    const [plain, upper] = this.keys.get(event.keycode) ?? [];
    const place = { x: event.rootx, y: event.rooty };
    const held = event.buttons & OTHERS;
    if ((held === CONTROL && plain === '[') || (!held && plain === 'Escape')) return this.onKey({ key: 'Escape', shifted: false, plain: 'Escape', ...place });
    if (held) return;
    const shifted = Boolean(event.buttons & SHIFT);
    const key = shifted ? upper : plain;
    if (key || plain) this.onKey({ key, shifted, plain, ...place });
  }

  lost(client) {
    if (this.client !== client) return;
    Object.assign(this, { client: null, window: null });
    this.retryLater(new Error('the X connection closed'));
  }

  retryLater(error) {
    if (!this.running) return;
    const delay = this.retry[Math.min(this.failures, this.retry.length - 1)];
    if (!this.failures++) this.logger.warn('Cannot listen for the visualizer\'s keys', { error: error.message, retry: delay });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.open(), delay);
    this.timer.unref?.();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    const { client } = this;
    Object.assign(this, { client: null, window: null });
    client?.close?.();
  }
}
