import { expect } from 'chai';
import { EventEmitter } from 'events';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { EventHub } from '../../src/web/events.js';
import { FakeMpvClient, silentLogger, writeDaemonState } from '../helpers/fakes.js';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
// Waits for a condition, up to a limit: a file read finishes on the thread pool, later under load
const until = async (check, limit = 2000) => {
  for (let waited = 0; !check() && waited < limit; waited += 5) await wait(5);
};

// A response that records what is written to it
class FakeResponse extends EventEmitter {
  constructor() {
    super();
    this.written = [];
    this.ended = false;
  }

  writeHead(status, headers) {
    this.status = status;
    this.headers = headers;
  }

  write(text) {
    this.written.push(text);
  }

  end() {
    this.ended = true;
  }

  get events() {
    return this.written.filter(text => text.startsWith('event: state')).map(text => JSON.parse(text.split('data: ')[1]));
  }
}

describe('EventHub', () => {
  let dir, hub, watched, clients, count;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-events-'));
    clients = new Map();
    count = 0;
    hub = new EventHub({
      runtimeDir: dir, logger: silentLogger, settle: 5, heartbeat: 0,
      snapshot: async () => ({ count: ++count }),
      watch: (folder, listener) => {
        watched = listener;
        const watcher = new EventEmitter();
        watcher.close = () => { watcher.closed = true; };
        return watcher;
      },
      connect: async socketPath => {
        if (socketPath.endsWith('down.sock')) throw new Error('refused');
        const client = new FakeMpvClient();
        clients.set(socketPath, client);
        return client;
      }
    });
  });

  afterEach(async () => {
    await hub.stop();
    await fs.remove(dir);
  });

  const writeState = sockets => writeDaemonState(dir, { pid: process.pid, monitors: sockets.map((socket, index) => ({ name: `M${index}`, socket })) });

  it('closes a connection whose observing fails, and connects each socket once when a change comes during start', async () => {
    const opened = [];
    hub.connect = async socketPath => {
      const client = new FakeMpvClient();
      opened.push(client);
      if (socketPath.endsWith('mute.sock')) client.observeProperty = async () => { throw new Error('mpv went away'); };
      clients.set(socketPath, client);
      return client;
    };
    await writeState(['/run/mute.sock', '/run/a.sock']);
    const starting = hub.start();
    watched('change', 'state.json');
    await starting;
    await until(() => opened.length >= 3);
    await wait(20);
    // The mute one, closed, tried again for the change; a.sock connected once, not once per sync
    expect(opened.filter(client => !client.closed)).to.have.length(1);
    expect([...hub.sockets.keys()]).to.deep.equal(['/run/a.sock']);
    expect(opened.length).to.equal(3);
  });

  it('sends the snapshot when a page connects, then once per burst of changes', async () => {
    await hub.start();
    const page = new FakeResponse();
    await hub.add(page);
    expect(page.headers['content-type']).to.equal('text/event-stream');
    expect(page.events).to.deep.equal([{ count: 1 }]);

    hub.changed();
    hub.changed();
    await wait(20);
    expect(page.events).to.deep.equal([{ count: 1 }, { count: 2 }]);
  });

  it('never sends a page an older snapshot after a newer one, and makes one at a time', async () => {
    const waiting = [];
    let most = 0;
    hub.snapshot = () => new Promise(resolve => {
      const number = ++count;
      waiting.push(() => resolve({ count: number }));
      most = Math.max(most, waiting.length);
    });
    const page = new FakeResponse();
    // Its own first snapshot is slow (1); a change makes the next (2), which comes first
    const added = hub.add(page);
    hub.changed();
    await until(() => waiting.length === 2);
    waiting.splice(1, 1)[0]();
    await until(() => page.events.length === 1);
    waiting.splice(0, 1)[0]();
    await added;
    expect(page.events).to.deep.equal([{ count: 2 }]);
    // Changes while one is made are one more after it
    most = 0;
    hub.changed();
    await until(() => waiting.length === 1);
    for (let change = 0; change < 3; change++) {
      hub.changed();
      await wait(15);
    }
    expect(most).to.equal(1);
    waiting.shift()();
    await until(() => waiting.length === 1);
    waiting.shift()();
    await until(() => page.events.length === 3);
    await wait(15);
    expect(page.events).to.deep.equal([{ count: 2 }, { count: 3 }, { count: 4 }]);
    expect(waiting).to.have.length(0);
  });

  it('follows the mpv sockets state.json lists, sending on their property changes', async () => {
    await writeState(['/run/a.sock', '/run/down.sock']);
    await hub.start();
    expect([...hub.sockets.keys()]).to.deep.equal(['/run/a.sock']);
    expect(clients.get('/run/a.sock').commands.map(command => command[2])).to.deep.equal(['path', 'speed', 'contrast']);

    const page = new FakeResponse();
    await hub.add(page);
    clients.get('/run/a.sock').emit('property-change', { name: 'path', data: '/m/2.mp4' });
    await wait(20);
    expect(page.events).to.have.length(2);

    // The daemon replaced the wallpaper: the old socket is let go, the new one observed
    await writeState(['/run/b.sock']);
    watched('rename', 'state.json');
    await until(() => hub.sockets.has('/run/b.sock') && !hub.sockets.has('/run/a.sock'));
    expect([...hub.sockets.keys()]).to.deep.equal(['/run/b.sock']);
    expect(clients.get('/run/a.sock').closed).to.equal(true);
    watched('change', 'control-1.json');
    await wait(20);
    expect(page.events).to.have.length(3);
  });

  it('drops a page that closed and ends the rest on stop', async () => {
    await hub.start();
    const gone = new FakeResponse();
    const open = new FakeResponse();
    await hub.add(gone);
    await hub.add(open);
    gone.emit('close');
    hub.changed();
    await wait(20);
    expect(gone.events).to.have.length(1);
    expect(open.events).to.have.length(2);
    await hub.stop();
    expect(open.ended).to.equal(true);
  });
});
