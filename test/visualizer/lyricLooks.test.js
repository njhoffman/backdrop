import { expect } from 'chai';
import { LYRIC_LOOKS, TEXT_STYLES, lyricLookChanges, lyricLookOf, lyricLooks, textOf, withoutText } from '../../src/visualizer/lyricLooks.js';
import { deepMerge, instanceRaw, visualizerSettings } from '../../src/visualizer/settings.js';
import { BUILTIN_PRESETS } from '../../src/visualizer/presets.js';

const named = name => lyricLooks().find(look => look.name === name);

describe('lyrics gallery', () => {
  it('has looks sleeve takes, each with a short description, told apart from every other', () => {
    for (const [name, look] of Object.entries(LYRIC_LOOKS)) {
      expect(look.description, name).to.match(/^\S.{10,80}$/).and.not.match(/\.$/);
      const settings = visualizerSettings({ preset: 'lyrics' }, { live: { lyrics: lyricLookChanges(named(name)) } });
      expect(settings.instances.find(item => item.name === 'lyrics').engine, name).to.equal('sleeve');
    }
    const texts = Object.values(LYRIC_LOOKS).map(look => JSON.stringify(textOf(look.sleeve)));
    expect(new Set(texts).size).to.equal(texts.length);
    // Every style of the text is one the settings take
    visualizerSettings({ instances: [{ name: 'page', engine: 'sleeve', sleeve: { style: Object.fromEntries(TEXT_STYLES.map(name => [name, '1'])) } }] });
  });

  it('leaves out what the installed sleeve does not draw', () => {
    const names = version => lyricLooks({}, version).map(look => look.name);
    expect(names('0.110.2')).to.have.length(Object.keys(LYRIC_LOOKS).length);
    expect(names('0.77.0')).to.include('spotlight').and.not.include('neon');
  });

  it('replaces the text of any preset and nothing else of it', () => {
    for (const preset of ['lyrics-neon', 'lyrics-frosted', 'lyrics-crawl', 'lyrics-stage']) {
      const section = { preset };
      const before = instanceRaw(section, {}, 'lyrics').sleeve;
      const live = { lyrics: lyricLookChanges(named('typed')) };
      const after = instanceRaw(section, { live }, 'lyrics').sleeve;
      expect(textOf(after), preset).to.deep.equal(textOf(LYRIC_LOOKS.typed.sleeve));
      const rest = ({ style = {}, ...keys }) => [
        Object.fromEntries(Object.entries(keys).filter(([name]) => !/^lyrics_(word|background)/.test(name))),
        Object.fromEntries(Object.entries(style).filter(([name]) => !TEXT_STYLES.includes(name)))
      ];
      expect(rest(after), preset).to.deep.equal(rest(before));
      // The look stays over the next preset, and comes off without touching other changes
      expect(textOf(instanceRaw({ preset: 'lyrics-depth' }, { live }, 'lyrics').sleeve)).to.deep.equal(textOf(LYRIC_LOOKS.typed.sleeve));
      const moved = deepMerge(live.lyrics, { opacity: 0.5, sleeve: { now: 'full', style: { '--now-scale': '2' } } });
      expect(withoutText(moved)).to.deep.equal({ opacity: 0.5, sleeve: { now: 'full', style: { '--now-scale': '2' } } });
      expect(withoutText(live.lyrics)).to.deep.equal({});
    }
  });

  it('names the look in force: the preset\'s own text, one of the gallery, or custom once changed', () => {
    const section = { preset: 'lyrics-neon', lyric_looks: { mine: { description: 'Mine', style: { '--lyrics-color': '#ffffff' } } } };
    const of = live => lyricLookOf(section, { live: live && { lyrics: live } }, 'lyrics');
    expect(of(null)).to.equal(null);
    expect(of({ opacity: 0.5 })).to.equal(null);
    expect(of(lyricLookChanges(named('crawl')))).to.equal('crawl');
    expect(of(lyricLookChanges(named('plain')))).to.equal('plain');
    expect(of(lyricLookChanges(lyricLooks(section).at(-1)))).to.equal('mine');
    expect(of(deepMerge(lyricLookChanges(named('crawl')), { sleeve: { style: { '--lyrics-color': '#000000' } } }))).to.equal('custom');
    expect(lyricLooks(section).at(-1)).to.include({ name: 'mine', description: 'Mine', own: true });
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
