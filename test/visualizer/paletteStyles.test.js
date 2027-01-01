import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { fixedPalette, paletteFields, paletteModes, parseStyle, readStyles, styleChanges, styleOf } from '../../src/visualizer/paletteStyles.js';
import { instanceLook, visualizerSettings } from '../../src/visualizer/settings.js';

const EMBER = '# title: Ember, lit by the bass\n# kind: dynamic\n-D COLOR_MODE=PULSE\n-D PALETTE=#802010, #FF5010, #ffe0a0\n-D BLOOM=60\n-D BEAT_FLASH=0.3\n';
const JEWELS = '# title: Jewels\n-D COLOR_MODE=DRIFT\n-D PALETTE=#e0115f, #20c070\n-D PALETTE_PERIOD=8\n-D DRIFT_STOPS=1\n';
const MONO = '-D COLOR_MODE=HEIGHT\n-D PALETTE=#909090, #ffffff\n';

describe('paletteStyles', () => {
  const ember = parseStyle('ember', EMBER);
  const jewels = parseStyle('jewels', JEWELS);
  const mono = parseStyle('mono', MONO);
  const styles = [ember, jewels, mono];

  it('reads a style file, and refuses one backdrop cannot show', () => {
    expect(ember).to.deep.equal({
      name: 'ember', title: 'Ember, lit by the bass', kind: 'dynamic', mode: 'pulse', colors: ['#802010', '#ff5010', '#ffe0a0'], period: null,
      extras: { bloom: 60, beat_flash: 0.3 }
    });
    expect(jewels).to.include({ mode: 'drift', period: 8 }).and.deep.include({ extras: { drift: 'palette' } });
    expect(mono).to.include({ title: 'mono', kind: null }).and.deep.include({ extras: {} });
    for (const text of ['', '-D COLOR_MODE=PLAID\n-D PALETTE=#ffffff\n', '-D COLOR_MODE=HEIGHT\n', '-D COLOR_MODE=HEIGHT\n-D PALETTE=red\n',
      `-D COLOR_MODE=HEIGHT\n-D PALETTE=${Array(9).fill('#ffffff').join(', ')}\n`]) expect(parseStyle('x', text), text).to.equal(null);
  });

  it('finds the styles the installed glava draws, the user\'s own winning by name', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'backdrop-styles-'));
    try {
      const [shipped, own] = [path.join(dir, 'a'), path.join(dir, 'b')];
      await fs.outputFile(path.join(shipped, 'mono.style'), MONO);
      await fs.outputFile(path.join(shipped, 'ember.style'), EMBER);
      await fs.outputFile(path.join(shipped, 'README'), MONO);
      await fs.outputFile(path.join(own, 'mono.style'), `# title: Mine\n${MONO}`);
      const dirs = [shipped, own, path.join(dir, 'none')];
      expect((await readStyles('1.48.0', dirs)).map(style => style.title)).to.deep.equal(['Ember, lit by the bass', 'Mine']);
      // PULSE is 1.48's
      expect((await readStyles('1.47.0', dirs)).map(style => style.name)).to.deep.equal(['mono']);
      expect(await readStyles(null, dirs)).to.deep.equal([]);
    } finally {
      await fs.remove(dir);
    }
  });

  it('offers the modes each glava has', () => {
    expect(paletteModes('1.48.0')).to.deep.equal(['height', 'spectrum', 'level', 'cycle', 'hue', 'drift', 'flow', 'pulse']);
    expect(paletteModes('1.56.0')).to.include('channels');
    expect(paletteModes('1.47.0')).to.include('drift').and.not.include('flow');
    expect(paletteModes('1.30.0')).to.not.include('drift');
    expect(paletteModes('1.23.0')).to.deep.equal([]);
  });

  it('gives any module a style, recognizes it, and takes back what the last one set', () => {
    const look = live => instanceLook({}, { live: { main: live } });
    for (const module of ['bars', 'graph', 'wave', 'radial', 'circle', 'halo', 'vu', 'waterfall']) {
      const plain = look({ module });
      const changes = styleChanges(ember, plain, styles);
      expect(changes).to.deep.equal({ palette: { source: 'config', mode: 'pulse', colors: ember.colors }, [module]: { bloom: 60, beat_flash: 0.3 } });
      // The settings take it, as the palette GLava draws
      expect(visualizerSettings({}, { live: { main: { module, ...changes } } }).instances[0].paletteColors, module).to.deep.equal(ember.colors);
      expect(styleOf(look({ module, ...changes }), styles), module).to.equal(ember);
      expect(styleChanges(mono, look({ module, ...changes }), styles)[module]).to.deep.equal({ bloom: module === 'halo' ? 40 : 0, beat_flash: 0 });
    }
    expect(styleChanges(jewels, look({}), styles)).to.deep.equal({ palette: { source: 'config', mode: 'drift', colors: jewels.colors, period: 8 }, bars: { drift: 'palette' } });
    expect(styleOf(look({}), styles)).to.equal(null);
    expect(styleOf(look({ palette: { source: 'wallpaper', mode: 'height', colors: mono.colors } }), styles)).to.equal(null);
    // Fixed colors picked over a style take its palette away
    expect(fixedPalette(look({ palette: { mode: 'height', colors: mono.colors } }))).to.deep.equal({ source: 'config', colors: null, mode: null });
    expect(fixedPalette(look({ palette: { mode: 'hue' } }))).to.deep.equal({ source: 'config' });
    expect(visualizerSettings({}, { live: { main: { palette: { colors: null, mode: null } } } }).instances[0].palette.colors).to.equal(null);
  });

  it('gives the web page a style, the mode and a turning one\'s period', () => {
    const fields = (live, version = '1.48.0', list = styles) => paletteFields(instanceLook({}, { live: { main: live } }), version, list);
    expect(fields({}).map(field => [field.group, field.id, field.current])).to.deep.equal([['palette', 'style', 'none'], ['palette', 'palette_mode', 'off']]);
    const flowing = fields({ palette: { mode: 'flow', period: 10 } });
    expect(flowing.at(-1)).to.include({ id: 'palette_period', current: '10' });
    expect(flowing.at(-1).choices.find(choice => choice.name === '60').changes).to.deep.equal({ palette: { period: 60 } });
    expect(fields({ palette: { mode: 'pulse' } }).map(field => field.id)).to.deep.equal(['style', 'palette_mode']);
    const shown = fields(styleChanges(mono, instanceLook({}, {}), styles));
    expect(shown[0].current).to.equal('mono');
    expect(shown[1].choices.find(choice => choice.name === 'off').changes).to.deep.equal({ palette: { source: 'config', mode: null } });
    expect(fields({ palette: { source: 'wallpaper', mode: 'hue' } })[1].current).to.equal('off');
    expect(fields({}, '1.23.0')).to.deep.equal([]);
    expect(fields({}, '1.48.0', []).map(field => field.id)).to.deep.equal(['palette_mode']);
  });
});
