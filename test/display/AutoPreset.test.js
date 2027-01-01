import { expect } from 'chai';
import sinon from 'sinon';
import { AutoPreset, AUTO_SETTING, PREFER_SETTING, serverArtUrl } from '../../src/display/daemon/AutoPreset.js';
import { silentLogger } from '../helpers/fakes.js';

const pixels = (rgb, count = 16) => Buffer.from(Array.from({ length: count }, () => rgb).flat());
const GREY = pixels([120, 120, 120]);
const RED = pixels([200, 30, 30]);

// A daemon as AutoPreset sees it: settings in memory, one monitor, a visualizer that records the presets it is given
function fakeDaemon({ settings = {}, rules = [], songGrace } = {}) {
  const stored = new Map(Object.entries(settings));
  const daemon = {
    stopping: false, logger: silentLogger, spawn: () => null, exec: async () => '',
    database: { getSetting: (key, fallback) => (stored.has(key) ? stored.get(key) : fallback), setSetting: (key, value) => stored.set(key, value) },
    config: { get: () => ({ visualizer: { auto: { rules, ...(songGrace === undefined ? {} : { song_grace: songGrace }) } } }) },
    monitors: new Map([['DP-1', { name: 'DP-1' }]]),
    samples: new Map(),
    screensaver: { active: null },
    presets: [],
    visualizers: { active: true, presetOverride: null, async setPreset(name) { this.presetOverride = name; daemon.presets.push(name); } },
    enqueue: fn => fn(),
    writeState: async () => {},
    sampleScreen: async () => {}
  };
  return { daemon, stored };
}

// AutoPreset with stand-in watchers whose callbacks the test calls, and a cover the test sets
function auto(daemon, { cover = GREY } = {}) {
  const hooks = {};
  const preset = new AutoPreset(daemon, {
    followLyrics: ({ onMessage, onClose }) => { Object.assign(hooks, { lyrics: onMessage, close: onClose }); return { start() {}, stop() {} }; },
    coverUrl: async () => 'https://example.invalid/cover.jpg',
    sampleArt: async () => hooks.cover ?? cover
  });
  // The screensaver coming on (the view becomes screensaver) or going off (desktop)
  hooks.screensaver = async on => {
    daemon.screensaver.active = on ? { trigger: 'manual' } : null;
    await preset.screensaverChanged();
  };
  return { preset, hooks };
}
const song = (key, lines) => ({ type: 'lyrics', key, result: lines === null ? null : { best: { lyrics: { lines } } }, loading: false });

