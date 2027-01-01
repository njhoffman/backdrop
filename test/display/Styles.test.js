import { expect } from 'chai';
import sinon from 'sinon';
import { Styles } from '../../src/display/daemon/Styles.js';
import { STYLES_SETTING } from '../../src/visualizer/styles.js';
import { silentLogger } from '../helpers/fakes.js';
import { lyricStyles } from '../helpers/styles.js';

describe('Styles', () => {
  let stored, daemon, styles;
  const build = (version = '0.118.0') => new Styles(daemon, { read: async () => lyricStyles(version), sleeveVersion: async () => version, random: () => 0 });
  beforeEach(() => {
    stored = new Map();
    daemon = {
      logger: silentLogger, runtimeDir: '/nowhere', config: { get: () => ({ visualizer: {} }) },
      database: { getSetting: (key, fallback) => stored.get(key) ?? fallback, setSetting: (key, value) => stored.set(key, value) },
      visualizers: {
        styles: null, settings: { preset: 'lyrics' }, live: { lyrics: { sleeve: { now: 'card', style: { '--lyrics-color': '#fff' } } } }, takesStyles: () => true,
        setStyles: sinon.stub().callsFake(async function set(changes, live) { Object.assign(this, { styles: changes, live }); })
      }
    };
    styles = build();
  });

  it('keep what is picked of each kind, and lay it over the presets again after a restart', async () => {
    expect(await styles.pick({ colors: 'gold' })).to.deep.equal({ colors: 'gold' });
    expect(daemon.visualizers.live).to.deep.equal({ lyrics: { sleeve: { now: 'card' } } });
    await styles.pick({ words: 'typing' });
    const { changes } = styles.summary();
    expect(styles.summary().picked).to.deep.equal({ colors: 'gold', words: 'typing' });
    expect(changes.sleeve).to.include({ lyrics_word_effects: 'type' });
    daemon.visualizers.styles = null;
    build().begin();
    expect(daemon.visualizers.styles).to.deep.equal(changes);
    await styles.pick({ colors: null, words: null });
    expect(styles.summary()).to.deep.equal({ picked: {}, changes: null });
  });

  it('are left off at the start when the config no longer takes them', () => {
    stored.set(STYLES_SETTING, { picked: { colors: 'gold' }, changes: { sleeve: { nonsense: true } } });
    daemon.visualizers.takesStyles = () => false;
    styles.begin();
    expect(daemon.visualizers.styles).to.equal(null);
  });

  it('refuse one sleeve does not have, leaving the others', async () => {
    await styles.pick({ colors: 'gold' });
    for (const [picks, words] of [[{ colors: 'plaid' }, 'no colors style named plaid'], [{ layout: 'centered' }, 'styles are of colors, lettering, words']]) {
      const error = await styles.pick(picks).catch(caught => caught);
      expect(error.message).to.include(words);
    }
    expect(styles.picked).to.deep.equal({ colors: 'gold' });
    const old = await build('0.110.0').pick('random').catch(caught => caught);
    expect(old.message).to.equal('styles need sleeve 0.118.0 or later');
    // With a sleeve gone back to an old one they can still be taken off
    expect(await build('0.110.0').pick({ colors: null })).to.deep.equal({});
  });

  it('deal one of each kind, for the background of the preset about to show, which applies them itself', async () => {
    expect(await styles.pick('random', { preset: 'lyrics-ticker' })).to.have.all.keys('colors', 'lettering', 'words').and.not.include({ colors: 'ink' });
    expect(daemon.visualizers.setStyles.lastCall.args[2]).to.deep.equal({ reload: false });
    await styles.pick('random');
    expect(daemon.visualizers.setStyles.lastCall.args[2]).to.deep.equal({ reload: true });
  });
});
