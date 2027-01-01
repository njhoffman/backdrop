import { expect } from 'chai';
import { EventEmitter } from 'events';
import net from 'net';
import { configureX11Timeout, connect, X11 } from '../../src/display/x11.js';

// An X client over a fake tree: { id: { children, mark, name, geometry } }, where an id missing from it has vanished
function fakeClient(tree, rootChildren, atom = 99) {
  const client = new EventEmitter();
  const gone = id => Object.assign(new Error(`no window ${id}`), { id });
  client.InternAtom = (onlyIfExists, name, done) => done(null, atom);
  client.QueryTree = (id, done) => {
    if (id === 1) return done(null, { children: rootChildren });
    return tree[id] ? done(null, { children: tree[id].children ?? [] }) : done(gone(id));
  };
  client.GetProperty = (del, id, property, type, offset, length, done) => {
    if (!tree[id]) return done(gone(id));
    const value = property === atom ? tree[id].mark : tree[id].name;
    return done(null, { data: Buffer.from(value ?? '') });
  };
  client.GetGeometry = (id, done) => (tree[id] ? done(null, tree[id].geometry) : done(gone(id)));
  return client;
}

describe('X11 overlays', () => {
  const geometry = { xPos: 5, yPos: 6, width: 70, height: 80 };

  it('finds the mark on a window inside a window manager\'s frame, stacking the frame and naming the window', async () => {
    const tree = {
      10: { children: [11], name: 'frame', geometry },
      11: { mark: 'below', name: 'sleeve' }
    };
    expect(await new X11(fakeClient(tree, [10]), 1).overlays()).to.deep.equal([
      { window: 10, position: 'below', name: 'sleeve', geometry: { x: 5, y: 6, width: 70, height: 80 } }
    ]);
  });

  it('finds it on an unmanaged top-level window, and takes that over a child\'s', async () => {
    const tree = {
      20: { children: [21], mark: 'above', name: 'top', geometry },
      21: { mark: 'below', name: 'child' }
    };
    const [found] = await new X11(fakeClient(tree, [20]), 1).overlays();
    expect(found).to.include({ window: 20, position: 'above', name: 'top' });
  });

  it('looks no deeper than a direct child, and passes over unmarked windows', async () => {
    const tree = {
      30: { children: [31], geometry },
      31: { children: [32] },
      32: { mark: 'below' }
    };
    expect(await new X11(fakeClient(tree, [30]), 1).overlays()).to.deep.equal([]);
  });

  it('keeps the stacking order and skips windows that vanish while being looked at', async () => {
    const tree = {
      40: { mark: 'above', name: 'low', geometry },
      42: { mark: 'above', name: 'high', geometry }
    };
    const found = await new X11(fakeClient(tree, [40, 41, 42]), 1).overlays();
    expect(found.map(item => item.name)).to.deep.equal(['low', 'high']);
  });

  it('finds none when no program ever made the mark', async () => {
    expect(await new X11(fakeClient({}, [50], 0), 1).overlays()).to.deep.equal([]);
  });
});

describe('X11 connect', () => {
  it('rejects when the server refuses the connection, which raises nothing elsewhere', async () => {
    // An X server with its most clients reached: status 0, the reason's length, then the reason
    const reason = 'Maximum number of clients reached';
    const server = net.createServer(socket => {
      socket.on('error', () => {});
      socket.once('data', () => socket.end(Buffer.concat([Buffer.from([0, reason.length, 11, 0, 0, 0, 9, 0]), Buffer.from(reason.padEnd(36, '\0'))])));
    });
    // Displays over TCP are at port 6000 + N
    const number = await new Promise((resolve, reject) => {
      const attempt = at => server.once('error', error => (at > 480 ? reject(error) : attempt(at + 1))).listen(6000 + at, '127.0.0.1', () => resolve(at));
      attempt(440);
    });
    const before = process.env.DISPLAY;
    process.env.DISPLAY = `127.0.0.1:${number}`;
    try {
      const error = await connect().then(() => null, failure => failure);
      expect(error?.message).to.include(reason);
    } finally {
      if (before === undefined) delete process.env.DISPLAY;
      else process.env.DISPLAY = before;
      await new Promise(resolve => server.close(resolve));
    }
  });
});

