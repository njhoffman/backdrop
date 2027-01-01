import { imageStats } from '../../visualizer/autoRules.js';
import { mainColors, sampleCover, sleeveClusters } from '../../visualizer/palette.js';
import { versionAtLeast } from '../../visualizer/SleeveVisualizer.js';
import { SLEEVED_PORT } from '../../audio/SleevedTunnel.js';
import { SleevedWatcher, hasLyrics, hasWordTimes } from '../../visualizer/sleeved.js';

// sleeved here, where the page loads from without the relay (sleeve's DEFAULT_URL)
const LOCAL_SLEEVED = `http://127.0.0.1:${SLEEVED_PORT}/`;
// The first sleeve whose sleeved sends a cover's colors (the `cover` message)
const COVER_COLORS_VERSION = [0, 58];
// The first that serves the artist's picture
const ARTIST_VERSION = [0, 110];

// The average brightness in sleeve's colors of a cover, whose background is its average color; null without one
function backgroundBrightness(colors) {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colors?.background ?? '');
  if (!match) return null;
  const [red, green, blue] = match.slice(1).map(part => parseInt(part, 16) / 255);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
// How long a new song waits for sleeve's colors of its cover before sampling it here: a sleeve page has them well
// under a second after the song changes, and none comes while no page is open
export const COVER_WAIT_MS = 1000;

// The track key sleeved uses for /art/current and in playback and cover messages, cut from a lyrics message's
// "player:track key" for a sleeve older than 0.59.1, which sends no trackKey: wrong for a player whose name holds a
// colon. Null for a key it cannot be.
export function trackKey(key) {
  const at = typeof key === 'string' ? key.indexOf(':') : -1;
  return at < 1 || at === key.length - 1 ? null : key.slice(at + 1);
}

