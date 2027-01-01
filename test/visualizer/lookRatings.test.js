import { expect } from 'chai';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rateGlava, readGlavaRatings } from '../../src/visualizer/glavaRatings.js';
import { ratedName } from '../../src/visualizer/lookRatings.js';
import { randomStyles, styleName, styleNames, stylesNamed } from '../../src/visualizer/styles.js';

describe('ratings of looks', () => {
  it('keeps GLava\'s in its gallery\'s file, every other line as it was', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-rate-'));
    const file = path.join(dir, 'gallery/ratings.tsv');
    const now = new Date(2027, 0, 2);
    try {
      expect(readGlavaRatings(file)).to.deep.equal({});
      rateGlava('halo', 2, { file, now });
      expect(fs.readFileSync(file, 'utf8')).to.equal('halo\town\t2\t2027-01-02\n');
      const other = Buffer.from('# caf\xe9\nhalo\tfire\t3\t2026-01-01\nhalo\town\tseven\n', 'latin1');
      fs.writeFileSync(file, Buffer.concat([other, Buffer.from('halo\town\t2\t2027-01-02\n')]));
      rateGlava('halo', 0, { file, now });
      expect(readGlavaRatings(file)).to.deep.equal({ halo: 0 });
      rateGlava('halo', null, { file, now });
      expect(fs.readFileSync(file).equals(other)).to.equal(true);
      expect(fs.readdirSync(path.dirname(file))).to.deep.equal(['ratings.tsv']);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });

  it('reads what a name is of', () => {
    expect(ratedName('ring')).to.deep.equal({ kind: 'preset', name: 'ring' });
    expect(ratedName('glava:halo')).to.deep.equal({ kind: 'glava', name: 'halo' });
    expect(ratedName('background:cover-flow')).to.deep.equal({ kind: 'background', name: 'cover-flow' });
    expect(ratedName('my:own')).to.deep.equal({ kind: 'preset', name: 'my:own' });
  });

  it('picks rated styles half the time by their rating, and never a combination rated 0', () => {
    const of = names => names.map(name => ({ name, hardToReadWith: name === 'ink' ? ['dark'] : [] }));
    const catalog = { backgrounds: { names: [], styles: [] }, styles: { colors: of(['neon', 'gold', 'ink']), lettering: of(['plain', 'serif']), words: of(['flickering', 'sweep']) } };
    expect(styleName({ colors: 'gold', words: 'sweep' })).to.equal('gold,-,sweep');
    expect([styleName({}), stylesNamed('gold'), stylesNamed('neon')]).to.deep.equal([null, null, { colors: 'neon', lettering: 'plain', words: 'flickering' }]);
    const ratings = { 'gold,-,sweep': 3, 'ink,serif,sweep': 3, 'neon,serif,flickering': 0, 'gone,serif,sweep': 2 };
    expect(styleNames(catalog, ratings)).to.deep.equal(['neon,plain,flickering', 'gold,-,sweep', 'ink,serif,sweep', 'neon,serif,flickering']);
    expect(randomStyles(catalog, {}, { background: 'dark', random: () => 0, ratings })).to.deep.equal({ colors: 'gold', lettering: null, words: 'sweep' });
    for (let count = 0; count < 200; count++) expect(styleName(randomStyles(catalog, { colors: 'gold', lettering: 'plain', words: 'sweep' }, { ratings }))).to.not.equal('neon,serif,flickering');
  });
});
