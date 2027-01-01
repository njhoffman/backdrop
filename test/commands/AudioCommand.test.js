import { expect } from 'chai';
import fs from 'fs-extra';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import { AudioCommand, describeAudio, describeLag, readAudioStatus } from '../../src/commands/AudioCommand.js';
import { audioPath } from '../../src/display/runtimeFiles.js';
import { setJsonOutput } from '../../src/utils/output.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

describe('AudioCommand', () => {
  let runtimeDir, config, output, written;

  const write = status => fs.writeJsonSync(audioPath(runtimeDir), { pid: process.pid, enabled: true, peer: 'minerva', reachable: true, ...status });
  const command = (options = {}) => new AudioCommand(config, null, silentLogger, { output, hostname: () => 'charon', ...options });

  beforeEach(() => {
    runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backdrop-audio-'));
    config = makeConfig();
    config.config.paths.runtime = runtimeDir;
    written = [];
    output = new PassThrough();
    output.on('data', chunk => written.push(...String(chunk).split('\n').filter(Boolean)));
  });

  afterEach(() => {
    setJsonOutput(false);
    fs.removeSync(runtimeDir);
  });

  it('describes each role in a line', () => {
    expect(describeAudio({ running: true, role: 'client', server: 'minerva', player: 'spotify', volume: 54 })).to.equal('client of minerva: spotify 54%');
    expect(describeAudio({ running: true, role: 'server', peer: 'minerva', player: 'mpd', volume: 40, muted: true })).to.equal('server for minerva: mpd muted');
    expect(describeAudio({ running: true, enabled: true, role: 'local', peer: 'minerva', reachable: true })).to.equal('local');
    expect(describeAudio({ running: true, enabled: true, role: 'local', peer: 'minerva', reachable: false })).to.equal('local (minerva unreachable)');
    expect(describeAudio({ running: true, enabled: false, role: 'local' })).to.equal('local (audio_relay off)');
    expect(describeAudio({ running: false, role: 'local' })).to.equal('local (daemon not running)');
  });

  it('says when a client\'s relay or lyrics are down, and when a role is held', () => {
    const client = { running: true, role: 'client', server: 'minerva', player: 'spotify', volume: 54 };
    expect(describeAudio({ ...client, relay: { up: true }, lyricsTunnel: { up: true } })).to.equal('client of minerva: spotify 54%');
    expect(describeAudio({ ...client, relay: { up: false }, lyricsTunnel: { up: false } })).to.equal('client of minerva: spotify 54% (relay down, lyrics down)');
    expect(describeAudio({ ...client, hold: 'client' })).to.equal('client of minerva: spotify 54% (held)');
    expect(describeAudio({ running: true, role: 'server', peer: 'minerva', hold: 'server' })).to.equal('server for minerva (held)');
    expect(describeAudio({ ...client, hold: 'auto' })).to.equal('client of minerva: spotify 54%');
  });

  it('says how far behind the relayed music plays, and where it aims', () => {
    const relay = { up: true, lagMs: 138, targetMs: 141, speakersMs: 141 };
    expect(describeLag({ role: 'client', relay })).to.equal('music 138 ms behind, its speakers 141 ms');
    expect(describeLag({ role: 'client', relay: { ...relay, targetMs: 101 } })).to.equal('music 138 ms behind, its speakers 141 ms, aiming at 101 ms');
    expect(describeLag({ role: 'client', relay: { ...relay, targetMs: 0, speakersMs: null } })).to.equal('music 138 ms behind, its speakers\' delay unknown');
    for (const status of [{}, { role: 'server', relay }, { role: 'client', relay: null }, { role: 'client', relay: { ...relay, up: false } }, { role: 'client', relay: { ...relay, lagMs: null } }]) {
      expect(describeLag(status)).to.equal(null);
    }
  });

  it('holds a role in the database and has the running daemon decide again', async () => {
    const database = new DatabaseManager();
    database.initialize(':memory:');
    sinon.stub(console, 'log');
    sinon.stub(console, 'error');
    try {
      const sent = [];
      const hold = new AudioCommand(config, database, silentLogger, {
        output, readState: async () => ({ pid: 1 }), sendControl: async (dir, state, change) => { sent.push(change); return state; }
      });
      await hold.run('hold', {}, 'client');
      expect(database.getSetting('audio.hold')).to.equal('client');
      expect(sent).to.deep.equal([{ audio_hold: true }]);
      await hold.run('hold', {}, 'auto');
      expect(database.getSetting('audio.hold')).to.equal(null);
      expect(await hold.run('hold', {}, 'sideways').catch(error => error.message)).to.equal('backdrop audio hold takes server, client, auto');
      // No daemon: kept for its start
      const quiet = new AudioCommand(config, database, silentLogger, { output, readState: async () => null, sendControl: async () => { throw new Error('sent'); } });
      await quiet.run('hold', {}, 'server');
      expect(database.getSetting('audio.hold')).to.equal('server');
    } finally {
      sinon.restore();
      database.close();
    }
  });

  it('reads the local role when the file is missing or its daemon is gone', () => {
    expect(readAudioStatus(runtimeDir)).to.include({ running: false, role: 'local' });
    write({ role: 'client', pid: 2 ** 22 + 1 });
    expect(readAudioStatus(runtimeDir)).to.include({ running: false, role: 'local' });
    write({ role: 'client', server: 'minerva' });
    expect(readAudioStatus(runtimeDir)).to.include({ running: true, role: 'client', server: 'minerva' });
  });

  it('prints the status as a line or as JSON', async () => {
    write({ role: 'client', server: 'minerva', player: 'spotify', volume: 54 });
    await command().run('status', {});
    await command().run('status', { json: true });
    await new Promise(resolve => setImmediate(resolve));
    expect(written[0]).to.equal('client of minerva: spotify 54%');
    expect(JSON.parse(written[1])).to.include({ role: 'client', server: 'minerva', running: true });
  });

  it('follows audio.json, printing a line for each change that shows', async () => {
    let onEvent, closed = false;
    const watch = (dir, listener) => {
      expect(dir).to.equal(runtimeDir);
      onEvent = listener;
      return { close() { closed = true; } };
    };
    write({ role: 'local' });
    const done = command({ watch }).run('status', { follow: true });
    write({ role: 'server', player: 'spotify', volume: 54 });
    onEvent('rename', 'audio.json');
    onEvent('change', 'state.json');
    onEvent('change', 'audio.json');
    output.emit('close');
    expect(await done).to.equal(0);
    expect(closed).to.be.true;
    expect(written).to.deep.equal(['local', 'server for minerva: spotify 54%']);
  });

  it('fails with the reason when it cannot follow, rather than a quiet exit 0', async () => {
    const watch = () => { throw Object.assign(new Error('ENOSPC: System limit for number of file watchers reached'), { code: 'ENOSPC' }); };
    write({ role: 'local' });
    const failure = await command({ watch }).run('status', { follow: true }).then(() => null, error => error.message);
    expect(failure).to.include('Cannot follow').and.to.include('fs.inotify.max_user_watches');
  });

  it('watches the players for the other machine, a JSON line per change, until stdin ends', async () => {
    const input = new PassThrough();
    let watcher;
    const musicWatcher = options => {
      watcher = {
        options,
        async start() { options.onChange({ active: false, player: null, sink: 'x', volume: 50, muted: false }); },
        stop() { watcher.stopped = true; }
      };
      return watcher;
    };
    const done = command({ input, musicWatcher }).run('watch');
    await new Promise(resolve => setImmediate(resolve));
    watcher.options.onChange({ active: true, player: 'spotify', sink: 'x', volume: 50, muted: false });
    input.end();
    expect(await done).to.equal(0);
    expect(watcher.stopped).to.be.true;
    expect(watcher.options).to.include({ grace: 10_000 });
    expect(written.map(line => JSON.parse(line))).to.deep.equal([
      { v: 1, host: 'charon', active: false, player: null, sink: 'x', volume: 50, muted: false },
      { v: 1, host: 'charon', active: true, player: 'spotify', sink: 'x', volume: 50, muted: false }
    ]);
  });
});
