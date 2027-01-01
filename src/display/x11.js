import x11 from 'x11';

// The few X requests backdrop makes itself, over its own connection to $DISPLAY: finding a window's
// top-level ancestor, where a window is parented and moving it to the root, stacking one window directly above another, finding windows marked as overlays,
// setting the window opacity that compositors such as picom honor, and telling whether a compositor runs.
// Other X work goes through xrandr and xdotool.

const STACK_ABOVE = 0;
const STACK_BELOW = 1;
const PROP_MODE_REPLACE = 0;
const ATOM_CARDINAL = 6;
const MAX_OPACITY = 0xffffffff;
const ANY_PROPERTY_TYPE = 0;
const ATOM_WM_NAME = 39;

export const OVERLAY_PROPERTY = '_BACKDROP_OVERLAY';

// Where an overlay's mark puts it: 'below' the visualizers, else 'above' them
export function overlayPosition(value) {
  return String(value).replace(/\0/g, '').trim().toLowerCase() === 'below' ? 'below' : 'above';
}

// Whether two { x, y, width, height } rectangles share any pixel
export function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

// How long one X request, the connect or the close may take: node-x11 never fails a pending request when its
// connection ends, and a server grab holds every reply, so without a limit one lost reply hangs the daemon's queue
const limits = { ms: 5000 };
// Tests shorten it (test/display/x11.test.js)
export function configureX11Timeout(ms) {
  limits.ms = ms;
}

// promise, or a rejection naming what after limits.ms; onTimeout runs then (closing the connection, so it is not used again)
export function bounded(promise, what, onTimeout = () => {}) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new Error(`X ${what} took over ${limits.ms} ms`));
    }, limits.ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// A request that times out ends the connection: its reply may still come, out of step with every later one
function call(client, request, ...args) {
  return bounded(new Promise((resolve, reject) => {
    client[request](...args, (error, result) => (error ? reject(error) : resolve(result)));
  }), request, () => client.terminate?.());
}

// Closes a connection, giving up (and dropping it) when the server does not answer
export function closeClient(client) {
  return bounded(new Promise(resolve => client.close(() => resolve())), 'close', () => client.terminate?.()).catch(() => {});
}

export function connect() {
  return bounded(new Promise((resolve, reject) => {
    const client = x11.createClient((error, result) => (error ? reject(error) : resolve(result)));
    // A server that refuses the connection (its most clients reached) says so here alone, never to the callback, and
    // with no listener it would end the daemon
    client.on('error', reject);
  }), 'connect');
}

export class X11 {
  constructor(client, root, screen = 0) {
    this.client = client;
    this.root = root;
    this.screen = screen;
    this.errors = [];
    client.on('error', error => this.errors.push(error));
  }

  // Requests without replies report errors only as events; sync() is the barrier after which any have arrived
  async check(action) {
    await bounded(this.client.sync(), action, () => this.client.terminate?.());
    const error = this.errors.shift();
    this.errors = [];
    if (error) throw new Error(`X ${action} failed: ${error.message ?? error}`);
  }

  // The child of the root window that holds window id
  async topLevel(id) {
    let current = id;
    for (let depth = 0; depth < 16; depth++) {
      const { root, parent } = await call(this.client, 'QueryTree', current);
      if (parent === root) return current;
      current = parent;
    }
    throw new Error(`Window ${id} is nested too deeply`);
  }

  // Where a window sits: 'root' as a child of the root window, 'desktop' inside a desktop window (one an ancestor
  // below the root marks _NET_WM_WINDOW_TYPE_DESKTOP or __SWM_VROOT, as a file manager's desktop), else 'client',
  // inside some other program's window. As { placement, parent }, parent the window's direct parent.
  async windowPlacement(id) {
    const { root, parent } = await call(this.client, 'QueryTree', id);
    if (parent === root) return { placement: 'root', parent };
    const type = await call(this.client, 'InternAtom', true, '_NET_WM_WINDOW_TYPE');
    const desktop = await call(this.client, 'InternAtom', true, '_NET_WM_WINDOW_TYPE_DESKTOP');
    const vroot = await call(this.client, 'InternAtom', true, '__SWM_VROOT');
    let current = parent;
    for (let depth = 0; depth < 16 && current !== root; depth++) {
      if (vroot && (await this.property(current, vroot))?.length) return { placement: 'desktop', parent };
      if (type && desktop) {
        const data = await this.property(current, type);
        for (let offset = 0; data && offset + 4 <= data.length; offset += 4) {
          if (data.readUInt32LE(offset) === desktop) return { placement: 'desktop', parent };
        }
      }
      current = (await call(this.client, 'QueryTree', current)).parent;
    }
    return { placement: 'client', parent };
  }

  // Makes window a child of the root at x, y (root coordinates), at the bottom of the stack
  async reparentToRoot(id, x, y) {
    this.client.ReparentWindow(id, this.root, x, y);
    this.client.ConfigureWindow(id, { stackMode: STACK_BELOW });
    await this.check('reparent');
  }

