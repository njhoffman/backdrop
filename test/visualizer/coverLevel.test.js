import { expect } from 'chai';
import { coverLevel, coverLook } from '../../src/visualizer/coverLevel.js';
import { SLEEVE_COVERS } from '../../src/visualizer/settings.js';
import { BUILTIN_PRESETS } from '../../src/visualizer/presets.js';

const page = (cover, style = {}) => ({ background: 'cover', cover, style: { ...SLEEVE_COVERS[cover], ...style } });

describe('the level of a cover', () => {
  it('darkens a bright cover by the black over it, further the brighter it is and the more is asked', () => {
    const dims = [0.45, 0.6, 0.85].map(brightness => Number(coverLevel(page('sharp'), brightness, 100)['--art-dim']));
    expect(dims[0]).to.be.above(0.25);
    expect(dims).to.deep.equal([...dims].sort((a, b) => a - b));
    expect(dims[2]).to.be.within(0.6, 0.85);
    expect(Number(coverLevel(page('sharp'), 0.85, 50)['--art-dim'])).to.be.within(0.3, dims[2] - 0.1);
    expect(Object.keys(coverLevel(page('sharp'), 0.85, 100))).to.deep.equal(['--art-dim']);
  });

  it('brightens a dark one: less black, then more of the cover, then each copy, within limits', () => {
    expect(coverLevel(page('sharp'), 0.06, 100)).to.deep.equal({ '--art-dim': '0' });
    const swirl = coverLevel(page('swirl'), 0.06, 100);
    expect(Object.keys(swirl)).to.deep.equal(['--swirl-brightness']);
    expect(Number(swirl['--swirl-brightness'])).to.be.within(1, 2);
    const soft = coverLevel(page('soft'), 0.15, 100);
    expect(Number(soft['--art-opacity'])).to.be.within(0.76, 1);
  });

  it('leaves a middling cover, an unknown one, a look that is even already, and everything when off', () => {
    expect(coverLevel(page('sharp'), 0.35, 100)).to.deep.equal({});
    for (const cover of ['collage', 'duotone']) expect(coverLevel(page(cover), 0.85, 100)).to.deep.equal({});
    expect(coverLevel(page('sharp'), null, 100)).to.deep.equal({});
    expect(coverLevel(page('sharp'), 0.85, 0)).to.deep.equal({});
  });

  it('goes by the page\'s own dim, and by the nearest look when it names none', () => {
    expect(Number(coverLevel(page('sharp', { '--art-dim': '0.5' }), 0.85, 100)['--art-dim'])).to.be.above(Number(coverLevel(page('sharp'), 0.85, 100)['--art-dim']));
    expect(coverLook({})).to.equal('blurred');
    expect(coverLook({ style: { '--art-animation': 'sleeve-art-flow 3s' } })).to.equal('flow');
    expect(coverLook(BUILTIN_PRESETS['lyrics-blurred-sunamu'].instances[0].sleeve)).to.equal('sunamu');
    expect(coverLook({ cover: 'swirl', style: { '--art-animation': 'sleeve-art-swirl-css', '--swirl-blur': '50px', '--swirl-tint': 'cover' } })).to.equal('soft-tinted');
    expect(coverLook({ style: { '--art-animation': 'sleeve-art-swirl-css', '--swirl-blur': '0px' } })).to.equal('collage');
  });

  it('gives every look a style sleeve takes, whatever the cover', () => {
    for (const cover of Object.keys(SLEEVE_COVERS)) {
      for (let brightness = 0; brightness <= 1; brightness += 0.1) {
        for (const [name, value] of Object.entries(coverLevel(page(cover), brightness, 100))) {
          expect(Number(value), `${cover} ${brightness} ${name}`).to.be.within(0, name === '--swirl-brightness' ? 2 : 1);
        }
      }
    }
  });
});
