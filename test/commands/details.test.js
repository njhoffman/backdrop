import { expect } from 'chai';
import { detailEntries, lookSections, mediaSections } from '../../src/commands/details.js';

const plain = entry => entry.markup.replace(/<[^>]*>/g, '');
const tools = { sleeveVersion: '0.110.2', glavaVersion: '1.49.1', gallery: [] };

describe('details', () => {
  it('lists what a look sets, aligned, the defaults only when verbose', () => {
    const section = { instances: [{ name: 'main', module: 'bars', opacity: 0.5, bars: { width: 9 } }, { name: 'page', engine: 'sleeve' }, { name: 'pm', engine: 'projectm' }] };
    const sections = lookSections(section, { preset: null, live: {} }, tools);
    const short = detailEntries(sections);
    expect(short.entries.map(plain)).to.include('  Opacity                 0.5  default 0.8').and.to.include('  Width                   9  default 20');
    expect(short.entries.map(entry => entry.label)).to.not.include('Position: bottom');
    const all = detailEntries(sections, { verbose: true });
    const settings = entries => entries.filter(entry => !entry.heading);
    expect(all.hidden).to.equal(0);
    expect(settings(all.entries)).to.have.length(settings(short.entries).length + short.hidden);
    expect(all.entries.map(entry => entry.label)).to.include('Position: bottom');
    // Every setting says what it is for, and its value starts in the column
    for (const entry of settings(all.entries)) {
      expect(entry.about, entry.label).to.match(/\w{3}.*\n?/);
      expect(plain(entry).replace(/&\w+;/g, '.').slice(24, 26), entry.label).to.equal('  ');
    }
  });

  it('names the looks selected, and counts a default written out as one', () => {
    const sections = lookSections({ instances: [{ name: 'main', module: 'bars', bars: { width: 20 } }], presets: { mine: { opacity: 0.8 } } }, { preset: 'mine', live: {} }, tools);
    expect(sections[0].name).to.equal('selected');
    expect(sections[0].rows[0]).to.include({ label: 'Preset', value: 'mine' });
    expect(sections.flatMap(item => item.rows).find(item => item.label === 'Width').changed).to.equal(false);
  });

  it('describes an item, its markup escaped and long values cut in the row but whole in the info box', () => {
    const file = `${'a & <b> '.repeat(12)}.mp4`;
    const sections = mediaSections({ kind: 'video', file, source: 'local', path: '/m/1.mp4', width: 3840, height: 2160, duration: 20, speed: 0.5, dim: 0, rating: { value: 3 }, tags: ['sea'] });
    const { entries } = detailEntries(sections);
    const row = entries.find(entry => entry.label.startsWith('File'));
    expect(row.markup).to.include('&lt;b&gt;').and.to.include('…').and.to.not.include('<b> ');
    expect(row.about).to.include('a &amp; &lt;b&gt; '.repeat(12));
    expect(entries.map(entry => entry.label)).to.include.members(['Rating: 3 stars', 'Speed: 0.5']).and.to.not.include('Dim: 0%');
    expect(mediaSections(null)).to.deep.equal([]);
  });
});
