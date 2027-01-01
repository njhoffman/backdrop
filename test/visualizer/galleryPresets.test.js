import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { parsePreset, presetChanges, presetFields, presetOf, readPresets } from '../../src/visualizer/galleryPresets.js';
import { deepMerge, instanceLook, lookAsPreset, visualizerSettings } from '../../src/visualizer/settings.js';

const RIPPLES = `# title: Radial with ripples
# shows: CENTER RIPPLES: rings spread inside the bars' ring
-m radial
-r setgeometry 0 0 600 600
-D CENTER=RIPPLES
-D C_LINE=PX(3)
-D ROTATE=(-PI / 2)
-D PALETTE=#20ffb0, #2080ff
`;

describe('glava gallery presets', () => {
  it('reads a preset as backdrop\'s settings, leaving out the gallery window\'s own', () => {
    const preset = parsePreset('radial-ripples', RIPPLES);
    expect(preset).to.include({ name: 'radial-ripples', title: 'Radial with ripples', module: 'radial' });
    expect(preset.options).to.deep.equal({ center: 'ripples', line: 3, rotate: -90 });
    // A palette without a mode is glava's HEIGHT
    expect(preset.palette).to.deep.equal({ source: 'config', mode: 'height', colors: ['#20ffb0', '#2080ff'] });
    expect(preset.dropped).to.deep.equal([]);
  });

  it('takes the requests it has options for, and drops a color written in GLSL', () => {
    const preset = parsePreset('bars-heavy', '-m bars\n-r setgravitystep 1.2\n-r setmirror true\n-r setautogain 0.6\n-D COLOR=vec4(0.5, 0.3, 0.8, 1.0)\n-D COLOR_MODE=SPECTRUM\n-D PALETTE_PERIOD=12\n');
    expect(preset.sound).to.deep.equal({ gravity_step: 1.2, mirror: true });
    expect(preset.autogain).to.deep.equal({ level: 0.6 });
    expect(preset.dropped).to.deep.equal(['COLOR']);
    // A mode without colors keeps the module's
    expect(preset.palette).to.deep.equal({ source: 'config', mode: 'spectrum', colors: null, period: 12 });
  });

  it('takes the channel colors, the frequency limits and the waterfall', () => {
    const preset = parsePreset('waterfall-bass', '-m waterfall\n-D SAMPLE_LOW_HZ=30\n-D SAMPLE_HIGH_HZ=300\n-D SCROLL_SPEED=PX(100)\n-D FADE=100\n-D COLOR_MODE=CHANNELS\n-D PALETTE=#200840, #a01890\n');
    expect(preset).to.deep.include({ module: 'waterfall', options: { low_hz: 30, high_hz: 300, scroll: 100, fade: 100 }, dropped: [] });
    expect(preset.palette.mode).to.equal('channels');
  });

  it('offers no preset that needs a writer for its bindings, or of a module it lacks', () => {
    expect(parsePreset('bars-piped', '-m bars\n--pipe=fg\n')).to.equal(null);
    expect(parsePreset('mine', '-m spiral\n')).to.equal(null);
  });

  it('gives a look the preset as live changes, clearing what the look set before, colors and all', () => {
    const preset = parsePreset('radial-ripples', RIPPLES);
    const section = { module: 'radial', radial: { bars: 90, bass_pulse: 20 }, palette: { source: 'wallpaper' }, autogain: { level: 0.4 } };
    const look = instanceLook(section, {}, 'main');
    const changes = presetChanges(preset, look);
    expect(changes.radial).to.include({ bars: null, bass_pulse: null, center: 'ripples' });
    const live = { main: changes };
    const [item] = visualizerSettings(section, { live }).instances;
    expect(item.defines).to.include({ CENTER: 'RIPPLES' }).and.not.have.property('NBARS');
    expect(item.palette).to.include({ source: 'config', mode: 'height' });
    expect(item.autogain).to.equal(null);
    // and it is the preset the look shows
    expect(presetOf(instanceLook(section, { live }, 'main'), [preset])).to.equal(preset);
    expect(presetOf(look, [preset])).to.equal(null);
    const [field] = presetFields(instanceLook(section, { live }, 'main'), [preset]);
    expect(field).to.include({ id: 'gallery', current: 'radial-ripples' });
  });

  describe('a look moved or resized', () => {
    const presets = [parsePreset('halo', '-m halo\n'), parsePreset('halo-orb', '-m halo\n-D CENTER=ORB\n-D C_RADIUS=PX(90)\n'),
      parsePreset('bars', '-m bars\n'), parsePreset('bars-hanging', '-m bars\n-D FLIP=1\n'), parsePreset('bars-auto', '-m bars\n-r setautogain 0.6\n'),
      parsePreset('bars-hue', '-m bars\n-D COLOR_MODE=SPECTRUM\n')];
    const by = name => presets.find(preset => preset.name === name);
    const section = { instances: [{ name: 'one', module: 'halo' }], bars: { amplify: 300, colors: ['#000000', '#33aacc'] } };
    const look = live => instanceLook(section, { live: { one: live } }, 'one');
    const pick = (name, live = {}) => deepMerge(live, presetChanges(by(name), look(live), presets));

    it('still shows its preset, wherever it is and however large', () => {
      const live = deepMerge(pick('halo-orb'), { rect: { x: 0, y: 0, width: '50%', height: '100%' }, halo: { offset_x: 200, offset_y: -200, radius: 140, rotate: 90 } });
      expect(presetOf(look(live), presets).name).to.equal('halo-orb');
      // What makes the look is another matter
      expect(presetOf(look(deepMerge(live, { halo: { center: 'scope' } })), presets)).to.equal(null);
    });

    it('keeps its place and size for the next preset, but not what the last preset set itself', () => {
      const moved = deepMerge(pick('halo-orb'), { halo: { offset_x: 200 } });
      const next = pick('halo', moved);
      expect(look(next).settings).to.deep.equal({ offset_x: 200 });
      expect(presetOf(look(next), presets).name).to.equal('halo');
      // bars take no offset
      expect(look(pick('bars', moved)).settings).to.deep.equal({});
    });

    it('is the closest of presets alike, and the one picked whatever the section sets for its module', () => {
      for (const { name } of presets) expect(presetOf(look(pick(name)), presets).name, name).to.equal(name);
      expect(presetOf(look(deepMerge(pick('bars'), { bars: { flip: true } })), presets).name).to.equal('bars-hanging');
    });

    it('stays that look once saved, over a section that sets its module', () => {
      const saved = { ...section, presets: { mine: lookAsPreset(section, { preset: null, live: { one: pick('bars') } }) } };
      expect(presetOf(instanceLook(saved, { preset: 'mine', live: {} }, 'one'), presets).name).to.equal('bars');
      expect(visualizerSettings(saved, { preset: 'mine' }).instances[0].defines).to.include({ COLOR: visualizerSettings({}).instances[0].defines.COLOR, AMPLIFY: 200 });
    });
  });

  it('offers a preset only once when what backdrop cannot take is all that sets it apart', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-gallery-'));
    try {
      await fs.outputFile(path.join(root, 'bars.preset'), '-m bars\n');
      await fs.outputFile(path.join(root, 'bars-glsl.preset'), '-m bars\n-D COLOR=vec4(1.0, d, 0.0, 1.0)\n');
      expect((await readPresets('1.49.1', [root])).map(item => item.name)).to.deep.equal(['bars']);
    } finally {
      await fs.remove(root);
    }
  });

  it('reads glava\'s presets and the user\'s own, which win by name, only for a glava that draws them', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-gallery-'));
    try {
      const glava = path.join(root, 'glava');
      const mine = path.join(root, 'mine');
      await fs.outputFile(path.join(glava, 'radial-ripples.preset'), RIPPLES);
      await fs.outputFile(path.join(glava, 'halo.preset'), '-m halo\n');
      await fs.outputFile(path.join(glava, 'wave-flow.preset'), '-m wave\n-D COLOR_MODE=FLOW\n');
      await fs.outputFile(path.join(mine, 'radial-ripples.preset'), RIPPLES.replace('Radial with ripples', 'My ripples'));
      const names = presets => presets.map(item => item.name);
      expect(names(await readPresets('1.49.1', [glava, mine]))).to.deep.equal(['halo', 'radial-ripples', 'wave-flow']);
      expect((await readPresets('1.49.1', [glava, mine]))[1].title).to.equal('My ripples');
      const first = await readPresets('1.49.1', [glava, mine]);
      expect(await readPresets('1.49.1', [glava, mine]), 'kept').to.equal(first);
      await fs.outputFile(path.join(mine, 'radial-ripples.preset'), RIPPLES.replace('Radial with ripples', 'My newer ripples'));
      expect((await readPresets('1.49.1', [glava, mine]))[1].title, 'read again once a file changed').to.equal('My newer ripples');
      // halo is 1.42's, FLOW 1.48's
      expect(names(await readPresets('1.40.0', [glava, mine]))).to.deep.equal(['radial-ripples']);
      expect(await readPresets('1.35.0', [glava, mine])).to.deep.equal([]);
    } finally {
      await fs.remove(root);
    }
  });
});
