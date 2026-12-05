import { expect } from 'chai';
import { lookInstances, visualizerSettings } from '../../src/visualizer/settings.js';
import { regionOf, slotInstance, slotName, slotOn, slotsOf, veilOf } from '../../src/visualizer/slots.js';

describe('visualizer slots', () => {
  it('maps a preset\'s instances to the slots by engine, GLava ones in order', () => {
    const slots = slotsOf(lookInstances({}, { preset: 'cover-radials' }));
    expect(slots.map(slot => [slot.slot, slot.instance])).to.deep.equal([
      ['veil', 'lyrics'], ['lyrics', 'lyrics'], ['projectm', null],
      ['visualizer-1', 'ring-left'], ['visualizer-2', 'ring-right'], ['visualizer-3', 'bars'], ['visualizer-4', null]
    ]);
    expect(slots.map(slot => slot.key)).to.deep.equal(['v', 'y', 'p', '1', '2', '3', '4']);
    // A section with no instances list: its one GLava instance is visualizer 1
    expect(slotsOf(lookInstances({})).find(slot => slot.slot === 'visualizer-1').instance).to.equal('main');
    // An instance named for a slot holds it, the rest filling the others in order
    const named = slotsOf([{ name: 'visualizer-2', engine: 'glava' }, { name: 'main', engine: 'glava' }, { name: 'ring', engine: 'glava' }]);
    expect(named.filter(slot => slot.engine === 'glava').map(slot => slot.instance)).to.deep.equal(['main', 'visualizer-2', 'ring', null]);
  });

  it('names an added instance for its slot, apart from the names the look has', () => {
    const slots = slotsOf([]);
    expect(slotName(slots[0], [])).to.equal('lyrics');
    expect(slotName(slots[3], [{ name: 'visualizer-1' }])).to.equal('visualizer-1-2');
    expect(slotName(slots[2], [{ name: 'main' }])).to.equal('projectm');
  });

  it('adds instances that check out and stand apart from the section\'s own instance settings', () => {
    const section = { rect: { x: 0, y: 0, width: '10%', height: '10%' }, module: 'wave' };
    const slots = slotsOf([]);
    const live = {
      lyrics: slotInstance(slots[0], { what: 'veil' }),
      projectm: slotInstance(slots[2]),
      'visualizer-2': slotInstance(slots[4])
    };
    const settings = visualizerSettings(section, { live });
    const byName = Object.fromEntries(settings.instances.map(item => [item.name, item]));
    expect(byName.lyrics.engine).to.equal('sleeve');
    expect(byName.lyrics.layout.rect).to.equal(null);
    expect(byName.lyrics.sleeve).to.include({ background: 'auto', lyricsArea: 'none' });
    expect(byName.projectm.engine).to.equal('projectm');
    expect(byName['visualizer-2'].module).to.equal('radial');
    expect(byName['visualizer-2'].layout.rect.x).to.deep.equal({ percent: 25 });
  });

  it('names regions and veils back from their values', () => {
    expect(regionOf({ x: 0, y: '75%', width: '100%', height: '25%' })).to.equal('bottom bar');
    expect(regionOf({ x: '33%', y: 0, width: '67%', height: '75%' })).to.equal('beside lyrics');
    expect(regionOf({ x: '1%', y: 0, width: '67%', height: '75%' })).to.equal(null);
    expect(regionOf(null)).to.equal(null);
    expect(veilOf(undefined)).to.equal('disabled');
    expect(veilOf({ background: 'transparent' })).to.equal('disabled');
    expect(veilOf({ background: 'auto@0.5' })).to.equal('light tint');
    expect(veilOf({ background: 'cover', cover: 'swirl' })).to.equal('cover swirl');
    expect(veilOf({ background: 'cover' })).to.equal('cover');
    expect(veilOf({ background: '#123456' })).to.equal('#123456');
  });

  it('says a slot shows when its instance does, and for sleeve when its own part is on', () => {
    const [veil, lyrics, , first] = slotsOf([{ name: 's', engine: 'sleeve' }, { name: 'g', engine: 'glava' }]);
    const page = background => ({ visible: true, sleeve: { background, lyrics_area: 'none' } });
    expect(slotOn(veil, page('auto'))).to.equal(true);
    expect(slotOn(veil, page('transparent'))).to.equal(false);
    expect(slotOn(lyrics, page('auto'))).to.equal(false);
    expect(slotOn(lyrics, { visible: true, sleeve: {} })).to.equal(true);
    expect(slotOn(first, { visible: false })).to.equal(false);
    expect(slotOn(slotsOf([])[3], null)).to.equal(false);
  });
});
