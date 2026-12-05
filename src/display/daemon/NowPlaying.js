import { imageStats } from '../../visualizer/autoRules.js';
import { sampleCover } from '../../visualizer/palette.js';
import { SLEEVED_PORT } from '../../audio/SleevedTunnel.js';
import { SleevedWatcher, hasLyrics } from '../../visualizer/sleeved.js';

// sleeved here, where the page loads from without the relay (sleeve's DEFAULT_URL)
const LOCAL_SLEEVED = `http://127.0.0.1:${SLEEVED_PORT}/`;

// The URL of the cover the server's sleeved serves for the song a lyrics message names, through the audio relay's
// tunnel (route.url). sleeved names the song "player:track key" in lyrics messages and takes the track key alone at
// /art/current; player names (MPRIS bus names, mpd) hold no colon. Null for a key it cannot be.
export function serverArtUrl(url, key) {
  const at = typeof key === 'string' ? key.indexOf(':') : -1;
  if (!url || at < 1 || at === key.length - 1) return null;
  return `${url}art/current?key=${encodeURIComponent(key.slice(at + 1))}`;
}

// What plays, as sleeved says, for a Daemon (passed in): the song (sleeved's key), whether it has timed lyrics, whether
// it plays, and its cover sampled once per song (pixels, and what it is like). It follows sleeved while anyone uses it
// (use/release by name): the automatic preset while on, and the visualizer while an instance takes its colors from the
// cover (palette.source: cover). Listeners hear 'lyrics', 'music' and 'cover' after each change, in the daemon's queue.
export class NowPlaying {
  constructor(daemon, {
    followLyrics = options => new SleevedWatcher(options),
    // The cover of the song key names, from the sleeved that named it: the server's while the relay follows it (route),
    // else the one here. sleeved finds it for any player (the MPRIS URL, a picture in the file, a cover in the folder),
    // where playerctl would ask whichever MPRIS player it picks, and none under MPD
    coverUrl = async (key, route) => serverArtUrl(route ? route.url : LOCAL_SLEEVED, key),
    sampleArt = url => sampleCover(url)
  } = {}) {
    Object.assign(this, { daemon, followLyrics, coverUrl, sampleArt });
    this.users = new Set();
    this.listeners = new Set();
    this.watcher = null;
    // The server's sleeved ({ url, socket }) while the audio relay follows its lyrics (setRoute); null for here
    this.route = null;
    this.reset();
  }

  reset() {
    this.track = undefined;
    // true, false, or null while sleeved is looking or has not said
    this.lyrics = null;
    // Whether sleeved says a song plays; null until it has said
    this.music = null;
    // The cover as [r, g, b] pixels and what it is like (autoRules.imageStats), or null without one
    this.coverPixels = null;
    this.cover = null;
  }

  get running() {
    return this.users.size > 0;
  }

  // listener(kind): kind is 'lyrics', 'music' or 'cover'; returns a function that removes it
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // Starts following sleeved for user, when nobody did
  use(user) {
    if (this.users.has(user)) return;
    this.users.add(user);
    if (this.users.size === 1) this.watch();
  }

  // Stops following once the last user is done, forgetting the song
  release(user) {
    if (!this.users.delete(user) || this.users.size) return;
    this.watcher?.stop();
    this.watcher = null;
    this.reset();
  }

  stop() {
    this.users.clear();
    this.watcher?.stop();
    this.watcher = null;
    this.reset();
  }

  // The sleeved to learn the song, its timed lyrics and its cover from: the server's while the relay follows it
  setRoute(route) {
    const next = route?.socket ? { url: route.url ?? null, socket: route.socket } : null;
    if (next?.url === this.route?.url && next?.socket === this.route?.socket) return;
    this.route = next;
    if (!this.running) return;
    this.watcher?.stop();
    // The other sleeved's first message is a new song, whose cover is sampled from there
    this.track = undefined;
    this.watch();
  }

  watch() {
    const { daemon } = this;
    this.watcher = this.followLyrics({
      ...(this.route ? { socket: this.route.socket } : {}),
      logger: daemon.logger,
      onMessage: message => {
        if (message?.type === 'playback') return daemon.enqueue(() => this.musicMessage(message.playback?.state === 'playing'));
        if (message?.type !== 'lyrics') return undefined;
        const lyrics = hasLyrics(message);
        return daemon.enqueue(() => this.lyricsMessage(message.key ?? null, lyrics));
      },
      onClose: () => daemon.enqueue(async () => {
        await this.lyricsMessage(this.track ?? null, false);
        await this.musicMessage(false);
      })
    });
    this.watcher.start();
  }

  // A sleeved lyrics message: key names the song (a new one samples its cover), lyrics true, false or null (looking)
  async lyricsMessage(key, lyrics) {
    if (!this.running) return;
    const newSong = key !== this.track;
    this.track = key;
    if (lyrics === true || lyrics === false) this.lyrics = lyrics;
    else if (newSong) this.lyrics = null;
    if (newSong) {
      await this.sampleTheCover(key);
      await this.tell('cover');
    }
    await this.tell('lyrics');
  }

  // A sleeved playback message: whether a song plays (a pause or stop is silence)
  async musicMessage(playing) {
    if (!this.running || playing === this.music) return;
    this.music = playing;
    await this.tell('music');
  }

  async sampleTheCover(key) {
    this.coverPixels = null;
    this.cover = null;
    try {
      const url = await this.coverUrl(key, this.route);
      const buffer = url ? await this.sampleArt(url) : null;
      if (!buffer) return;
      this.cover = imageStats(buffer);
      this.coverPixels = [];
      for (let offset = 0; offset + 2 < buffer.length; offset += 3) this.coverPixels.push([buffer[offset], buffer[offset + 1], buffer[offset + 2]]);
    } catch (error) {
      this.daemon.logger.debug?.('No cover for the song', { error: error.message });
    }
  }

  async tell(kind) {
    for (const listener of [...this.listeners]) {
      try {
        await listener(kind);
      } catch (error) {
        this.daemon.logger.warn('Now playing listener failed', { kind, error: error.message });
      }
    }
  }
}
