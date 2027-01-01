import { expect } from 'chai';
import { TEXT_STYLES, lyricLookChanges, lyricLookOf, lyricLooks, textOf, withoutText } from '../../src/visualizer/lyricLooks.js';
import { deepMerge, instanceRaw, visualizerSettings } from '../../src/visualizer/settings.js';
import { BUILTIN_PRESETS } from '../../src/visualizer/presets.js';

const LOOKS = {
  typed: { description: 'Typed', lyrics_word_ease: 'steps', lyrics_word_effects: 'type', style: { '--lyrics-font': 'ui-monospace, monospace' } },
  crawl: { style: { '--lyrics-tilt': '28deg', '--lyrics-color': '#ffd166' } },
  plain: { style: {} }
};
const named = name => lyricLooks({ lyric_looks: LOOKS }).find(look => look.name === name);

describe('saved lyrics looks', () => {
  it('are the config\'s, none by themselves, of settings a page takes', () => {
    expect(lyricLooks({})).to.deep.equal([]);
    expect(lyricLooks({ lyric_looks: LOOKS }).map(({ name, description }) => [name, description])).to.deep.equal([['typed', 'Typed'], ['crawl', 'Saved from the menu'], ['plain', 'Saved from the menu']]);
    // Every style of the text is one the settings take
    visualizerSettings({ instances: [{ name: 'page', engine: 'sleeve', sleeve: { style: Object.fromEntries(TEXT_STYLES.map(name => [name, '1'])) } }] });
  });

  it('replaces the text of any preset and nothing else of it', () => {
    for (const preset of ['lyrics-neon', 'lyrics-frosted', 'lyrics-crawl', 'lyrics-stage']) {
      const section = { preset };
      const before = instanceRaw(section, {}, 'lyrics').sleeve;
      const live = { lyrics: lyricLookChanges(named('typed')) };
      const after = instanceRaw(section, { live }, 'lyrics').sleeve;
      expect(textOf(after), preset).to.deep.equal(textOf(LOOKS.typed));
      const rest = ({ style = {}, ...keys }) => [
        Object.fromEntries(Object.entries(keys).filter(([name]) => !/^lyrics_(word|background)/.test(name))),
        Object.fromEntries(Object.entries(style).filter(([name]) => !TEXT_STYLES.includes(name)))
      ];
      expect(rest(after), preset).to.deep.equal(rest(before));
      // The look stays over the next preset, and comes off without touching other changes
      expect(textOf(instanceRaw({ preset: 'lyrics-depth' }, { live }, 'lyrics').sleeve)).to.deep.equal(textOf(LOOKS.typed));
      const moved = deepMerge(live.lyrics, { opacity: 0.5, sleeve: { now: 'full', style: { '--now-scale': '2' } } });
      expect(withoutText(moved)).to.deep.equal({ opacity: 0.5, sleeve: { now: 'full', style: { '--now-scale': '2' } } });
      expect(withoutText(live.lyrics)).to.deep.equal({});
    }
  });

  it('names the look in force: the preset\'s own text, one saved, or custom once changed', () => {
    const section = { preset: 'lyrics-neon', lyric_looks: { ...LOOKS, mine: { description: 'Mine', style: { '--lyrics-color': '#ffffff' } } } };
    const of = live => lyricLookOf(section, { live: live && { lyrics: live } }, 'lyrics');
    expect(of(null)).to.equal(null);
    expect(of({ opacity: 0.5 })).to.equal(null);
    expect(of(lyricLookChanges(named('crawl')))).to.equal('crawl');
    expect(of(lyricLookChanges(named('plain')))).to.equal('plain');
    expect(of(lyricLookChanges(lyricLooks(section).at(-1)))).to.equal('mine');
    expect(of(deepMerge(lyricLookChanges(named('crawl')), { sleeve: { style: { '--lyrics-color': '#000000' } } }))).to.equal('custom');
    expect(lyricLooks(section).at(-1)).to.include({ name: 'mine', description: 'Mine' });
  });

  it('checks the config\'s own looks', () => {
    const check = lyric_looks => () => visualizerSettings({ lyric_looks });
    expect(check({ calm: { description: 'Calm', lyrics_words: 'word', style: { '--lyrics-weight': '300' } } })).to.not.throw();
    expect(check({ 'no name': {} })).to.throw('visualizer.lyric_looks.no name: a name is letters, digits, - and _');
    expect(check({ calm: { now: 'full' } })).to.throw('visualizer.lyric_looks.calm: now is no setting of the lyric text');
    expect(check({ calm: { style: { '--now-scale': '2' } } })).to.throw('--now-scale is no setting of the lyric text');
    expect(check({ calm: { lyrics_words: 'sideways' } })).to.throw('lyric_looks.calm.sleeve.lyrics_words');
    expect(check([])).to.throw('visualizer.lyric_looks must be a mapping');
    expect(Object.keys(BUILTIN_PRESETS)).to.include('lyrics-neon');
  });
});