  // A property's data, or null when the window has none or has vanished
  async property(id, atom) {
    const result = await call(this.client, 'GetProperty', 0, id, atom, ANY_PROPERTY_TYPE, 0, 16).catch(() => null);
    return result?.data?.length ? result.data : null;
  }

  // Whether window is above sibling among the root's children (QueryTree lists them bottom to top)
  async isAbove(id, sibling) {
    const { children } = await call(this.client, 'QueryTree', this.root);
    return children.indexOf(id) > children.indexOf(sibling);
  }

  // Whether window is the bottom child of the root
  async isLowest(id) {
    const { children } = await call(this.client, 'QueryTree', this.root);
    return children[0] === id;
  }

  // Puts window directly above sibling, leaving every other window where it is
  async stackAbove(id, sibling) {
    this.client.ConfigureWindow(id, { sibling, stackMode: STACK_ABOVE });
    await this.check('restack');
  }

  // Moves and sizes a window that no window manager has (its parent is the root)
  async moveResize(id, { x, y, width, height }) {
    this.client.ConfigureWindow(id, { x, y, width, height });
    await this.check('move');
  }

  // To the bottom of the stack, below every other window
  async lower(id) {
    this.client.ConfigureWindow(id, { stackMode: STACK_BELOW });
    await this.check('lower');
  }

  // Whether a compositor runs on the screen: one owns the _NET_WM_CM_S<screen> selection (EWMH)
  async hasCompositor() {
    const atom = await call(this.client, 'InternAtom', false, `_NET_WM_CM_S${this.screen}`);
    return (await call(this.client, 'GetSelectionOwner', atom)) !== 0;
  }

  // Windows other programs mark as overlays for backdrop to stack (sleeve's lyrics, for one), bottom to top.
  // The mark is a _BACKDROP_OVERLAY STRING property naming the window's place: 'below' (directly above the
  // wallpaper, under the visualizers) or 'above' (over the visualizers; also any other value). It is looked
  // for on each top-level window and on its direct children, where a window manager's frame holds the marked
  // window; the top-level is what gets stacked. Each is { window, position, name, geometry } with geometry in
  // root coordinates. None when no program ever created the atom.
  async overlays() {
    const atom = await call(this.client, 'InternAtom', true, OVERLAY_PROPERTY);
    if (!atom) return [];
    const { children } = await call(this.client, 'QueryTree', this.root);
    const found = [];
    for (const top of children) {
      const marked = await this.overlayMark(top, atom);
      if (!marked) continue;
      const geometry = await call(this.client, 'GetGeometry', top).catch(() => null);
      if (!geometry) continue;
      found.push({
        window: top, position: marked.position, name: await this.windowName(marked.window),
        geometry: { x: geometry.xPos, y: geometry.yPos, width: geometry.width, height: geometry.height }
      });
    }
    return found;
  }

  // The window under top (top itself or a direct child) that carries the mark, with its position, or null.
  // Windows that vanish while being looked at are skipped.
  async overlayMark(top, atom) {
    const candidates = [top];
    const tree = await call(this.client, 'QueryTree', top).catch(() => null);
    if (tree) candidates.push(...tree.children);
    for (const window of candidates) {
      const property = await call(this.client, 'GetProperty', 0, window, atom, ANY_PROPERTY_TYPE, 0, 16).catch(() => null);
      if (!property?.data?.length) continue;
      return { window, position: overlayPosition(property.data.toString('latin1')) };
    }
    return null;
  }

  // The part of monitor ({ x, y, width, height }) that shows only backdrop's windows (own: top-level ids, the
  // wallpaper, visualizers and overlays), for a screenshot of the look: the monitor less any dock (a bar marked
  // _NET_WM_WINDOW_TYPE_DOCK) along its top or bottom edge, or null when any other window viewable above the lowest
  // of own overlaps it, or when none of own is a top-level. Windows that vanish while being looked at are skipped.
  async uncoveredArea(monitor, own) {
    // The window found covering it, for a caller to say which (PresetShots), null when none did; and whether only
    // notification popups did, which go away by themselves (passing)
    this.covering = null;
    this.passing = false;
    const { children } = await call(this.client, 'QueryTree', this.root);
    const indexes = [...own].map(id => children.indexOf(id)).filter(index => index >= 0);
    if (!indexes.length) return null;
    const ownSet = new Set(own);
    const types = await this.windowTypes();
    let top = 0;
    let bottom = 0;
    let popup = null;
    const covered = window => {
      this.covering = window;
      return null;
    };
    for (const window of children.slice(Math.min(...indexes) + 1)) {
      if (ownSet.has(window)) continue;
      const attributes = await call(this.client, 'GetWindowAttributes', window).catch(() => null);
      // 2 is IsViewable; an InputOnly window (class 2) draws nothing
      if (!attributes || attributes.mapState !== 2 || attributes.klass === 2) continue;
      const geometry = await call(this.client, 'GetGeometry', window).catch(() => null);
      if (!geometry) continue;
      const box = { x: geometry.xPos, y: geometry.yPos, width: geometry.width, height: geometry.height };
      if (!overlaps(box, monitor)) continue;
      // A popup still covers, but the rest is looked at, to tell whether it is all that does
      if (types?.notification && await this.hasType(window, types.type, types.notification)) {
        popup ??= window;
        continue;
      }
      if (!types?.dock || !await this.hasType(window, types.type, types.dock)) return covered(window);
      if (box.y <= monitor.y) top = Math.max(top, box.y + box.height - monitor.y);
      else if (box.y + box.height >= monitor.y + monitor.height) bottom = Math.max(bottom, monitor.y + monitor.height - box.y);
      else return covered(window);
    }
    if (popup) {
      this.passing = true;
      return covered(popup);
    }
    const height = monitor.height - top - bottom;
    return height > 0 ? { x: monitor.x, y: monitor.y + top, width: monitor.width, height } : null;
  }

