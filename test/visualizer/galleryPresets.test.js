import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { parsePreset, presetChanges, presetFields, presetOf, readPresets } from '../../src/visualizer/galleryPresets.js';
import { instanceLook, visualizerSettings } from '../../src/visualizer/settings.js';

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
      // halo is 1.42's, FLOW 1.48's
      expect(names(await readPresets('1.40.0', [glava, mine]))).to.deep.equal(['radial-ripples']);
      expect(await readPresets('1.35.0', [glava, mine])).to.deep.equal([]);
    } finally {
      await fs.remove(root);
    }
  });
});
