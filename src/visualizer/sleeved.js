import net from 'net';
import path from 'path';

const RETRY_MS = 5000;
// How long a command over the socket waits for its reply
const REQUEST_MS = 3000;

// sleeved's Unix socket, where sleeve itself looks for it
export function sleevedSocket(env = process.env) {
  return path.join(env.XDG_RUNTIME_DIR ?? '', 'sleeve', 'sleeved.sock');
}

// Whether a sleeved `lyrics` message means the track has lyrics to show: true when the candidate shown has lines
// (words without times included), false when the lookup ended with none (instrumental, marked none, nothing found)
// or nothing plays, null while a lookup is still out with nothing to show yet, and undefined for any other message
export function hasLyrics(message) {
  if (message?.type !== 'lyrics') return undefined;
  if (message.key === null) return false;
  if (message.result?.best?.lyrics?.lines?.length) return true;
  return message.loading ? null : false;
}

// Whether sleeved runs at socket, and the version its hello says (null from one that does not), from one short
// connection: { running, version }. For backdrop doctor.
export function readSleevedHello(socket = sleevedSocket(), { connect = net.connect, timeout = 1500 } = {}) {
  return new Promise(resolve => {
    let done = false;
    let buffered = '';
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      connection.destroy();
      resolve(result);
    };
    const connection = connect(socket);
    const timer = setTimeout(() => finish({ running: true, version: null }), timeout);
    connection.on('error', () => finish({ running: false, version: null }));
    connection.on('close', () => finish({ running: false, version: null }));
    connection.on('data', chunk => {
      buffered += chunk;
      const end = buffered.indexOf('\n');
      if (end === -1) return;
      try {
        const message = JSON.parse(buffered.slice(0, end));
        finish({ running: true, version: message?.type === 'hello' && typeof message.version === 'string' ? message.version : null });
      } catch {
        finish({ running: true, version: null });
      }
    });
  });
}

// Whether the lyrics a `lyrics` message shows carry word times from their source (NetEase's from sleeve 0.88.0, word-
// timed lyrics ranked first from 0.89.0; the page estimates them otherwise, which never reaches the message): as
// hasLyrics, true or false once known, null while looking, undefined for any other message
export function hasWordTimes(message) {
  const lyrics = hasLyrics(message);
  if (lyrics !== true) return lyrics;
  return message.result.best.lyrics.lines.some(line => Array.isArray(line.words) && line.words.length > 0);
}

// Stays connected to sleeved so as to notice it starting. sleeved forgets every `sleeve ctl display` change when it
// restarts, and every connection starts with a hello message, so onHello(version) means a sleeved that may have forgotten
// them (see docs/specs/sleeve.md). A connection that fails or closes tries again every retry ms, for as long as it takes.
export class SleevedWatcher {
  // onMessage, when given, gets every message after the greeting's hello, parsed; onClose, a connection lost or
  // never made (sleeved not running)
  constructor({ onHello = () => {}, onMessage = null, onClose = () => {}, socket = sleevedSocket(), connect = net.connect, retry = RETRY_MS, logger }) {
    Object.assign(this, { onHello, onMessage, onClose, socket, connect, retry, logger });
    this.stopped = true;
    this.connection = null;
    this.timer = null;
    // Whether the open connection has had its hello, and the commands sent on it waiting for their replies, by id
    this.greeted = false;
    this.pending = new Map();
    this.nextId = 0;
  }

  // Whether a command can go over the socket now: connected, and greeted
  get ready() {
    return Boolean(this.connection && this.greeted);
  }

  // Sends one command over the open connection ({ type, ... }) and resolves with its reply's data, or rejects with
  // its error, a timeout, or the connection gone. Rejects at once while not ready (the caller has another way).
  request(command, { timeout = REQUEST_MS } = {}) {
    if (!this.ready) return Promise.reject(Object.assign(new Error('sleeved is not connected'), { code: 'ENOTCONN' }));
    const id = `backdrop-${++this.nextId}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.settle(id, new Error('sleeved did not answer')), timeout);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      this.connection.write(`${JSON.stringify({ ...command, id })}\n`);
    });
  }

  settle(id, error, data) {
    const waiting = this.pending.get(id);
    if (!waiting) return;
    this.pending.delete(id);
    clearTimeout(waiting.timer);
    if (error) waiting.reject(error);
    else waiting.resolve(data);
  }

  failPending() {
    for (const id of [...this.pending.keys()]) this.settle(id, Object.assign(new Error('sleeved went away'), { code: 'ENOTCONN' }));
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.open();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.connection?.destroy();
    this.connection = null;
    this.greeted = false;
    this.failPending();
  }

  open() {
    if (this.stopped) return;
    const connection = this.connect(this.socket);
    this.connection = connection;
    connection.unref?.();
    let buffered = '';
    let greeted = false;
    this.greeted = false;
    connection.on('data', chunk => {
      if (greeted && !this.onMessage && !this.pending.size) return;
      buffered += chunk;
      for (let end = buffered.indexOf('\n'); end !== -1; end = buffered.indexOf('\n')) {
        const line = buffered.slice(0, end);
        buffered = buffered.slice(end + 1);
        if (!greeted) {
          greeted = true;
          if (this.connection === connection) this.greeted = true;
          this.hello(line);
        } else {
          this.message(line);
        }
        if (!this.onMessage && !this.pending.size) return;
      }
    });
    // A close follows an error; only sleeved going away or never being there reaches here
    connection.on('error', () => {});
    connection.on('close', () => {
      if (this.connection !== connection || this.stopped) return;
      this.connection = null;
      this.greeted = false;
      this.failPending();
      this.onClose();
      this.timer = setTimeout(() => this.open(), this.retry);
      this.timer.unref?.();
    });
  }

  message(line) {
    try {
      const message = JSON.parse(line);
      // A reply to one of ours goes to its request alone
      if (message?.type === 'reply' && this.pending.has(message.id)) {
        this.settle(message.id, message.ok === false ? new Error(message.error ?? 'refused') : null, message.data);
        return;
      }
      this.onMessage?.(message);
    } catch (error) {
      this.logger?.debug('Unreadable message from sleeved', { error: error.message });
    }
  }

  hello(line) {
    try {
      const message = JSON.parse(line);
      // sleeved's version, so that a client sends it only what it takes; null from one that does not say
      if (message.type === 'hello') this.onHello(typeof message.version === 'string' ? message.version : null);
    } catch (error) {
      this.logger?.debug('Unexpected first message from sleeved', { error: error.message });
    }
  }
}
