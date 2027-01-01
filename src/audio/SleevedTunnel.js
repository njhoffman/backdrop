import fs from 'fs-extra';
import net from 'net';
import path from 'path';
import readline from 'readline';
import { SSH_OPTIONS } from './RelayPipe.js';
import { OutageLog } from '../utils/outageLog.js';

// sleeve's daemon on the server, reached from the client over one SSH session: its WebSocket port (the page, the
// session and the cover) on a free local port, and its Unix socket (`sleeve ctl`, backdrop's watchers) at a path in
// the runtime dir. The client's sleeve pages load from there, so they show the song the server plays instead of an
// empty page from a sleeved that sees no player. The session starts again after a delay that doubles up to maxDelay,
// back at the first once one has lasted a minute; it keeps its local port, so the pages it serves need not restart.

// Where sleeved listens, as sleeve's src/daemon/paths.ts sets it
export const SLEEVED_PORT = 6620;
export const PEER_SOCKET = 'peer-sleeved.sock';
const FIRST_DELAY_MS = 2000;
const MAX_DELAY_MS = 30_000;
const STEADY_MS = 60_000;
const READY_MS = 10_000;
const POLL_MS = 100;

// What ssh runs on the server to print its runtime dir, where sleeved keeps its socket
export const RUNTIME_COMMAND = 'printf %s "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"';

// A port free on localhost now
export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// The ssh arguments of the session: both forwards, and nothing run there
export function tunnelArgs(host, { socket, remoteSocket, port, remotePort = SLEEVED_PORT }) {
  return [
    // Its own connection: through a shared master (ControlMaster auto) ssh hands the forwards to the master and
    // exits at once, leaving them behind and nothing to tell when they end
    ...SSH_OPTIONS, '-N', '-o', 'ControlMaster=no', '-o', 'ControlPath=none',
    '-o', 'ExitOnForwardFailure=yes', '-o', 'StreamLocalBindUnlink=yes',
    '-L', `${socket}:${remoteSocket}`, '-L', `127.0.0.1:${port}:127.0.0.1:${remotePort}`, host
  ];
}

export class SleevedTunnel {
  // onReady({ url, socket }) once the forwards are up, after every (re)connection; onChange when health() changed
  constructor({
    host, runtimeDir, spawn, exec, logger, onReady, ssh = 'ssh', remotePort = SLEEVED_PORT, findPort = freePort,
    exists = file => fs.pathExists(file), firstDelay = FIRST_DELAY_MS, maxDelay = MAX_DELAY_MS, readyTimeout = READY_MS,
    pollDelay = POLL_MS, now = Date.now, onChange = null
  }) {
    Object.assign(this, { host, runtimeDir, spawn, exec, logger, onReady, ssh, remotePort, findPort, exists, firstDelay, maxDelay, readyTimeout, pollDelay, now, onChange });
    this.ready = false;
    this.lastError = null;
    this.outage = new OutageLog(logger, { lost: 'Lost the way to the server\'s lyrics, connecting again' });
    this.socket = path.join(runtimeDir, PEER_SOCKET);
    this.port = null;
    this.child = null;
    this.running = false;
    this.timer = null;
    this.delay = firstDelay;
  }

  // For audio.json: whether the forwards are up, and the last reason they went down or did not come up ({ at, message })
  health() {
    return { up: this.ready, lastError: this.lastError };
  }

  changed() {
    try {
      this.onChange?.();
    } catch (error) {
      this.logger.warn('Failed to report the lyrics tunnel', { error: error.message });
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.open().catch(error => this.retry(error.message));
  }

  async stop() {
    this.running = false;
    // An open still on its way finds it changed, and spawns nothing
    this.generation = (this.generation ?? 0) + 1;
    clearTimeout(this.timer);
    this.timer = null;
    const child = this.child;
    this.child = null;
    child?.kill('SIGTERM');
    await fs.remove(this.socket).catch(() => {});
  }

  async open() {
    const generation = this.generation;
    const current = () => this.running && this.generation === generation;
    const remoteRuntime = String(await this.exec(this.ssh, [...SSH_OPTIONS, this.host, '--', RUNTIME_COMMAND])).trim();
    if (!remoteRuntime) throw new Error('no runtime directory on the server');
    if (!current()) return;
    this.port ??= await this.findPort();
    const remoteSocket = path.posix.join(remoteRuntime, 'sleeve', 'sleeved.sock');
    await fs.remove(this.socket).catch(() => {});
    // Stopped while the port or the old socket was seen to: an ssh started now would be nobody's to end
    if (!current()) return;
    const child = this.spawn(this.ssh, tunnelArgs(this.host, { socket: this.socket, remoteSocket, port: this.port, remotePort: this.remotePort }), { stdio: ['ignore', 'ignore', 'pipe'] });
    this.child = child;
    const startedAt = this.now();
    let lastError = '';
    let ready = false;
    if (child.stderr) readline.createInterface({ input: child.stderr }).on('line', line => { if (line.trim()) lastError = line.trim(); });
    let ended = false;
    const finish = reason => {
      if (ended) return;
      ended = true;
      if (this.child !== child) return;
      this.child = null;
      // A forward that never came up may have lost its port to another program
      if (!ready) this.port = null;
      if (this.now() - startedAt >= STEADY_MS) this.delay = this.firstDelay;
      this.retry(lastError || reason);
    };
    child.on('error', error => finish(error.message));
    child.on('exit', code => finish(`exit ${code}`));
    // ssh binds the forwards after logging in, the socket last
    for (const deadline = this.now() + this.readyTimeout; this.now() < deadline;) {
      if (ended || this.child !== child) return;
      if (await this.exists(this.socket)) {
        ready = true;
        this.ready = true;
        this.outage.up();
        this.changed();
        this.logger.info('Following the server\'s lyrics', { host: this.host, port: this.port });
        this.onReady({ url: `http://127.0.0.1:${this.port}/`, socket: this.socket });
        return;
      }
      await new Promise(resolve => setTimeout(resolve, this.pollDelay));
    }
    if (this.child === child) child.kill('SIGTERM');
  }

  retry(reason) {
    if (!this.running) return;
    this.ready = false;
    this.lastError = { at: new Date(this.now()).toISOString(), message: String(reason) };
    this.changed();
    this.outage.down(String(reason), { host: this.host, reason, delay: this.delay });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.running && !this.child) this.open().catch(error => this.retry(error.message));
    }, this.delay);
    this.delay = Math.min(this.delay * 2, this.maxDelay);
  }
}
