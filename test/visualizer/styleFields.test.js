import { expect } from 'chai';
import { visualizerSettings } from '../../src/visualizer/settings.js';
import { STYLE_GROUPS, styleFields } from '../../src/visualizer/styleFields.js';

const look = (sleeve = {}) => ({ engine: 'sleeve', sleeve: { now: 'full', style: {}, ...sleeve } });
const byId = fields => Object.fromEntries(fields.map(item => [item.id, item]));

describe('styleFields', () => {
  it('lists every field in a known group, each choice with the changes the menu sends', () => {
    const fields = byId(styleFields(look({ lyrics_background: 'auto@0.5', style: { '--lyrics-past-opacity': '40%', '--now-color': '#ffd166' } }), '0.81.0'));
    expect(Object.values(fields).every(item => STYLE_GROUPS.includes(item.group))).to.equal(true);
    expect(fields.opacity_lyrics_past_opacity).to.include({ current: '0.4', disabled: null, needs: null });
    expect(fields.opacity_lyrics_past_opacity.choices.find(choice => choice.name === '0.7').changes)
      .to.deep.equal({ sleeve: { style: { '--lyrics-past-opacity': '0.7' } } });
    expect(fields.now_color.current).to.equal('gold');
    expect(fields.song_fade.choices.find(choice => choice.name === 'off').changes)
      .to.deep.equal({ sleeve: { style: { '--song-fade': '0', '--art-fade': '0ms' } } });
    // The background's opacity is the veil's strength; numbers keep their order, and an unnamed value comes first, sending nothing
    expect(fields.background_opacity.choices.map(choice => choice.name)).to.deep.equal(['0.5', '0.2', '0.4', '0.6', '0.8', '1']);
    expect(fields.background_opacity.choices[0].changes).to.equal(null);
    expect(fields.background_opacity.choices[1].changes).to.deep.equal({ sleeve: { lyrics_background: 'auto@0.2' } });
  });

  it('says what every field does in a sentence of its own, never with "now" for the current value', () => {
    for (const item of styleFields(look(), '0.110.0')) {
      expect(item.about, item.id).to.match(/^[A-Z].{15,}[^.]$/).and.not.match(/\bnow\b|undefined/i);
    }
  });

  it('offers the artist\'s pictures from sleeve 0.110.0: as the lyrics background and in the panel\'s cover place', () => {
    const older = byId(styleFields(look({ lyrics_background: 'cover' }), '0.109.0'));
    expect(older.lyrics_background.choices.map(choice => choice.name)).to.not.include('artist');
    expect(older.now_art.needs).to.equal('sleeve 0.110.0');
    const fields = byId(styleFields(look({ lyrics_background: 'artist@0.6', style: { '--now-art': 'artist' } }), '0.110.0'));
    expect(fields.lyrics_background.current).to.equal('faded artist');
    expect(fields.background_opacity.current).to.equal('0.6');
    expect(fields.background_opacity.choices.find(choice => choice.name === '0.4').changes).to.deep.equal({ sleeve: { lyrics_background: 'artist@0.4' } });
    expect(fields.now_art.current).to.equal('artist');
    expect(fields.now_art.choices.find(choice => choice.name === 'cover').changes).to.deep.equal({ sleeve: { style: { '--now-art': 'cover' } } });
    expect(byId(styleFields(look({ now: 'lyrics' }), '0.110.0')).now_art.disabled).to.be.a('string');
  });

  it('offers the lyric text\'s settings, each from the sleeve that takes it, sending sleeve\'s own values', () => {
    const fields = byId(styleFields(look({ style: { '--lyrics-weight': '600', '--lyrics-fade-top': '35%', '--lyrics-count-in': 'off' } }), '0.93.0'));
    expect(Object.values(fields).filter(item => item.group === 'text').map(item => item.id)).to.deep.equal([
      'weight', 'current_weight', 'fade_top', 'fade_bottom', 'clear_top', 'clear_bottom', 'row_gap', 'fade_side', 'scrim_blur', 'scrim_edge', 'count_in',
      'backing_size', 'backing_opacity', 'swell_size', 'pulse_glow'
    ]);
    // The current line's weight follows the lines' until set; unset ones name sleeve's defaults
    expect([fields.weight.current, fields.current_weight.current, fields.fade_top.current, fields.fade_bottom.current]).to.deep.equal(['600', '600', 'long', 'normal']);
    expect([fields.clear_top.current, fields.clear_bottom.current, fields.count_in.current, fields.backing_size.current]).to.deep.equal(['normal', 'none', 'off', 'normal']);
    expect(fields.count_in.choices.find(choice => choice.name === 'quick').changes).to.deep.equal({ sleeve: { style: { '--lyrics-count-in': '800ms' } } });
    expect(fields.backing_opacity.choices.find(choice => choice.name === '0.4').changes).to.deep.equal({ sleeve: { style: { '--lyrics-backing-opacity': '0.4' } } });
    // Every value passes sleeve's STYLE_VALUE
    const values = Object.values(fields).filter(item => item.group === 'text').flatMap(item => item.choices.map(choice => choice.value)).filter(Boolean);
    expect(values.every(value => /^[a-z0-9 .,%()#+-]{0,100}$/i.test(value))).to.equal(true);
    // The two effects' sizes wait on their effect; the scrim on there being no lyrics background, which stands in for it
    expect(fields.swell_size.disabled).to.equal('turn the swell word effect on first');
    expect(byId(styleFields(look({ lyrics_word_effects: ['pulse', 'swell'] }), '0.93.0')).swell_size.disabled).to.equal(null);
    expect(byId(styleFields(look({ lyrics_background: 'cover' }), '0.93.0')).scrim_blur.disabled).to.equal('a lyrics background stands in for the scrim');
    const old = byId(styleFields(look(), '0.71.0'));
    expect([old.weight.disabled, old.count_in.disabled, old.scrim_edge.disabled]).to.deep.equal([null, null, null]);
    expect(old.backing_size.disabled).to.equal('needs sleeve 0.72.0 or later (found 0.71.0)');
    expect(byId(styleFields(look(), '0.55.0')).fade_top.disabled).to.equal('needs sleeve 0.56.0 or later (found 0.55.0)');
  });

  it('turns the lyrics into a row from sleeve 0.97.0, with a row\'s settings in place of a column\'s', () => {
    const column = byId(styleFields(look(), '0.97.0'));
    expect(column.direction.current).to.equal('vertical');
    expect(column.direction.choices.find(choice => choice.name === 'horizontal').changes).to.deep.equal({ sleeve: { lyrics_direction: 'horizontal' } });
    expect([column.fade_top.disabled, column.fade_side.disabled]).to.deep.equal([null, 'turn the lyrics horizontal first']);
    const row = byId(styleFields(look({ lyrics_direction: 'horizontal', style: { '--lyrics-row-gap': '4em' } }), '0.97.0'));
    expect([row.row_gap.current, row.row_gap.disabled, row.fade_side.current, row.fade_side.disabled]).to.deep.equal(['wide', null, 'normal', null]);
    expect([row.fade_top.disabled, row.fade_bottom.disabled]).to.deep.equal(Array(2).fill('a row of lyrics fades at its sides'));
    expect(byId(styleFields(look(), '0.96.0')).direction.disabled).to.equal('needs sleeve 0.97.0 or later (found 0.96.0)');
  });

  it('disables what the installed sleeve lacks, and what waits on another setting, saying why', () => {
    const old = byId(styleFields(look(), '0.77.4'));
    expect(old.song_fade).to.include({ needs: 'sleeve 0.81.0', disabled: 'needs sleeve 0.81.0 or later (found 0.77.4)' });
    expect(old.opacity_lyrics_opacity.disabled).to.equal('needs sleeve 0.78.0 or later (found 0.77.4)');
    expect(old.line_color.disabled).to.equal(null);
    expect(byId(styleFields(look(), null)).halo.disabled).to.equal('needs sleeve 0.79.0 or later');
    const now = byId(styleFields(look(), '0.81.0'));
    expect(now.edge.disabled).to.equal('pick a background first');
    expect(now.halo_size.disabled).to.equal('turn the halo on first');
    expect(now.now_backing_edge.disabled).to.equal('pick a backing color first');
    const noPanel = byId(styleFields(look({ now: 'lyrics' }), '0.81.0'));
    expect(noPanel.now_glow.disabled).to.equal('the layout lyrics shows no panel');
    expect(noPanel.opacity_now_opacity.disabled).to.equal('the layout lyrics shows no panel');
    expect(byId(styleFields(look(), '0.81.0')).now_halo.disabled).to.equal('needs sleeve 0.82.0 or later (found 0.81.0)');
    expect(byId(styleFields(look(), '0.82.0')).now_halo_size.disabled).to.equal('turn the halo on first');
    expect(byId(styleFields(look({ style: { '--now-halo': '0.7' } }), '0.82.0')).now_halo_size.disabled).to.equal(null);
  });

  it('offers the containers and lettering from sleeve 0.100.0, every choice a value the config takes', function () {
    // Checking every choice against the config takes about 0.6 s alone, and more beside another suite
    this.timeout(10_000);
    const fields = styleFields(look({ background: 'cover', lyrics_background: '#00000080', style: { '--lyrics-background-blur': '8px' } }), '0.101.0');
    expect(new Set(fields.map(item => item.id)).size).to.equal(fields.length);
    for (const item of fields) {
      for (const { name, changes } of item.choices) {
        if (changes) expect(() => visualizerSettings({ engine: 'sleeve', sleeve: changes.sleeve }), `${item.id} ${name}`).to.not.throw();
      }
    }
    const now = byId(fields);
    expect(now.saturate.disabled).to.equal(null);
    expect(now.vignette.disabled).to.equal(null);
    // sleeve's own value can be picked again
    expect(now.opacity_now_track_opacity.current).to.equal('0.25');
    expect(now.opacity_now_track_opacity.choices.map(choice => choice.name)).to.include('0.25').and.not.include('own');
    expect(byId(styleFields(look(), '0.101.0')).gradient.disabled).to.equal('pick a background first');
    // The panel's gradient is a backing without a color, and the rest of the backing goes with it
    const bare = byId(styleFields(look(), '0.101.0'));
    expect(bare.now_backing_gradient.disabled).to.equal(null);
    expect(bare.now_backing_border.disabled).to.equal('pick a backing color first');
    expect(byId(styleFields(look({ style: { '--now-background-gradient': 'linear-gradient(to top, #000000c0, #00000000)' } }), '0.101.0')).now_backing_border.disabled).to.equal(null);
    const old = byId(styleFields(look({ lyrics_background: '#00000080' }), '0.100.0'));
    expect(old.gradient.disabled).to.equal(null);
    expect(old.blend.disabled).to.equal('needs sleeve 0.101.0 or later (found 0.100.0)');
  });

  it('sends auto for the normal lyrics mask edge from sleeve 0.102.0, the expression before, and reads either back as normal', () => {
    const edge = (version, value) => byId(styleFields(look({ style: value ? { '--lyrics-mask-edge': value } : {} }), version)).lyrics_mask_edge;
    expect(edge('0.101.0').choices.find(choice => choice.name === 'normal').changes)
      .to.deep.equal({ sleeve: { style: { '--lyrics-mask-edge': 'max(var(--lyrics-background-edge), 25%)' } } });
    expect(edge('0.102.0').choices.find(choice => choice.name === 'normal').changes).to.deep.equal({ sleeve: { style: { '--lyrics-mask-edge': 'auto' } } });
    expect(['0.101.0', '0.102.0'].flatMap(version => [undefined, 'auto', 'max(var(--lyrics-background-edge), 25%)', '35%'].map(value => edge(version, value).current)))
      .to.deep.equal(['normal', 'normal', 'normal', 'wide', 'normal', 'normal', 'normal', 'wide']);
  });

  it('takes a lyrics gradient alone as a background from sleeve 0.102.0, whose opacity stays the color\'s', () => {
    const gradient = { style: { '--lyrics-background-gradient': 'linear-gradient(#000000c0, #00000000)' } };
    const now = byId(styleFields(look(gradient), '0.102.0'));
    expect([now.gradient, now.edge, now.corners, now.falloff, now.blend, now.blur].map(item => item.disabled)).to.deep.equal([null, null, null, null, null, null]);
    expect(now.background_opacity.disabled).to.equal('pick a background first');
    expect(now.scrim_blur.disabled).to.equal('a lyrics background stands in for the scrim');
    // with neither, only the gradient can be picked; before 0.102.0 it waits on a background as the rest
    const none = byId(styleFields(look(), '0.102.0'));
    expect([none.gradient.disabled, none.edge.disabled, none.scrim_blur.disabled]).to.deep.equal([null, 'pick a background first', null]);
    const old = byId(styleFields(look(gradient), '0.101.0'));
    expect([old.gradient.disabled, old.edge.disabled]).to.deep.equal(['pick a background first', 'pick a background first']);
  });

  it('takes each part\'s opacity default from sleeve\'s styles where given, else its own copy', () => {
    const fields = byId(styleFields(look(), '0.102.0', { '--lyrics-translation-opacity': '0.6', '--now-album-opacity': '' }));
    expect(fields.opacity_lyrics_translation_opacity.current).to.equal('0.6');
    expect(fields.opacity_now_album_opacity.current).to.equal('0.8');
    expect(byId(styleFields(look(), '0.102.0')).opacity_lyrics_translation_opacity.current).to.equal('0.75');
  });
});