describe('X11 uncoveredArea', () => {
  const TYPE = 300;
  const DOCK = 301;
  const NOTIFICATION = 302;
  const monitor = { x: 1920, y: 0, width: 1920, height: 1080 };

  // windows: { id: { geometry: [x, y, width, height], mapped, inputOnly, dock, children } }, rootChildren bottom to top
  function client(windows, rootChildren, { atoms = true } = {}) {
    const fake = new EventEmitter();
    const gone = id => new Error(`no window ${id}`);
    fake.InternAtom = (onlyIfExists, name, done) => done(null, !atoms ? 0 : { _NET_WM_WINDOW_TYPE: TYPE, _NET_WM_WINDOW_TYPE_DOCK: DOCK, _NET_WM_WINDOW_TYPE_NOTIFICATION: NOTIFICATION }[name] ?? 0);
    fake.QueryTree = (id, done) => (id === 1 ? done(null, { children: rootChildren }) : windows[id] ? done(null, { children: windows[id].children ?? [] }) : done(gone(id)));
    fake.GetWindowAttributes = (id, done) => (windows[id] ? done(null, { mapState: windows[id].mapped === false ? 0 : 2, klass: windows[id].inputOnly ? 2 : 1 }) : done(gone(id)));
    fake.GetGeometry = (id, done) => {
      if (!windows[id]) return done(gone(id));
      const [xPos, yPos, width, height] = windows[id].geometry ?? [0, 0, 1, 1];
      return done(null, { xPos, yPos, width, height });
    };
    fake.GetProperty = (del, id, property, type, offset, length, done) => {
      if (!windows[id]) return done(gone(id));
      const kind = windows[id].dock ? DOCK : windows[id].popup ? NOTIFICATION : 0;
      const data = Buffer.alloc(kind ? 4 : 0);
      if (kind) data.writeUInt32LE(kind, 0);
      return done(null, { data });
    };
    return fake;
  }
  const area = (windows, children, own, options) => new X11(client(windows, children, options), 1).uncoveredArea(monitor, own);

  it('gives the whole monitor when only its own windows lie above the wallpaper', async () => {
    const windows = { 10: { geometry: [1920, 0, 1920, 1080] }, 11: { geometry: [1920, 800, 1920, 280] }, 5: { geometry: [0, 0, 1920, 1080] } };
    // 5, below the wallpaper, and windows on the other monitor do not count
    expect(await area({ ...windows, 20: { geometry: [0, 0, 1920, 1080] } }, [5, 10, 11, 20], [10, 11])).to.deep.equal(monitor);
  });

  it('is null when another window overlaps the monitor above the wallpaper', async () => {
    const windows = { 10: { geometry: [1920, 0, 1920, 1080] }, 30: { geometry: [3000, 500, 400, 300] } };
    expect(await area(windows, [10, 30], [10])).to.equal(null);
  });

  it('passes over unmapped, input-only and vanished windows', async () => {
    const windows = { 10: {}, 30: { geometry: [1920, 0, 100, 100], mapped: false }, 31: { geometry: [1920, 0, 100, 100], inputOnly: true } };
    expect(await area(windows, [10, 30, 31, 32], [10])).to.deep.equal(monitor);
  });

  it('crops docks along the top and bottom edges, found on the window or inside its frame', async () => {
    const windows = {
      10: {}, 40: { geometry: [1920, 0, 1920, 20], dock: true },
      41: { geometry: [1920, 1058, 1920, 22], children: [42] }, 42: { dock: true }
    };
    expect(await area(windows, [10, 40, 41], [10])).to.deep.equal({ x: 1920, y: 20, width: 1920, height: 1038 });
  });

  it('is null for a dock away from the edges, or with no dock atoms at all', async () => {
    expect(await area({ 10: {}, 40: { geometry: [1920, 500, 1920, 20], dock: true } }, [10, 40], [10])).to.equal(null);
    expect(await area({ 10: {}, 40: { geometry: [1920, 0, 1920, 20], dock: true } }, [10, 40], [10], { atoms: false })).to.equal(null);
  });

  it('says which window covers it, and whether only notification popups do', async () => {
    const x11 = windows => new X11(client(windows, Object.keys(windows).map(Number)), 1);
    const popups = x11({ 10: {}, 50: { geometry: [3400, 30, 350, 95], popup: true } });
    expect(await popups.uncoveredArea(monitor, [10])).to.equal(null);
    expect(popups).to.include({ covering: 50, passing: true });
    const both = x11({ 10: {}, 50: { geometry: [3400, 30, 350, 95], popup: true }, 60: { geometry: [1920, 0, 800, 600] } });
    expect(await both.uncoveredArea(monitor, [10])).to.equal(null);
    expect(both).to.include({ covering: 60, passing: false });
    const clear = x11({ 10: {} });
    expect(await clear.uncoveredArea(monitor, [10])).to.deep.equal(monitor);
    expect(clear).to.include({ covering: null, passing: false });
  });

  it('is null when none of its own windows is a top-level', async () => {
    expect(await area({ 10: {} }, [10], [99])).to.equal(null);
  });
});