describe('AutoPreset', () => {
  it('picks for events from outside the daemon queue in it, one pick for the events that come while one waits', async () => {
    const { daemon } = fakeDaemon();
    const tasks = [];
    daemon.enqueue = fn => new Promise(resolve => tasks.push(() => resolve(fn())));
    const { preset } = auto(daemon);
    const decide = sinon.stub(preset, 'decide').resolves();
    const first = preset.queueDecide();
    const second = preset.queueDecide();
    expect(second).to.equal(first);
    expect(decide.called).to.equal(false);
    expect(tasks).to.have.length(1);
    await tasks.shift()();
    await first;
    expect(decide.callCount).to.equal(1);
    // Once the queued pick has started, a new event queues another
    preset.queueDecide();
    expect(tasks).to.have.length(1);
  });

  it('does not wait in the daemon queue for its own pick, queued behind the song message that asked for it', async () => {
    const { daemon } = fakeDaemon();
    // A serial queue, as the daemon's
    let queue = Promise.resolve();
    daemon.enqueue = fn => (queue = queue.then(fn));
    let listener;
    const nowPlaying = { subscribe: fn => { listener = fn; }, use() {}, release() {} };
    const preset = new AutoPreset(daemon, { nowPlaying });
    const decide = sinon.stub(preset, 'decide').resolves();
    // NowPlaying tells its listeners from a queued task, awaiting each
    const told = daemon.enqueue(async () => { await listener('music'); return 'told'; });
    const settled = await Promise.race([told, new Promise(resolve => setTimeout(() => resolve('held'), 200))]);
    expect(settled).to.equal('told');
    await queue;
    expect(decide.callCount).to.equal(1);
  });

  it('learns about lyrics from the server\'s sleeved while the audio relay follows it', async () => {
    const { daemon } = fakeDaemon();
    const watchers = [];
    const route = { url: 'http://127.0.0.1:41234/', socket: '/run/peer-sleeved.sock', page: 'minerva' };
    const preset = new AutoPreset(daemon, {
      watchWorkspaces: () => ({ start() {}, stop() {} }),
      followLyrics: options => {
        const watcher = { socket: options.socket, start() { watcher.started = true; }, stop() { watcher.stopped = true; } };
        watchers.push(watcher);
        return watcher;
      }
    });
    // Before it runs, only noted
    preset.setSleevedRoute(route);
    expect(watchers).to.be.empty;
    await preset.setEnabled('on');
    expect(watchers.map(watcher => watcher.socket)).to.deep.equal(['/run/peer-sleeved.sock']);
    preset.setSleevedRoute({ ...route });
    expect(watchers).to.have.length(1);
    preset.setSleevedRoute(null);
    expect(watchers[0].stopped).to.equal(true);
    expect(watchers[1]).to.include({ socket: undefined, started: true });
  });

  it('samples the server\'s cover through the relay\'s tunnel, and the player\'s here again once it ends', async () => {
    const { daemon } = fakeDaemon();
    const execs = [];
    daemon.exec = async (file, args) => { execs.push([file, ...args]); return 'file:///music/cover.jpg\n'; };
    const sampled = [];
    let onMessage;
    const preset = new AutoPreset(daemon, {
      watchWorkspaces: () => ({ start() {}, stop() {} }),
      followLyrics: options => { onMessage = options.onMessage; return { start() {}, stop() {} }; },
      sampleArt: async url => { sampled.push(url); return GREY; }
    });
    preset.setSleevedRoute({ url: 'http://127.0.0.1:41234/', socket: '/run/peer-sleeved.sock' });
    await preset.setEnabled('on');
    await onMessage(song('spotify:/com/spotify/track/abc', null));
    expect(sampled).to.deep.equal(['http://127.0.0.1:41234/art/current?key=%2Fcom%2Fspotify%2Ftrack%2Fabc']);
    expect(execs).to.be.empty;
    expect(preset.cover).to.not.equal(null);

    // Back here: the same song's next message is still a new song, its cover asked of sleeved here, not a player
    preset.setSleevedRoute(null);
    await onMessage(song('spotify:/com/spotify/track/abc', null));
    expect(sampled.at(-1)).to.equal('http://127.0.0.1:6620/art/current?key=%2Fcom%2Fspotify%2Ftrack%2Fabc');
    expect(execs).to.be.empty;
  });

  it('builds the server\'s cover URL from the track key alone, and none from a key with no player', () => {
    expect(serverArtUrl('http://127.0.0.1:41234/', 'mpd:Rock/a b.flac')).to.equal('http://127.0.0.1:41234/art/current?key=Rock%2Fa%20b.flac');
    expect(serverArtUrl('http://127.0.0.1:41234/', 'spotify:x:y')).to.equal('http://127.0.0.1:41234/art/current?key=x%3Ay');
    for (const key of [null, '', 'nocolon', ':x', 'spotify:']) expect(serverArtUrl('http://127.0.0.1:41234/', key)).to.equal(null);
    expect(serverArtUrl(null, 'spotify:x')).to.equal(null);
  });

  it('picks a rule\'s preset for lyrics with the source\'s word times only', async () => {
    const { daemon } = fakeDaemon({ rules: [{ when: { view: 'screensaver', lyrics: true, words: true }, preset: 'lyrics-stage' }] });
    const { preset, hooks } = auto(daemon);
    await preset.setEnabled('on');
    await hooks.screensaver(true);
    await hooks.lyrics(song('a', [{ time: 0, text: 'la la' }]));
    expect(daemon.presets.at(-1)).to.not.equal('lyrics-stage');
    expect(preset.summary().moment).to.include({ lyrics: true, words: false });
    await hooks.lyrics(song('b', [{ time: 0, text: 'la la', words: [{ time: 0, text: 'la' }, { time: 400, text: 'la' }] }]));
    expect(daemon.presets.at(-1)).to.equal('lyrics-stage');
    expect(preset.summary().moment).to.include({ lyrics: true, words: true });
  });

  it('is off by default, and picks nothing until turned on', async () => {
    const { daemon } = fakeDaemon();
    const { preset } = auto(daemon);
    preset.begin();
    await preset.decide();
    expect(preset.running).to.equal(false);
    expect(daemon.presets).to.deep.equal([]);
    expect(preset.summary()).to.include({ enabled: false, prefer: 'wallpaper' });
  });

  it('shows bars on the desktop, and a black and white cover\'s duotone in the screensaver', async () => {
    const { daemon, stored } = fakeDaemon({ settings: { [PREFER_SETTING]: 'cover' } });
    const { preset, hooks } = auto(daemon);
    await preset.setEnabled('on');
    expect(stored.get(AUTO_SETTING)).to.equal(true);
    // On the desktop: bars
    expect(daemon.presets).to.deep.equal(['bars']);
    await hooks.lyrics(song('a', [{ text: 'la' }]));
    await hooks.screensaver(false);
    expect(daemon.presets).to.deep.equal(['bars']);
    await hooks.screensaver(true);
    expect(daemon.presets).to.deep.equal(['bars', 'lyrics-sharp-duotone']);
    expect(preset.summary()).to.include({ preset: 'lyrics-sharp-duotone', reason: 'a black and white cover' });
    // A colored cover with lyrics
    hooks.cover = RED;
    await hooks.lyrics(song('b', [{ text: 'la' }]));
    expect(daemon.presets.at(-1)).to.equal('lyrics-blurred-soft-tinted');
    // Without lyrics, a look made for none
    await hooks.lyrics(song('c', null));
    expect(daemon.presets.at(-1)).to.equal('cover-radials');
  });

  it('takes the next of a rule\'s presets with each new song, keeping one through the song', async () => {
    const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true, [PREFER_SETTING]: 'cover' } });
    const { preset, hooks } = auto(daemon, { cover: RED });
    preset.begin();
    await hooks.screensaver(true);
    const picks = [];
    for (const key of ['a', 'a', 'b', 'b', 'c', 'd']) {
      await hooks.lyrics(song(key, [{ text: 'la' }]));
      picks.push(daemon.visualizers.presetOverride);
    }
    expect(picks).to.deep.equal(['lyrics-blurred-soft-tinted', 'lyrics-blurred-soft-tinted', 'lyrics-frosted', 'lyrics-frosted', 'lyrics-record', 'lyrics-blurred-soft-tinted']);
    // A song without lyrics takes another rule; the list goes on from where it was
    await hooks.lyrics(song('e', null));
    expect(daemon.visualizers.presetOverride).to.equal('cover-radials');
    await hooks.lyrics(song('f', [{ text: 'la' }]));
    expect(daemon.visualizers.presetOverride).to.equal('lyrics-frosted');
  });

  it('keeps bars on the desktop whatever plays, and lets the rest decide only in the screensaver', async () => {
    // A config rule naming no view, and one with the old name for the screensaver
    const rules = [{ when: { lyrics: true }, preset: 'party' }, { when: { view: 'fullscreen', music: true }, preset: 'wave' }];
    const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true }, rules });
    const { preset, hooks } = auto(daemon);
    preset.begin();
    await hooks.lyrics(song('a', [{ text: 'la' }]));
    await preset.decide();
    expect(daemon.presets.at(-1)).to.equal('bars');
    expect(preset.summary().moment.view).to.equal('desktop');
    await hooks.screensaver(true);
    expect(daemon.presets.at(-1)).to.equal('party');
    expect(preset.summary().moment.view).to.equal('screensaver');
    await hooks.lyrics(song('b', null));
    await hooks.screensaver(false);
    expect(daemon.presets.at(-1)).to.equal('bars');
  });

  it('leaves a preset picked by hand until the next song or a change of view', async () => {
    const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true } });
    const { preset, hooks } = auto(daemon);
    preset.begin();
    await hooks.screensaver(true);
    await hooks.lyrics(song('a', [{ text: 'la' }]));
    expect(daemon.presets.at(-1)).to.equal('lyrics-veil');
    daemon.visualizers.presetOverride = 'ring';
    preset.pickedByHand('ring');
    await preset.decide();
    expect(preset.summary().held).to.equal('ring');
    expect(daemon.visualizers.presetOverride).to.equal('ring');
    // The same song's lyrics arriving again change nothing; the next song does
    await hooks.lyrics(song('a', [{ text: 'la' }]));
    expect(daemon.visualizers.presetOverride).to.equal('ring');
    await hooks.lyrics(song('b', [{ text: 'la' }]));
    expect(daemon.visualizers.presetOverride).to.equal('lyrics-veil');
    // And a change of view
    preset.pickedByHand('wave');
    daemon.visualizers.presetOverride = 'wave';
    await hooks.screensaver(false);
    expect(daemon.visualizers.presetOverride).to.equal('bars');
  });

  it('tries the config\'s rules first, and follows the wallpaper or the cover as asked', async () => {
    const rules = [{ when: { view: 'fullscreen', prefer: 'wallpaper' }, preset: 'party', reason: 'mine' }];
    const { daemon, stored } = fakeDaemon({ settings: { [AUTO_SETTING]: true }, rules });
    daemon.samples.set('DP-1', { mediaId: 1, sample: { pixels: RED } });
    const { preset, hooks } = auto(daemon);
    preset.begin();
    await hooks.screensaver(true);
    await hooks.lyrics(song('a', [{ text: 'la' }]));
    expect(preset.summary()).to.include({ preset: 'party', reason: 'mine' });
    expect(preset.summary().moment.image).to.deep.equal(['colorful', 'mid']);
    await preset.setPrefer('toggle');
    expect(stored.get(PREFER_SETTING)).to.equal('cover');
    expect(daemon.presets.at(-1)).to.equal('lyrics-sharp-duotone');
    let failure;
    await preset.setPrefer('both').catch(error => { failure = error; });
    expect(failure.message).to.equal('prefer must be cover, wallpaper or toggle, not both');
  });

  it('picks by the time of day, and picks again at the boundary of a rule\'s hours', async () => {
    const clock = sinon.useFakeTimers({ now: new Date(2026, 11, 5, 21, 59, 0).getTime(), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const rules = [{ when: { view: 'fullscreen', time: '22:00-06:00' }, preset: 'subtle', reason: 'night' }];
      const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true }, rules });
      const { preset, hooks } = auto(daemon);
      preset.begin();
      await hooks.screensaver(true);
      await hooks.lyrics(song('a', null));
      expect(daemon.presets.at(-1)).to.not.equal('subtle');
      expect(preset.summary().reason).to.not.equal('night');
      // At 22:00 (and a second) the night rule fits, with nothing else changing
      await clock.tickAsync(61 * 1000);
      expect(daemon.presets.at(-1)).to.equal('subtle');
      expect(preset.summary().reason).to.equal('night');
      // Off again at 06:00
      await clock.tickAsync(8 * 3600 * 1000);
      expect(daemon.presets.at(-1)).to.not.equal('subtle');
      preset.end();
      expect(clock.countTimers()).to.equal(0);
    } finally {
      clock.restore();
    }
  });

  it('follows whether sleeved says a song plays, and picks again when that changes', async () => {
    const rules = [
      { when: { view: 'fullscreen', music: true }, preset: 'party', reason: 'playing' },
      { when: { view: 'fullscreen', music: false }, preset: 'subtle', reason: 'silent' }
    ];
    // No grace: a pause picks again at once (the grace has its own test)
    const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true }, rules, songGrace: 0 });
    const { preset, hooks } = auto(daemon);
    preset.begin();
    await hooks.screensaver(true);
    await hooks.lyrics(song('a', [{ text: 'la' }]));
    // Not said yet: silent
    expect(daemon.presets.at(-1)).to.equal('subtle');
    await hooks.lyrics({ type: 'playback', playback: { state: 'playing' } });
    expect(daemon.presets.at(-1)).to.equal('party');
    expect(preset.summary().moment).to.include({ music: true });
    await hooks.lyrics({ type: 'playback', playback: { state: 'paused' } });
    expect(daemon.presets.at(-1)).to.equal('subtle');
    // Nothing playing at all
    await hooks.lyrics({ type: 'playback', playback: null });
    expect(preset.music).to.equal(false);
  });

  it('samples the wallpaper when it follows one and none is sampled yet', async () => {
    const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true } });
    const sampled = [];
    daemon.sampleScreen = async name => { sampled.push(name); daemon.samples.set(name, { mediaId: 1, sample: { pixels: GREY } }); };
    const { preset } = auto(daemon);
    preset.begin();
    await preset.decide();
    await preset.decide();
    expect(sampled).to.deep.equal(['DP-1']);
    expect(preset.summary().moment.image).to.deep.equal(['grayscale', 'mid']);
  });

  it('stops following when turned off, keeping the preset showing', async () => {
    const { daemon, stored } = fakeDaemon({ settings: { [AUTO_SETTING]: true } });
    const { preset } = auto(daemon);
    preset.begin();
    await preset.decide();
    await preset.setEnabled('toggle');
    expect(stored.get(AUTO_SETTING)).to.equal(false);
    expect(preset.running).to.equal(false);
    expect(daemon.visualizers.presetOverride).to.equal('bars');
  });

  describe('between songs', () => {
    let clock;
    beforeEach(() => { clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); });
    afterEach(() => clock.restore());
    const looking = key => ({ type: 'lyrics', key, result: null, loading: true });
    const playback = state => ({ type: 'playback', playback: { state } });

    it('keeps the preset while the next song loads, and picks as soon as its lyrics are known', async () => {
      const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true }, songGrace: 8 });
      const { preset, hooks } = auto(daemon);
      preset.begin();
      await hooks.screensaver(true);
      await hooks.lyrics(playback('playing'));
      await hooks.lyrics(song('a', [{ text: 'la' }]));
      // The picks before it (radials, with the song not known yet) are not this test's
      daemon.presets.splice(0, daemon.presets.length - 1);
      expect(daemon.presets).to.deep.equal(['lyrics-veil']);
      // The song ends, the next one starts and sleeve looks for its lyrics: no switch to the look without lyrics
      await hooks.lyrics(playback('stopped'));
      await hooks.lyrics(looking('b'));
      await hooks.lyrics(playback('playing'));
      expect(preset.lyrics).to.equal(null);
      expect(daemon.presets).to.deep.equal(['lyrics-veil']);
      expect(preset.summary()).to.include({ preset: 'lyrics-veil', waiting: true });
      await clock.tickAsync(3000);
      // Found: the same look, so nothing changed at all
      await hooks.lyrics(song('b', [{ text: 'la' }]));
      expect(daemon.presets).to.deep.equal(['lyrics-veil']);
      expect(preset.summary().waiting).to.equal(false);
      // The next one has none: known at once, so it switches at once
      await hooks.lyrics(looking('c'));
      await hooks.lyrics(song('c', null));
      expect(daemon.presets).to.deep.equal(['lyrics-veil', 'radials']);
      await clock.tickAsync(20000);
      expect(daemon.presets).to.deep.equal(['lyrics-veil', 'radials']);
    });

    it('keeps the preset while sleeved restarts in the middle of a song', async () => {
      const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true }, songGrace: 8 });
      const { preset, hooks } = auto(daemon);
      preset.begin();
      await hooks.screensaver(true);
      await hooks.lyrics(playback('playing'));
      await hooks.lyrics(song('a', [{ text: 'la' }]));
      daemon.presets.length = 0;
      await hooks.close();
      expect(preset.lyrics).to.equal(null);
      await hooks.lyrics(playback('playing'));
      await hooks.lyrics({ type: 'lyrics', key: 'a', result: null, loading: true });
      await hooks.lyrics(song('a', [{ text: 'la' }]));
      expect(daemon.presets).to.deep.equal([]);
      expect(preset.lyrics).to.equal(true);
      preset.stop?.();
    });

    it('picks with what is known once the grace is over, counted from when the song stopped', async () => {
      const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true }, songGrace: 8 });
      const { preset, hooks } = auto(daemon);
      preset.begin();
      await hooks.screensaver(true);
      await hooks.lyrics(song('a', [{ text: 'la' }]));
      // The picks before it (radials, with the song not known yet) are not this test's
      daemon.presets.splice(0, daemon.presets.length - 1);
      await hooks.lyrics(playback('stopped'));
      await clock.tickAsync(5000);
      await hooks.lyrics(looking('b'));
      await clock.tickAsync(2900);
      expect(daemon.presets).to.deep.equal(['lyrics-veil']);
      await clock.tickAsync(200);
      // Lyrics still not found: none, as the rules count it
      expect(daemon.presets).to.deep.equal(['lyrics-veil', 'radials']);
      expect(preset.summary()).to.include({ preset: 'radials', waiting: false });
    });

    it('gives a song skipped to after a pause longer than the grace the whole grace again', async () => {
      const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true }, songGrace: 8 });
      const { preset, hooks } = auto(daemon);
      preset.begin();
      await hooks.screensaver(true);
      await hooks.lyrics(playback('playing'));
      await hooks.lyrics(song('a', [{ text: 'la' }]));
      daemon.presets.splice(0, daemon.presets.length - 1);
      await hooks.lyrics(playback('paused'));
      await clock.tickAsync(30000);
      // Paused past the grace, the look stays (it is the same pick); then skipped to b, whose lyrics load
      await hooks.lyrics(looking('b'));
      expect(daemon.presets).to.deep.equal(['lyrics-veil']);
      await clock.tickAsync(7000);
      expect(daemon.presets).to.deep.equal(['lyrics-veil']);
      await hooks.lyrics(song('b', [{ text: 'la' }]));
      expect(daemon.presets).to.deep.equal(['lyrics-veil']);
    });

    it('never waits on a change of view, or for the first pick', async () => {
      const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true }, songGrace: 8 });
      const { preset, hooks } = auto(daemon);
      preset.begin();
      // The first pick, with the song not settled yet
      await hooks.lyrics(looking('a'));
      expect(daemon.presets).to.deep.equal(['bars']);
      await hooks.screensaver(true);
      expect(daemon.presets).to.deep.equal(['bars', 'radials']);
      // Unsettled again, then the screensaver ends: bars at once, and the grace's timer is gone
      await hooks.lyrics(song('a', [{ text: 'la' }]));
      await hooks.lyrics(looking('b'));
      await hooks.screensaver(false);
      expect(daemon.presets.at(-1)).to.equal('bars');
      await clock.tickAsync(20000);
      expect(daemon.presets.at(-1)).to.equal('bars');
    });

    it('drops a waiting pick when turned off', async () => {
      const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true }, songGrace: 8 });
      const { preset, hooks } = auto(daemon);
      preset.begin();
      await hooks.screensaver(true);
      await hooks.lyrics(song('a', [{ text: 'la' }]));
      // The picks before it (radials, with the song not known yet) are not this test's
      daemon.presets.splice(0, daemon.presets.length - 1);
      await hooks.lyrics(looking('b'));
      expect(preset.summary().waiting).to.equal(true);
      await preset.setEnabled('off');
      await clock.tickAsync(20000);
      expect(daemon.presets).to.deep.equal(['lyrics-veil']);
    });
  });

  describe('a pick per monitor', () => {
    // Two monitors, DP-1 the primary, and a visualizer taking the pick for every monitor and the monitors' own
    function twoMonitors(rules) {
      const { daemon } = fakeDaemon({ settings: { [AUTO_SETTING]: true }, rules });
      daemon.monitors = new Map([['HDMI-0', { name: 'HDMI-0' }], ['DP-1', { name: 'DP-1', primary: true }]]);
      daemon.visualizers.autoMonitorPresets = {};
      daemon.visualizers.setAutoPresets = async function (name, monitors) {
        this.presetOverride = name;
        this.autoMonitorPresets = monitors;
        daemon.presets.push([name, monitors]);
      };
      daemon.visualizers.setAutoMonitorPresets = async function (monitors) { this.autoMonitorPresets = monitors; };
      return daemon;
    }

    it('gives a secondary monitor its own pick where a rule for it differs from the primary\'s', async () => {
      const daemon = twoMonitors([{ when: { view: 'desktop', monitor: 'secondary' }, preset: 'ring' }]);
      const { preset } = auto(daemon);
      await preset.setEnabled('on');
      expect(daemon.presets.at(-1)).to.deep.equal(['bars', { 'HDMI-0': 'ring' }]);
      expect(preset.summary()).to.include({ preset: 'bars' }).and.deep.include({ monitors: { 'HDMI-0': 'ring' } });

      // Off: the monitors' own picks go with it
      await preset.setEnabled('off');
      expect(daemon.visualizers.autoMonitorPresets).to.deep.equal({});
    });

    it('takes the primary\'s pick on every monitor when no rule tells them apart', async () => {
      const daemon = twoMonitors([{ when: { view: 'desktop', monitor: 'any' }, preset: 'wave' }]);
      const { preset } = auto(daemon);
      await preset.setEnabled('on');
      expect(daemon.presets).to.deep.equal([['wave', {}]]);
    });

    it('follows i3 for an empty workspace only while a rule names one, and picks for that monitor', async () => {
      const daemon = twoMonitors([{ when: { view: 'empty', monitor: 'primary' }, preset: 'lyrics-veil' }]);
      const watchers = [];
      const preset = new AutoPreset(daemon, {
        followLyrics: () => ({ start() {}, stop() {} }),
        workspaceWatcher: options => {
          const watcher = { options, async start() { watcher.started = true; }, stop() { watcher.stopped = true; } };
          watchers.push(watcher);
          return watcher;
        }
      });
      await preset.setEnabled('on');
      expect(watchers).to.have.length(1);
      expect(watchers[0].started).to.equal(true);
      expect(daemon.presets.at(-1)).to.deep.equal(['bars', {}]);
      // The primary's workspace emptied: its rule fits there; the other monitor keeps the desktop's bars
      watchers[0].options.onChange(new Set(['DP-1']));
      await new Promise(resolve => setImmediate(resolve));
      expect(daemon.presets.at(-1)).to.deep.equal(['lyrics-veil', { 'HDMI-0': 'bars' }]);
      // The menu's workspace and the screensaver's are backdrop's own
      expect(watchers[0].options.own()).to.deep.equal(['backdrop', 'backdrop']);
      await preset.setEnabled('off');
      expect(watchers[0].stopped).to.equal(true);
    });

    it('starts no i3 watch without a rule naming an empty workspace', async () => {
      const daemon = twoMonitors([]);
      const watchers = [];
      const preset = new AutoPreset(daemon, { followLyrics: () => ({ start() {}, stop() {} }), workspaceWatcher: () => watchers.push(1) });
      await preset.setEnabled('on');
      expect(watchers).to.be.empty;
    });
  });
});
