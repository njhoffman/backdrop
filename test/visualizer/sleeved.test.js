import { expect } from 'chai';
import fs from 'fs-extra';
import net from 'net';
import os from 'os';
import path from 'path';
import { SleevedHub, SleevedWatcher, hasLyrics, hasWordTimes, readSleevedHello, sleevedSocket } from '../../src/visualizer/sleeved.js';

describe('SleevedWatcher', () => {
  let dir, socket, server, watcher, hellos, versions;
  const until = async check => { for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 10)); expect(check()).to.equal(true); };
  const listen = greeting => new Promise(resolve => {
    const clients = [];
    const created = net.createServer(client => {
      clients.push(client);
      client.on('error', () => {});
      client.write(greeting);
    });
    created.closeAll = () => new Promise(done => { clients.forEach(client => client.destroy()); created.close(done); });
    created.listen(socket, () => resolve(created));
  });
  const HELLO = '{"type":"hello","protocol":1,"version":"0.37.0"}\n{"type":"playback"}\n';

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-sleeved-'));
    socket = path.join(dir, 's.sock');
    hellos = 0;
    versions = [];
    watcher = new SleevedWatcher({ onHello: version => { hellos++; versions.push(version); }, socket, retry: 10 });
  });

  afterEach(async () => {
    watcher.stop();
    await server?.closeAll();
    server = null;
    await fs.remove(dir);
  });

  it('reads whether a lyrics message has lyrics to show, undecided while a lookup is out with none yet', () => {
    const lines = [{ time: 1000, text: 'la' }];
    expect(hasLyrics({ type: 'lyrics', key: 'spotify:1', loading: false, result: { best: { lyrics: { lines } } } })).to.equal(true);
    // A pick or refresh reloading keeps what shows
    expect(hasLyrics({ type: 'lyrics', key: 'spotify:1', loading: true, result: { best: { lyrics: { lines } } } })).to.equal(true);
    expect(hasLyrics({ type: 'lyrics', key: 'spotify:1', loading: true, result: null })).to.equal(null);
    // Nothing found, or marked instrumental, or nothing playing
    expect(hasLyrics({ type: 'lyrics', key: 'spotify:1', loading: false, result: { best: null, candidates: [] } })).to.equal(false);
    expect(hasLyrics({ type: 'lyrics', key: 'spotify:1', loading: false, result: null, error: 'offline' })).to.equal(false);
    expect(hasLyrics({ type: 'lyrics', key: null, loading: false, result: null })).to.equal(false);
    expect(hasLyrics({ type: 'playback', playback: null })).to.equal(undefined);
  });

  it('reads whether sleeved runs and its version from one connection, for doctor', async () => {
    expect(await readSleevedHello(socket)).to.deep.equal({ running: false, version: null, protocol: null });
    server = await listen(HELLO);
    expect(await readSleevedHello(socket)).to.deep.equal({ running: true, version: '0.37.0', protocol: 1 });
  });

  it('tells lyrics with the source\'s word times from those without', () => {
    const lyrics = lines => ({ type: 'lyrics', key: 'k', loading: false, result: { best: { lyrics: { lines } } } });
    expect(hasWordTimes(lyrics([{ time: 0, text: 'a b', words: [{ time: 0, text: 'a' }] }]))).to.equal(true);
    expect(hasWordTimes(lyrics([{ time: 0, text: 'a b' }, { time: 9, text: 'c', words: [] }]))).to.equal(false);
    // As sleeve (0.91.0): word-timed only when at least half the sung lines carry words, blank lines left out
    const some = Array.from({ length: 4 }, (_, index) => ({ time: index, text: `line ${index}`, ...(index === 0 ? { words: [{ time: index, text: 'line' }] } : {}) }));
    expect(hasWordTimes(lyrics(some))).to.equal(false);
    expect(hasWordTimes(lyrics([...some.slice(0, 2).map(line => ({ ...line, words: [{ time: line.time, text: 'x' }] })), ...some.slice(2), { time: 9, text: '  ' }]))).to.equal(true);
    expect(hasWordTimes({ type: 'lyrics', key: 'k', loading: true, result: null })).to.equal(null);
    expect(hasWordTimes({ type: 'playback' })).to.equal(undefined);
  });

  it('sends a command over its connection and takes the reply with its id, not passing it on', async () => {
    const got = [];
    const messages = [];
    server = await new Promise(resolve => {
      const created = net.createServer(client => {
        client.on('error', () => {});
        client.write(HELLO);
        client.on('data', chunk => {
          for (const line of String(chunk).split('\n').filter(Boolean)) {
            const command = JSON.parse(line);
            got.push(command);
            // A broadcast before the reply, as sleeved sends one
            client.write(`{"type":"display","displays":{}}\n`);
            client.write(JSON.stringify(command.instance === 'bad' ? { type: 'reply', id: command.id, ok: false, error: 'Unknown value' } : { type: 'reply', id: command.id, ok: true, data: { displays: { x: 1 } } }) + '\n');
          }
        });
        created.client = client;
      });
      created.closeAll = () => new Promise(done => { created.client?.destroy(); created.close(done); });
      created.listen(socket, () => resolve(created));
    });
    watcher = new SleevedWatcher({ onMessage: message => messages.push(message.type), socket, retry: 10 });
    // Not connected yet: refused at once, for the caller to take another way
    const early = await watcher.request({ type: 'display' }).catch(error => error);
    expect(early.code).to.equal('ENOTCONN');
    watcher.start();
    await until(() => watcher.ready);
    expect(await watcher.request({ type: 'display', instance: 'DP-3-main', visible: false })).to.deep.equal({ displays: { x: 1 } });
    expect(got[0]).to.deep.include({ type: 'display', instance: 'DP-3-main', visible: false });
    expect(got[0].id).to.be.a('string');
    const refused = await watcher.request({ type: 'display', instance: 'bad' }).catch(error => error);
    expect(refused.message).to.equal('Unknown value');
    expect(messages).to.deep.equal(['playback', 'display', 'display']);
  });

  it('fails a command waiting on a connection that closes, or that sleeved never answers', async () => {
    server = await listen(HELLO);
    watcher.start();
    await until(() => watcher.ready);
    const unanswered = await watcher.request({ type: 'display' }, { timeout: 20 }).catch(error => error);
    expect(unanswered.message).to.equal('sleeved did not answer');
    const waiting = watcher.request({ type: 'display' }).catch(error => error);
    await server.closeAll();
    server = null;
    expect((await waiting).code).to.equal('ENOTCONN');
    expect(watcher.ready).to.equal(false);
  });

  it('passes every later message to onMessage, lines split across chunks included, and says when it loses sleeved', async () => {
    const messages = [];
    let closes = 0;
    watcher = new SleevedWatcher({ onMessage: message => messages.push(message.type), onClose: () => closes++, socket, retry: 10 });
    server = await listen(`${HELLO}{"type":"lyr`);
    watcher.start();
    await until(() => messages.length === 1);
    expect(messages).to.deep.equal(['playback']);
    await server.closeAll();
    server = null;
    await until(() => closes > 0);
  });

  it('finds the socket where sleeve looks for it', () => {
    expect(sleevedSocket({ XDG_RUNTIME_DIR: '/run/user/1000' })).to.equal('/run/user/1000/sleeve/sleeved.sock');
  });

  it('reports the hello once per connection, whatever follows it', async () => {
    server = await listen(HELLO);
    watcher.start();
    await until(() => hellos === 1);
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(hellos).to.equal(1);
    // sleeved's version, for the options it takes
    expect(versions).to.deep.equal(['0.37.0']);
  });

  it('takes a hello split across chunks', async () => {
    server = net.createServer(client => {
      client.write('{"type":"he');
      setTimeout(() => client.write('llo"}\n'), 5);
    });
    server.closeAll = () => new Promise(done => server.close(done));
    await new Promise(resolve => server.listen(socket, resolve));
    watcher.start();
    await until(() => hellos === 1);
    watcher.stop();
  });

  it('waits for sleeved to appear, and reports it restarting', async () => {
    watcher.start();
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(hellos).to.equal(0);
    server = await listen(HELLO);
    await until(() => hellos === 1);

    await server.closeAll();
    server = await listen(HELLO);
    await until(() => hellos === 2);
  });

  it('ignores a first message that is not a hello', async () => {
    server = await listen('nonsense\n');
    watcher.start();
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(hellos).to.equal(0);
  });

  it('stops trying once stopped, and can start again', async () => {
    watcher.start();
    watcher.stop();
    server = await listen(HELLO);
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(hellos).to.equal(0);
    watcher.start();
    await until(() => hellos === 1);
  });
});

