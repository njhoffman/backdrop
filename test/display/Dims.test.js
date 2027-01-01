import { expect } from 'chai';
import sinon from 'sinon';
import { Dims } from '../../src/display/daemon/Dims.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

describe('Dims', () => {
  const at = (hours, minutes) => new Date(2026, 11, 5, hours, minutes).getTime();
  let time, config, dims, applied;

  beforeEach(() => {
    time = at(21, 0);
    config = makeConfig({ 'display.night_dim': { time: '22:00-06:00', dim: 30 } });
    const daemon = { config, logger: silentLogger, now: () => time, stopping: false, visualizers: { musicDim: 0 }, screens: new Map() };
    dims = new Dims(daemon);
    applied = 0;
    sinon.stub(dims, 'applyDims').callsFake(async () => { applied++; });
  });

  afterEach(() => {
    dims.stopNight();
    sinon.restore();
  });

  it('dims a monitor with a preset of its own by that preset\'s wallpaper_dim', () => {
    dims.daemon.visualizers = { musicDim: 20, musicDims: { 'DP-2': 50, 'DP-3': 0 } };
    expect(['DP-1', 'DP-2', 'DP-3', null].map(monitor => dims.shownDim({ dim: 10 }, monitor))).to.deep.equal([20, 50, 10, 20]);
  });

  it('dims by night_dim in its hours, as the most of an item\'s dim and the music dim', () => {
    expect(dims.shownDim({ dim: 10 })).to.equal(10);
    time = at(23, 30);
    expect(dims.shownDim({ dim: 10 })).to.equal(30);
    expect(dims.shownDim({ dim: 50 })).to.equal(50);
    dims.daemon.visualizers.musicDim = 40;
    expect(dims.shownDim(null)).to.equal(40);
    config.set('display.night_dim', null);
    dims.daemon.visualizers.musicDim = 0;
    expect(dims.shownDim(null)).to.equal(0);
  });

  it('applies the dims again at each start and end of its hours', async () => {
    const clock = sinon.useFakeTimers({ now: at(21, 59), toFake: ['setTimeout', 'clearTimeout'] });
    try {
      time = at(21, 59);
      dims.scheduleNight();
      await clock.tickAsync(30 * 1000);
      expect(applied).to.equal(0);
      await clock.tickAsync(32 * 1000);
      expect(applied).to.equal(1);
      // The next one is set (its time read from the daemon's clock, still 21:59 here) and none without night_dim
      expect(clock.countTimers()).to.equal(1);
      config.set('display.night_dim', null);
      dims.scheduleNight();
      expect(clock.countTimers()).to.equal(0);
    } finally {
      clock.restore();
    }
  });
});
