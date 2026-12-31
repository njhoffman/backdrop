import net from 'net';

// How long a stream that failed waits before it is tried again: doubling from the first to the last, per stream, until it
// opens
export const STREAM_RETRY_MS = 30_000;
export const STREAM_RETRY_MAX_MS = 10 * 60_000;
const REACH_TIMEOUT_MS = 5000;
const PORTS = { 'http:': 80, 'https:': 443, 'rtsp:': 554, 'rtmp:': 1935 };

// Whether a stream's host takes a connection, so the library is not interrupted while the network is down. A link with
// no host or port known here counts as reachable: only mpv can tell.
export function hostAnswers(link, { connect = net.connect, timeout = REACH_TIMEOUT_MS } = {}) {
  let url;
  try {
    url = new URL(link);
  } catch {
    return Promise.resolve(true);
  }
  const port = Number(url.port) || PORTS[url.protocol];
  if (!port || !url.hostname) return Promise.resolve(true);
  return new Promise(resolve => {
    const socket = connect({ host: url.hostname.replace(/^\[|\]$/g, ''), port });
    const done = answers => {
      clearTimeout(timer);
      socket.destroy();
      resolve(answers);
    };
    const timer = setTimeout(done, timeout, false);
    socket.once('connect', () => done(true));
    socket.on('error', () => done(false));
  });
}

// The streams of a wallpaper preset that failed to load, for a Daemon (passed in): mpv's entry of each goes (an entry that
// fails would otherwise be tried on every pass), and it comes back after a growing delay. With none left on a monitor the
// library plays there meanwhile (away), until a stream's host answers again.
export class StreamRetry {
  constructor(daemon, { delay = STREAM_RETRY_MS, maxDelay = STREAM_RETRY_MAX_MS, reachable = hostAnswers } = {}) {
    this.daemon = daemon;
    this.delay = delay;
    this.maxDelay = maxDelay;
    this.reachable = reachable;
  }

  // A screen's streams waiting: { failed: { url: stream }, tries: { url: failures in a row }, away, timer }
  of(screen) {
    screen.streams ??= { failed: new Map(), tries: new Map(), away: false, timer: null };
    return screen.streams;
  }

  // Whether the library plays in place of the screen's streams
  away(screen) {
    return Boolean(screen.streams?.away);
  }

  // A stream's entry was removed after an error; remaining: the entries left
  failed(screen, stream, remaining) {
    const state = this.of(screen);
    state.failed.set(stream.url, stream);
    state.tries.set(stream.url, (state.tries.get(stream.url) ?? 0) + 1);
    if (!remaining && !state.away) {
      state.away = true;
      this.daemon.logger.warn('No stream plays, the library does until one is back', { monitor: screen.monitor.name });
      this.queue(screen, async () => {
        await this.daemon.loadScreenPlaylist(screen, { library: true });
        await this.daemon.writeState();
      });
    }
    this.schedule(screen);
  }

  // mpv opened a stream: its next failure waits the first delay again
  opened(screen, url) {
    screen.streams?.tries.delete(url);
  }

  schedule(screen) {
    const state = this.of(screen);
    if (state.timer || !state.failed.size) return;
    const tries = Math.min(...[...state.failed.keys()].map(url => state.tries.get(url) ?? 1));
    state.timer = setTimeout(() => {
      state.timer = null;
      this.retry(screen).catch(error => this.daemon.logger.warn('Failed to try the streams again', { monitor: screen.monitor.name, error: error.message }));
    }, Math.min(this.delay * 2 ** (tries - 1), this.maxDelay));
    state.timer.unref?.();
  }

  async retry(screen) {
    const state = this.of(screen);
    if (!this.current(screen)) return;
    if (state.away) {
      const urls = [...state.failed.keys()];
      const answers = await Promise.all(urls.map(url => this.reachable(url)));
      if (!this.current(screen) || !state.away) return;
      if (!answers.some(Boolean)) {
        for (const url of urls) state.tries.set(url, (state.tries.get(url) ?? 0) + 1);
        this.schedule(screen);
        return;
      }
    }
    await this.queue(screen, async () => {
      if (state.away) {
        this.daemon.logger.info('Trying the streams again', { monitor: screen.monitor.name });
        await this.daemon.loadScreenPlaylist(screen);
        await this.daemon.writeState();
        return;
      }
      const there = new Set((await screen.client.getProperty('playlist')).map(entry => entry.filename));
      const back = [...state.failed.keys()].filter(url => !there.has(url));
      state.failed.clear();
      for (const url of back) await screen.client.command('loadfile', url, 'append-play');
    });
  }

  // Whether the screen still runs and its preset still plays streams
  current(screen) {
    const { daemon } = this;
    return !daemon.stopping && daemon.screens.get(screen.monitor.name) === screen
      && Boolean(daemon.playingStreams(daemon.screenMode(screen.monitor), screen.monitor));
  }

  queue(screen, task) {
    return this.daemon.enqueue(() => (this.current(screen) ? task() : undefined), 'streams');
  }

  // The screen's playlist is loaded anew (its streams, all of them, or another preset's), or the screen ends
  reset(screen) {
    if (!screen.streams) return;
    clearTimeout(screen.streams.timer);
    Object.assign(screen.streams, { timer: null, away: false });
    screen.streams.failed.clear();
  }
}
