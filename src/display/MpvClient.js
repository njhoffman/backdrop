import net from 'net';
import { EventEmitter } from 'events';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// JSON IPC client for one mpv instance (--input-ipc-server). Replies are matched to requests by
// request_id; everything else mpv sends is emitted as 'event' and as the event's own name.
export class MpvClient extends EventEmitter {
  constructor(socketPath, { timeout = 5000 } = {}) {
    super();
    this.socketPath = socketPath;
    this.timeout = timeout;
    this.socket = null;
    this.buffer = '';
    this.nextId = 1;
    this.pending = new Map();
  }

  // Not connected: not yet open, or its socket closed (mpv gone, or close())
  get closed() {
    return !this.socket;
  }

  // signal: an AbortSignal that ends the attempts, since another mpv may listen on the same path later
  static async connect(socketPath, { attempts = 1, delay = 200, timeout, signal } = {}) {
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (signal?.aborted) throw signal.reason;
      const client = new MpvClient(socketPath, { timeout });
      try {
        await client.open();
        return client;
      } catch (error) {
        lastError = error;
        if (attempt < attempts - 1) {
          await sleep(delay);
        }
      }
    }
    throw new Error(`Cannot connect to mpv at ${socketPath}: ${lastError.message}`);
  }

  open() {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(this.socketPath);

      socket.once('connect', () => {
        socket.off('error', reject);
        // Passed on only to a listener: with none, an EventEmitter 'error' throws (a dying mpv's ECONNRESET would crash
        // the CLI, or the daemon), and handleClose already rejects what was pending
        socket.on('error', error => {
          if (this.listenerCount('error')) this.emit('error', error);
        });
        this.socket = socket;
        resolve();
      });
      socket.once('error', reject);
      // Whole characters: a long playlist reply spans reads, and a title's character may be split between two
      socket.setEncoding('utf8');
      socket.on('data', chunk => this.receive(chunk));
      socket.on('close', () => this.handleClose());
    });
  }

  receive(chunk) {
    this.buffer += chunk;
    let newline;
    while ((newline = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line) {
        this.handleMessage(line);
      }
    }
  }

  handleMessage(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }

    if (message.request_id !== undefined && this.pending.has(message.request_id)) {
      const { resolve, reject, timer, command } = this.pending.get(message.request_id);
      this.pending.delete(message.request_id);
      clearTimeout(timer);
      if (message.error === 'success') {
        resolve(message.data);
      } else {
        reject(new Error(`mpv ${command[0]} failed: ${message.error}`));
      }
    } else if (message.event) {
      this.emit('event', message);
      this.emit(message.event, message);
    }
  }

  handleClose() {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error('mpv connection closed'));
    }
    this.pending.clear();
    this.socket = null;
    this.emit('close');
  }

  command(...command) {
    return this.send(command);
  }

  // One command with its own timeout, for a caller that must not wait as long as a load may take
  send(command, { timeout = this.timeout } = {}) {
    if (!this.socket) {
      return Promise.reject(new Error('mpv connection is not open'));
    }

    const requestId = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`mpv ${command[0]} timed out after ${timeout}ms`));
      }, timeout);

      this.pending.set(requestId, { resolve, reject, timer, command });
      this.socket.write(`${JSON.stringify({ command, request_id: requestId })}\n`);
    });
  }

  getProperty(name, { timeout } = {}) {
    return timeout === undefined ? this.command('get_property', name) : this.send(['get_property', name], { timeout });
  }

  setProperty(name, value) {
    return this.command('set_property', name, value);
  }

  // Property changes arrive as 'property-change' events carrying { id, name, data }
  observeProperty(id, name) {
    return this.command('observe_property', id, name);
  }

  close() {
    if (this.socket) {
      this.socket.end();
      this.socket.destroy();
    }
  }
}
