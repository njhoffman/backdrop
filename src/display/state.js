import fs from 'fs-extra';
import { processStart } from './children.js';
import { statePath } from './runtimeFiles.js';

// The running daemon as the CLI finds it, apart from Daemon.js so a command need not load the whole daemon

export function isProcessRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// The least every wallpaper is dimmed now, whatever its own dim: the music and night dims (only the music's from a
// daemon before 3.101.1)
export const dimFloor = (state, monitor = null) => state?.monitors?.find(item => item.name === monitor)?.dim_floor ?? state?.dim_floor ?? state?.visualizer?.musicDim ?? 0;

// The visualizer preset chosen, whatever one is laid over it now (visualizer.preset_elsewhere); in the screensaver, the
// preset it took over: its own is no choice, and a new daemon refuses it
export const chosenPreset = state => {
  if (state?.screensaver?.active && state.screensaver.preset_before !== undefined) return state.screensaver.preset_before;
  return (state?.visualizer?.chosen === undefined ? state?.visualizer?.preset : state.visualizer.chosen) ?? null;
};

// Whether the visualizer is on by choice: in the screensaver, as it was before it (the screensaver turns it on)
export const chosenVisualizer = state => {
  if (state?.screensaver?.active && state.screensaver.visualizer_before !== undefined) return state.screensaver.visualizer_before;
  return Boolean(state?.visualizer?.enabled);
};

// Hangs on one item (mpv no longer answering while it plays) before the daemon drops the item, kept in the database
// until its file changes or backdrop retry --hung
export const HANGS_TO_DROP = 2;

// What holds the daemon's queue, from state.json's queue (daemons from 3.118.0): "busy with Bounce.js:286 for 40 s", or
// null when nothing has run longer than QUEUE_BUSY_MS
export function busyWith(state, now = Date.now()) {
  const queue = state?.queue;
  if (!queue?.task) return null;
  const seconds = Math.max(0, Math.round((now - Date.parse(queue.since)) / 1000));
  return `busy with ${queue.task} for ${seconds} s`;
}

// The running daemon's state ({ pid, started, monitors: [{ name, width, height, x, y, socket }] }), or null. A file
// left by a daemon that died without removing it (SIGKILL, the OOM killer) names a pid another process may have
// since: started, its /proc start time, tells them apart, so no CLI command signals that process. A file without it
// (a daemon before 3.77.0) is taken by its pid alone.
export async function readState(runtimeDir, { startOf = processStart } = {}) {
  try {
    const state = await fs.readJson(statePath(runtimeDir));
    if (!isProcessRunning(state.pid)) return null;
    if (state.started != null && startOf(state.pid) !== state.started) return null;
    return state;
  } catch {
    return null;
  }
}
