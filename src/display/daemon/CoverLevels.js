import { imageStats } from '../../visualizer/autoRules.js';
import { sampleCover } from '../../visualizer/palette.js';

// How bright the playing song's cover and its artist's picture are, for a Daemon (passed in), so that sleeve's pages can
// even them out (src/visualizer/coverLevel.js). The cover's comes with its colors (NowPlaying); the artist's is sampled here,
// once a song, when a page shows it.
export class CoverLevels {
  constructor(daemon, { samplePicture = sampleCover } = {}) {
    Object.assign(this, { daemon, samplePicture });
    this.cover = null;
    // { song, brightness } of the artist's picture; brightness undefined while it is asked for, null when there is none
    this.artist = null;
    daemon.nowPlaying.subscribe(kind => (kind === 'cover' ? this.newCover() : undefined));
  }

  // The song's cover is known, or known to be missing. Started, not waited for: it runs in the daemon's queue
  newCover() {
    this.cover = this.daemon.nowPlaying.coverBrightness;
    if (this.artist?.song !== this.daemon.nowPlaying.track) this.artist = null;
    this.daemon.visualizers.relevelCovers?.();
  }

  // The brightness (0 to 1) of what a page draws, or null while it is not known. artist: of the artist's picture, which is
  // the cover where there is none, as on the page
  brightnessOf({ artist = false } = {}) {
    if (!artist) return this.cover;
    const song = this.daemon.nowPlaying.track;
    if (!song) return null;
    if (this.artist?.song !== song) this.sampleArtist(song);
    return this.artist.brightness === null ? this.cover : this.artist.brightness ?? null;
  }

  async sampleArtist(song) {
    const asked = { song, brightness: undefined };
    this.artist = asked;
    let brightness = null;
    try {
      const url = this.daemon.nowPlaying.artistUrl();
      const pixels = url ? await this.samplePicture(url) : null;
      brightness = pixels ? imageStats(pixels)?.brightness ?? null : null;
    } catch (error) {
      this.daemon.logger.debug('No picture of the artist', { error: error.message });
    }
    if (this.artist !== asked) return;
    asked.brightness = brightness;
    this.daemon.visualizers.relevelCovers?.();
  }
}