describe('SleevedHub', () => {
  let dir, socket, server, hub, connections;
  const until = async check => { for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 10)); expect(check()).to.equal(true); };
  const listen = greeting => new Promise(resolve => {
    const clients = [];
    const received = [];
    const created = net.createServer(client => {
      connections++;
      clients.push(client);
      client.on('error', () => {});
      client.on('data', data => received.push(...String(data).split('\n').filter(Boolean)));
      client.write(greeting);
    });
    created.clients = clients;
    created.received = received;
    created.closeAll = () => new Promise(done => { clients.forEach(client => client.destroy()); created.close(done); });
    created.listen(socket, () => resolve(created));
  });
  const SNAPSHOT = [
    '{"type":"hello","protocol":1,"version":"0.91.0"}',
    '{"type":"playback","playback":{"state":"playing","track":{"key":"a"}}}',
    '{"type":"lyrics","key":"a","loading":false,"result":null}',
    '{"type":"cover","key":"a","clusters":[]}',
    '{"type":"players","problems":[]}'
  ].join('\n') + '\n';
  const recorder = () => {
    const seen = [];
    return { seen, options: { socket, onHello: version => seen.push(`hello ${version}`), onMessage: message => seen.push(message.type), onClose: () => seen.push('close') } };
  };

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-hub-'));
    socket = path.join(dir, 's.sock');
    connections = 0;
    hub = new SleevedHub({ retry: 10 });
  });

  afterEach(async () => {
    hub.stop();
    await server?.closeAll();
    server = null;
    await fs.remove(dir);
  });

  it('shares one connection, replaying the hello and the last snapshot to a follower that joins it open', async () => {
    server = await listen(SNAPSHOT);
    const first = recorder();
    const one = hub.follow(first.options);
    one.start();
    await until(() => first.seen.length === 5);
    expect(first.seen).to.deep.equal(['hello 0.91.0', 'playback', 'lyrics', 'cover', 'players']);
    const second = recorder();
    const two = hub.follow(second.options);
    two.start();
    await until(() => second.seen.length === 5);
    expect(second.seen).to.deep.equal(['hello 0.91.0', 'playback', 'lyrics', 'cover', 'players']);
    expect(two.ready).to.equal(true);
    // Later messages reach both, once each; another track's playback drops the cover from the snapshot
    server.clients[0].write('{"type":"playback","playback":{"state":"playing","track":{"key":"b"}}}\n');
    await until(() => first.seen.length === 6 && second.seen.length === 6);
    const third = recorder();
    hub.follow(third.options).start();
    await until(() => third.seen.length === 4);
    expect(third.seen).to.deep.equal(['hello 0.91.0', 'playback', 'lyrics', 'players']);
    expect(connections).to.equal(1);
    // One subscribe for the lyrics that show, on the one connection
    expect(server.received.map(line => JSON.parse(line)).map(({ id, ...command }) => command)).to.deep.equal([{ type: 'subscribe', lines: false, lyrics: 'best' }]);
  });

  it('passes the token a hello says to every follower, a late one too, and null for a hello without one', async () => {
    server = await listen(SNAPSHOT.replace('"version":"0.91.0"', '"version":"0.108.0","token":"abcdefghijklmnopqrstuvwx"'));
    const tokens = [];
    const follower = () => hub.follow({ socket, onHello: (version, token) => tokens.push(`${version} ${token}`), onMessage: () => {}, onClose: () => {} });
    follower().start();
    await until(() => tokens.length === 1);
    follower().start();
    await until(() => tokens.length === 2);
    expect(tokens).to.deep.equal(['0.108.0 abcdefghijklmnopqrstuvwx', '0.108.0 abcdefghijklmnopqrstuvwx']);
    hub.stop();
    await server.closeAll();
    server = await listen(SNAPSHOT);
    const older = [];
    hub = new SleevedHub({ retry: 10 });
    hub.follow({ socket, onHello: (version, token) => older.push([version, token]), onMessage: () => {}, onClose: () => {} }).start();
    await until(() => older.length === 1);
    expect(older).to.deep.equal([['0.91.0', null]]);
  });

  it('replays a foreign sleeved\'s hello and snapshot to a late follower, sending it no command', async () => {
    server = await listen(SNAPSHOT.replace('"protocol":1', '"protocol":99'));
    const first = recorder();
    hub.follow(first.options).start();
    await until(() => first.seen.length === 5);
    const second = recorder();
    const late = hub.follow(second.options);
    late.start();
    await until(() => second.seen.length === 5);
    expect(second.seen).to.deep.equal(['hello 0.91.0', 'playback', 'lyrics', 'cover', 'players']);
    expect(late.ready).to.equal(false);
    expect(server.received).to.deep.equal([]);
  });

  it('counts a connection greeted only by a hello', async () => {
    server = await listen('{"type":"playback","playback":{"state":"playing"}}\n');
    const first = recorder();
    const one = hub.follow(first.options);
    one.start();
    await until(() => connections > 0);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(one.ready).to.equal(false);
    expect(first.seen).to.deep.equal([]);
  });

  it('closes the connection with the last follower, and opens another for the next', async () => {
    server = await listen(SNAPSHOT);
    const a = hub.follow(recorder().options);
    const b = hub.follow(recorder().options);
    a.start();
    b.start();
    await until(() => a.ready);
    a.stop();
    expect(b.ready).to.equal(true);
    b.stop();
    expect(hub.links.size).to.equal(0);
    await until(() => server.clients.every(client => client.destroyed || client.readableEnded));
    const again = recorder();
    hub.follow(again.options).start();
    await until(() => again.seen.includes('hello 0.91.0'));
    expect(connections).to.equal(2);
  });

  it('tells a follower joining while sleeved is not there that it is closed, at once', async () => {
    const first = recorder();
    hub.follow(first.options).start();
    await until(() => first.seen.includes('close'));
    const late = recorder();
    const follower = hub.follow(late.options);
    follower.start();
    await until(() => late.seen.includes('close'));
    expect(follower.ready).to.equal(false);
    let refused;
    await follower.request({ type: 'display' }).catch(error => { refused = error.code; });
    expect(refused).to.equal('ENOTCONN');
  });

  it('sends no command to a sleeved of another protocol, warning once, and still follows what it says', async () => {
    const warnings = [];
    hub = new SleevedHub({ retry: 10, logger: { warn: (...args) => warnings.push(args), debug() {} } });
    server = await listen(SNAPSHOT.replace('"protocol":1', '"protocol":2'));
    const seen = recorder();
    const follower = hub.follow(seen.options);
    follower.start();
    await until(() => seen.seen.length === 5);
    expect(follower.ready).to.equal(false);
    expect(warnings).to.have.length(1);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(server.received).to.deep.equal([]);
  });

  it('reads characters split across reads whole', async () => {
    server = await listen('');
    const seen = [];
    const follower = hub.follow({ socket, onMessage: message => seen.push(message.key) });
    follower.start();
    await until(() => server.clients.length === 1);
    const bytes = Buffer.from('{"type":"hello","protocol":1,"version":"0.92.1"}\n{"type":"lyrics","key":"björk"}\n');
    const cut = bytes.indexOf(Buffer.from('ö')) + 1;
    server.clients[0].write(bytes.subarray(0, cut));
    await new Promise(resolve => setTimeout(resolve, 20));
    server.clients[0].write(bytes.subarray(cut));
    await until(() => seen.length === 1);
    expect(seen).to.deep.equal(['björk']);
  });

  it('tries again soon after a lost connection, then backs off, starting over with a hello', () => {
    const watcher = new SleevedWatcher({ socket, retry: 5000 });
    expect(Array.from({ length: 6 }, () => watcher.nextWait())).to.deep.equal([300, 600, 1200, 2400, 4800, 5000]);
    watcher.hello('{"type":"hello","protocol":1,"version":"0.92.1"}');
    expect(watcher.nextWait()).to.equal(300);
  });

  it('keeps one connection for each socket (the relay\'s route apart from this machine\'s)', async () => {
    server = await listen(SNAPSHOT);
    const other = hub.follow({ socket: path.join(dir, 'other.sock') });
    other.start();
    hub.follow(recorder().options).start();
    expect(hub.links.size).to.equal(2);
  });
});
