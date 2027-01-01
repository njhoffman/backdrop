import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { AudioRelay } from '../../src/display/daemon/AudioRelay.js';
import { ControlRequests } from '../../src/display/daemon/ControlRequests.js';
import { audioPath } from '../../src/display/runtimeFiles.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

const PLAYING = { active: true, player: 'spotify', sink: 'bluez_output.1', volume: 54, muted: false };
const QUIET = { active: false, player: null, sink: 'alsa_output.hdmi', volume: 80, muted: false };

describe('AudioRelay', () => {
  let runtimeDir, daemon, watcher, link, pipe, sources, routes, sockets, tunnel, relay, held;

  const make = (settings = { enabled: true, peer: 'minerva' }) => {
    const config = makeConfig();
    config.config.audio_relay = { ...config.config.audio_relay, ...settings };
    sources = [];
    routes = [];
    sockets = [];
    tunnel = null;
    held = {};
    daemon = {
      database: { getSetting: (key, fallback) => held[key] ?? fallback },
      config, runtimeDir, logger: silentLogger, spawn() {}, exec: async () => '', stopping: false,
      enqueue: task => Promise.resolve().then(task),
      visualizers: {
        // The same source again is nothing to the manager
        setRelaySource: async source => { if (source !== (sources.at(-1) ?? null)) sources.push(source); },
        setSleevedRoute: async route => { routes.push(route); }
      },
      autoPreset: { setSleevedRoute: route => sockets.push(route) }
    };
    pipe = { calls: [], start: async sink => pipe.calls.push(['start', sink]), stop: async () => pipe.calls.push(['stop']), release: async () => pipe.calls.push(['release']) };
    relay = new AudioRelay(daemon, {
      hostname: () => 'charon',
      musicWatcher: options => {
        watcher = { options, start: async () => QUIET, stop() { watcher.stopped = true; } };
        return watcher;
      },
      peerLink: options => {
        link = { options, start() { link.started = true; }, stop() { link.stopped = true; } };
        return link;
      },
      relayPipe: options => {
        pipe.options = options;
        return pipe;
      },
      sleevedTunnel: options => {
        tunnel = { options, calls: [], start() { tunnel.calls.push('start'); }, async stop() { tunnel.calls.push('stop'); } };
        return tunnel;
      }
    });
    return relay;
  };
  const status = () => fs.readJsonSync(audioPath(runtimeDir));

  beforeEach(() => {
    runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backdrop-relay-'));
  });

  afterEach(() => fs.removeSync(runtimeDir));

  it('does nothing but write the local role while audio_relay is off', async () => {
    await make({ enabled: false, peer: 'minerva' }).begin();
    expect(watcher).to.be.undefined;
    expect(pipe.calls).to.be.empty;
    expect(status()).to.include({ role: 'local', enabled: false, server: null });
    expect(relay.summary()).to.be.null;
  });

  it('writes audio.json one write at a time, so writes at once all land', async () => {
    make({ enabled: false });
    const warnings = [];
    daemon.logger = { ...silentLogger, warn: (message, meta) => warnings.push([message, meta]) };
    await Promise.all([relay.write(), relay.write(), relay.write()]);
    expect(warnings).to.deep.equal([]);
    expect(status().role).to.equal('local');
  });

  it('watches here and on the peer, clearing a sink a killed daemon left', async () => {
    await make().begin();
    expect(pipe.calls).to.deep.equal([['release']]);
    expect(pipe.options).to.include({ host: 'minerva', rate: 48000, channels: 2 });
    expect(watcher.options).to.include({ grace: 10_000 });
    expect(watcher.options.players).to.deep.equal(['spotify', 'mpd', 'musicman']);
    expect(link.options).to.include({ host: 'minerva', command: 'backdrop audio watch' });
    expect(link.started).to.be.true;
    expect(status()).to.include({ role: 'local', host: 'charon', peer: 'minerva', reachable: false });
  });

  it('becomes the client of a peer that plays alone, relaying its sink to the visualizer, and local again after', async () => {
    await make().begin();
    await relay.onPeer({ host: 'minerva', ...PLAYING });
    expect(pipe.calls.at(-1)).to.deep.equal(['start', 'bluez_output.1']);
    expect(sources).to.deep.equal(['backdrop_relay.monitor']);
    expect(status()).to.include({ role: 'client', server: 'minerva', player: 'spotify', volume: 54, reachable: true });
    expect(relay.summary()).to.deep.equal({ role: 'client', peer: 'minerva', server: 'minerva', reachable: true, hold: 'auto' });

    // The server's volume changes: audio.json follows, the pipe and the visualizer stay
    await relay.onPeer({ host: 'minerva', ...PLAYING, volume: 70 });
    expect(pipe.calls.filter(([call]) => call === 'start')).to.have.length(1);
    expect(status()).to.include({ volume: 70 });

    // The server's player moves to another sink: the pipe follows, the visualizer keeps its source
    await relay.onPeer({ host: 'minerva', ...PLAYING, sink: 'alsa_output.usb' });
    expect(pipe.calls.at(-1)).to.deep.equal(['start', 'alsa_output.usb']);
    expect(sources).to.have.length(1);

    // Music starts here too: both local
    await relay.onLocal(PLAYING);
    expect(pipe.calls.at(-1)).to.deep.equal(['stop']);
    expect(sources).to.deep.equal(['backdrop_relay.monitor', null]);
    expect(status()).to.include({ role: 'local', server: null, player: null });
  });

  it('writes the relay pipe\'s and the lyrics tunnel\'s health while a client, again on each change', async () => {
    await make().begin();
    let health = { up: true, restarts: 0, lastError: null, since: '2026-12-29T10:00:00.000Z' };
    pipe.health = () => health;
    expect(status()).to.include({ relay: null, lyricsTunnel: null });
    await relay.onPeer({ host: 'minerva', ...PLAYING });
    expect(status().relay).to.deep.equal(health);
    tunnel.health = () => ({ up: false, lastError: { at: '2026-12-29T10:00:01.000Z', message: 'Connection refused' } });
    health = { up: false, restarts: 1, lastError: { at: '2026-12-29T10:00:02.000Z', message: 'ssh ended (255)' }, since: null };
    pipe.options.onChange();
    await relay.writing;
    expect(status().relay).to.deep.equal(health);
    expect(status().lyricsTunnel).to.deep.equal({ up: false, lastError: { at: '2026-12-29T10:00:01.000Z', message: 'Connection refused' } });
    // Local again: neither
    await relay.onLocal(PLAYING);
    expect(status()).to.include({ relay: null, lyricsTunnel: null });
  });

  it('keeps the role held by audio hold, deciding again when asked', async () => {
    await make().begin();
    await relay.onLocal(PLAYING);
    await relay.onPeer({ host: 'minerva', ...PLAYING });
    expect(status()).to.include({ role: 'local', hold: 'auto' });
    // Both play: the visualizer follows the other machine's music
    held['audio.hold'] = 'client';
    await relay.decide();
    expect(status()).to.include({ role: 'client', hold: 'client', server: 'minerva' });
    expect(pipe.calls.at(-1)).to.deep.equal(['start', 'bluez_output.1']);
    held['audio.hold'] = 'server';
    await relay.decide();
    expect(status()).to.include({ role: 'server', hold: 'server' });
    expect(pipe.calls.at(-1)).to.deep.equal(['stop']);
    // A value the database should not hold counts as auto
    held['audio.hold'] = 'sideways';
    await relay.decide();
    expect(status()).to.include({ role: 'local', hold: 'auto' });
  });

  it('ends a running relay on an audio_hold control request once the hold makes this machine the server', async () => {
    await make().begin();
    await relay.onLocal(QUIET);
    await relay.onPeer({ host: 'minerva', ...PLAYING });
    expect(status()).to.include({ role: 'client' });
    expect(pipe.calls.at(-1)).to.deep.equal(['start', 'bluez_output.1']);
    daemon.audioRelay = relay;
    held['audio.hold'] = 'server';
    await new ControlRequests(daemon).applyRequest({ audio_hold: true });
    // The decision runs through the relay's own chain, not awaited by the request
    await relay.deciding;
    expect(status()).to.include({ role: 'server', hold: 'server' });
    expect(pipe.calls.at(-1)).to.deep.equal(['stop']);
  });

  it('is the server while only it plays, with its own player and volume, and local once the peer is gone', async () => {
    await make().begin();
    await relay.onPeer({ host: 'minerva', ...QUIET });
    await relay.onLocal(PLAYING);
    expect(status()).to.include({ role: 'server', server: 'charon', peer: 'minerva', player: 'spotify', volume: 54 });
    expect(pipe.calls).to.deep.equal([['release']]);
    expect(sources).to.be.empty;
    await relay.onPeer(null);
    expect(status()).to.include({ role: 'local', reachable: false });
  });

  it('gives the visualizer its own source back before the relay\'s sink goes', async () => {
    await make().begin();
    await link.options.onState(PLAYING);
    const order = [];
    pipe.stop = async () => order.push('sink gone');
    daemon.visualizers.setRelaySource = async source => order.push(source);
    await link.options.onState(QUIET);
    expect(order).to.deep.equal([null, 'sink gone']);
    await relay.stop();
  });

  it('starts no link to the peer when stopped while it begins', async () => {
    watcher = link = undefined;
    make();
    let release;
    pipe.release = () => new Promise(resolve => { release = resolve; });
    const beginning = relay.begin();
    await relay.stop();
    release();
    await beginning;
    expect(watcher).to.equal(undefined);
    expect(link).to.equal(undefined);
    expect(fs.existsSync(audioPath(runtimeDir))).to.equal(false);
  });

  it('stops relaying and removes audio.json on stop, ignoring changes after', async () => {
    await make().begin();
    await relay.onPeer({ host: 'minerva', ...PLAYING });
    await relay.stop();
    expect(watcher.stopped).to.be.true;
    expect(link.stopped).to.be.true;
    expect(pipe.calls.at(-1)).to.deep.equal(['stop']);
    expect(fs.existsSync(audioPath(runtimeDir))).to.be.false;
    await relay.onPeer({ host: 'minerva', ...QUIET });
    expect(fs.existsSync(audioPath(runtimeDir))).to.be.false;
  });

  it('gives the visualizer its own source back when the settings change while a client', async () => {
    await make().begin();
    await relay.onPeer({ host: 'minerva', ...PLAYING });
    daemon.config.config.audio_relay.peer = 'nyx';
    // Two saves in a row run one after the other
    await Promise.all([relay.reconfigure(), relay.reconfigure()]);
    expect(sources).to.deep.equal(['backdrop_relay.monitor', null]);
    expect(link.options.host).to.equal('nyx');
    expect(status()).to.include({ role: 'local', peer: 'nyx' });
  });

  describe('the server\'s lyrics', () => {
    const ROUTE = { url: 'http://127.0.0.1:41234/', socket: '/run/peer-sleeved.sock' };

    it('follows the server\'s sleeved once the tunnel is up, and comes back here when the relay ends', async () => {
      await make().begin();
      await relay.onPeer({ host: 'minerva', ...PLAYING });
      expect(tunnel.options).to.include({ host: 'minerva', runtimeDir });
      expect(tunnel.calls).to.deep.equal(['start']);
      // Nothing moves before the forwards are up
      expect(routes).to.be.empty;

      await tunnel.options.onReady(ROUTE);
      expect(routes).to.deep.equal([{ ...ROUTE, page: 'charon' }]);
      expect(sockets).to.deep.equal([{ ...ROUTE, page: 'charon' }]);
      expect(status()).to.include({ lyricsFrom: 'minerva' });

      // A reconnection on the same port changes nothing
      await tunnel.options.onReady(ROUTE);
      expect(routes).to.have.length(1);

      const ended = tunnel;
      await relay.onLocal(PLAYING);
      expect(ended.calls).to.deep.equal(['start', 'stop']);
      expect(routes.at(-1)).to.be.null;
      expect(sockets.at(-1)).to.be.null;
      expect(status()).to.include({ lyricsFrom: null });
    });

    it('opens no tunnel with audio_relay.lyrics off', async () => {
      await make({ enabled: true, peer: 'minerva', lyrics: false }).begin();
      await relay.onPeer({ host: 'minerva', ...PLAYING });
      expect(sources).to.deep.equal(['backdrop_relay.monitor']);
      expect(tunnel).to.be.null;
    });

    it('stops the tunnel with the relay, and a reconfigure brings the pages back here', async () => {
      await make().begin();
      await relay.onPeer({ host: 'minerva', ...PLAYING });
      await tunnel.options.onReady(ROUTE);
      const first = tunnel;
      // A tunnel that comes up as it is being ended gives the pages no route
      const { stop } = pipe;
      pipe.stop = async (...args) => {
        await first.options.onReady({ ...ROUTE, url: 'http://127.0.0.1:9/' });
        return stop?.(...args);
      };
      await relay.reconfigure();
      expect(first.calls).to.deep.equal(['start', 'stop']);
      expect(routes.at(-1)).to.be.null;
    });
  });
});
