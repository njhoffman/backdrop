import { expect } from 'chai';
import { keyed, kindIcon, VISUALIZER_ICONS } from '../../src/commands/MenuCommand.js';
import { settingShown } from '../../src/visualizer/moduleSettings.js';

describe('menu buttons', () => {
  describe('kindIcon', () => {
    it('gives alike settings one icon: every color the paintbrush, sizes one, times one', () => {
      for (const name of ['text_color', 'coming color', 'sung_glow', 'tint', 'bloom_color', 'gradient']) expect(kindIcon(name), name).to.equal(VISUALIZER_ICONS.colors);
      for (const name of ['text_size', 'now_margin', 'letter spacing', 'row_gap', 'radius']) expect(kindIcon(name), name).to.equal(VISUALIZER_ICONS.size);
      for (const name of ['fade_top', 'word_ease', 'song fade']) expect(kindIcon(name), name).to.equal(VISUALIZER_ICONS.duration);
      expect(kindIcon('corners')).to.equal(VISUALIZER_ICONS.shape);
      expect(kindIcon('font')).to.equal(VISUALIZER_ICONS.text);
    });

    it('falls back for a name of no kind', () => {
      expect(kindIcon('zzz', 'x')).to.equal('x');
      expect(kindIcon('zzz')).to.equal(null);
    });
  });

  describe('keyed', () => {
    it('gives buttons without a key a free letter of their name, keeping the keys set and q', () => {
      const entries = keyed([{ caption: 'size', key: 's' }, { caption: 'shadow' }, { caption: 'quiet' }, { caption: 'off', key: null }]);
      expect(entries.map(entry => entry.key)).to.deep.equal(['s', 'a', 'u', null]);
    });

    it('never takes h j k l, which move through the menu', () => {
      expect(keyed([{ caption: 'hjkl' }])[0].key).to.equal('a');
    });

    it('stops when rofi has no bindings left', () => {
      const entries = keyed(Array.from({ length: 20 }, (_, index) => ({ caption: `button ${index}` })));
      const keys = entries.map(entry => entry.key).filter(Boolean);
      expect(keys).to.have.length(14);
      expect(new Set(keys).size).to.equal(14);
    });
  });

  describe('settingShown', () => {
    const look = { module: 'bars', bars: {} };
    it('says default, with the shader\'s value where it is known', () => {
      expect(settingShown(look, ['width', 'bar', null, 'each bar\'s width', 20])).to.equal('default (20)');
      expect(settingShown(look, ['beat_flash', 'fraction', 'beatFlash', 'a flash'])).to.equal('default');
      expect(settingShown(look, ['mirror', 'flag', null, 'mirrored'])).to.equal('off');
    });

    it('shows a value set, a color by its name', () => {
      expect(settingShown({ module: 'bars', settings: { width: 12 } }, ['width', 'bar', null, 'each bar\'s width', 20])).to.equal('12');
    });
  });
});
