import { expect } from 'chai';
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
});
