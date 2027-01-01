import { expect } from 'chai';
import { lookInstances, visualizerSettings } from '../../src/visualizer/settings.js';
import { colorStops, LYRIC_GRADIENTS, LYRICS_COLORS, REGIONS, regionOf, slotInstance, slotName, slotOn, slotsOf, veilOf, withGradients } from '../../src/visualizer/slots.js';
import { regionAbout, regionMap } from '../../src/visualizer/regions.js';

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
    expect(byName.lyrics.sleeve).to.include({ background: 'transparent', lyricsArea: 'none' });
    expect(byName.projectm.engine).to.equal('projectm');
    expect(byName['visualizer-2'].module).to.equal('radial');
    expect(byName['visualizer-2'].layout.rect.x).to.deep.equal({ percent: 25 });
  });

  it('names regions and veils back from their values', () => {
    expect(regionOf({ x: 0, y: '75%', width: '100%', height: '25%' })).to.equal('bottom bar');
    expect(regionOf({ x: '33%', y: 0, width: '67%', height: '75%' })).to.equal('beside lyrics');
    expect(regionOf({ x: '1%', y: 0, width: '67%', height: '75%' })).to.equal(null);
    expect(regionOf(null)).to.equal(null);
    // Every region inside the screen, told apart by its name, and drawn on the map where it is
    for (const [name, rect] of Object.entries(REGIONS)) {
      const [x, y, width, height] = ['x', 'y', 'width', 'height'].map(key => Number.parseFloat(rect[key]) || 0);
      expect(x + width, name).to.be.at.most(100);
      expect(y + height, name).to.be.at.most(100);
      expect(regionOf(rect)).to.equal(name);
    }
    expect(regionMap(REGIONS['bottom right'])).to.deep.equal(['░'.repeat(16), '░'.repeat(16), '░'.repeat(8) + '█'.repeat(8), '░'.repeat(8) + '█'.repeat(8)]);
    expect(regionAbout(REGIONS['right strip'])).to.equal('25% wide, full height, 75% from the left');
    expect(veilOf(undefined)).to.equal('wallpaper');
    expect(veilOf({ background: 'transparent' })).to.equal('wallpaper');
    // The veils a page once worked out itself are see-through now; a fixed shade goes by its alpha
    for (const background of ['auto@0.5', 'rich@0.3', 'muted']) expect(veilOf({ background })).to.equal('wallpaper');
    expect(veilOf({ background: 'cover@0.5', cover: 'soft-tinted' })).to.equal('cover soft-tinted');
    expect(veilOf({ background: '#000000e6' })).to.equal('black');
    expect(veilOf({ background: '#00000011' })).to.equal('#00000011');
    expect(veilOf({ background: 'cover', cover: 'swirl' })).to.equal('cover swirl');
    expect(veilOf({ background: 'cover' })).to.equal('cover');
    expect(veilOf({ background: 'artist@0.5', cover: 'sharp' })).to.equal('artist sharp');
    expect(veilOf({ background: 'artist', cover: 'duotone' })).to.equal('artist');
    expect(veilOf({ background: '#123456' })).to.equal('#123456');
  });

  it('says a slot shows when its instance does, and for sleeve when its own part is on', () => {
    const [veil, lyrics, , first] = slotsOf([{ name: 's', engine: 'sleeve' }, { name: 'g', engine: 'glava' }]);
    const page = background => ({ visible: true, sleeve: { background, lyrics_area: 'none' } });
    expect(slotOn(veil, page('#000000b3'))).to.equal(true);
    expect(slotOn(veil, page('transparent'))).to.equal(false);
    expect(slotOn(lyrics, page('#000000b3'))).to.equal(false);
    expect(slotOn(lyrics, { visible: true, sleeve: {} })).to.equal(true);
    expect(slotOn(first, { visible: false })).to.equal(false);
    expect(slotOn(slotsOf([])[3], null)).to.equal(false);
  });

  describe('lyric colors', () => {
    it('gives a color\'s stops: one for #rrggbb, two to four for a gradient with or without an angle, none otherwise', () => {
      expect(colorStops('#FFD166')).to.deep.equal(['#ffd166']);
      expect(colorStops('#ff9a8b #ff6a88 #ff99ac')).to.deep.equal(['#ff9a8b', '#ff6a88', '#ff99ac']);
      expect(colorStops('135deg #a18cd1 #fbc2eb')).to.deep.equal(['#a18cd1', '#fbc2eb']);
      expect(colorStops('-22.5deg #000000 #ffffff')).to.have.length(2);
      for (const other of ['auto', undefined, '#fff', '#000000 #111111 #222222 #333333 #444444', 'deg #000000 #ffffff', '#000000,#ffffff']) {
        expect(colorStops(other), String(other)).to.equal(null);
      }
    });

    it('adds the gradients after the solid colors only when asked, each one a valid gradient with a name of its own', () => {
      expect(withGradients(LYRICS_COLORS, false)).to.equal(LYRICS_COLORS);
      const all = withGradients(LYRICS_COLORS, true);
      expect(Object.keys(all)).to.deep.equal([...Object.keys(LYRICS_COLORS), ...Object.keys(LYRIC_GRADIENTS)]);
      for (const [name, value] of Object.entries(LYRIC_GRADIENTS)) {
        expect(LYRICS_COLORS, name).to.not.have.property(name);
        expect(colorStops(value), name).to.have.length.within(2, 4);
      }
      // The config check takes each as a style value, for all three colors
      const style = { '--lyrics-color': LYRIC_GRADIENTS.twilight, '--lyrics-sung-color': LYRIC_GRADIENTS.rainbow, '--lyrics-color-coming': LYRIC_GRADIENTS.sunset };
      expect(visualizerSettings({ engine: 'sleeve', sleeve: { style } }).instances[0].sleeve.style).to.deep.equal(style);
    });
  });
});
