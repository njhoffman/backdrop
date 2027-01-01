import { expect } from 'chai';
import { BACKGROUNDS } from '../../src/visualizer/backgroundNames.js';
import { backgroundNames, withoutLiveBackground } from '../../src/visualizer/backgrounds.js';
import { LISTED_PRESETS } from '../../src/visualizer/presets.js';
import { SLEEVE_COVERS, lookAsPreset, lookInstances, visualizerSettings } from '../../src/visualizer/settings.js';
import { slotsOf } from '../../src/visualizer/slots.js';
import { stylesIn } from '../../src/visualizer/styles.js';

// The look with a background picked, as "NAME: background" from the back
const look = (preset, background, section = {}, options = {}) => visualizerSettings(section, { preset, styles: { background }, ...options });
const shown = settings => settings.instances.filter(item => item.visible !== false).map(item => `${item.name}: ${item.engine === 'sleeve' ? item.sleeve.background : item.engine}`);

describe('backgrounds', () => {
  it('have every cover look sleeve draws, and only those this machine can show', () => {
    expect(Object.keys(BACKGROUNDS).filter(name => name.startsWith('cover-'))).to.have.members(Object.keys(SLEEVE_COVERS).map(cover => `cover-${cover}`));
    expect(backgroundNames({ sleeveHas: () => true, projectm: true })).to.deep.equal(Object.keys(BACKGROUNDS));
    expect(backgroundNames({ sleeveHas: () => false })).to.deep.equal(['wallpaper']);
    const old = backgroundNames({ sleeveHas: ([, minor]) => minor <= 110 });
    expect(old).to.include.members(['cover-swirl', 'artist-flow']);
    expect(old.filter(name => /bokeh|focus|develop|sharp-/.test(name))).to.deep.equal(['cover-sharp-tinted']);
  });

  it('are drawn by the page at the back, or by an instance added behind everything', () => {
    expect(shown(look('lyrics-wave', 'artist-sharp'))).to.deep.equal(['lyrics: artist', 'wave: glava']);
    expect(shown(look('ring', 'cover-swirl'))).to.deep.equal(['background: cover', 'ring: glava']);
    expect(shown(look(null, 'projectm'))).to.deep.equal(['background: projectm', 'main: glava']);
    expect(shown(look('lyrics-wave', 'projectm'))).to.deep.equal(['background: projectm', 'lyrics: transparent', 'wave: glava']);
    // projectM of the preset's own stays for projectM, and makes way for another
    expect(shown(look('screensaver-projectm', 'projectm'))[0]).to.equal('projectm: projectm');
    expect(shown(look('screensaver-projectm', 'cover-flow'))[0]).to.equal('background: cover');
    // One of that name already
    const presets = { mine: { instances: [{ name: 'background', module: 'bars' }] } };
    expect(shown(look('mine', 'cover-flow', { presets }))).to.deep.equal(['background-2: cover', 'background: glava']);
  });

  it('show the wallpaper again under a preset that hid it, and hide it for the others', () => {
    for (const preset of LISTED_PRESETS) {
      for (const [background, wallpaper] of [['wallpaper', true], ['cover-swirl', false], ['projectm', false]]) expect(look(preset, background).wallpaper, `${preset} ${background}`).to.equal(wallpaper);
    }
    expect(shown(look('lyrics-wave', 'wallpaper'))).to.deep.equal(['lyrics: transparent', 'wave: glava']);
    // The whole cover beside the lyrics is a part of the arrangement
    expect(shown(look('lyrics-cover', 'wallpaper'))).to.deep.equal(['lyrics: cover@0']);
  });

  it('bring their own look of the picture, not the preset\'s', () => {
    const style = name => look(name, 'cover-sharp').instances.find(item => item.engine === 'sleeve').sleeve.style;
    for (const name of ['--swirl-brightness', '--art-opacity', '--art-dim']) expect(style('lyrics-panel')[name], name).to.equal(SLEEVE_COVERS.sharp[name]);
    expect(style('lyrics-panel')).to.have.property('--now-scale');
  });

  it('leave a look that shows nothing alone, and one not known', () => {
    const presets = { still: { visible: false }, blank: { visible: false, wallpaper: false } };
    expect(shown(look('still', 'cover-swirl', { presets }))).to.deep.equal([]);
    expect(look('still', 'cover-swirl', { presets }).wallpaper).to.equal(true);
    expect(look('blank', 'wallpaper', { presets }).wallpaper).to.equal(false);
    expect(shown(look('ring', 'plaid'))).to.deep.equal(['ring: glava']);
  });

  it('are for a monitor\'s own preset too, lie under the live changes, and are saved with the look', () => {
    const both = look('bars', 'cover-flow', {}, { monitorPresets: { 'DP-1': 'ring' } });
    expect(shown(both)).to.include.members(['background: cover', 'background@DP-1: cover', 'ring@DP-1: glava']);
    const live = { background: { opacity: 0.5 } };
    expect(look('ring', 'cover-flow', {}, { live }).instances[0].opacity).to.equal(0.5);
    for (const preset of [null, ...LISTED_PRESETS]) {
      for (const background of ['wallpaper', 'cover-swirl', 'projectm']) {
        const saved = lookAsPreset({}, { preset, styles: { background } });
        const again = visualizerSettings({ presets: { saved } }, { preset: 'saved' });
        expect({ ...again, preset, presets: [] }, `${preset} ${background}`).to.deep.equal({ ...look(preset, background), presets: [] });
      }
    }
  });

  it('go with the styles of the text in one layer', () => {
    expect(stylesIn({ styles: { changes: { sleeve: { lyrics_words: 'sweep' } } }, background: 'projectm' })).to.deep.equal({ styles: { sleeve: { lyrics_words: 'sweep' }, background: 'projectm' } });
    expect(stylesIn({ styles: { changes: null }, background: null })).to.deep.equal({});
    const settings = look('lyrics-wave', 'cover-swirl', {}, { styles: { background: 'cover-swirl', sleeve: { style: { '--lyrics-color': '#ffffff' } } } });
    expect(settings.instances[0].sleeve.style).to.include({ '--lyrics-color': '#ffffff' });
  });

  it('take away what live changes say of the background, and nothing else', () => {
    expect(withoutLiveBackground({
      '@look': { wallpaper: false }, background: { opacity: 0.5 }, 'background@DP-1': { opacity: 1 }, ring: { opacity: 0.4 },
      lyrics: { opacity: 1, sleeve: { background: 'cover', cover: 'flow', now: 'card', style: { '--art-dim': '0.5', '--lyrics-scale': '2' } } }, 'lyrics@DP-1': { sleeve: { background: 'cover' } }
    })).to.deep.equal({ ring: { opacity: 0.4 }, lyrics: { opacity: 1, sleeve: { now: 'card', style: { '--lyrics-scale': '2' } } } });
  });

  it('leave the lyrics slot of customize to the page with the lyrics', () => {
    const slots = slotsOf(lookInstances({}, { preset: 'lyrics', styles: { background: 'cover-flow' } }));
    expect(slots.slice(0, 2).map(slot => slot.instance)).to.deep.equal(['background', 'lyrics']);
  });
});
