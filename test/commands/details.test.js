import { expect } from 'chai';
import { GLAVA_ROWS, LAVFI_ROWS, LOOK_ROWS, PALETTE_ROWS, PROJECTM_ROWS, SLEEVE_FIELDS, SLEEVE_ROWS, detailEntries, lookSections, mediaSections } from '../../src/commands/details.js';
import { LAVFI_KEYS, PALETTE_KEYS, PRESET_EXCLUDED, PROJECTM_KEYS, SHARED_KEYS, SLEEVE_KEYS, presetsOf } from '../../src/visualizer/settings.js';

const plain = entry => entry.markup.replace(/<[^>]*>/g, '');
const tools = { sleeveVersion: '0.110.2', glavaVersion: '1.49.1', gallery: [] };

describe('details', () => {
  it('lists what a look sets, aligned, and only what was changed when asked', () => {
    const section = { instances: [{ name: 'main', module: 'bars', opacity: 0.5, bars: { width: 9 } }, { name: 'page', engine: 'sleeve' }, { name: 'pm', engine: 'projectm' }] };
    const sections = lookSections(section, { preset: null, live: {} }, tools);
    const short = detailEntries(sections, { changed: true });
    expect(short.entries.map(plain)).to.include('  Opacity                 0.5  default 0.8').and.to.include('  Width                   9  default 20');
    expect(short.entries.map(entry => entry.label)).to.not.include('Position: bottom');
    const all = detailEntries(sections);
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

  it('has every setting of a look, its visualizers hidden or not', () => {
    expect(Object.keys(LOOK_ROWS)).to.have.members(SHARED_KEYS.filter(key => !PRESET_EXCLUDED.includes(key) && !['glava', 'instances'].includes(key)));
    expect([...Object.keys(SLEEVE_ROWS).filter(key => key !== 'now_scale'), ...SLEEVE_FIELDS]).to.have.members(SLEEVE_KEYS);
    expect(Object.keys(PROJECTM_ROWS)).to.have.members(PROJECTM_KEYS);
    expect(Object.keys(LAVFI_ROWS)).to.have.members(LAVFI_KEYS);
    // The mode and its period are paletteFields'
    expect([...Object.keys(PALETTE_ROWS), 'mode', 'period']).to.have.members(PALETTE_KEYS);
    expect(Object.keys(GLAVA_ROWS)).to.have.members(['shader_dir', 'args', 'framerate', 'load_framerate']);
    const section = { fade_ms: 100, instances: [
      { name: 'ring', module: 'radial', placement: { anchor: 'center', width: '40%' }, radial: { gradient: 70, colors: ['#111111', '#222222'] }, defines: { C_LINE: 2 }, requests: ['setframerate 30'] },
      { name: 'page', engine: 'sleeve', visible: false, sleeve: { now_area: '50%x50%+0+0', style: { '--lyrics-made-up': '3' } } },
      { name: 'flat', engine: 'lavfi', rect: { x: 0, y: 0, width: 10, height: 20 }, lavfi: { bars: 12 } }] };
    const sections = lookSections(section, { preset: null, live: {} }, tools, { heading: false });
    const changed = detailEntries(sections, { changed: true }).entries.map(entry => entry.label);
    expect(changed).to.include.members(['the whole look', 'Fade: 100', 'Position: center', 'Width: 40%', 'gradient: 70', 'Colors: #111111, #222222', 'C_LINE: 2', 'request: setframerate 30',
      'page (hidden)', 'Shown: off', 'Song panel area: 50%x50%+0+0', '--lyrics-made-up: 3', 'Area: x 0, y 0, width 10, height 20', 'Bars: 12']);
    expect(sections.at(-1).name).to.match(/^page \(hidden\)/);
    expect(lookSections(section, { preset: null, live: {} }, tools, { only: 'flat' }).map(part => part.name)).to.deep.equal(['flat', 'flat: placement']);
  });

  it('shows something for every built-in preset before v, each heading with its part', () => {
    for (const preset of Object.keys(presetsOf({}))) {
      const { entries } = detailEntries(lookSections({}, { preset, live: {} }, tools, { heading: false }));
      expect(entries.length, preset).to.be.above(20);
      expect(entries.filter(entry => entry.heading).every(entry => entry.section.rows.length), preset).to.equal(true);
    }
  });

  it('describes an item, its markup escaped and long values cut in the row but whole in the info box', () => {
    const file = `${'a & <b> '.repeat(12)}.mp4`;
    const sections = mediaSections({ kind: 'video', file, source: 'local', path: '/m/1.mp4', width: 3840, height: 2160, duration: 20, speed: 0.5, dim: 0, rating: { value: 3 }, tags: ['sea'] });
    const { entries } = detailEntries(sections, { changed: true });
    const row = entries.find(entry => entry.label.startsWith('File'));
    expect(row.markup).to.include('&lt;b&gt;').and.to.include('…').and.to.not.include('<b> ');
    expect(row.about).to.include('a &amp; &lt;b&gt; '.repeat(12));
    expect(entries.map(entry => entry.label)).to.include.members(['Rating: 3 stars', 'Speed: 0.5']).and.to.not.include('Dim: 0%');
    expect(mediaSections(null)).to.deep.equal([]);
  });
});