  // The atoms for telling a dock or a notification popup (each null when no program ever created it), or null without
  // _NET_WM_WINDOW_TYPE
  async windowTypes() {
    const type = await call(this.client, 'InternAtom', true, '_NET_WM_WINDOW_TYPE');
    if (!type) return null;
    const dock = await call(this.client, 'InternAtom', true, '_NET_WM_WINDOW_TYPE_DOCK');
    const notification = await call(this.client, 'InternAtom', true, '_NET_WM_WINDOW_TYPE_NOTIFICATION');
    return { type, dock: dock || null, notification: notification || null };
  }

  // Whether a top-level window, or a direct child where a window manager's frame holds it, has a window type
  async hasType(top, type, wanted) {
    const candidates = [top];
    const tree = await call(this.client, 'QueryTree', top).catch(() => null);
    if (tree) candidates.push(...tree.children);
    for (const window of candidates) {
      const property = await call(this.client, 'GetProperty', 0, window, type, ANY_PROPERTY_TYPE, 0, 16).catch(() => null);
      const data = property?.data;
      if (!data?.length) continue;
      for (let offset = 0; offset + 4 <= data.length; offset += 4) if (data.readUInt32LE(offset) === wanted) return true;
    }
    return false;
  }

  // WM_NAME of a window, or null
  async windowName(id) {
    const property = await call(this.client, 'GetProperty', 0, id, ATOM_WM_NAME, ANY_PROPERTY_TYPE, 0, 64).catch(() => null);
    return property?.data?.length ? property.data.toString('utf8') : null;
  }

  // _NET_WM_WINDOW_OPACITY, 0 to 1
  async setOpacity(id, opacity) {
    const atom = await call(this.client, 'InternAtom', false, '_NET_WM_WINDOW_OPACITY');
    this.client.ChangeProperty(PROP_MODE_REPLACE, id, atom, ATOM_CARDINAL, 32, [Math.round(opacity * MAX_OPACITY)]);
    await this.check('opacity change');
  }

  // Asks a compositor to draw no shadow for the window (picom and compton read this)
  async setNoShadow(id) {
    const atom = await call(this.client, 'InternAtom', false, '_COMPTON_SHADOW');
    this.client.ChangeProperty(PROP_MODE_REPLACE, id, atom, ATOM_CARDINAL, 32, [0]);
    await this.check('shadow change');
  }
}

// Runs fn with a connection that is closed afterwards
const pointerSettings = { hide: null };

// Tests swap the real hide for a fake (test/helpers/setup.js), so no test hides the desktop's pointer
export function configurePointer({ hide } = {}) {
  pointerSettings.hide = hide ?? null;
}

// Hides the pointer on every screen until release() (XFixes HideCursor). The hide belongs to this X connection, so
// the server shows the pointer again by itself if the process dies without releasing it.
export async function hidePointer() {
  if (pointerSettings.hide) return pointerSettings.hide();
  return hideX11Pointer();
}

async function hideX11Pointer() {
  const display = await connect();
  const { client } = display;
  const close = () => closeClient(client);
  try {
    const fixes = await bounded(new Promise((resolve, reject) => client.require('fixes', (error, ext) => (error ? reject(error) : resolve(ext)))), 'XFixes', () => client.terminate?.());
    const roots = display.screen.map(screen => screen.root);
    const x = new X11(client, roots[0]);
    for (const root of roots) fixes.HideCursor(root);
    await x.check('hiding the pointer');
    return {
      release: async () => {
        for (const root of roots) fixes.ShowCursor(root);
        await close();
      }
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function withX11(fn) {
  const display = await connect();
  const client = display.client;
  try {
    // The screen of $DISPLAY (":0.1" is screen 1); the root window is the first screen's, as before
    const screen = Number(/\.(\d+)$/.exec(process.env.DISPLAY ?? '')?.[1] ?? 0);
    return await fn(new X11(client, display.screen[0].root, screen));
  } finally {
    await closeClient(client);
  }
}
