import { expect } from 'chai';
import sinon from 'sinon';
import { Randomizer } from '../../src/display/daemon/Randomizer.js';
import { RANDOM_SETTING, TARGET_SETTING, pickOther, randomModes, randomValue, randomWords } from '../../src/visualizer/random.js';
import { PRESET_RATINGS } from '../../src/visualizer/presetRatings.js';
import { LISTED_PRESETS } from '../../src/visualizer/presets.js';
import { deepMerge, presetKind, presetsOf } from '../../src/visualizer/settings.js';
import { silentLogger } from '../helpers/fakes.js';

// A daemon as Randomizer sees it, with a visualizer that records its presets and keeps its live changes
function fakeDaemon({ section = { preset: 'lyrics' }, modes = null } = {}) {
  const stored = new Map(modes ? [[RANDOM_SETTING, modes]] : []);
  let listener;
  const users = new Set();
  const daemon = {
    logger: silentLogger, users, presets: [], own: [], monitors: new Map(['DP-1', 'DP-2'].map(name => [name, { name }])), runtimeDir: '/nowhere', screensaver: { active: null }, autoPreset: { enabled: false, setEnabled: sinon.stub().resolves() },
    database: { getSetting: (key, fallback) => stored.get(key) ?? fallback, setSetting: (key, value) => stored.set(key, value) },
    config: { get: () => ({ visualizer: section, screensaver: { preset: 'screensaver' } }) },
    nowPlaying: { track: null, subscribe: fn => { listener = fn; }, use: name => users.add(name), release: name => users.delete(name) },
    visualizers: {
      active: true, live: {}, settings: { preset: section.preset }, assignedPresets: {}, autoMonitorPresets: {},
      async setMonitorPreset(monitor, name) { daemon.own.push([monitor, name]); this.assignedPresets = { ...this.assignedPresets, [monitor]: name }; },
      async setPreset(name) { daemon.presets.push(name); this.settings = { preset: name }; },
      async setLive({ instance, changes }) { this.live = { ...this.live, [instance]: deepMerge(this.live[instance] ?? {}, changes) }; }
    },
    backgrounds: { pick: sinon.stub().resolves('cover-swirl') },
    styles: { pick: sinon.stub().resolves({ colors: 'gold', words: 'typing' }) },
    enqueue: fn => { daemon.last = fn(); return daemon.last; },
    writeState: sinon.stub().resolves(),
    song: async track => { daemon.nowPlaying.track = track; listener('lyrics'); await daemon.last; }
  };
  return daemon;
}
const GALLERY = ['calm', 'storm'].map((name, index) => ({ name, title: name, module: 'bars', options: { width: 10 + index }, palette: null }));
const build = (daemon, options = {}) => new Randomizer(daemon, { random: () => 0, glavaVersion: async () => '1.49.1', gallery: async () => GALLERY, ...options });

