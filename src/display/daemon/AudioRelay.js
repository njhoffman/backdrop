import fs from 'fs-extra';
import os from 'os';
import { MusicWatcher } from '../../audio/MusicWatcher.js';
import { PeerLink } from '../../audio/PeerLink.js';
import { RelayPipe } from '../../audio/RelayPipe.js';
import { SleevedTunnel } from '../../audio/SleevedTunnel.js';
import { HOLD_SETTING, HOLDS, decideRole, serverHost } from '../../audio/roles.js';
import { RELAY_SINK } from '../../audio/streams.js';
import { audioPath } from '../runtimeFiles.js';

// audio_relay (docs/specs/audio-relay.md), for a Daemon: follows what the music players here play (MusicWatcher) and
// on audio_relay.peer (PeerLink, `backdrop audio watch` there over SSH), and decides which machine is the audio
// server (roles.js). As the client this machine relays the server's music into a null sink (RelayPipe), which the
// visualizer reads in place of source: auto. Each change of role or of the server's volume is written to audio.json in
// the runtime dir, which `backdrop audio status`, polybar and the i3 audio keys read. With audio_relay.lyrics the
// client's sleeve pages follow the server's sleeved too (SleevedTunnel), so they show the song that plays there.
export class AudioRelay {
  constructor(daemon, {
    musicWatcher = options => new MusicWatcher(options),
    peerLink = options => new PeerLink(options),
    relayPipe = options => new RelayPipe(options),
    sleevedTunnel = options => new SleevedTunnel(options),
    hostname = () => daemon.config.hostname?.() ?? os.hostname()
  } = {}) {
    Object.assign(this, { daemon, musicWatcher, peerLink, relayPipe, sleevedTunnel, hostname });
    this.reset();
  }

  reset() {
    this.watcher = null;
    this.link = null;
    this.pipe = null;
    this.peer = null;
    this.local = null;
    this.remote = null;
    this.role = 'local';
    this.since = null;
    this.relaying = null;
    this.tunnel = null;
    // Where the sleeve pages find sleeved while they follow the server's: { url, socket, page }
    this.sleevedRoute = null;
    this.deciding = Promise.resolve();
    // Ending (stop, reconfigure): a tunnel that comes up meanwhile gives the pages no route
    this.ending = false;
  }

  get settings() {
    return this.daemon.config.get().audio_relay ?? {};
  }

  get enabled() {
    return Boolean(this.settings.enabled && this.settings.peer);
  }

  async begin() {
    const { peer, players, grace, watch_command: command, rate, channels, offset_ms: offset } = this.settings;
    const { spawn, exec, logger } = this.daemon;
    this.peer = peer ?? null;
    this.since = Date.now();
    // A stop() while this waits ends it: what it would start then, nothing would stop
    const run = this.run = {};
    if (!this.enabled) {
      await this.write();
      return;
    }
    // A daemon killed as a client leaves its sink; one that is not a client has no use for it
    // The sink made again after the sound server here restarted: the visualizer opens its monitor again
    this.pipe = this.relayPipe({ host: peer, spawn, exec, logger, rate, channels, offset,
      onSinkMade: () => (this.relaying && !this.daemon.stopping ? this.daemon.enqueue(() => this.daemon.visualizers.reload()) : undefined),
      onChange: () => this.healthChanged() });
    await this.pipe.release();
    if (this.run !== run) return;
    this.watcher = this.musicWatcher({
      players, grace: grace * 1000, spawn, exec, logger,
      onChange: snapshot => this.onLocal(snapshot)
    });
    const local = await this.watcher.start();
    if (this.run !== run) return;
    this.local = local;
    this.link = this.peerLink({ host: peer, command, spawn, logger, onState: snapshot => this.onPeer(snapshot) });
    this.link.start();
    logger.info('Audio relay watching', { peer, players });
    await this.write();
  }

  async stop() {
    this.ending = true;
    this.run = null;
    // A decision still queued finds no watcher and changes nothing
    const { watcher, link } = this;
    this.watcher = null;
    watcher?.stop();
    link?.stop();
    await this.deciding;
    await this.pipe?.stop();
    await this.tunnel?.stop();
    // A write still queued would put the file back after the removal
    await this.writing;
    await fs.remove(audioPath(this.daemon.runtimeDir)).catch(() => {});
    this.reset();
  }

  // A saved change to audio_relay: everything starts again with the new settings
  // One at a time, and never awaited in the daemon's queue: what it moves back goes through that queue itself
  reconfigure() {
    this.reconfiguring = (this.reconfiguring ?? Promise.resolve()).then(() => this.beginAgain())
      .catch(error => this.daemon.logger.error('Audio relay failed', { error: error.message }));
    return this.reconfiguring;
  }

  // A saved change to offset_ms alone moves the music at once, so that it can be set by eye
  setOffset() {
    this.pipe?.setOffset(this.settings.offset_ms);
  }

  async beginAgain() {
    if (this.daemon.stopping) return;
    const wasClient = this.role === 'client';
    this.ending = true;
    // Back to the sleeved here before stop() forgets where the pages are
    if (this.sleevedRoute) await this.useSleeved(null);
    // Before the sink it reads goes, and again should a decision on its way have set it meanwhile
    if (wasClient) await this.useSource(null);
    await this.stop();
    if (wasClient) await this.useSource(null);
    if (!this.daemon.stopping) await this.begin();
  }

