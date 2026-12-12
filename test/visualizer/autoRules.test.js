import { expect } from 'chai';
import { AUTO_RULES, choosePreset, describeWhen, imageStats, imageTags, inTimeRange, ruleFits, ruleProblem, sameWhen, timeRange, untilNextBoundary } from '../../src/visualizer/autoRules.js';
import { BUILTIN_PRESETS } from '../../src/visualizer/presets.js';

const pixels = (rgb, count = 4) => Buffer.from(Array.from({ length: count }, () => rgb).flat());

describe('autoRules', () => {
  describe('time of day', () => {
    // 2026-12-05 21:59:30 local
    const at = (hours, minutes, seconds = 0) => new Date(2026, 11, 5, hours, minutes, seconds).getTime();

    it('reads ranges of the day, wrapping past midnight', () => {
      expect(timeRange('22:00-06:00')).to.deep.equal({ from: 1320, to: 360 });
      expect(timeRange('7:30-9:00')).to.deep.equal({ from: 450, to: 540 });
      for (const bad of ['22:00', '25:00-06:00', '22:00-22:00', '10-12', '22:00-06:00-07:00', 7, null]) expect(timeRange(bad), String(bad)).to.equal(null);
      const night = timeRange('22:00-06:00');
      expect([1319, 1320, 0, 359, 360].map(minute => inTimeRange(minute, night))).to.deep.equal([false, true, true, true, false]);
      expect([449, 450, 539, 540].map(minute => inTimeRange(minute, timeRange('7:30-9:00')))).to.deep.equal([false, true, true, false]);
    });

    it('fits a rule by the minute, and says how long until the next boundary', () => {
      const rule = { when: { time: ['22:00-06:00', '12:00-13:00'] }, preset: 'subtle' };
      expect(ruleProblem(rule, ['subtle'])).to.equal(null);
      expect(ruleProblem({ when: { time: '22:00' }, preset: 'subtle' }, ['subtle'])).to.include('when.time must be a range');
      expect(ruleProblem({ when: { time: [] }, preset: 'subtle' }, ['subtle'])).to.include('when.time must be a range');
      expect(ruleFits(rule, { minute: 23 * 60 })).to.equal(true);
      expect(ruleFits(rule, { minute: 12 * 60 + 30 })).to.equal(true);
      expect(ruleFits(rule, { minute: 9 * 60 })).to.equal(false);
      expect(ruleFits(rule, {})).to.equal(false);
      expect(describeWhen(rule.when)).to.equal('22:00 to 06:00 or 12:00 to 13:00');
      expect(untilNextBoundary(['22:00-06:00'], at(21, 59, 30))).to.equal(30000);
      // Past the last boundary of the day, the first of the next
      expect(untilNextBoundary(['22:00-06:00'], at(22, 0, 0))).to.equal(8 * 3600000);
      expect(untilNextBoundary([], at(12, 0))).to.equal(null);
    });
  });

  it('measures brightness, chroma and the shares of colored and vivid pixels, and tags an image by them', () => {
    expect(imageStats(pixels([255, 255, 255]))).to.deep.equal({ brightness: 1, chroma: 0, colored: 0, vivid: 0 });
    expect(imageStats(pixels([0, 0, 0]))).to.include({ brightness: 0, chroma: 0 });
    expect(imageStats(pixels([200, 20, 20]))).to.include({ colored: 1, vivid: 1 });
    expect(imageStats([])).to.equal(null);
    // A black and white photo with a red band is not black and white: the band's share counts, not the mean
    const banded = Buffer.concat([pixels([90, 90, 90], 90), pixels([200, 30, 30], 10)]);
    expect(imageTags(imageStats(banded))[0]).to.equal('muted');
    // A grey photo is black and white whatever its brightness; a saturated dark one is colorful and dark
    expect(imageTags(imageStats(pixels([120, 120, 125])))).to.deep.equal(['grayscale', 'mid']);
    expect(imageTags(imageStats(pixels([40, 5, 120])))).to.deep.equal(['colorful', 'dark']);
    expect(imageTags(imageStats(pixels([230, 200, 160])))).to.deep.equal(['muted', 'bright']);
    expect(imageTags(null)).to.deep.equal([]);
  });

  it('picks by the decision order: bars on the desktop, then lyrics, the image preferred and what it is like', () => {
    const pick = moment => choosePreset({ view: 'screensaver', lyrics: true, prefer: 'cover', image: ['colorful', 'mid'], ...moment })?.preset;
    expect(pick({ view: 'desktop' })).to.equal('bars');
    // Behind windows never lyrics, even with them and a black and white cover
    expect(pick({ view: 'desktop', image: ['grayscale', 'dark'] })).to.equal('bars');
    // The user's first rule: a black and white cover, the cover preferred
    expect(pick({ image: ['grayscale', 'mid'] })).to.equal('lyrics-sharp-duotone');
    expect(pick({})).to.equal('lyrics-blurred-soft-tinted');
    expect(pick({ prefer: 'wallpaper', image: ['grayscale', 'mid'] })).to.equal('lyrics-veil');
    // No lyrics, or not known yet: a look made without them
    expect(pick({ lyrics: false, prefer: 'wallpaper' })).to.equal('radials');
    expect(pick({ lyrics: null, prefer: 'cover' })).to.equal('cover-radials');
    expect(pick({ lyrics: false, image: ['grayscale', 'mid'] })).to.equal('cover-radials');
  });

  it('tries the config\'s rules first, matching every image tag a rule names', () => {
    const mine = [{ when: { view: 'screensaver', image: ['colorful', 'bright'] }, preset: 'lyrics-blurred-vivid', reason: 'bright and colorful' }];
    const moment = { view: 'screensaver', lyrics: true, prefer: 'cover', image: ['colorful', 'bright'] };
    expect(choosePreset(moment, [...mine, ...AUTO_RULES])).to.deep.equal({ preset: 'lyrics-blurred-vivid', reason: 'bright and colorful' });
    expect(ruleFits(mine[0], { ...moment, image: ['colorful', 'dark'] })).to.equal(false);
    // A rule without a reason is described by its conditions
    expect(choosePreset({ view: 'desktop' }, [{ when: { view: 'desktop', lyrics: false }, preset: 'graph' }])).to.deep.equal({ preset: 'graph', reason: 'the desktop, no lyrics' });
    expect(choosePreset({ view: 'screensaver' }, [])).to.equal(null);
  });

  it('tells lyrics with the source\'s word times from those without, words: true meaning timed lyrics too', () => {
    const rule = words => ({ when: { view: 'screensaver', words }, preset: 'x' });
    const moment = (lyrics, words) => ({ view: 'screensaver', lyrics, words });
    expect(ruleFits(rule(true), moment(true, true))).to.equal(true);
    expect(ruleFits(rule(true), moment(true, false))).to.equal(false);
    // Word times without lyrics shown (a lookup still out) are not word-timed lyrics
    expect(ruleFits(rule(true), moment(null, true))).to.equal(false);
    expect(ruleFits(rule(false), moment(true, false))).to.equal(true);
    expect(ruleFits(rule(false), moment(false, null))).to.equal(true);
    expect(ruleFits({ when: { view: 'screensaver' }, preset: 'x' }, moment(true, true))).to.equal(true);
    expect(ruleProblem({ when: { words: 'yes' }, preset: 'bars' }, Object.keys(BUILTIN_PRESETS))).to.equal('when.words must be true or false');
    expect(describeWhen({ view: 'screensaver', lyrics: true, words: true })).to.equal('the screensaver, lyrics, word times');
  });

  it('tells music playing from silence, a moment not known yet counting as silent', () => {
    const rules = [
      { when: { view: 'screensaver', music: true }, preset: 'party' },
      { when: { view: 'screensaver', music: false }, preset: 'subtle' }
    ];
    expect(choosePreset({ view: 'screensaver', music: true }, rules)).to.deep.equal({ preset: 'party', reason: 'the screensaver, music playing' });
    expect(choosePreset({ view: 'screensaver', music: false }, rules)).to.deep.equal({ preset: 'subtle', reason: 'the screensaver, silent' });
    expect(choosePreset({ view: 'screensaver', music: null }, rules).preset).to.equal('subtle');
    // Rules that leave music out fit either
    expect(ruleFits({ when: { view: 'screensaver' }, preset: 'ring' }, { view: 'screensaver', music: true })).to.equal(true);
    // The names before still read; a rule naming no view is for the screensaver
    expect(ruleFits({ when: { view: 'fullscreen' }, preset: 'ring' }, { view: 'screensaver' })).to.equal(true);
    expect(ruleFits({ when: { view: 'background' }, preset: 'ring' }, { view: 'desktop' })).to.equal(true);
    expect(ruleFits({ when: { lyrics: true }, preset: 'ring' }, { view: 'desktop', lyrics: true })).to.equal(false);
    expect(ruleFits({ when: { lyrics: true }, preset: 'ring' }, { view: 'screensaver', lyrics: true })).to.equal(true);
    expect(ruleProblem({ when: { music: 'loud' }, preset: 'ring' }, Object.keys(BUILTIN_PRESETS))).to.equal('when.music must be true or false');
  });

  it('names only presets there are, and checks a rule\'s conditions', () => {
    const presets = Object.keys(BUILTIN_PRESETS);
    for (const rule of AUTO_RULES) expect(ruleProblem(rule, presets), rule.preset).to.equal(null);
    expect(ruleProblem({ when: { view: 'tv' }, preset: 'ring' }, presets)).to.equal('when.view must be screensaver, desktop, empty');
    expect(ruleProblem({ when: { image: 'sepia' }, preset: 'ring' }, presets)).to.match(/^when.image must be among/);
    expect(ruleProblem({ when: { lyrics: 'yes' }, preset: 'ring' }, presets)).to.equal('when.lyrics must be true or false');
    expect(ruleProblem({ when: { mood: 'calm' }, preset: 'ring' }, presets)).to.match(/^when.mood is not one of/);
    expect(ruleProblem({ preset: 'nope' }, presets)).to.equal('preset must be one of the presets, or a list of them, not "nope"');
    expect(ruleProblem('ring', presets)).to.equal('must be a mapping with when and preset');
    expect(ruleProblem({ preset: ['ring', 'wave'] }, presets)).to.equal(null);
    expect(ruleProblem({ preset: [] }, presets)).to.equal('preset must be one of the presets, or a list of them, not []');
    expect(ruleProblem({ preset: ['ring', 'nope'] }, presets)).to.match(/^preset must be one of the presets, or a list of them/);
  });

  it('takes a rule\'s list of presets in turn: the cover with lyrics goes through soft-tinted, frosted and record', () => {
    const moment = { view: 'screensaver', lyrics: true, prefer: 'cover', image: ['colorful', 'mid'] };
    expect([0, 1, 2, 3, -1].map(turn => choosePreset(moment, AUTO_RULES, () => turn).preset))
      .to.deep.equal(['lyrics-blurred-soft-tinted', 'lyrics-frosted', 'lyrics-record', 'lyrics-blurred-soft-tinted', 'lyrics-record']);
    // a single preset whatever the turn
    expect(choosePreset({ ...moment, image: ['grayscale', 'mid'] }, AUTO_RULES, () => 2).preset).to.equal('lyrics-sharp-duotone');
  });

  describe('monitors and an empty workspace', () => {
    const presets = ['ring', 'bars'];
    it('fits a rule for the desktop on an empty workspace too, and one for empty only there', () => {
      expect(ruleFits({ when: { view: 'desktop' }, preset: 'ring' }, { view: 'empty' })).to.equal(true);
      expect(ruleFits({ when: { view: 'empty' }, preset: 'ring' }, { view: 'empty' })).to.equal(true);
      expect(ruleFits({ when: { view: 'empty' }, preset: 'ring' }, { view: 'desktop' })).to.equal(false);
      expect(ruleFits({ when: { view: 'empty' }, preset: 'ring' }, { view: 'screensaver' })).to.equal(false);
      // The built-in desktop rule still takes an empty workspace when no rule of the user's does
      expect(choosePreset({ view: 'empty' }).preset).to.equal('bars');
    });

    it('fits a rule for the primary or a secondary monitor only there, and any everywhere', () => {
      const rule = monitor => ({ when: { view: 'screensaver', monitor }, preset: 'ring' });
      expect(ruleFits(rule('primary'), { view: 'screensaver', monitor: 'primary' })).to.equal(true);
      expect(ruleFits(rule('primary'), { view: 'screensaver', monitor: 'secondary' })).to.equal(false);
      expect(ruleFits(rule('secondary'), { view: 'screensaver', monitor: 'secondary' })).to.equal(true);
      expect(ruleFits(rule('any'), { view: 'screensaver', monitor: 'secondary' })).to.equal(true);
      // A moment naming no monitor is the primary's
      expect(ruleFits(rule('primary'), { view: 'screensaver' })).to.equal(true);
    });

    it('checks and describes the monitor and the empty view', () => {
      expect(ruleProblem({ when: { monitor: 'left' }, preset: 'ring' }, presets)).to.equal('when.monitor must be primary, secondary, any');
      expect(ruleProblem({ when: { view: 'empty', monitor: 'secondary' }, preset: 'ring' }, presets)).to.equal(null);
      expect(describeWhen({ view: 'empty', monitor: 'secondary' })).to.equal('an empty workspace, a secondary monitor');
      expect(describeWhen({ view: 'screensaver', monitor: 'primary' })).to.equal('the screensaver, the primary monitor');
      expect(describeWhen({ view: 'desktop', monitor: 'any' })).to.equal('the desktop');
      expect(sameWhen({ view: 'desktop', monitor: 'any' }, { view: 'desktop' })).to.equal(true);
      expect(sameWhen({ view: 'desktop', monitor: 'primary' }, { view: 'desktop' })).to.equal(false);
    });
  });
});
