import { EventEmitter } from 'events';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { ConfigManager } from '../../src/config/ConfigManager.js';
import { statePath } from '../../src/display/runtimeFiles.js';

// Stands in for MpvClient: records commands and answers get_property from `properties`
export class FakeMpvClient extends EventEmitter {
  constructor(properties = {}) {
    super();
    this.properties = { playlist: [], pid: 4242, ...properties };
    this.commands = [];
    this.closed = false;
    this.nextEntryId = 1;
  }

  // Like mpv, every entry has an id, kept while it stays in the playlist
  entries() {
    const playlist = this.properties.playlist;
    if (!Array.isArray(playlist)) return null;
    for (const entry of playlist) if (entry && entry.id === undefined) entry.id = this.nextEntryId++;
    this.nextEntryId = Math.max(this.nextEntryId, ...playlist.map(entry => entry?.id ?? 0)) + 1;
    return playlist;
  }

  // Edits the playlist as mpv would, so a later read sees what the commands did
  editPlaylist([name, ...args]) {
    const playlist = this.entries();
    if (!playlist) return;
    if (name === 'playlist-remove' && Number.isInteger(args[0])) playlist.splice(args[0], 1);
    else if (name === 'playlist-move' && Number.isInteger(args[0]) && Number.isInteger(args[1])) {
      // mpv puts the entry before index2, or last when index2 is the count
      const [entry] = playlist.splice(args[0], 1);
      playlist.splice(args[1] > args[0] ? args[1] - 1 : args[1], 0, entry);
    } else if (name === 'playlist-clear') playlist.splice(0, playlist.length, ...playlist.filter(entry => entry.current));
    else if (name === 'loadfile' && /^insert-at/.test(args[1] ?? '')) playlist.splice(args[2], 0, { filename: args[0], id: this.nextEntryId++ });
    else if (name === 'loadfile' && /^append/.test(args[1] ?? '')) playlist.push({ filename: args[0], id: this.nextEntryId++ });
  }

  async command(...args) {
    this.commands.push(args);
    if (args[0] === 'get_property') {
      // One entry's id, as mpv's playlist/N/id
      const entryId = /^playlist\/(\d+)\/id$/.exec(args[1]);
      const listed = this.entries() ?? this.properties.playlist;
      if (entryId && listed) {
        const entry = listed[Number(entryId[1])];
        if (!entry) throw new Error('mpv get_property failed: property unavailable');
        return entry.id;
      }
      if (!(args[1] in this.properties)) {
        throw new Error('mpv get_property failed: property unavailable');
      }
      // A copy, as each read from mpv is
      if (args[1] === 'playlist') return this.entries()?.map(entry => ({ ...entry })) ?? this.properties.playlist;
      return this.properties[args[1]];
    }
    this.editPlaylist(args);
    if (args[0] === 'set_property') {
      this.properties[args[1]] = args[2];
    }
    return null;
  }

  getProperty(name) {
    return this.command('get_property', name);
  }

  setProperty(name, value) {
    return this.command('set_property', name, value);
  }

  observeProperty(id, name) {
    return this.command('observe_property', id, name);
  }

  close() {
    this.closed = true;
  }
}

export class FakeChild extends EventEmitter {
  constructor(pid) {
    super();
    this.pid = pid;
    this.exitCode = null;
    this.signalCode = null;
  }

  exit(code = 0, signal = null) {
    this.exitCode = code;
    this.signalCode = signal;
    this.emit('exit', code, signal);
  }
}

// A ConfigManager initialized from defaults with the given overrides, without touching disk
export function makeConfig(overrides = {}) {
  const manager = new ConfigManager('/nonexistent/config.yaml');
  manager.config = manager.getDefaultConfig();
  // A runtime dir that does not exist, so no daemon state is ever found there (test/helpers/setup.js
  // already keeps every default path out of the user's directories)
  manager.config.paths.runtime = path.join(os.tmpdir(), `backdrop-test-${process.pid}-missing`);
  manager.userConfig = {};
  for (const [key, value] of Object.entries(overrides)) {
    manager.set(key, value);
  }
  return manager;
}

// A stand-in sha256 for item n: its number in hex, padded to 64 digits, so copy names stay readable in tests
export function fakeSha(n) {
  return Number(n).toString(16).padStart(64, '0');
}

export const silentLogger = {
  info() {}, warn() {}, error() {}, debug() {}, enableConsole() {}
};

export const LISTMONITORS_ONE = 'Screen 0: minimum 8 x 8\nDP-3 connected primary 2304x1296+0+0\n';
export const LISTMONITORS_TWO =
  'Screen 0: minimum 8 x 8\n' +
  'DP-1 connected primary 2560x1440+0+0\n' +
  'HDMI-1 connected 1080x1920+2560+0\n';

let stateWrites = 0;

// Writes a stand-in daemon's state.json as the daemon does: a temporary file renamed into place, so a command polling
// it never reads a truncated file as no daemon. Each write has its own temporary file, so concurrent ones cannot collide.
export async function writeDaemonState(runtimeDir, state) {
  const file = statePath(runtimeDir);
  const temporary = `${file}.${process.pid}.${++stateWrites}.tmp`;
  await fs.writeJson(temporary, state);
  await fs.rename(temporary, file);
}