describe('X11 windowPlacement', () => {
  const TYPE = 300;
  const DESKTOP = 301;
  const VROOT = 302;
  // windows: { id: { parent, desktop, vroot } }; the root is 1
  function placement(windows, id, { atoms = true } = {}) {
    const fake = new EventEmitter();
    fake.InternAtom = (onlyIfExists, name, done) => done(null, !atoms ? 0 : { _NET_WM_WINDOW_TYPE: TYPE, _NET_WM_WINDOW_TYPE_DESKTOP: DESKTOP, __SWM_VROOT: VROOT }[name] ?? 0);
    fake.QueryTree = (window, done) => done(null, { root: 1, parent: windows[window].parent, children: [] });
    fake.GetProperty = (del, window, property, type, offset, length, done) => {
      const data = Buffer.alloc(8);
      if (property === TYPE && windows[window].desktop) {
        data.writeUInt32LE(999, 0);
        data.writeUInt32LE(DESKTOP, 4);
        return done(null, { data });
      }
      if (property === VROOT && windows[window].vroot) return done(null, { data: data.subarray(0, 4) });
      return done(null, { data: Buffer.alloc(0) });
    };
    return new X11(fake, 1).windowPlacement(id);
  }

  it('is root for a child of the root window', async () => {
    expect(await placement({ 10: { parent: 1 } }, 10)).to.deep.equal({ placement: 'root', parent: 1 });
  });

  // A terminal in an i3 frame, as -fdt picked on minerva
  it('is client inside a window that is no desktop', async () => {
    const windows = { 10: { parent: 20 }, 20: { parent: 30 }, 30: { parent: 1 } };
    expect(await placement(windows, 10)).to.deep.equal({ placement: 'client', parent: 20 });
    expect(await placement(windows, 10, { atoms: false })).to.deep.equal({ placement: 'client', parent: 20 });
  });

  it('is desktop inside a window an ancestor marks as the desktop or a virtual root', async () => {
    expect(await placement({ 10: { parent: 20 }, 20: { parent: 30 }, 30: { parent: 1, desktop: true } }, 10))
      .to.deep.equal({ placement: 'desktop', parent: 20 });
    expect(await placement({ 10: { parent: 20 }, 20: { parent: 1, vroot: true } }, 10))
      .to.deep.equal({ placement: 'desktop', parent: 20 });
  });
});

describe('X11 reparentToRoot', () => {
  it('reparents the window to the root at the given place and lowers it', async () => {
    const fake = new EventEmitter();
    const calls = [];
    fake.ReparentWindow = (...args) => calls.push(['reparent', ...args]);
    fake.ConfigureWindow = (...args) => calls.push(['configure', ...args]);
    fake.sync = async () => {};
    await new X11(fake, 1).reparentToRoot(10, 2560, 0);
    expect(calls).to.deep.equal([['reparent', 10, 1, 2560, 0], ['configure', 10, { stackMode: 1 }]]);
  });

  it('throws when X reports an error', async () => {
    const fake = new EventEmitter();
    fake.ReparentWindow = () => fake.emit('error', new Error('BadWindow'));
    fake.ConfigureWindow = () => {};
    fake.sync = async () => {};
    let error;
    await new X11(fake, 1).reparentToRoot(10, 0, 0).catch(e => { error = e; });
    expect(error.message).to.equal('X reparent failed: BadWindow');
  });
});

describe('X11 requests', () => {
  afterEach(() => configureX11Timeout(5000));

  it('fails a request or a sync X never answers, ending the connection, rather than waiting for ever', async () => {
    configureX11Timeout(20);
    const client = new EventEmitter();
    client.QueryTree = () => {};
    client.sync = () => new Promise(() => {});
    client.terminate = () => { client.terminated = (client.terminated ?? 0) + 1; };
    const x = new X11(client, 1);
    expect(await x.topLevel(5).catch(error => error.message)).to.include('QueryTree took over 20 ms');
    expect(await x.check('restack').catch(error => error.message)).to.equal('X restack took over 20 ms');
    expect(client.terminated).to.equal(2);
  });
});
