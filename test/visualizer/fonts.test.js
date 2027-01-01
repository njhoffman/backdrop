import { expect } from 'chai';
import { configureFonts, fontChoices, installedFonts, NAMED_FONTS } from '../../src/visualizer/fonts.js';
import { visualizerSettings } from '../../src/visualizer/settings.js';

const setup = async () => 'Ubuntu\nLato,Lato Light\nSpecial Elite\nImpact\n';

describe('fonts', () => {
  afterEach(() => configureFonts({ list: setup }));

  it('reads the families fc-list names, and none when it fails', async () => {
    configureFonts({ list: async () => 'Inter Display,Inter Display Black\nGohuFont uni\\-11\n\n' });
    expect([...await installedFonts()]).to.deep.equal(['inter display', 'inter display black', 'gohufont uni-11']);
    configureFonts({ list: async () => { throw new Error('no fc-list'); } });
    expect((await installedFonts()).size).to.equal(0);
  });

  it('offers the named fonts installed, and what is set by its name', () => {
    expect(Object.keys(fontChoices(null))).to.deep.equal(['default', 'serif', 'sans', 'mono', 'script', 'display']);
    expect(fontChoices(new Set(['impact']))).to.include({ Impact: 'Impact, fantasy' }).and.not.have.property('Ubuntu');
    // Set but not installed, in the list or not
    expect(fontChoices(new Set(), 'Lato, sans-serif')).to.include({ Lato: 'Lato, sans-serif' });
    expect(fontChoices(new Set(), 'Fira Sans, serif')).to.include({ 'Fira Sans': 'Fira Sans, serif' });
  });

  it('names each once, in a value the settings take', () => {
    expect(new Set(NAMED_FONTS.map(font => font.name)).size).to.equal(NAMED_FONTS.length);
    for (const { name, value } of NAMED_FONTS) {
      expect(name, 'CSS takes a word starting with a digit only in quotes').to.match(/^[A-Za-z][\w-]*( [A-Za-z][\w-]*)*$/);
      expect(() => visualizerSettings({ engine: 'sleeve', sleeve: { style: { '--lyrics-font': value, '--now-font': value } } }), value).not.to.throw();
    }
  });
});
