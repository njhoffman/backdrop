import { expect } from 'chai';
import sinon from 'sinon';
import { Dims } from '../../src/display/daemon/Dims.js';
import { PLAIN, evenWords, levelDim, levelSample, presetLevel, wallpaperLevel } from '../../src/display/evening.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

describe('evening out', () => {
  it('takes a wallpaper toward the same brightness and color, as far as asked', () => {
    expect(wallpaperLevel({ brightness: 0.35, color: 0.25 }, 100)).to.deep.equal({ gamma: 0, saturation: 0 });
    const bright = wallpaperLevel({ brightness: 0.5, color: 0.4 }, 100);
    expect(bright).to.deep.equal({ gamma: -20, saturation: -37 });
    const half = wallpaperLevel({ brightness: 0.5, color: 0.4 }, 50);
    expect(half.gamma).to.be.within(-12, -9);
    expect(wallpaperLevel({ brightness: 0.15, color: 0.2 }, 100).gamma).to.be.above(20);
    // Not past what a picture bears, and gray stays gray
    expect(wallpaperLevel({ brightness: 0.95, color: 0.01 }, 100)).to.deep.equal({ gamma: -42, saturation: 0 });
    expect(wallpaperLevel({ brightness: 0, color: 0.9 }, 100).saturation).to.equal(-50);
    expect(wallpaperLevel({ brightness: 0.5, color: 0.4 }, 100, '/a.PNG').saturation).to.equal(0);
    expect([wallpaperLevel(null, 100), wallpaperLevel({ brightness: 0.9, color: 0.9 }, 0)]).to.deep.equal([PLAIN, PLAIN]);
  });

  it('takes a projectM preset there too, within limits of its own', () => {
    expect(presetLevel({ brightness: 0.7, color: 0.5 }, 100)).to.deep.equal({ brightness: 0.5, saturation: 0.5 });
    expect(presetLevel({ brightness: 0.25, color: 0.25 }, 100)).to.deep.equal({ brightness: 1.5, saturation: 1 });
    expect(presetLevel({ brightness: 0.01, color: 0.02 }, 100)).to.deep.equal({ brightness: 2, saturation: 1 });
    for (const [numbers, percent] of [[null, 100], [{}, 100], [{ brightness: 0.9, color: 0.9 }, 0]]) expect(presetLevel(numbers, percent)).to.deep.equal({ brightness: 1, saturation: 1 });
  });

  it('knows what mpv draws at a level, dim included', () => {
    const sample = { width: 1, height: 1, dim: 0, pixels: Uint8Array.from([140, 100, 70]) };
    const shown = levelSample(sample, { gamma: -40, saturation: 0 });
    // mpv's own screenshots gave 63, 28, 12 (and 122, 103, 87 for the second)
    expect([...shown.pixels]).to.deep.equal([64, 30, 13]);
    expect(levelSample(sample, { gamma: -40, saturation: 0 })).to.equal(shown);
    expect([...levelSample(sample, { gamma: 0, saturation: -50 }).pixels]).to.deep.equal([123, 103, 88]);
    expect(levelSample(sample)).to.equal(sample);
    expect(levelDim(30)).to.equal(30);
    expect(levelDim(30, { gamma: 30, saturation: 0 })).to.be.closeTo(17.4, 0.1);
    expect([evenWords(0), evenWords(40)]).to.deep.equal(['off', '40%']);
  });

  describe('on the wallpapers', () => {
    let config, dims, screen, measured, set, daemon;
    beforeEach(() => {
      config = makeConfig({ 'display.even_out': 100 });
      measured = { brightness: 0.5, color: 0.4 };
      set = [];
      screen = { monitor: { name: 'DP-1' }, media: { id: 1, path: '/a.mp4' }, client: { setProperty: async (name, value) => { set.push([name, value]); } } };
      daemon = { config, logger: silentLogger, stopping: false, dimFade: 0, screens: new Map([['DP-1', screen]]),
        database: { getMeasure: () => measured }, measuring: { now: sinon.stub().resolves(false) }, visualizers: { recolor: sinon.stub().resolves(), applyLevels: sinon.stub() } };
      dims = new Dims(daemon);
    });

    it('sets a new item\'s at once, and back to none for one without', async () => {
      await dims.applyLevel(screen, { fade: false });
      expect(set).to.deep.equal([['gamma', -20], ['saturation', -37]]);
      screen.media = null;
      await dims.applyLevel(screen, { fade: false });
      expect(set.slice(2)).to.deep.equal([['gamma', 0], ['saturation', 0]]);
      await dims.applyLevel(screen, { fade: false });
      expect(set).to.have.length(4);
      expect(daemon.visualizers.recolor.called).to.equal(false);
    });

    it('fades to a new strength, projectM and the colors with it', async () => {
      await dims.applyLevel(screen, { fade: false });
      set.length = 0;
      daemon.dimFade = 10;
      config.set('display.even_out', 0);
      await dims.applyLevels();
      expect(set).to.have.length(20);
      expect(set.slice(-2)).to.deep.equal([['gamma', 0], ['saturation', 0]]);
      expect(set[0][1]).to.be.within(-19, -17);
      expect(daemon.visualizers.applyLevels.calledOnce).to.equal(true);
      expect(daemon.visualizers.recolor.calledOnceWith('DP-1')).to.equal(true);
      await dims.applyLevels();
      expect(set).to.have.length(20);
    });

    it('measures one that has no numbers, and evens it out then if it still shows', async () => {
      const found = measured;
      measured = null;
      daemon.measuring.now = sinon.stub().callsFake(async () => { measured = found; return true; });
      await dims.applyLevel(screen, { fade: false });
      await new Promise(resolve => setTimeout(resolve, 5));
      expect(set).to.deep.equal([['gamma', -20], ['saturation', -37]]);
      expect(daemon.measuring.now.calledOnce).to.equal(true);
    });
  });
});
