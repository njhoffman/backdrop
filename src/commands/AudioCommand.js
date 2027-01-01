import { spawn as spawnProcess, execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import { promisify } from 'util';
import { MusicWatcher } from '../audio/MusicWatcher.js';
import { WATCH_PROTOCOL } from '../audio/PeerLink.js';
import { HOLD_SETTING, HOLDS } from '../audio/roles.js';
import { sendControl as sendRequest } from '../display/control.js';
import { audioPath } from '../display/runtimeFiles.js';
import { readState as readDaemonState } from '../display/state.js';
import { out, setJsonOutput } from '../utils/output.js';
export { AUDIO_ACTIONS } from './actions.js';

const execFileAsync = promisify(execFile);
const defaultExec = async (file, args) => (await execFileAsync(file, args, { maxBuffer: 16 * 1024 * 1024 })).stdout;


function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// What a running daemon wrote to audio.json, or the local role when no daemon runs or the relay is off
export function readAudioStatus(runtimeDir) {
  try {
    const status = JSON.parse(fs.readFileSync(audioPath(runtimeDir), 'utf8'));
    if (Number.isInteger(status.pid) && alive(status.pid)) return { running: true, ...status };
  } catch {
    // No daemon, or a file being replaced: the local role
  }
  return { running: false, enabled: false, role: 'local', server: null, peer: null, reachable: false, player: null, volume: null, muted: false };
}

// One line for a person: the role, the other machine, and the server's player and volume
export function describeAudio(status) {
  const line = describeRole(status);
  return status.hold && status.hold !== 'auto' && status.running ? `${line} (held)` : line;
}

// How far behind the server's sink the music plays here, and where its speakers and audio_relay.offset_ms put it; null
// while nothing is relayed or the lag is not known yet
export function describeLag({ relay, role } = {}) {
  if (role !== 'client' || !relay?.up || !Number.isFinite(relay.lagMs)) return null;
  const offset = relay.targetMs - (relay.speakersMs ?? 0);
  const speakers = Number.isFinite(relay.speakersMs) ? `its speakers ${relay.speakersMs} ms` : 'its speakers\' delay unknown';
  return `music ${relay.lagMs} ms behind, ${speakers}${offset ? `, aiming at ${relay.targetMs} ms` : ''}`;
}

function describeRole(status) {
  const level = status.muted ? 'muted' : status.volume === null || status.volume === undefined ? null : `${status.volume}%`;
  const playing = [status.player, level].filter(Boolean).join(' ');
  if (status.role === 'server') return `server for ${status.peer}${playing ? `: ${playing}` : ''}`;
  if (status.role === 'client') {
    const down = [status.relay && !status.relay.up && 'relay down', status.lyricsTunnel && !status.lyricsTunnel.up && 'lyrics down'].filter(Boolean);
    return `client of ${status.server}${playing ? `: ${playing}` : ''}${down.length ? ` (${down.join(', ')})` : ''}`;
  }
  if (!status.running) return 'local (daemon not running)';
  if (!status.enabled) return 'local (audio_relay off)';
  return status.reachable ? 'local' : `local (${status.peer} unreachable)`;
}

// `backdrop audio`: status prints the role audio.json holds (once, or again on each change with --follow); watch,
// which the daemon on audio_relay.peer runs here over SSH, prints what the music players here play as JSON lines
// until its stdin closes
export class AudioCommand {
  constructor(config, database, logger, {
    spawn = spawnProcess, exec = defaultExec, input = process.stdin, output = process.stdout,
    watch = fs.watch, musicWatcher = options => new MusicWatcher(options), hostname = () => config.hostname?.() ?? os.hostname(),
    readState = readDaemonState, sendControl = sendRequest
  } = {}) {
    Object.assign(this, { config, database, logger, spawn, exec, input, output, watch, musicWatcher, hostname, readState, sendControl });
  }

  run(action = 'status', options = {}, value = null) {
    if (action === 'watch') return this.watchMusic();
    if (action === 'hold') return this.hold(value);
    return this.status(options);
  }

  // `backdrop audio hold server|client|auto`: kept in the database, and the running daemon decides the role again
  async hold(value) {
    if (!HOLDS.includes(value)) throw new Error(`backdrop audio hold takes ${HOLDS.join(', ')}`);
    if (value === 'auto') this.database.deleteSetting(HOLD_SETTING);
    else this.database.setSetting(HOLD_SETTING, value);
    const state = await this.readState(this.runtimeDir);
    if (state) await this.sendControl(this.runtimeDir, state, { audio_hold: true }, { logfile: this.config.get().paths.logfile });
    out.success(value === 'auto' ? 'The music decides the audio role again' : `Audio role held as ${value} until backdrop audio hold auto`);
    if (!this.config.get().audio_relay?.enabled) out.warn('audio_relay is off: the hold applies once it is on');
    return 0;
  }

  get runtimeDir() {
    return this.config.get().paths.runtime;
  }

  line(status, json) {
    return json ? JSON.stringify(status) : describeAudio(status);
  }

  async status({ json = false, follow = false } = {}) {
    if (json) setJsonOutput(true);
    const status = readAudioStatus(this.runtimeDir);
    let last = this.line(status, json);
    this.output.write(`${last}\n`);
    if (!follow) {
      // Its own line, and not with --follow, which a bar shows
      const lag = json ? null : describeLag(status);
      if (lag) this.output.write(`${lag}\n`);
      return 0;
    }
    // The runtime dir, not the file: the daemon replaces audio.json by renaming, and removes it on stop
    return new Promise((resolve, reject) => {
      let watcher;
      const changed = name => {
        if (name && name !== 'audio.json') return;
        const next = this.line(readAudioStatus(this.runtimeDir), json);
        if (next === last) return;
        last = next;
        this.output.write(`${next}\n`);
      };
      try {
        fs.mkdirSync(this.runtimeDir, { recursive: true, mode: 0o700 });
        watcher = this.watch(this.runtimeDir, (event, name) => changed(name));
      } catch (error) {
        // Thrown, so the command prints why and exits 1: a polybar or i3 loop otherwise saw a quiet exit 0
        const hint = error.code === 'ENOSPC' ? ' (out of inotify watches: raise fs.inotify.max_user_watches)' : '';
        reject(new Error(`Cannot follow ${this.runtimeDir}/audio.json: ${error.message}${hint}`));
        return;
      }
      // A daemon that dies leaves the file behind: notice the pid gone
      const timer = setInterval(() => changed(), 5000);
      const end = () => {
        clearInterval(timer);
        watcher?.close();
        process.off('SIGTERM', end);
        process.off('SIGINT', end);
        resolve(0);
      };
      this.output.on?.('error', end);
      this.output.on?.('close', end);
      process.once('SIGTERM', end);
      process.once('SIGINT', end);
    });
  }

  async watchMusic() {
    setJsonOutput(true);
    const { players, grace } = this.config.get().audio_relay;
    const host = this.hostname();
    const watcher = this.musicWatcher({
      players, grace: grace * 1000, spawn: this.spawn, exec: this.exec, logger: this.logger,
      onChange: snapshot => this.output.write(`${JSON.stringify({ v: WATCH_PROTOCOL, host, ...snapshot })}\n`)
    });
    await watcher.start();
    // The daemon's side keeps stdin open: its end, or a closed stdout, is the session gone
    await new Promise(resolve => {
      const end = () => resolve();
      this.input.on('end', end);
      this.input.on('close', end);
      this.input.on('error', end);
      this.output.on?.('error', end);
      this.input.resume?.();
    });
    watcher.stop();
    this.input.destroy?.();
    return 0;
  }
}
