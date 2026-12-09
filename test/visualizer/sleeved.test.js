import { expect } from 'chai';
import fs from 'fs-extra';
import net from 'net';
import os from 'os';
import path from 'path';
import { SleevedWatcher, hasLyrics, hasWordTimes, readSleevedHello, sleevedSocket } from '../../src/visualizer/sleeved.js';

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
    expect(await readSleevedHello(socket)).to.deep.equal({ running: false, version: null });
    server = await listen(HELLO);
    expect(await readSleevedHello(socket)).to.deep.equal({ running: true, version: '0.37.0' });
  });

  it('tells lyrics with the source\'s word times from those without', () => {
    const lyrics = lines => ({ type: 'lyrics', key: 'k', loading: false, result: { best: { lyrics: { lines } } } });
    expect(hasWordTimes(lyrics([{ time: 0, text: 'a b', words: [{ time: 0, text: 'a' }] }]))).to.equal(true);
    expect(hasWordTimes(lyrics([{ time: 0, text: 'a b' }, { time: 9, text: 'c', words: [] }]))).to.equal(false);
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
