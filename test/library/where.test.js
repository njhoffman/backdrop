import { expect } from 'chai';
import { COLOR_WORDS, cellOf, colorShare, mainShares } from '../../src/library/colors.js';
import { parseFilterText } from '../../src/library/filterText.js';
import { MEASURES, parseWhere } from '../../src/library/where.js';

const bytes = color => [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16));
const shareOf = (color, words) => colorShare({ [cellOf(...bytes(color))]: 1 }, words);

describe('the colors of a picture', () => {
  it('are told by the words people use for them', () => {
    const named = {
      '#1a5c33': 'dark green', '#0d2a5c': 'dark blue', '#b9cfe6': 'pastel blue', '#f9c6d3': 'pastel pink', '#ff2fb0': 'neon pink', '#1eff2a': 'neon green',
      '#a30f3a': 'jewel red', '#96724f': 'muted orange', '#7d5535': 'brown', '#8a6a42': 'earth', '#17181a': 'black', '#808080': 'gray', '#f6f4ef': 'white',
      '#e6cf3a': 'yellow', '#a5d63a': 'lime', '#23a8a5': 'teal', '#7f55d4': 'violet', '#d9412f': 'warm red', '#3478d8': 'cool blue'
    };
    for (const [color, words] of Object.entries(named)) expect([color, words, shareOf(color, words)]).to.deep.equal([color, words, 1]);
    // No gray is a tone of a color, a bright sky is neither neon nor jewel, and dark is not every blue
    expect([shareOf('#404040', 'dark'), shareOf('#808080', 'blue'), shareOf('#4a90e2', 'neon + jewel + dark')]).to.deep.equal([0, 0, 0]);
  });

  it('have a swatch of their own color, and add up without counting a part twice', () => {
    for (const [name, { swatch, about }] of Object.entries(COLOR_WORDS)) {
      if (swatch) expect([name, shareOf(swatch, name)]).to.deep.equal([name, 1]);
      expect(about).to.match(/^[A-Z].{2,50}[^.]$/);
    }
    const shares = { 'blue.1.2': 0.4, 'green.1.1': 0.2, 'none.3.0': 0.38 };
    expect(['blue', 'dark', 'dark + blue', 'dark blue + dark green', 'pink'].map(text => colorShare(shares, text))).to.deep.equal([0.4, 0.6, 0.6, 0.6, 0]);
    expect(mainShares(shares).map(({ name, share }) => [name, share])).to.deep.equal([['blue', 0.4], ['gray', 0.38], ['green', 0.2]]);
    expect(colorShare(null, 'blue')).to.equal(0);
  });
});

describe('a condition', () => {
  it('compares a measure or a color with a number, a percentage or a range', () => {
    expect(parseWhere('brightness<0.3')).to.deep.equal({ measure: 'brightness', most: 0.3, under: true });
    expect(parseWhere(' Motion >= .002 ')).to.deep.equal({ measure: 'motion', least: 0.002 });
    expect(parseWhere('dark=10..25%')).to.deep.equal({ measure: 'dark', least: 0.1, most: 0.25 });
    expect(parseWhere('Dark  Blue+dark green>30%')).to.deep.equal({ color: 'dark blue + dark green', least: 0.3, over: true });
    expect(parseWhere('neon pink')).to.deep.equal({ color: 'neon pink', least: 0.2 });
    for (const name of Object.keys(MEASURES)) expect(parseWhere(`${name}>0`).measure).to.equal(name);
  });

  it('says what is wrong with one that is none', () => {
    const wrong = { '': 'give one such as', '<3': 'give one such as', brightness: 'brightness needs a number', 'blurple>3': 'no color or measure "blurple"', 'blue +>3': 'a color on both sides',
      'blue>lots': 'a number such as', 'blue=0.3': 'a range', 'motion=3..1': 'starts above its end', 'blue>1;drop': 'a number such as' };
    for (const [text, why] of Object.entries(wrong)) expect(() => parseWhere(text), text).to.throw(why);
  });

  it('is taken in the text of a schedule rule', () => {
    expect(parseFilterText('tag:sea where:"dark blue>30%" where:brightness<0.3')).to.deep.equal({ tag: ['sea'], where: ['dark blue>30%', 'brightness<0.3'] });
    expect(() => parseFilterText('where:"blurple>3"')).to.throw('no color or measure');
  });
});
