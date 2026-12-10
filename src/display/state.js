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