describe('Randomizer', () => {
  afterEach(() => sinon.restore());

  it('takes off, song and whole minutes, off for anything kept it does not know', () => {
    expect(['off', 'song', '5', 30].map(value => randomValue(value))).to.deep.equal(['off', 'song', 5, 30]);
    expect(['0', '1441', '2.5', 'often', '', null, undefined, ' 5'].map(randomValue)).to.deep.equal(Array(8).fill(null));
    expect(randomModes({ presets: 'song', gallery: 'often' })).to.deep.equal({ presets: 'song', glava: 'off', styles: 'off', backgrounds: 'off', monitors: {} });
    expect(randomModes({ monitors: { 'DP-1': 5, 'DP-2': 'off', 'DP-3': 'often' } }).monitors).to.deep.equal({ 'DP-1': 5 });
    // Several as kept before 3.154.0: the first goes on
    expect(randomModes({ presets: 1, gallery: 5, lyrics: 'song' })).to.include({ presets: 1, glava: 'off', styles: 'off' });
    expect(randomModes({ glava: 5, styles: 'song', monitors: { 'DP-1': 5 } })).to.include({ presets: 'off', glava: 'off', styles: 'off' });
    expect(randomModes({ glava: 5, styles: 'preset' })).to.include({ glava: 5, styles: 'off' });
    expect(randomModes({ lyrics: 'song' })).to.include({ styles: 'song' });
    expect(randomModes({ styles: 'off', lyrics: 'song', from: 'all' })).to.deep.equal({ presets: 'off', glava: 'off', styles: 'off', backgrounds: 'off', monitors: {} });
    expect(randomValue('preset')).to.equal(null);
    expect(['off', 'song', 1, 15].map(randomWords)).to.deep.equal(['off', 'every song', 'every minute', 'every 15 minutes']);
    expect(pickOther(['a', 'b'], 'a', () => 0.99)).to.equal('b');
    expect(pickOther(['a'], 'a')).to.equal(null);
  });

  it('picks another preset with each new song, not for the song already playing', async () => {
    const daemon = fakeDaemon({ modes: { presets: 'song' } });
    const randomizer = build(daemon);
    randomizer.begin();
    expect([...daemon.users]).to.deep.equal(['random']);
    await daemon.song('one');
    await daemon.song('one');
    expect(daemon.presets).to.deep.equal([]);
    await daemon.song('two');
    await daemon.song(null);
    await daemon.song('three');
    expect(daemon.presets).to.have.length(2);
    expect(daemon.presets[0]).to.not.equal('lyrics');
    expect(daemon.presets).to.not.include('screensaver');
    randomizer.end();
    expect([...daemon.users]).to.deep.equal([]);
    await daemon.song('four');
    expect(daemon.presets).to.have.length(2);
  });

  it('picks every few minutes, the time following the setting, and waits for presets in the screensaver', async () => {
    const clock = sinon.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const daemon = fakeDaemon();
    const randomizer = build(daemon);
    randomizer.begin();
    await randomizer.set('presets', '5');
    clock.tick(5 * 60_000);
    await daemon.last;
    expect(daemon.presets).to.have.length(1);
    await randomizer.set('presets', '10');
    clock.tick(9 * 60_000);
    await daemon.last;
    expect(daemon.presets).to.have.length(1);
    daemon.screensaver.active = { trigger: 'manual' };
    clock.tick(60_000);
    await daemon.last;
    expect(daemon.presets).to.have.length(1);
    await randomizer.set('presets', 'off');
    daemon.screensaver.active = null;
    clock.tick(60 * 60_000);
    await daemon.last;
    expect(daemon.presets).to.have.length(1);
    expect(randomizer.summary()).to.deep.equal({ presets: 'off', glava: 'off', styles: 'off', backgrounds: 'off', monitors: {} });
  });

  it('changes one monitor\'s own preset with each song or every few minutes, leaving the others and the automatic preset', async () => {
    const clock = sinon.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const daemon = fakeDaemon();
    daemon.autoPreset.enabled = true;
    const randomizer = build(daemon);
    randomizer.begin();
    await randomizer.set('presets', 'song', 'DP-1');
    await randomizer.set('presets', '5', 'DP-2');
    await randomizer.set('presets', 'song', 'HDMI-9');
    expect(randomizer.summary()).to.include({ presets: 'off' });
    expect(randomizer.summary().monitors).to.deep.equal({ 'DP-1': 'song', 'DP-2': 5, 'HDMI-9': 'song' });
    await daemon.song('one');
    await daemon.song('two');
    await daemon.song('three');
    // Never the one it has, and none for a monitor that is not connected
    expect(daemon.own.map(([monitor]) => monitor)).to.deep.equal(['DP-1', 'DP-1']);
    expect(daemon.own[0][1]).to.not.equal(daemon.own[1][1]);
    clock.tick(5 * 60_000);
    await daemon.last;
    expect(daemon.own.at(-1)[0]).to.equal('DP-2');
    await randomizer.set('presets', 'off', 'DP-2');
    clock.tick(60 * 60_000);
    await daemon.last;
    expect(daemon.own).to.have.length(3);
    await randomizer.set('presets', 'now', 'DP-2');
    expect(daemon.own).to.have.length(4);
    expect(daemon.presets).to.deep.equal([]);
    expect(daemon.autoPreset.setEnabled.called).to.equal(false);
    expect(await randomizer.set('styles', 'song', 'DP-1').catch(error => error.message)).to.equal('only random presets are for one monitor');
  });

  it('never picks a preset rated 0, and says what changes on a monitor and how long until then', async () => {
    const clock = sinon.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const daemon = fakeDaemon({ section: { preset: 'ring', presets: { mine: { opacity: 0.5 } } } });
    const names = Object.keys(presetsOf({ presets: { mine: {} } }));
    daemon.database.setSetting(PRESET_RATINGS, Object.fromEntries(names.filter(name => name !== 'mine').map(name => [name, 0])));
    let now = 0;
    const randomizer = build(daemon, { now: () => now });
    randomizer.begin();
    await randomizer.set('presets', 'now');
    expect(daemon.presets).to.deep.equal(['mine']);
    await randomizer.set('presets', '5');
    now = 60_000;
    expect(randomizer.on('DP-1')).to.deep.equal([{ what: 'presets', mode: 5, left: 240_000 }]);
    // Its own preset takes no part, unless it has random ones of its own
    daemon.visualizers.assignedPresets = { 'DP-1': 'ring' };
    expect(randomizer.on('DP-1')).to.deep.equal([]);
    await randomizer.set('presets', 'song', 'DP-1');
    expect(randomizer.on('DP-1')[0]).to.deep.equal({ what: 'presets', mode: 'song', left: null });
    expect(randomizer.on('DP-2')[0]).to.include({ what: 'presets', mode: 5 });
    daemon.screensaver.active = { trigger: 'manual' };
    expect(randomizer.on('DP-2')).to.deep.equal([]);
    clock.restore();
  });

  it('picks from the arrangements and the config\'s own, with lyrics or without', async () => {
    const daemon = fakeDaemon({ section: { preset: 'lyrics-neon', presets: { mine: { engine: 'sleeve' } } } });
    let at = 0;
    const randomizer = build(daemon, { random: () => (at++ % 37) / 37 });
    for (let count = 0; count < 60; count++) await randomizer.set('presets', 'now');
    const picked = new Set(daemon.presets);
    expect([...picked].filter(name => name !== 'mine' && !LISTED_PRESETS.includes(name))).to.deep.equal([]);
    expect([...picked]).to.include('mine').and.not.include('screensaver');
    expect(new Set([...picked].filter(name => name !== 'mine').map(name => presetKind({}, name)))).to.deep.equal(new Set(['lyrics', 'visualizer']));
    expect(await randomizer.set('from', 'lyrics').catch(error => error.message)).to.match(/^random takes presets, glava, styles/);
  });

  it('picks another background by itself, in place of what else did, but not where no monitor shows a visualizer', async () => {
    const daemon = fakeDaemon({ modes: { presets: 'song' } });
    const randomizer = build(daemon);
    randomizer.begin();
    await randomizer.set('backgrounds', 'song');
    expect(randomizer.modes).to.include({ presets: 'off', backgrounds: 'song' });
    await daemon.song('a');
    await daemon.song('b');
    expect(daemon.backgrounds.pick.args).to.deep.equal([['random']]);
    daemon.visualizers.settings = { preset: 'lyrics', monitorPresets: { 'DP-1': 'still', 'DP-2': 'still' } };
    daemon.config.get().visualizer.presets = { still: { visible: false } };
    expect(await randomizer.pick('backgrounds')).to.equal(null);
    expect(daemon.backgrounds.pick.callCount).to.equal(1);
    randomizer.end();
  });

  it('gives the GLava instances another gallery look and the page the text other styles, the preset staying', async () => {
    const daemon = fakeDaemon();
    const randomizer = build(daemon);
    await randomizer.set('glava', 'now');
    expect(daemon.visualizers.live.bars).to.include({ module: 'bars' });
    expect(daemon.visualizers.live.bars.bars.width).to.equal(10);
    await randomizer.set('glava', 'now');
    expect(daemon.visualizers.live.bars.bars.width).to.equal(11);
    await randomizer.set('styles', 'now');
    expect(daemon.styles.pick.args).to.deep.equal([['random']]);
    daemon.visualizers.settings = { preset: 'ring' };
    await randomizer.set('styles', 'now');
    expect(daemon.styles.pick.callCount, 'no lyrics shown').to.equal(1);
    daemon.visualizers.settings = { preset: 'ring', monitorPresets: { 'DP-2': 'lyrics' } };
    await randomizer.set('styles', 'now');
    expect(daemon.styles.pick.callCount).to.equal(2);
  });

  it('gives each monitor with a preset of its own another GLava look, and leaves the preset no monitor shows', async () => {
    const daemon = fakeDaemon();
    const { visualizers } = daemon;
    visualizers.settings = { preset: 'lyrics', monitorPresets: { 'DP-2': 'bars' } };
    const randomizer = build(daemon);
    await randomizer.set('glava', 'now');
    expect(Object.keys(visualizers.live)).to.have.members(['bars', 'bars@DP-2']);
    expect(visualizers.live['bars@DP-2'].bars.width).to.equal(10);
    await randomizer.set('glava', 'now');
    expect(visualizers.live['bars@DP-2'].bars.width, 'another than the one it shows').to.equal(11);

    visualizers.live = {};
    visualizers.settings = { preset: 'lyrics', monitorPresets: { 'DP-1': 'bars', 'DP-2': 'lyrics-only' } };
    await randomizer.set('glava', 'now');
    expect(Object.keys(visualizers.live)).to.deep.equal(['bars@DP-1']);
  });

  it('changes one thing at a time, the others as they were', async () => {
    const daemon = fakeDaemon();
    const randomizer = build(daemon);
    randomizer.begin();
    const on = () => randomizer.on('DP-1').map(({ what, mode }) => `${what} ${mode}`);
    const chosen = () => daemon.database.getSetting(TARGET_SETTING, null);
    await randomizer.set('styles', 'song');
    expect(on()).to.deep.equal(['styles song']);
    // What J and K chose holds until something else is random
    daemon.database.setSetting(TARGET_SETTING, 'projectm');
    await randomizer.set('styles', 5);
    await randomizer.set('styles', 'off');
    expect(chosen()).to.equal('projectm');
    await randomizer.set('presets', 5, 'DP-1');
    expect(chosen()).to.equal(null);
    expect(on()).to.deep.equal(['presets 5']);
    await randomizer.set('presets', 'song');
    expect(randomizer.summary()).to.deep.include({ presets: 'song', monitors: { 'DP-1': 5 } });
    await randomizer.set('glava', 'song');
    expect(randomizer.summary()).to.deep.equal({ presets: 'off', glava: 'song', styles: 'off', backgrounds: 'off', monitors: {} });
    // Off is for that one alone, and one pick changes nothing that is set
    await randomizer.set('styles', 'off');
    await randomizer.set('presets', 'now');
    expect(on()).to.deep.equal(['glava song']);
    expect(daemon.presets).to.have.length(1);
    expect(daemon.styles.pick.called).to.equal(false);
    randomizer.end();
  });

  it('leaves presets for every monitor where each monitor has its own', async () => {
    const daemon = fakeDaemon();
    const randomizer = build(daemon);
    randomizer.begin();
    await randomizer.set('presets', 'song');
    daemon.visualizers.assignedPresets = { 'DP-1': 'lyrics' };
    await daemon.song('a');
    await daemon.song('b');
    expect(daemon.presets).to.have.length(1);
    daemon.visualizers.assignedPresets = { 'DP-1': 'lyrics', 'DP-2': 'ring' };
    await daemon.song('c');
    expect(daemon.presets).to.have.length(1);
    expect(randomizer.on('DP-1')).to.deep.equal([]);
    // Asked for, it comes
    await randomizer.set('presets', 'now');
    expect(daemon.presets).to.have.length(2);
    await randomizer.set('presets', 'song', 'DP-2');
    expect(randomizer.on('DP-1')).to.deep.equal([]);
    expect(randomizer.on('DP-2').map(item => item.what)).to.deep.equal(['presets']);
    await daemon.song('d');
    expect(daemon.own.map(([monitor]) => monitor)).to.deep.equal(['DP-2']);
    randomizer.end();
  });

  it('turns the automatic preset off with random presets, and does nothing with the visualizer off', async () => {
    const daemon = fakeDaemon();
    daemon.autoPreset.enabled = true;
    const randomizer = build(daemon);
    await randomizer.set('styles', 'song');
    expect(daemon.autoPreset.setEnabled.called).to.equal(false);
    await randomizer.set('presets', 'song');
    expect(daemon.autoPreset.setEnabled.args).to.deep.equal([[false]]);
    daemon.visualizers.active = false;
    expect(await randomizer.set('presets', 'now')).to.equal(null);
    expect(daemon.presets).to.deep.equal([]);
    for (const [what, value] of [['colors', 'song'], ['presets', 'often']]) {
      expect(await randomizer.set(what, value).catch(error => error.message)).to.match(/^random takes/);
    }
  });
});
