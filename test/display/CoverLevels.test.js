import { expect } from 'chai';
import { CoverLevels } from '../../src/display/daemon/CoverLevels.js';
import { silentLogger } from '../helpers/fakes.js';

const WHITE = Buffer.alloc(12, 255);

describe('CoverLevels', () => {
  let daemon, hear, told, asked, answer;
  const make = () => new CoverLevels(daemon, { samplePicture: url => { asked.push(url); return answer(); } });
  const settled = () => new Promise(resolve => setTimeout(resolve, 5));
  beforeEach(() => {
    told = 0;
    asked = [];
    answer = async () => WHITE;
    daemon = { logger: silentLogger, visualizers: { relevelCovers: () => { told++; } },
      nowPlaying: { track: 'a', coverBrightness: 0.4, artistUrl: () => 'http://x/artist', subscribe: fn => { hear = fn; } } };
  });

  it('keeps the last song\'s cover until the next one\'s is known', () => {
    const levels = make();
    expect(levels.brightnessOf()).to.equal(null);
    hear('cover');
    expect(levels.brightnessOf()).to.equal(0.4);
    daemon.nowPlaying.coverBrightness = null;
    hear('lyrics');
    expect(levels.brightnessOf()).to.equal(0.4);
    hear('cover');
    expect(levels.brightnessOf()).to.equal(null);
    expect(told).to.equal(2);
  });

  it('samples the artist\'s picture once a song, and takes the cover where there is none', async () => {
    const levels = make();
    hear('cover');
    expect(levels.brightnessOf({ artist: true })).to.equal(null);
    await settled();
    expect(levels.brightnessOf({ artist: true })).to.be.closeTo(1, 0.001);
    expect([asked.length, told]).to.deep.equal([1, 2]);
    daemon.nowPlaying.track = 'b';
    answer = async () => { throw new Error('404'); };
    hear('cover');
    levels.brightnessOf({ artist: true });
    await settled();
    expect(levels.brightnessOf({ artist: true })).to.equal(0.4);
    expect(asked).to.have.length(2);
  });

  it('drops a picture that comes after its song', async () => {
    const levels = make();
    levels.brightnessOf({ artist: true });
    daemon.nowPlaying.track = 'b';
    hear('cover');
    await settled();
    expect(told).to.equal(1);
    expect(levels.artist).to.equal(null);
  });
});
