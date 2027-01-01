import { expect } from 'chai';
import { STYLE_KINDS, STYLE_SETS, backgroundStyle, hardToRead, pickerFields, randomStyles, readLyricStyles, setOf, styleChanges, styleSets, stylesIn, styleWords, withoutKinds } from '../../src/visualizer/styles.js';
import { instanceRaw, lookAsPreset, visualizerSettings } from '../../src/visualizer/settings.js';
import { lyricStyles, stylesExec } from '../helpers/styles.js';

describe('styles of the lyric text', () => {
  let catalog;
  before(async () => { catalog = await lyricStyles(); });

  it('come from the installed sleeve, without the settings a page is too old for, and not from one before 0.118.0', async () => {
    expect(Object.keys(catalog.styles)).to.deep.equal(STYLE_KINDS);
    expect(catalog.names.colors).to.deep.equal(['--lyrics-color', '--lyrics-sung-color', '--now-color']);
    expect(catalog.styles.words[1]).to.deep.equal({ name: 'typing', summary: 'Letter by letter', own: false, hardToReadWith: [], sleeve: { lyrics_word_ease: 'steps', lyrics_word_effects: 'type', style: {} } });
    expect(catalog.styles.lettering[2].own).to.equal(true);
    expect([await lyricStyles('0.117.0'), await lyricStyles(null)]).to.deep.equal([null, null]);
    expect(await readLyricStyles('sleeve', '0.118.0', { exec: (command, args, options, callback) => callback(new Error('gone')) })).to.equal(null);
    expect(await readLyricStyles('sleeve', '0.118.0', { exec: (command, args, options, callback) => (args[1] === 'styles' ? callback(null, 'no json') : stylesExec(command, args, options, callback)) })).to.equal(null);
  });

  it('set every setting of their kind, null for those left out, and none of another', () => {
    expect(styleChanges(catalog, { colors: 'gold' })).to.deep.equal({ sleeve: { style: { '--lyrics-color': null, '--lyrics-sung-color': '#ffd479', '--now-color': null } } });
    expect(styleChanges(catalog, { words: 'typing', lettering: 'gone' })).to.deep.equal({ sleeve: { lyrics_words: null, lyrics_word_ease: 'steps', lyrics_word_effects: 'type', style: { '--lyrics-word-scale': null } } });
    expect([styleChanges(catalog, {}), styleChanges(null, { colors: 'gold' })]).to.deep.equal([null, null]);
  });

  it('lie over the page of any preset and under the changes made live, leaving what is no text alone', () => {
    const styles = styleChanges(catalog, { colors: 'gold', words: 'typing' });
    for (const preset of ['lyrics-neon', 'lyrics-crawl', 'lyrics-tall']) {
      const plain = instanceRaw({}, { preset }, 'lyrics').sleeve;
      const styled = instanceRaw({}, { preset, styles }, 'lyrics').sleeve;
      expect([styled.style['--lyrics-sung-color'], styled.lyrics_word_effects], preset).to.deep.equal(['#ffd479', 'type']);
      expect(styled.style).to.not.have.property('--lyrics-color');
      for (const key of ['now', 'now_position', 'lyrics_area', 'background', 'cover', 'lyrics_background']) expect(styled[key], `${preset} ${key}`).to.deep.equal(plain[key]);
      expect(instanceRaw({}, { preset, styles, live: { lyrics: { sleeve: { style: { '--lyrics-sung-color': '#ffffff' } } } } }, 'lyrics').sleeve.style['--lyrics-sung-color']).to.equal('#ffffff');
      expect(visualizerSettings({ preset }, { styles }).instances.find(item => item.name === 'lyrics').engine).to.equal('sleeve');
    }
    // A monitor's own preset has them too, a preset without a page is as it was, and a look saved keeps them
    const both = visualizerSettings({ preset: 'ring' }, { styles, monitorPresets: { 'DP-2': 'lyrics' } });
    expect(both.instances.find(item => item.monitor === 'DP-2' && item.engine === 'sleeve').sleeve.style['--lyrics-sung-color']).to.equal('#ffd479');
    expect(visualizerSettings({ preset: 'ring' }, { styles })).to.deep.equal(visualizerSettings({ preset: 'ring' }));
    expect(lookAsPreset({}, { preset: 'lyrics', live: {}, styles }).instances.find(item => item.name === 'lyrics').sleeve.style['--lyrics-sung-color']).to.equal('#ffd479');
    // A page that is the section's own, without instances
    expect(visualizerSettings({ engine: 'sleeve' }, { styles }).instances[0].sleeve.style['--lyrics-sung-color']).to.equal('#ffd479');
  });

  it('take the live changes of their kind away, which would hide them', () => {
    const live = { lyrics: { opacity: 0.5, sleeve: { now: 'card', lyrics_words: 'pop', style: { '--lyrics-color': '#fff', '--lyrics-weight': '300' } } }, page: { sleeve: { style: { '--lyrics-color': '#fff' } } }, bars: { module: 'bars' } };
    expect(withoutKinds(live, catalog, ['colors'])).to.deep.equal({ lyrics: { opacity: 0.5, sleeve: { now: 'card', lyrics_words: 'pop', style: { '--lyrics-weight': '300' } } }, bars: { module: 'bars' } });
    expect(withoutKinds(live, catalog, ['words', 'lettering']).lyrics.sleeve).to.deep.equal({ now: 'card', style: { '--lyrics-color': '#fff' } });
    expect(withoutKinds(live, null, ['colors'])).to.deep.equal(live);
  });

  it('are random without colors that are hard to read on the background', () => {
    expect([backgroundStyle(catalog, {}), backgroundStyle(catalog, { background: 'transparent' }), backgroundStyle(catalog, { background: '#123456' }), backgroundStyle(catalog, { style: { '--lyrics-halo': '1' } })]).to.deep.equal(['blurred', 'clear', null, null]);
    const [, gold, ink] = catalog.styles.colors;
    expect([hardToRead(catalog, ink, 'blurred'), hardToRead(catalog, ink, 'paper'), hardToRead(catalog, gold, 'paper'), hardToRead(catalog, ink, null), hardToRead(catalog, gold, null)]).to.deep.equal([true, false, true, true, false]);
    for (const random of [() => 0, () => 0.99]) {
      expect(randomStyles(catalog, { colors: 'auto', words: 'sweep' }, { background: 'blurred', random })).to.include({ colors: 'gold', words: 'typing' });
      expect(randomStyles(catalog, { colors: 'auto' }, { background: 'paper', random }).colors).to.equal('ink');
    }
  });

  it('come in sets, those whose styles sleeve has, and have words', () => {
    expect(styleSets(catalog)).to.deep.equal([{ name: 'karaoke', description: STYLE_SETS.karaoke.description, picked: { colors: 'gold', lettering: 'bold', words: 'sweep' } }]);
    expect([setOf({ colors: 'gold', lettering: 'bold', words: 'sweep' }), setOf({ colors: 'gold' }), setOf({})]).to.deep.equal(['karaoke', null, null]);
    expect([styleWords({ words: 'typing', colors: 'gold' }), styleWords({}), styleWords()]).to.deep.equal(['gold, typing', null, null]);
    expect([stylesIn({ styles: { picked: {}, changes: null } }), stylesIn(undefined), stylesIn({ styles: { changes: { sleeve: {} } } })]).to.deep.equal([{}, {}, { styles: { sleeve: {} } }]);
  });

  it('are fields of the web page, none with a sleeve too old', () => {
    const [colors, , words] = pickerFields(catalog, { colors: 'gold' }, {});
    expect([colors.current, words.current]).to.deep.equal(['gold', 'as preset']);
    expect(colors.choices.map(({ name, styles }) => [name, styles.colors])).to.deep.equal([['as preset', null], ['auto', 'auto'], ['gold', 'gold'], ['ink', 'ink']]);
    expect(colors.choices[3].title).to.include('hard to read');
    expect(pickerFields(null)).to.deep.equal([]);
  });
});
