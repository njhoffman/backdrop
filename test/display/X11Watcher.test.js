import { expect } from 'chai';
import { EventEmitter } from 'events';
import { X11Watcher } from '../../src/display/X11Watcher.js';
import { silentLogger } from '../helpers/fakes.js';

const ROOT = 0x100;
const ATOM = 400;
const tick = () => new Promise(resolve => setImmediate(resolve));

// An X client with a window tree ({ id: [children] }) and marks ({ id: 'below' })
class FakeClient extends EventEmitter {
  constructor(tree, marks = {}) {
    super();
    Object.assign(this, { tree, marks, masks: new Map(), closed: false });
  }

  InternAtom(onlyIfExists, name, callback) { callback(null, ATOM); }

  ChangeWindowAttributes(id, { eventMask }) { this.masks.set(id, eventMask); }

  QueryTree(id, callback) {
    if (!(id in this.tree)) callback(new Error('BadWindow'));
    else callback(null, { root: ROOT, parent: ROOT, children: this.tree[id] });
  }

  GetProperty(remove, id, atom, type, offset, length, callback) {
    callback(null, { data: atom === ATOM && this.marks[id] ? Buffer.from(this.marks[id]) : Buffer.alloc(0) });
  }

  close() { this.closed = true; }
}

describe('X11Watcher', () => {
  let client, changes, logs, watched;

  const make = (options = {}) => new X11Watcher({
    logger: { ...silentLogger, warn: (message, meta) => logs.push([message, meta]) },
    watched: id => watched.has(id),
    onChange: kind => changes.push(kind),
    connect: async () => ({ client, screen: [{ root: ROOT }] }),
    ...options
  });

  beforeEach(() => {
    // A frame 0x200 holding a client window 0x201, and an unmanaged window 0x300
    client = new FakeClient({ [ROOT]: [0x200, 0x300], 0x200: [0x201], 0x300: [] });
    changes = [];
    logs = [];
    watched = new Set([0x300]);
  });

  it('closes the connection when stopped while it was still asking X, keeping none open', async () => {
    let answer;
    client.InternAtom = (onlyIfExists, name, callback) => { answer = () => callback(null, ATOM); };
    const watcher = make();
    const starting = watcher.start();
    await tick();
    watcher.stop();
    answer();
    expect(await starting).to.equal(false);
    expect(watcher.connected).to.equal(false);
    expect(client.closed).to.equal(true);
  });

  it('retries a connection that closed during its first walk of the tree, rather than keeping it as live', async () => {
    let answer;
    client.InternAtom = (onlyIfExists, name, callback) => { answer = () => callback(null, ATOM); };
    const watcher = make({ retry: [5] });
    const starting = watcher.start();
    await tick();
    client.emit('end');
    answer();
    expect(await starting).to.equal(false);
    expect(watcher.connected).to.equal(false);
    expect(watcher.timer).to.not.equal(null);
    watcher.stop();
  });

  it('gives up on a request X never answers, and looks again later', async () => {
    const { configureX11Timeout } = await import('../../src/display/x11.js');
    configureX11Timeout(20);
    try {
      client.InternAtom = () => {};
      client.terminate = () => { client.terminated = true; };
      const watcher = make({ retry: [1000] });
      expect(await watcher.start()).to.equal(false);
      expect(client.terminated).to.equal(true);
      expect(logs[0][1].error).to.include('InternAtom took over 20 ms');
      watcher.stop();
    } finally {
      configureX11Timeout(5000);
    }
  });

  it('selects structure changes on the root and property changes on each top-level and its children, then reports once', async () => {
    const watcher = make();
    expect(await watcher.start()).to.be.true;
    expect(watcher.connected).to.be.true;
    expect(client.masks.get(ROOT)).to.equal(0x00080000);
    for (const id of [0x200, 0x201, 0x300]) expect(client.masks.get(id)).to.equal(0x00400000);
    // Whatever changed while it was not connected
    expect(changes).to.deep.equal(['overlay']);
    // A window created later is selected too, so a mark it gets in a frame is still heard
    client.emit('event', { name: 'CreateNotify', parent: ROOT, wid: 0x400 });
    expect(client.masks.get(0x400)).to.equal(0x00400000);
    watcher.stop();
    expect(client.closed).to.be.true;
    expect(watcher.connected).to.be.false;
  });

  it('reports overlay marks, and moves of watched windows only', async () => {
    const watcher = make();
    await watcher.start();
    changes.length = 0;
    client.emit('event', { name: 'PropertyNotify', wid: 0x201, atom: ATOM });
    client.emit('event', { name: 'PropertyNotify', wid: 0x201, atom: 39 });
    client.emit('event', { name: 'ConfigureNotify', wid: ROOT, wid1: 0x300 });
    client.emit('event', { name: 'ConfigureNotify', wid: ROOT, wid1: 0x200 });
    // Through the window's own StructureNotify, not the root's: not a top-level move
    client.emit('event', { name: 'ConfigureNotify', wid: 0x300, wid1: 0x300 });
    client.emit('event', { name: 'UnmapNotify', event: ROOT, wid: 0x300 });
    client.emit('event', { name: 'DestroyNotify', event: ROOT, wid: 0x200 });
    client.emit('event', { name: 'MapNotify', event: ROOT, wid: 0x300 });
    expect(changes).to.deep.equal(['overlay', 'layer', 'layer', 'layer']);
    watcher.stop();
  });

  it('reports a window that maps with a mark, on itself or a child in its frame', async () => {
    client.tree[0x500] = [0x501];
    client.tree[0x600] = [];
    client.marks[0x501] = 'below';
    const watcher = make();
    await watcher.start();
    changes.length = 0;
    client.emit('event', { name: 'MapNotify', event: ROOT, wid: 0x500 });
    client.emit('event', { name: 'MapNotify', event: ROOT, wid: 0x600 });
    await tick();
    expect(changes).to.deep.equal(['overlay']);
    watcher.stop();
  });

  it('keeps telling the rest when handling a change fails', async () => {
    const watcher = make({ onChange: () => { throw new Error('boom'); } });
    await watcher.start();
    client.emit('event', { name: 'PropertyNotify', wid: 0x201, atom: ATOM });
    expect(logs.map(log => log[0])).to.include('Window change handling failed');
    watcher.stop();
  });

  it('connects again after a growing wait when the connection is lost or cannot be made, and not once stopped', async () => {
    let attempts = 0;
    const watcher = make({
      retry: [5, 10],
      connect: async () => {
        attempts++;
        if (attempts === 1) throw new Error('cannot open display');
        return { client, screen: [{ root: ROOT }] };
      }
    });
    expect(await watcher.start()).to.be.false;
    expect(logs[0]).to.deep.equal(['Cannot watch X for window changes', { error: 'cannot open display', retry: 5 }]);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(attempts).to.equal(2);
    expect(watcher.connected).to.be.true;

    client.emit('end');
    expect(watcher.connected).to.be.false;
    expect(logs.map(log => log[0])).to.include('The X connection for watching windows closed; looking again after placing until it is back');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(attempts).to.equal(3);
    expect(watcher.connected).to.be.true;

    watcher.stop();
    client.emit('end');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(attempts).to.equal(3);
  });

  it('stays unconnected without retrying when there is no display to watch (tests)', async () => {
    let attempts = 0;
    const watcher = make({ connect: () => { attempts++; return null; } });
    expect(await watcher.start()).to.be.false;
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(attempts).to.equal(1);
    expect(logs).to.be.empty;
  });
});
