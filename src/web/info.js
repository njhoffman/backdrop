import fs from 'fs-extra';
import { webPath } from '../display/runtimeFiles.js';
import { processStart } from '../display/children.js';

// The running `backdrop web` as web.json records it, for the CLI: `backdrop web` (a second one points at the first),
// `--open` and `status`. A file whose process is gone (killed without its cleanup) counts as none.

export function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// { pid, started, port, token, version }, or null. A file left by a server killed without its cleanup names a pid
// another process may have since: started, its /proc start time, tells them apart, so `backdrop restart` never signals
// that process. A file without it (before 3.115.3) is taken by its pid alone.
export async function readWebInfo(runtimeDir, { alive = processAlive, self = process.pid, startOf = processStart } = {}) {
  const info = await fs.readJson(webPath(runtimeDir)).catch(() => null);
  if (!info || !Number.isInteger(info.pid) || info.pid === self || !alive(info.pid)) return null;
  if (info.started != null && startOf(info.pid) !== info.started) return null;
  return info;
}

// The address that opens the page: with the token, which the page keeps in localStorage, or without it for showing
export function webAddress(port, token) {
  return token ? `http://127.0.0.1:${port}/?token=${token}` : `http://127.0.0.1:${port}/`;
}
