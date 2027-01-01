import { expect } from 'chai';
import sinon from 'sinon';
import { Backgrounds } from '../../src/display/daemon/Backgrounds.js';
import { BACKGROUND_SETTING } from '../../src/visualizer/backgrounds.js';
import { BACKGROUND_RATINGS } from '../../src/visualizer/lookRatings.js';
import { silentLogger } from '../helpers/fakes.js';

describe('Backgrounds', () => {
  let stored, daemon;
  const build = (options = {}) => new Backgrounds(daemon, { sleeveVersion: async () => '0.123.0', projectm: async () => true, random: () => 0, ...options });
  const refused = (name, options) => build(options).pick(name).then(() => null, error => error.message);
  beforeEach(() => {
    stored = new Map();
    daemon = {
      logger: silentLogger, runtimeDir: '/nowhere', config: { get: () => ({ visualizer: {} }) },
      database: { getSetting: (key, fallback) => stored.get(key) ?? fallback, setSetting: (key, value) => stored.set(key, value) },
      visualizers: {
        background: null, live: { lyrics: { sleeve: { background: 'cover', now: 'card' } } }, takesBackground: () => true,
        setBackground: sinon.stub().callsFake(async function set(background, live) { Object.assign(this, { background, live }); })
      }
    };
  });

  it('keep the one picked, without the live changes that would hide it, and have it again after a restart', async () => {
    expect(await build().pick('cover-flow')).to.equal('cover-flow');
    expect(daemon.visualizers).to.deep.include({ background: 'cover-flow', live: { lyrics: { sleeve: { now: 'card' } } } });
    daemon.visualizers.background = null;
    build().begin();
    expect(daemon.visualizers.background).to.equal('cover-flow');
    await build().pick(null);
    expect(build().picked).to.equal(null);
  });

  it('are left off at the start when the config no longer takes them, or there is none of that name', () => {
    stored.set(BACKGROUND_SETTING, 'cover-flow');
    daemon.visualizers.takesBackground = () => false;
    build().begin();
    expect(daemon.visualizers.background).to.equal(null);
    daemon.visualizers.takesBackground = () => true;
    stored.set(BACKGROUND_SETTING, 'cover-plaid');
    build().begin();
    expect(daemon.visualizers.background).to.equal(null);
  });

  it('refuse one that is not there or cannot show here, and keep the one in force when the daemon cannot take one', async () => {
    expect(await refused('plaid')).to.equal('no background named plaid');
    expect(await refused('projectm', { projectm: async () => false })).to.equal('the background projectm needs milkglass or projectMSDL');
    expect(await refused('artist-flow', { sleeveVersion: async () => '0.100.0' })).to.equal('the background artist-flow needs a later sleeve');
    daemon.visualizers.setBackground = async () => { throw new Error('no'); };
    expect(await refused('wallpaper')).to.equal('no');
    expect(stored.has(BACKGROUND_SETTING)).to.equal(false);
  });

  it('deal another at random, never one rated 0 or that cannot show', async () => {
    stored.set(BACKGROUND_RATINGS, { wallpaper: 0 });
    expect(await build({ sleeveVersion: async () => null }).pick('random')).to.equal('projectm');
    // Nothing else there is: the one in force stays
    expect(await build({ sleeveVersion: async () => null }).pick('random')).to.equal('projectm');
  });
});
