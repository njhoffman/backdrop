import { expect } from 'chai';
import sinon from 'sinon';
import { Dims } from '../../src/display/daemon/Dims.js';
import { VEIL_LEVELS, VEIL_LIMITS, brightEnd, measuredBright, veilDim, veilShare } from '../../src/display/veil.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

const sample = (...levels) => ({ dim: 0, pixels: Buffer.from(levels.flatMap(level => [level, level, level])) });

describe('the veil', () => {
  it('takes a bright end down to the level\'s limit, further the stronger, and leaves one within it alone', () => {
    for (const level of VEIL_LEVELS) {
      for (let bright = 0; bright <= 1; bright += 0.05) {
        const shown = bright * (1 - veilDim(bright, level) / 100);
        expect(shown, `${level} ${bright}`).to.be.at.most(VEIL_LIMITS[level] + 0.01);
        if (bright <= VEIL_LIMITS[level]) expect(veilDim(bright, level)).to.equal(0);
      }
    }
    const dims = VEIL_LEVELS.map(level => veilDim(0.9, level));
    expect(dims[0]).to.equal(0);
    expect(dims).to.deep.equal([...dims].sort((a, b) => a - b));
    expect(veilDim(null, 'strong')).to.equal(0);
  });

  it('goes by the bright end of a sample, which a small highlight is not', () => {
    expect(brightEnd(sample(...Array(19).fill(51), 255))).to.be.closeTo(0.2, 0.001);
    expect(brightEnd(sample(...Array(10).fill(51), ...Array(10).fill(255)))).to.be.closeTo(1, 0.001);
    expect(brightEnd({ pixels: Buffer.alloc(0) })).to.equal(null);
    expect(measuredBright({ brightness: 0.5, contrast: 0.25 })).to.be.closeTo(0.66, 0.001);
    expect(measuredBright(null)).to.equal(null);
  });

  it('has a share for an average: all of a dark one, less of a brighter', () => {
    expect(veilShare(0.1, 'strong')).to.equal(1);
    expect(veilShare(0.9, 'off')).to.equal(1);
    expect(veilShare(null, 'strong')).to.equal(1);
    expect(veilShare(0.8, 'medium')).to.be.below(veilShare(0.5, 'medium'));
  });

  describe('on a wallpaper', () => {
    let dims, config, set, recolored, cached, measured;
    beforeEach(() => {
      config = makeConfig({ 'display.veil': 'medium' });
      set = [];
      recolored = [];
      cached = null;
      measured = { brightness: 0.8, contrast: 0.1 };
      const screen = { monitor: { name: 'DP-1' }, media: { id: 1, dim: 0 }, contrast: 0,
        client: { setProperty: async (name, value) => { set.push([name, value]); screen.contrast = value; }, getProperty: async () => 0 } };
      const daemon = { config, logger: silentLogger, now: () => Date.now(), stopping: false, dimFade: 0, writeState: async () => {},
        database: { getMeasure: () => measured, getMedia: () => screen.media },
        visualizers: { musicDim: 0, applyVeil: sinon.spy(), recolor: async name => { recolored.push(name); } },
        screens: new Map([['DP-1', screen]]), screenOn: () => screen,
        wallpaperColors: { shownKey: () => 1, sampleOn: () => cached, sampleScreen: sinon.spy() } };
      dims = new Dims(daemon);
      dims.screen = screen;
    });

    it('goes by the item\'s measure until its sample is taken, then by the frame a video is at', () => {
      const { media } = dims.screen;
      expect(dims.shownDim(media, 'DP-1')).to.equal(veilDim(measuredBright(measured), 'medium')).and.above(0);
      cached = { mediaId: 1, sample: sample(30, 30) };
      expect(dims.shownDim(media, 'DP-1')).to.equal(0);
      cached.frame = sample(250, 250);
      expect(dims.shownDim(media, 'DP-1')).to.be.above(50);
      // Another item's sample is not this one's
      cached = { mediaId: 2, sample: sample(30, 30) };
      measured = null;
      expect(dims.shownDim(media, 'DP-1')).to.equal(0);
    });

    it('is not added to a dim that is more', () => {
      cached = { mediaId: 1, sample: sample(200, 200) };
      const veiled = dims.shownDim({ id: 1, dim: 10 }, 'DP-1');
      expect(veiled).to.be.within(40, 50);
      expect(dims.shownDim({ id: 1, dim: 80 }, 'DP-1')).to.equal(80);
    });

    it('fades to it and recolors once the sample is there, and does nothing when that changes nothing', async () => {
      cached = { mediaId: 1, sample: sample(250, 250) };
      expect(await dims.reveil(dims.screen)).to.equal(true);
      expect(set).to.deep.equal([['contrast', -veilDim(250 / 255, 'medium')]]);
      expect(recolored).to.deep.equal(['DP-1']);
      expect(await dims.reveil(dims.screen)).to.equal(false);
      expect(set).to.have.length(1);
      config.set('display.veil', 'off');
      expect(await dims.reveil(dims.screen)).to.equal(false);
    });

    it('takes a changed setting to every background, and off gives the wallpaper back', async () => {
      cached = { mediaId: 1, sample: sample(250, 250) };
      await dims.applyVeil();
      expect(set.at(-1)[1]).to.be.below(-40);
      expect(dims.daemon.visualizers.applyVeil.calledOnce).to.equal(true);
      config.set('display.veil', 'off');
      await dims.applyVeil();
      expect(set.at(-1)[1]).to.equal(0);
    });
  });
});
