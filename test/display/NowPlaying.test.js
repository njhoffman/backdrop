import { expect } from 'chai';
import { NowPlaying, trackKey } from '../../src/display/daemon/NowPlaying.js';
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
    daemon = { logger: silentLogger, enqueue: fn => fn(), exec: async () => '', visualizers: { entries: new Map([['DP-1/lyrics', { instance: { engine: 'sleeve' } }]]) } };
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
    expect(now).to.include({ track: undefined, lyrics: null, music: null, cover: null, coverColors: null });
  });

  it('samples each new song\'s cover once, as pixels and what it is like, telling the cover before the lyrics', async () => {
    const now = make();
    now.use('colors');
    const { onMessage } = watchers[0].options;
    await onMessage(song('spotify:1', null));
    await onMessage(song('spotify:1', [{ time: 0, text: 'la' }]));
    expect(sampled).to.deep.equal(['https://example.invalid/spotify:1.jpg']);
    expect(now.coverColors).to.deep.equal([{ color: [200, 30, 30], share: 1 }]);
    expect(now.cover).to.be.an('object');
    expect(heard).to.deep.equal(['cover', 'lyrics', 'lyrics']);
    await onMessage({ type: 'playback', playback: { state: 'playing' } });
    await onMessage({ type: 'playback', playback: { state: 'playing' } });
    expect(heard.at(-1)).to.equal('music');
    expect(heard.filter(kind => kind === 'music')).to.have.length(1);
  });

  it('knows how bright the cover is from either, and where the artist\'s picture is from sleeve 0.110', async () => {
    const now = make();
    now.use('levels');
    const { onMessage, onHello } = watchers[0].options;
    onHello('0.109.0', 'tok');
    await onMessage({ type: 'cover', key: '1', colors: { background: '#ffffff', main: [{ color: '#ffffff', share: 1 }] } });
    await onMessage(song('spotify:1', null));
    expect(sampled).to.deep.equal([]);
    expect(now.coverBrightness).to.be.closeTo(1, 0.001);
    expect(now.artistUrl()).to.equal(null);
    onHello('0.118.0', 'tok');
    expect(now.artistUrl()).to.match(/^http:\/\/127\.0\.0\.1:\d+\/art\/artist\?key=1&kind=background&token=tok$/);
    now.coverWait = 1;
    await onMessage(song('spotify:2', null));
    expect(now.coverBrightness).to.be.closeTo(0.26, 0.01);
  });

  it('has no cover for a song without one, or when sampling fails, and hears nothing while nobody uses it', async () => {
    const now = make({ sampleArt: async () => { throw new Error('404'); } });
    await now.lyricsMessage('spotify:1', true);
    expect(heard).to.be.empty;
    now.use('auto');
    await watchers[0].options.onMessage(song('spotify:2', null));
    expect(now.cover).to.equal(null);
    expect(now.coverColors).to.equal(null);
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
    // With the token sleeved's hello said (sleeve 0.108.0 wants it on /art/*)
    expect(await now.coverUrl('mpd:/a.flac', null, undefined, 'tok-en_1')).to.equal('http://127.0.0.1:6620/art/current?key=%2Fa.flac&token=tok-en_1');
  });

  it('asks for the cover with the token of the hello of the sleeved it follows', async () => {
    const asked = [];
    const now = make({ coverUrl: async (key, route, track, token) => { asked.push(token); return `https://example.invalid/${track}.jpg`; } });
    // The automatic preset samples the cover here, whatever sleeve sends
    now.use('auto');
    watchers[0].options.onHello('0.108.0', 'abcdefghijklmnopqrstuvwx');
    await watchers[0].options.onMessage(song('spotify:track:1', null));
    expect(asked).to.deep.equal(['abcdefghijklmnopqrstuvwx']);
    // Another sleeved, saying none
    watchers[0].options.onHello('0.104.0');
    await watchers[0].options.onMessage(song('spotify:track:2', null));
    expect(asked).to.deep.equal(['abcdefghijklmnopqrstuvwx', null]);
  });

  describe('cover colors from sleeve 0.58.0', () => {
    const BLUE = { background: '#101030', main: [{ color: '#2040e0', share: 0.6 }, { color: '#101010', share: 0.3 }], darkVibrant: null };
    const hello = version => watchers[0].options.onHello(version);

    it('takes the colors sleeved sent, without sampling the cover, and they come before the song or within the wait', async () => {
      const now = make({ coverWait: 200 });
      now.use('colors');
      hello('0.58.0');
      const { onMessage } = watchers[0].options;
      // In the greeting, before the song's lyrics message
      onMessage({ type: 'cover', key: 'track:1', colors: BLUE });
      await onMessage(song('spotify:track:1', null));
      expect(sampled).to.be.empty;
      expect(now.coverColors).to.deep.equal([{ color: [32, 64, 224], share: 0.6 }, { color: [16, 16, 16], share: 0.3 }]);
      expect(now.cover).to.equal(null);
      // After it: the song waits for them
      const next = onMessage(song('spotify:track:2', null));
      setTimeout(() => onMessage({ type: 'cover', key: 'track:2', colors: { main: [{ color: '#ff0000', share: 1 }] } }), 20);
      await next;
      expect(sampled).to.be.empty;
      expect(now.coverColors).to.deep.equal([{ color: [255, 0, 0], share: 1 }]);
      expect(heard.filter(kind => kind === 'cover')).to.have.length(2);
    });

    it('samples the cover here when no colors come in time, from an older sleeve, or for the automatic preset', async () => {
      const now = make({ coverWait: 20 });
      now.use('colors');
      hello('0.58.0');
      const { onMessage } = watchers[0].options;
      await onMessage(song('spotify:track:1', null));
      expect(sampled).to.have.length(1);
      expect(now.coverColors).to.deep.equal([{ color: [200, 30, 30], share: 1 }]);
      // Colors for another song are not this one's
      onMessage({ type: 'cover', key: 'track:9', colors: BLUE });
      await onMessage(song('spotify:track:2', null));
      expect(sampled).to.have.length(2);
      hello('0.57.3');
      onMessage({ type: 'cover', key: 'track:3', colors: BLUE });
      await onMessage(song('spotify:track:3', null));
      expect(sampled).to.have.length(3);
      // The automatic preset needs what the cover is like, which only a sample gives
      hello('0.58.0');
      now.use('auto');
      onMessage({ type: 'cover', key: 'track:4', colors: BLUE });
      await onMessage(song('spotify:track:4', null));
      expect(sampled).to.have.length(4);
      expect(now.cover).to.be.an('object');
    });

    it('takes colors that come after the wait for the song playing without any, telling the cover again', async () => {
      // The cover would not load, here either: no colors when the wait ran out
      const now = make({ coverWait: 20, sampleArt: async url => { sampled.push(url); return null; } });
      now.use('colors');
      hello('0.85.0');
      const { onMessage } = watchers[0].options;
      await onMessage(song('spotify:track:1', null));
      expect(now.coverColors).to.equal(null);
      expect(heard).to.deep.equal(['cover', 'lyrics']);
      // sleeve's page loaded it on a retry
      await onMessage({ type: 'cover', key: 'track:1', colors: BLUE });
      expect(now.coverColors).to.deep.equal([{ color: [32, 64, 224], share: 0.6 }, { color: [16, 16, 16], share: 0.3 }]);
      expect(heard).to.deep.equal(['cover', 'lyrics', 'cover']);
      // The same colors again, or another song's, change nothing
      await onMessage({ type: 'cover', key: 'track:1', colors: BLUE });
      expect(heard).to.have.length(3);
      // Other colors for the song are its cover's, come late or changed (sleeve 0.99.0)
      await onMessage({ type: 'cover', key: 'track:1', colors: { main: [{ color: '#ff0000', share: 1 }] } });
      expect(now.coverColors[0].color).to.deep.equal([255, 0, 0]);
      await onMessage({ type: 'cover', key: 'track:7', colors: BLUE });
      expect(now.coverColors[0].color).to.deep.equal([255, 0, 0]);
      expect(heard).to.have.length(4);
    });

    it('samples the cover again when its address comes or changes during the song', async () => {
      const now = make({ coverWait: 20 });
      now.use('auto');
      hello('0.99.0');
      const { onMessage } = watchers[0].options;
      const playing = (key, artUrl) => onMessage({ type: 'playback', playback: { state: 'playing', track: { key, artUrl } } });
      await playing('track:1', null);
      await onMessage(song('spotify:track:1', null));
      expect(sampled).to.have.length(1);
      const covers = () => heard.filter(kind => kind === 'cover').length;
      await playing('track:1', 'https://a/1.jpg');
      await new Promise(setImmediate);
      expect([sampled.length, covers()]).to.deep.equal([2, 2]);
      // The same one, another song's first, and none at all change nothing
      await playing('track:1', 'https://a/1.jpg');
      await playing('track:1', null);
      await playing('track:2', 'https://a/2.jpg');
      await new Promise(setImmediate);
      expect([sampled.length, covers()]).to.deep.equal([2, 2]);
    });

    it('samples a late cover here again for the automatic preset, which needs what it is like', async () => {
      let loads = false;
      const now = make({ coverWait: 20, sampleArt: async url => { sampled.push(url); return loads ? RED : null; } });
      now.use('auto');
      hello('0.85.0');
      const { onMessage } = watchers[0].options;
      await onMessage(song('spotify:track:1', null));
      expect(now.cover).to.equal(null);
      loads = true;
      await onMessage({ type: 'cover', key: 'track:1', colors: BLUE });
      expect(sampled).to.have.length(2);
      expect(now.cover).to.be.an('object');
      expect(now.coverColors).to.deep.equal([{ color: [200, 30, 30], share: 1 }]);
      expect(heard.filter(kind => kind === 'cover')).to.have.length(2);
    });

    it('samples the cover here at once, waiting for no colors, while no sleeve page runs', async () => {
      daemon.visualizers.entries.clear();
      const now = make({ coverWait: 5000 });
      now.use('colors');
      hello('0.58.0');
      const started = Date.now();
      await watchers[0].options.onMessage(song('spotify:track:1', null));
      expect(Date.now() - started).to.be.below(1000);
      expect(sampled).to.have.length(1);
    });

    it('takes the track key sleeve 0.59.1 gives, for a player whose name holds a colon', async () => {
      const now = make({ coverWait: 200, coverUrl: undefined });
      now.coverUrl = async (key, route, track) => `https://example.invalid/${track}.jpg`;
      now.use('colors');
      hello('0.59.1');
      const { onMessage } = watchers[0].options;
      onMessage({ type: 'cover', key: 'abc', colors: BLUE });
      await onMessage({ ...song('org.mpris.MediaPlayer2.x:1:abc', null), trackKey: 'abc' });
      expect(sampled).to.be.empty;
      expect(now.coverColors[0].color).to.deep.equal([32, 64, 224]);
      expect(now.trackKeyOf('org.mpris.MediaPlayer2.x:1:abc')).to.equal('abc');
      // From an older sleeve, cut at the first colon as before
      await onMessage(song('mpd:/music/a.flac', null));
      expect(now.trackKeyOf('mpd:/music/a.flac')).to.equal('/music/a.flac');
    });

    it('cuts the track key from a lyrics message\'s player:key', () => {
      expect(trackKey('spotify:track:1')).to.equal('track:1');
      expect(trackKey('mpd:/music/a.flac')).to.equal('/music/a.flac');
      for (const key of [null, '', 'nocolon', ':x', 'spotify:']) expect(trackKey(key)).to.equal(null);
    });
  });
});
