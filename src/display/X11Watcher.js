import x11 from 'x11';
import { bounded, OVERLAY_PROPERTY } from './x11.js';

// One long-lived X connection that tells the visualizer manager when its stacking may need doing again, so
// it need not be asked (`backdrop restack`) or wait and look (the settle recheck):
// - 'overlay': a window's _BACKDROP_OVERLAY mark was set, changed or removed, or a marked window mapped;
// - 'layer': a window the manager watches (a wallpaper, visualizer or overlay it stacked) mapped, unmapped,
//   went away or moved in the stack or on the screen.
// It selects SubstructureNotify on the root (the top-level windows' maps, unmaps, destroys and configures)
// and PropertyChange on each top-level window and its direct children, where a window manager's frame holds
// a client window, and on every window created on the root from then on, which keeps the selection when a
// window manager reparents it into a frame. Events for windows it does not watch cost one comparison, except
// a map, which looks for the mark. A lost connection is made again after a growing wait; meanwhile
// `connected` is false and the manager falls back to rechecking after it places.

const SUBSTRUCTURE_NOTIFY = 0x00080000;
const PROPERTY_CHANGE = 0x00400000;
const ANY_PROPERTY_TYPE = 0;
const RETRY_MS = [1000, 2000, 5000, 15000, 30000];

// Bounded as x11.js bounds its own: node-x11 never fails a request pending when the connection ends
function call(client, request, ...args) {
  return bounded(new Promise((resolve, reject) => {
    client[request](...args, (error, result) => (error ? reject(error) : resolve(result)));
  }), request, () => client.terminate?.());
}

function connectX11() {
  return bounded(new Promise((resolve, reject) => {
    x11.createClient((error, display) => (error ? reject(error) : resolve(display)));
  }), 'connect');
}

const watchSettings = { connect: connectX11 };

// Tests swap the real connection for none (test/helpers/setup.js), so no test watches the desktop's X server;
// connect returning null leaves the watcher unconnected without retrying
export function configureX11Watch({ connect } = {}) {
  watchSettings.connect = connect === undefined ? connectX11 : connect;
}

export class X11Watcher {
  // watched(id): whether a top-level window is one the manager stacked; onChange(kind) as above
  constructor({ logger, watched = () => false, onChange = () => {}, connect, retry = RETRY_MS }) {
    Object.assign(this, { logger, watched, onChange, retry });
    this.connect = connect ?? (() => watchSettings.connect?.() ?? null);
    this.client = null;
    this.root = null;
    this.atom = null;
    this.stopped = false;
    this.failures = 0;
    this.timer = null;
  }

  get connected() {
    return Boolean(this.client);
  }

  async start() {
    this.stopped = false;
    let display;
    try {
      display = await this.connect();
    } catch (error) {
      this.retryLater(error);
      return false;
    }
    if (!display) return false;
    if (this.stopped) {
      display.client.close?.();
      return false;
    }
    const { client } = display;
    const root = display.screen[0].root;
    // A window gone before a request about it reaches the server answers with an error, as an event; harmless here
    client.on('error', () => {});
    // An end before the walk is done is seen after it: lost() ignores a client that is not the current one yet
    let ended = false;
    client.on('end', () => {
      ended = true;
      this.lost(client);
    });
    client.on('event', event => this.handle(event));
    try {
      this.atom = await call(client, 'InternAtom', false, OVERLAY_PROPERTY);
      client.ChangeWindowAttributes(root, { eventMask: SUBSTRUCTURE_NOTIFY });
      const { children } = await call(client, 'QueryTree', root);
      for (const top of children) await this.select(client, top, true);
    } catch (error) {
      client.close?.();
      if (!this.stopped) this.retryLater(error);
      return false;
    }
    // Stopped while asking: the connection would otherwise stay open, keeping a stopped daemon's process alive
    if (this.stopped) {
      client.close?.();
      return false;
    }
    if (ended) {
      this.retryLater(new Error('the X connection closed while it was being set up'));
      return false;
    }
    Object.assign(this, { client, root, failures: 0 });
    this.logger.debug('Watching X for window and overlay changes');
    // Anything that changed while there was no connection
    this.notify('overlay');
    return true;
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = null;
    const { client } = this;
    this.client = null;
    client?.close?.();
  }

  // PropertyChange on window, and with children on its direct children too; a vanished window is skipped
  async select(client, window, children = false) {
    client.ChangeWindowAttributes(window, { eventMask: PROPERTY_CHANGE });
    if (!children) return;
    const tree = await call(client, 'QueryTree', window).catch(() => null);
    for (const child of tree?.children ?? []) client.ChangeWindowAttributes(child, { eventMask: PROPERTY_CHANGE });
  }

  lost(client) {
    if (this.client !== client) return;
    this.client = null;
    if (this.stopped) return;
    this.logger.warn('The X connection for watching windows closed; looking again after placing until it is back');
    this.retryLater();
  }

  retryLater(error) {
    if (this.stopped) return;
    const delay = this.retry[Math.min(this.failures, this.retry.length - 1)];
    if (error && !this.failures) this.logger.warn('Cannot watch X for window changes', { error: error.message, retry: delay });
    this.failures++;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.start().catch(() => {});
    }, delay);
    this.timer.unref?.();
  }

  notify(kind) {
    try {
      this.onChange(kind);
    } catch (error) {
      this.logger.warn('Window change handling failed', { error: error.message });
    }
  }

  handle(event) {
    const { client } = this;
    if (!client) return;
    switch (event.name) {
      case 'CreateNotify':
        if (event.parent === this.root) this.select(client, event.wid).catch(() => {});
        break;
      case 'PropertyNotify':
        if (event.atom === this.atom) this.notify('overlay');
        break;
      case 'ConfigureNotify':
        // wid is the window the event came through (the root), wid1 the window configured
        if (event.wid === this.root && this.watched(event.wid1)) this.notify('layer');
        break;
      case 'UnmapNotify':
      case 'DestroyNotify':
        if (event.event === this.root && this.watched(event.wid)) this.notify('layer');
        break;
      case 'MapNotify':
        if (event.event !== this.root) break;
        if (this.watched(event.wid)) this.notify('layer');
        else this.marked(client, event.wid).then(marked => marked && this.notify('overlay')).catch(() => {});
        break;
      default:
    }
  }

  // Whether a newly mapped top-level window, or one of its direct children, carries the overlay mark
  async marked(client, top) {
    const tree = await call(client, 'QueryTree', top).catch(() => null);
    for (const window of [top, ...(tree?.children ?? [])]) {
      const property = await call(client, 'GetProperty', 0, window, this.atom, ANY_PROPERTY_TYPE, 0, 1).catch(() => null);
      if (property?.data?.length) return true;
    }
    return false;
  }
}
