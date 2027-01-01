import fs from 'fs-extra';
import { webHandoffPath, webPath } from '../display/runtimeFiles.js';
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

// How long a restarted server has to take over from the one before: a file left by a restart that came to nothing counts
// for none after it
const HANDOFF_MS = 60_000;

// Leaves the token and port of a server about to be restarted for the next one, so pages already open go on with it
export async function leaveHandoff(runtimeDir, { token, port }, now = Date.now()) {
  const file = webHandoffPath(runtimeDir);
  // Written anew: an old file would keep its mode
  await fs.remove(file);
  await fs.writeJson(file, { token, port, at: now }, { mode: 0o600 });
}

// What a restart left, taken once: { token, port }, or null
export async function takeHandoff(runtimeDir, now = Date.now()) {
  const file = webHandoffPath(runtimeDir);
  const left = await fs.readJson(file).catch(() => null);
  await fs.remove(file);
  if (typeof left?.token !== 'string' || left.token.length < 32 || !(now - left.at >= 0 && now - left.at < HANDOFF_MS)) return null;
  return { token: left.token, port: left.port };
}

// The address that opens the page: with the token, which the page keeps in localStorage, or without it for showing
export function webAddress(port, token) {
  return token ? `http://127.0.0.1:${port}/?token=${token}` : `http://127.0.0.1:${port}/`;
}
