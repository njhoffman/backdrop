import { expect } from 'chai';
import { NowPlaying } from '../../src/display/daemon/NowPlaying.js';
import { silentLogger } from '../helpers/fakes.js';

const RED = Buffer.from(Array.from({ length: 4 }, () => [200, 30, 30]).flat());
const song = (key, lines) => ({ type: 'lyrics', key, result: lines === null ? null : { best: { lyrics: { lines } } }, loading: false });

describe('NowPlaying', () => {
  let daemon, watchers, sampled, heard;

  const make = (options = {}) => {
    const now = new NowPlaying(daemon, {
      followLyrics: watcherOptions => {
        const watcher = { options: watcherOptions, started: false, stopped: false, start() { this.started = true; }, stop() { this.stopped = true; } };
        watchers.push(watcher);
        return watcher;
      },
      coverUrl: async key => `https://example.invalid/${key}.jpg`,
      sampleArt: async url => { sampled.push(url); return RED; },
      ...options
    });
    now.subscribe(kind => { heard.push(kind); });
    return now;
  };

  beforeEach(() => {
    daemon = { logger: silentLogger, enqueue: fn => fn(), exec: async () => '' };
    watchers = [];
    sampled = [];
    heard = [];
  });

  it('follows sleeved while anyone uses it, once for all, and forgets the song when the last is done', async () => {
    const now = make();
    now.use('auto');
    now.use('colors');
    now.use('colors');
    expect(watchers).to.have.length(1);
    await watchers[0].options.onMessage(song('spotify:1', [{ time: 0, text: 'la' }]));
    expect(now).to.include({ track: 'spotify:1', lyrics: true });
    now.release('auto');
    expect(watchers[0].stopped).to.equal(false);
    expect(now.track).to.equal('spotify:1');
    now.release('colors');
    expect(watchers[0].stopped).to.equal(true);
    expect(now).to.include({ track: undefined, lyrics: null, music: null, cover: null, coverPixels: null });
  });

  it('samples each new song\'s cover once, as pixels and what it is like, telling the cover before the lyrics', async () => {
    const now = make();
    now.use('colors');
    const { onMessage } = watchers[0].options;
    await onMessage(song('spotify:1', null));
    await onMessage(song('spotify:1', [{ time: 0, text: 'la' }]));
    expect(sampled).to.deep.equal(['https://example.invalid/spotify:1.jpg']);
    expect(now.coverPixels).to.deep.equal([[200, 30, 30], [200, 30, 30], [200, 30, 30], [200, 30, 30]]);
    expect(now.cover).to.be.an('object');
    expect(heard).to.deep.equal(['cover', 'lyrics', 'lyrics']);
    await onMessage({ type: 'playback', playback: { state: 'playing' } });
    await onMessage({ type: 'playback', playback: { state: 'playing' } });
    expect(heard.at(-1)).to.equal('music');
    expect(heard.filter(kind => kind === 'music')).to.have.length(1);
  });

  it('has no cover for a song without one, or when sampling fails, and hears nothing while nobody uses it', async () => {
    const now = make({ sampleArt: async () => { throw new Error('404'); } });
    await now.lyricsMessage('spotify:1', true);
    expect(heard).to.be.empty;
    now.use('auto');
    await watchers[0].options.onMessage(song('spotify:2', null));
    expect(now.cover).to.equal(null);
    expect(now.coverPixels).to.equal(null);
    expect(heard).to.deep.equal(['cover', 'lyrics']);
  });

  it('follows the server\'s sleeved while the relay does, as a new song there', async () => {
    const now = make();
    now.setRoute({ url: 'http://127.0.0.1:41234/', socket: '/run/peer.sock' });
    expect(watchers).to.be.empty;
    now.use('auto');
    expect(watchers[0].options.socket).to.equal('/run/peer.sock');
    await watchers[0].options.onMessage(song('spotify:1', null));
    now.setRoute({ url: 'http://127.0.0.1:41234/', socket: '/run/peer.sock' });
    expect(watchers).to.have.length(1);
    now.setRoute(null);
    expect(watchers[0].stopped).to.equal(true);
    expect(watchers[1].options.socket).to.equal(undefined);
    expect(now.track).to.equal(undefined);
  });

  it('keeps telling other listeners when one fails', async () => {
    const now = make();
    now.subscribe(() => { throw new Error('boom'); });
    const later = [];
    now.subscribe(kind => { later.push(kind); });
    now.use('auto');
    await watchers[0].options.onMessage({ type: 'playback', playback: { state: 'paused' } });
    expect(later).to.deep.equal(['music']);
  });

  it('takes the cover from sleeved here, by the song\'s key, and the server\'s while the relay follows it', async () => {
    const now = new NowPlaying(daemon);
    expect(await now.coverUrl('mpd:/music/a b.flac', null)).to.equal('http://127.0.0.1:6620/art/current?key=%2Fmusic%2Fa%20b.flac');
    expect(await now.coverUrl('spotify:track:1', { url: 'http://127.0.0.1:41234/' })).to.equal('http://127.0.0.1:41234/art/current?key=track%3A1');
    expect(await now.coverUrl('nokey', null)).to.equal(null);
  });
});
