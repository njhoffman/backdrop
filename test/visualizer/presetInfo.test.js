import { expect } from 'chai';
import { presetAnalysis, presetInfo, presetName } from '../../src/visualizer/presetInfo.js';

describe('presetInfo', () => {
  const root = '/h/.projectM/presets';
  it('reads the author, title and kind from where a preset is', () => {
    expect(presetInfo(`${root}/cream-of-the-crop/Fractal/Nested Circle/Nivush - Crazy Diamonds.milk`, root))
      .to.deep.equal({ title: 'Crazy Diamonds', author: 'Nivush', category: 'Fractal / Nested Circle' });
    expect(presetInfo(`${root}/cream-of-the-crop/! Transition/Geiss + Flexi - a - b.prjm`, root))
      .to.deep.equal({ title: 'a - b', author: 'Geiss + Flexi', category: 'Transition' });
    expect(presetInfo(`${root}/projectm-classic/x/Fumbling_Foo_-_The_Lifeforce.milk`, root))
      .to.include({ title: 'The Lifeforce', author: 'Fumbling Foo' });
    // Straight in a pack, and with no author; outside the root, its own folder
    expect(presetInfo(`${root}/en-d/alone.milk`, root)).to.deep.equal({ title: 'alone', author: null, category: 'en-d' });
    expect(presetInfo('/else/Mine/alone.milk', root)).to.include({ category: 'Mine' });
    expect(presetInfo('/else/Mine/alone.milk')).to.include({ category: 'Mine' });
  });

  it('goes by the display name milkglass gave it', () => {
    const file = `${root}/cream-of-the-crop/Fractal/Geiss - Solar Flare (Reptile).milk`;
    expect(presetInfo(file, root, 'Geiss: Solar Flare Reptile')).to.deep.equal({ title: 'Geiss: Solar Flare Reptile', author: null, category: 'Fractal' });
    expect(presetInfo('/p/x/flexi + geiss - bipolar.milk', '/p', 'Flexi: Bipolar')).to.include({ title: 'Flexi: Bipolar', author: 'flexi + geiss' });
    expect([presetName({ file, name: 'Geiss: Solar' }), presetName({ file, name: null }), presetName({ file: '/p/a.PRJM' })]).to.deep.equal(['Geiss: Solar', 'Geiss - Solar Flare (Reptile)', 'a']);
  });

  it('takes only what milkglass can have found', () => {
    expect(presetAnalysis({ traits: ['calm', 3, ' '], colors: ['#A0b1c2', 'red'], image: '/a.jpg' }))
      .to.deep.equal({ traits: ['calm'], colors: ['#A0b1c2'], image: '/a.jpg' });
    expect(presetAnalysis({ traits: 'calm', image: 'a.jpg' })).to.deep.equal({ traits: [], colors: [], image: null });
  });
});
