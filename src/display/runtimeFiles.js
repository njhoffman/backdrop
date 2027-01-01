import path from 'path';

// The daemon's files in the runtime dir, which the CLI reads and writes too

export function statePath(runtimeDir) {
  return path.join(runtimeDir, 'state.json');
}

// Held by the daemon from the moment it starts (before state.json exists) until it stops, so a second start cannot
// begin a second daemon meanwhile
export function daemonLockPath(runtimeDir) {
  return path.join(runtimeDir, 'daemon.lock');
}

// What screensaver mode changed on the desktop, while it is on
export function screensaverPath(runtimeDir) {
  return path.join(runtimeDir, 'screensaver.json');
}

// What `backdrop start/stop --wallpaper/--visualizer` asks a running daemon to change (see applyControl):
// the single slot daemons before 2.38.2 read, which the daemon still takes
export function controlPath(runtimeDir) {
  return path.join(runtimeDir, 'control.json');
}

// One file per control request, named by its id; the daemon applies them in name order, oldest first
export const CONTROL_REQUEST = /^control-(.+)\.json$/;

export function controlRequestPath(runtimeDir, id) {
  return path.join(runtimeDir, `control-${id}.json`);
}

// Filters for next that last as long as this daemon (see nextFilters.js); removed when it starts and stops
export function nextFiltersPath(runtimeDir) {
  return path.join(runtimeDir, 'next-filters.json');
}

// Held while a command reads, merges and writes next-filters.json, so commands at once keep each other's values
export function nextFiltersLockPath(runtimeDir) {
  return path.join(runtimeDir, 'next-filters.lock');
}

// What `backdrop restart` leaves for the web server it starts in place of another: { token, port, at }, mode 0600 (src/web/info.js)
export function webHandoffPath(runtimeDir) {
  return path.join(runtimeDir, 'web-handoff.json');
}

// The running `backdrop web`: { pid, port, token }, mode 0600 (src/commands/WebCommand.js)
export function webPath(runtimeDir) {
  return path.join(runtimeDir, 'web.json');
}

// The audio relay's roles (src/display/daemon/AudioRelay.js), for `backdrop audio status`, polybar and the i3 keys
export function audioPath(runtimeDir) {
  return path.join(runtimeDir, 'audio.json');
}

// Rating sync (docs/specs/sync.md): one `backdrop sync` at a time, and the last one's result
export function syncLockPath(runtimeDir) {
  return path.join(runtimeDir, 'sync.lock');
}

// Its downloads of the items kept elsewhere have a lock of their own: they take minutes, in which ratings still sync
export function syncDownloadsLockPath(runtimeDir) {
  return path.join(runtimeDir, 'sync-downloads.lock');
}

export function syncStatusPath(runtimeDir) {
  return path.join(runtimeDir, 'sync-status.json');
}