  onLocal(snapshot) {
    this.local = snapshot;
    return this.decide();
  }

  onPeer(snapshot) {
    this.remote = snapshot;
    return this.decide();
  }

  // Decisions run one at a time, in the order the changes came
  decide() {
    this.deciding = this.deciding.then(() => this.apply()).catch(error => this.daemon.logger.error('Audio relay failed', { error: error.message }));
    return this.deciding;
  }

  // The role held by `backdrop audio hold`, or auto
  get hold() {
    try {
      const hold = this.daemon.database?.getSetting(HOLD_SETTING, 'auto');
      return HOLDS.includes(hold) ? hold : 'auto';
    } catch {
      return 'auto';
    }
  }

  async apply() {
    if (!this.watcher) return;
    const role = decideRole(this.local, this.remote, this.hold);
    if (role !== this.role) {
      this.daemon.logger.info('Audio role', { role, peer: this.peer, from: this.role });
      this.role = role;
      this.since = Date.now();
    }
    const sink = role === 'client' ? this.remote?.sink : null;
    if (sink !== this.relaying) {
      // The visualizer changes source only when it starts or stops relaying, not when the server's sink moves: after the
      // relay's sink is there, and before it goes, so that it never reads one there is none of
      const changes = Boolean(sink) !== Boolean(this.relaying);
      if (changes && !sink) await this.useSource(null);
      if (sink) await this.pipe.start(sink);
      else await this.pipe.stop();
      if (changes && sink) await this.useSource(`${RELAY_SINK}.monitor`);
      if (changes) await this.followLyrics(Boolean(sink));
      this.relaying = sink;
    }
    await this.write();
  }

  // Starts or ends the way to the server's sleeved; the pages move to it once it is up, and back here when it ends
  async followLyrics(on) {
    if (on && this.settings.lyrics !== false && !this.tunnel) {
      this.tunnel = this.sleevedTunnel({
        host: this.peer, runtimeDir: this.daemon.runtimeDir, spawn: this.daemon.spawn, exec: this.daemon.exec, logger: this.daemon.logger,
        onChange: () => this.healthChanged(),
        onReady: ({ url, socket }) => (this.tunnel && !this.ending
          ? this.useSleeved({ url, socket, page: this.hostname() }).catch(error => this.daemon.logger.error('Audio relay failed', { error: error.message }))
          : undefined)
      });
      this.tunnel.start();
    } else if (!on && this.tunnel) {
      const tunnel = this.tunnel;
      this.tunnel = null;
      await tunnel.stop();
      await this.useSleeved(null);
    }
  }

  async useSleeved(route) {
    const same = route?.url === this.sleevedRoute?.url && route?.socket === this.sleevedRoute?.socket;
    if (same) return;
    this.sleevedRoute = route;
    await this.write();
    if (this.daemon.stopping) return;
    this.daemon.autoPreset?.setSleevedRoute?.(route);
    this.daemon.screensaver?.setSleevedRoute?.(route);
    await this.daemon.enqueue(() => this.daemon.visualizers.setSleevedRoute(route));
  }

  async useSource(source) {
    if (this.daemon.stopping) return;
    await this.daemon.enqueue(() => this.daemon.visualizers.setRelaySource(source));
  }

  // The pipe or the lyrics tunnel went up or down: audio.json says so, for polybar and doctor
  healthChanged() {
    if (this.watcher && !this.daemon.stopping) this.write().catch(() => {});
  }

  // What audio.json holds: the role, the host whose speakers play, and that host's player, volume and mute; while a
  // client, the health of the relay pipe and the lyrics tunnel
  status() {
    const server = serverHost(this.role, this.hostname(), this.peer);
    const playing = this.role === 'client' ? this.remote : this.local;
    return {
      pid: process.pid,
      host: this.hostname(),
      peer: this.peer,
      enabled: this.enabled,
      role: this.role,
      // The role held by hand (server or client), or auto
      hold: this.hold,
      server,
      reachable: this.remote !== null,
      player: server ? playing?.player ?? null : null,
      sink: playing?.sink ?? null,
      volume: playing?.volume ?? null,
      muted: Boolean(playing?.muted),
      since: this.since,
      lyricsFrom: this.sleevedRoute ? this.peer : null,
      // RelayPipe.health() while relaying, else null
      relay: this.relaying && this.pipe?.health ? this.pipe.health() : null,
      // { up, lastError } while following the server's lyrics, else null
      lyricsTunnel: this.tunnel?.health ? this.tunnel.health() : null,
      local: this.local,
      remote: this.remote
    };
  }

  // For state.json
  summary() {
    if (!this.enabled) return null;
    const { role, peer, server, reachable, hold } = this.status();
    return { role, peer, server, reachable, hold };
  }

  // One write at a time, each with the status as it is when its turn comes: begin's write and the first role decision
  // overlapped on every start, the second rename finding the shared temporary file already moved (ENOENT)
  write() {
    this.writing = (this.writing ?? Promise.resolve()).then(() => this.writeNow());
    return this.writing;
  }

  async writeNow() {
    const file = audioPath(this.daemon.runtimeDir);
    const temporary = `${file}.${process.pid}.tmp`;
    try {
      await fs.writeJson(temporary, this.status());
      await fs.rename(temporary, file);
    } catch (error) {
      this.daemon.logger.warn('Failed to write audio.json', { error: error.message });
    }
  }
}
