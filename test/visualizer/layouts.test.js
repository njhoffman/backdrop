import { expect } from 'chai';
import { byLayout, LAYOUTS, listedPresets, presetLayout } from '../../src/visualizer/layouts.js';
import { BUILTIN_PRESETS, LISTED_PRESETS } from '../../src/visualizer/presets.js';
import { presetsOf, visualizerSettings } from '../../src/visualizer/settings.js';

describe('preset layouts', () => {
  const of = name => presetLayout({}, name);

  it('tells where the lyrics and the song are, and whether one without lyrics has a picture', () => {
    expect(['lyrics-record', 'lyrics-fade', 'lyrics-side', 'lyrics-stage', 'lyrics-focus', 'lyrics-only', 'lyrics-blurred-swirl', 'lyrics-blend', 'lyrics-strip-top', 'lyrics-tall', 'lyrics-subtitles', 'lyrics-ticker', 'ring', 'radials', 'cover-radials'].map(of))
      .to.deep.equal(['panel-left', 'panel-right', 'column', 'column', 'below', 'below', 'below-visualizer', 'above', 'above', 'card-above', 'alone', 'alone', 'visualizer', 'visualizer', 'picture']);
  });

  it('puts every built-in preset in a layout of its own kind', () => {
    const names = Object.keys(presetsOf({}));
    const grouped = byLayout({}, names);
    expect(grouped.map(([layout]) => layout)).to.deep.equal(Object.keys(LAYOUTS).filter(layout => layout !== 'other'));
    expect(grouped.flatMap(([, group]) => group).sort()).to.deep.equal([...names].sort());
  });

  it('sorts in the user\'s own, and those in pixels under other', () => {
    const page = (sleeve, rest = {}) => ({ instances: [{ name: 'page', engine: 'sleeve', placement: { anchor: 'fill' }, sleeve, ...rest }] });
    const presets = {
      right: page({ now: 'card', now_position: 'center-right', now_area: '40%x100%+60%+0', lyrics_area: '60%x100%+0+0' }),
      pixels: page({ now: 'full', lyrics_area: '800x600+0+0' }),
      boxed: page({ now: 'strip', now_position: 'bottom-center' }, { placement: undefined, rect: { x: '10%', y: 0, width: '80%', height: '100%' } }),
      plain: { engine: 'sleeve' }
    };
    expect(Object.keys(presets).map(name => presetLayout({ presets }, name))).to.deep.equal(['panel-right', 'other', 'below', 'above']);
  });

  it('lists the arrangements, the config\'s own and the one in force; every other name still gives its look', () => {
    expect(LISTED_PRESETS).to.have.lengthOf(35);
    expect(new Set(LISTED_PRESETS).size).to.equal(35);
    expect(Object.keys(BUILTIN_PRESETS)).to.include.members(LISTED_PRESETS);
    expect(listedPresets({}).sort()).to.deep.equal([...LISTED_PRESETS].sort());
    const presets = { mine: { engine: 'sleeve' }, 'lyrics-stage': { engine: 'sleeve' } };
    expect(listedPresets({ presets }, ['halo', null])).to.include.members(['mine', 'lyrics-stage', 'halo']).and.have.lengthOf(38);
    for (const preset of Object.keys(BUILTIN_PRESETS)) expect(visualizerSettings({}, { preset }).instances, preset).to.not.have.lengthOf(0);
  });
});