// The URL of the cover the server's sleeved serves for the song a lyrics message names, through the audio relay's
// tunnel (route.url). sleeved names the song "player:track key" in lyrics messages and takes the track key alone at
// /art/current; player names (MPRIS bus names, mpd) hold no colon. token is the one its hello said (sleeve 0.108.0
// wants it on /art/*), left out when it said none. Null for a key it cannot be.
export function serverArtUrl(url, key, track = trackKey(key), token = null) {
  return url && track ? `${url}art/current?key=${encodeURIComponent(track)}${token ? `&token=${encodeURIComponent(token)}` : ''}` : null;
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
    coverUrl = async (key, route, track, token) => serverArtUrl(route ? route.url : LOCAL_SLEEVED, key, track ?? trackKey(key), token),
    sampleArt = url => sampleCover(url),
    coverWait = COVER_WAIT_MS
  } = {}) {
    Object.assign(this, { daemon, followLyrics, coverUrl, sampleArt, coverWait });
    // The followed sleeved's version from its hello, and the last cover colors it sent ({ key, clusters }), with a
    // new song waiting for them (coverWaiter)
    this.sleevedVersion = null;
    // The token its hello said, for its /art/current; null when it said none
    this.sleevedToken = null;
    this.sleeveCover = null;
    this.coverWaiter = null;
    this.users = new Set();
    this.listeners = new Set();
    this.watcher = null;
    // The server's sleeved ({ url, socket }) while the audio relay follows its lyrics (setRoute); null for here
    this.route = null;
    this.reset();
  }

  reset() {
    this.track = undefined;
    // The playing track's key and cover address, from playback messages (artMessage)
    this.art = null;
    this.givenTrackKey = null;
    // true, false, or null while sleeved is looking or has not said
    this.lyrics = null;
    // Whether the lyrics shown carry the source's word times (true, false, null while not known)
    this.words = null;
    // Whether sleeved says a song plays; null until it has said
    this.music = null;
    // The cover's main colors (mainColors' clusters, from sleeve or sampled here) and what it is like
    // (autoRules.imageStats, only from a sample here), or null without them
    this.coverColors = null;
    this.cover = null;
    // How bright it is on average, 0 to 1, from either; null without one
    this.coverBrightness = null;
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
    this.coverWaiter?.resolve(null);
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
    // Another connection, perhaps to another sleeved: its hello says what it sends
    this.sleevedVersion = null;
    this.sleevedToken = null;
    this.sleeveCover = null;
    this.watcher = this.followLyrics({
      ...(this.route ? { socket: this.route.socket } : {}),
      logger: daemon.logger,
      onHello: (version, token = null) => {
        this.sleevedVersion = version;
        this.sleevedToken = token;
        this.sleeveCover = null;
      },
      onMessage: message => {
        // Outside the daemon's queue: a new song waits in it for these
        if (message?.type === 'cover') return this.coverMessage(message);
        if (message?.type === 'playback') {
          this.artMessage(message.playback?.track);
          return daemon.enqueue(() => this.musicMessage(message.playback?.state === 'playing'));
        }
        if (message?.type !== 'lyrics') return undefined;
        const lyrics = hasLyrics(message);
        // trackKey (sleeve 0.59.1) is the track's own key, else cut from key
        const track = typeof message.trackKey === 'string' && message.trackKey ? message.trackKey : null;
        const words = hasWordTimes(message);
        return daemon.enqueue(() => this.lyricsMessage(message.key ?? null, lyrics, track, words));
      },
      onClose: () => daemon.enqueue(async () => {
        await this.forgetLyrics();
        await this.musicMessage(false);
      })
    });
    this.watcher.start();
  }

  // A sleeved lyrics message: key names the song (a new one samples its cover), lyrics true, false or null (looking)
  // words: whether those lyrics carry the source's word times (hasWordTimes)
  async lyricsMessage(key, lyrics, track = null, words = null) {
    if (!this.running) return;
    const newSong = key !== this.track;
    this.track = key;
    // sleeve's own track key when it gives one; kept for the song, since the message closing the connection has none
    if (newSong || track) this.givenTrackKey = track;
    if (lyrics === true || lyrics === false) {
      this.lyrics = lyrics;
      this.words = words === true;
    } else if (newSong) {
      this.lyrics = null;
      this.words = null;
    }
    if (newSong) {
      await this.sampleTheCover(key);
      await this.tell('cover');
    }
    await this.tell('lyrics');
  }

  // The connection closed: whether the song has timed lyrics is not known until sleeved is back, rather than no, so the
  // automatic preset keeps its look for the grace between songs
  async forgetLyrics() {
    if (!this.running) return;
    this.track ??= null;
    this.lyrics = null;
    this.words = null;
    await this.tell('lyrics');
  }

  // A sleeved playback message: whether a song plays (a pause or stop is silence)
  async musicMessage(playing) {
    if (!this.running || playing === this.music) return;
    this.music = playing;
    await this.tell('music');
  }

  // The track key of the song key names: the one sleeve gave with it (0.59.1), else cut from key
  trackKeyOf(key) {
    return (key === this.track && this.givenTrackKey) || trackKey(key);
  }

  // sleeved's colors of the cover playing (sleeve 0.58.0), once per song and in its greeting
  coverMessage(message) {
    const clusters = sleeveClusters(message.colors);
    if (typeof message.key !== 'string' || !clusters) return;
    const before = this.sleeveCover;
    this.sleeveCover = { key: message.key, clusters, brightness: backgroundBrightness(message.colors) };
    // Other colors for the same song: its cover came late or changed (sleeve 0.99.0)
    const changed = before?.key === message.key && JSON.stringify(before.clusters) !== JSON.stringify(clusters);
    if (this.coverWaiter?.key === message.key) {
      this.coverWaiter.resolve(clusters);
      return undefined;
    }
    // Late (sleeve 0.85.0 retries a cover that failed to load, and sends its colors once it loads): for the song playing,
    // still without colors, after any sample under way in the daemon's queue
    return this.daemon.enqueue(() => this.lateCover(message.key, clusters, changed));
  }

  // The cover's colors after the song's wait for them ran out: taken when the song plays on with none (the colors alone
  // wanted), or the cover sampled here again, now that it loads (the automatic preset needs what it is like)
  // changed: they are another cover's, in place of those it had.
  async lateCover(track, clusters, changed = false) {
    if (!this.running || (this.coverColors && !changed) || !this.track || this.trackKeyOf(this.track) !== track) return;
    const key = this.track;
    if (this.users.has('auto')) await this.sampleHere(key);
    else {
      this.coverColors = clusters;
      this.coverBrightness = this.sleeveCover?.brightness ?? null;
    }
    if (!this.coverColors || key !== this.track) return;
    this.daemon.logger.info('Late cover colors', { song: key });
    await this.tell('cover');
  }

  // The cover's address from a playback message, which a player may give or change after the song started (MPRIS names
  // it late): the song's cover is sampled again then. Where a sleeve page gives the colors, its `cover` message does.
  artMessage(track) {
    if (typeof track?.key !== 'string') return undefined;
    const before = this.art;
    this.art = { key: track.key, url: track.artUrl ?? null };
    if (before?.key !== this.art.key || before.url === this.art.url || !this.art.url) return undefined;
    return this.daemon.enqueue(async () => {
      const key = this.track;
      if (!this.running || !key || this.trackKeyOf(key) !== track.key) return;
      if (!this.users.has('auto') && this.runsSleevePage() && versionAtLeast(this.sleevedVersion, COVER_COLORS_VERSION)) return;
      await this.sampleHere(key);
      if (key === this.track) await this.tell('cover');
    });
  }

  // sleeve's colors of the song's cover: those it sent already, else those it sends within coverWait; null when none
  // come (no sleeve page open, a song without a cover)
  async sleeveColors(key) {
    const track = this.trackKeyOf(key);
    if (!track) return null;
    if (this.sleeveCover?.key === track) return this.sleeveCover.clusters;
    return new Promise(resolve => {
      const timer = setTimeout(() => done(null), this.coverWait);
      const done = clusters => {
        clearTimeout(timer);
        if (this.coverWaiter?.resolve === done) this.coverWaiter = null;
        resolve(clusters);
      };
      this.coverWaiter?.resolve(null);
      this.coverWaiter = { key: track, resolve: done };
    });
  }

  // The new song's cover: sleeve's colors of it when its sleeved sends them and only the colors are wanted, since
  // the automatic preset needs what the cover is like, which only a sample here gives; else sampled here
  async sampleTheCover(key) {
    this.coverColors = null;
    this.cover = null;
    this.coverBrightness = null;
    // Only a sleeve page sends the cover's colors: with none here (GLava taking the cover's colors) no wait for them,
    // which misses a page open in a browser tab
    if (!this.users.has('auto') && this.runsSleevePage() && versionAtLeast(this.sleevedVersion, COVER_COLORS_VERSION)) {
      const clusters = await this.sleeveColors(key);
      if (key !== this.track) return;
      if (clusters) {
        this.coverColors = clusters;
        this.coverBrightness = this.sleeveCover?.brightness ?? null;
        return;
      }
    }
    await this.sampleHere(key);
  }

  // Where sleeved serves the picture of the song's artist that its pages show (sleeve 0.110.0), or null
  artistUrl() {
    const track = this.track && this.trackKeyOf(this.track);
    const base = this.route ? this.route.url : LOCAL_SLEEVED;
    if (!track || !base || !versionAtLeast(this.sleevedVersion, ARTIST_VERSION)) return null;
    return `${base}art/artist?key=${encodeURIComponent(track)}&kind=background${this.sleevedToken ? `&token=${encodeURIComponent(this.sleevedToken)}` : ''}`;
  }

  runsSleevePage() {
    return [...(this.daemon.visualizers?.entries?.values() ?? [])].some(entry => entry.instance?.engine === 'sleeve');
  }

  // The cover sampled here: its colors and what it is like, or nothing when it cannot be had
  async sampleHere(key) {
    try {
      const url = await this.coverUrl(key, this.route, this.trackKeyOf(key), this.sleevedToken);
      const buffer = url ? await this.sampleArt(url) : null;
      if (!buffer) return;
      this.cover = imageStats(buffer);
      this.coverBrightness = this.cover?.brightness ?? null;
      const pixels = [];
      for (let offset = 0; offset + 2 < buffer.length; offset += 3) pixels.push([buffer[offset], buffer[offset + 1], buffer[offset + 2]]);
      this.coverColors = mainColors(pixels);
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
