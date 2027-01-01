import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { Screensaver, restoreDesktop, I3_MODE, HINT, HINT_GAP_MS, HOOK_TIMEOUT_MS } from '../../src/display/daemon/Screensaver.js';
import { screensaverPath } from '../../src/display/runtimeFiles.js';
import { notifications, pointer } from '../helpers/setup.js';

describe('Screensaver', () => {
  let runtimeDir, calls, daemon, saver, settings, idleMs, loadValue, failing;

  const workspaces = [{ name: '3', focused: true, visible: true, output: 'DP-3' }, { name: '7', focused: false, visible: true, output: 'HDMI-1' }];
  const outputs = [{ name: 'DP-3', active: true }, { name: 'HDMI-1', active: true }, { name: 'xroot-0', active: false }];
  const exec = async (file, args) => {
    calls.push([file, ...args]);
    if (failing?.(file, args)) throw new Error('failed');
    if (args[1] === 'get_workspaces') return JSON.stringify(workspaces);
    if (args[1] === 'get_outputs') return JSON.stringify(outputs);
    if (file === 'xprintidle') return String(idleMs);
    return '';
  };
  const visualizers = () => {
    const made = {
      presetOverride: undefined, active: true, changes: [],
      setPreset: async name => { made.changes.push(['preset', name]); made.presetOverride = name; },
      setEnabled: async on => { made.changes.push(['enabled', on]); made.active = on; }
    };
    return made;
  };
  // The daemon's NowPlaying as the screensaver sees it: who uses it, and songs said by key to its listeners
  const nowPlaying = () => ({
    track: undefined, users: new Set(), listeners: new Set(),
    use(user) { this.users.add(user); },
    release(user) { this.users.delete(user); },
    subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); },
    async say(key) {
      this.track = key;
      for (const listener of [...this.listeners]) await listener('lyrics');
    }
  });
  const i3 = () => calls.filter(([file]) => file === 'i3-msg').map(([, ...args]) => args.join(' '));
  const hooks = () => calls.filter(([file]) => file === 'sh').map(call => call[2]);

  beforeEach(async () => {
    runtimeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-saver-'));
    calls = [];
    failing = null;
    idleMs = 0;
    loadValue = 0;
    settings = { idle: false, idle_minutes: 10, max_load: null, preset: 'screensaver', workspace: 'backdrop', on_enter: ['hide'], on_leave: ['show'] };
    daemon = {
      runtimeDir, exec, stopping: false, now: () => 1000, visualizers: visualizers(),
      config: { get: () => ({ screensaver: settings }) },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      load: { off: false, governor: { read: () => loadValue } },
      enqueue: task => task(), screens: new Map(), nowPlaying: nowPlaying()
    };
    saver = new Screensaver(daemon);
  });

  afterEach(() => fs.remove(runtimeDir));

  it('shows an empty workspace per output, the focused one last, then the mode, the hook and the preset', async () => {
    await saver.apply('toggle');
    expect(i3()[2]).to.equal('focus output "HDMI-1"; workspace --no-auto-back-and-forth "backdrop-HDMI-1"; focus output "DP-3"; workspace --no-auto-back-and-forth "backdrop"');
    expect(i3()).to.include(`mode ${I3_MODE}`);
    expect(hooks()).to.deep.equal(['hide']);
    expect(daemon.visualizers.changes).to.deep.equal([['preset', 'screensaver']]);
    expect(saver.summary()).to.deep.equal({ active: true, trigger: 'key', since: 1000, preset_before: null, visualizer_before: true });
  });

  it('runs on_enter in the background with a time limit, so entering is answered while a hook still runs', async () => {
    let release;
    const options = [];
    daemon.exec = async (file, args, opts) => {
      if (file === 'sh') {
        options.push(opts);
        if (args[1] === 'hide') await new Promise(resolve => { release = resolve; });
      }
      return exec(file, args);
    };
    const entering = saver.apply('toggle');
    const answered = await Promise.race([entering.then(() => true), new Promise(resolve => setTimeout(resolve, 200, false))]);
    expect(answered).to.equal(true);
    expect(options[0]).to.deep.equal({ timeout: HOOK_TIMEOUT_MS });
    // on_leave waits its turn after on_enter
    await saver.apply('toggle');
    expect(options).to.have.length(1);
    release();
    await saver.hooks;
    expect(options).to.have.length(2);
  });

  it('puts back what entering did when the daemon stops during it', async () => {
    const enterExec = daemon.exec;
    daemon.exec = async (file, args) => {
      // The stop arrives while i3 is asked for the workspaces
      if (args[1] === 'get_workspaces') daemon.stopping = true;
      return enterExec(file, args);
    };
    await saver.apply('toggle');
    expect(saver.summary()).to.deep.equal({ active: false });
    expect(i3()).to.not.include(`mode ${I3_MODE}`);
    expect(i3().at(-1)).to.match(/workspace/);
    expect(await fs.pathExists(screensaverPath(runtimeDir))).to.equal(false);
  });

  it('gives back the preset it took even when screensaver.preset was removed meanwhile', async () => {
    daemon.visualizers.presetOverride = 'bars';
    await saver.apply('toggle');
    delete settings.preset;
    await saver.apply('toggle');
    expect(daemon.visualizers.changes.at(-1)).to.deep.equal(['preset', 'bars']);
  });

  it('turns an off visualizer off again without switching it to the preset first', async () => {
    daemon.visualizers.active = false;
    daemon.visualizers.presetOverride = 'bars';
    await saver.apply('toggle');
    daemon.visualizers.changes.length = 0;
    await saver.apply('toggle');
    expect(daemon.visualizers.changes).to.deep.equal([['enabled', false]]);
    expect(daemon.visualizers.presetOverride).to.equal('bars');
  });

  it('puts everything back on leaving, focus on the workspace that had it', async () => {
    daemon.visualizers.presetOverride = 'party';
    await saver.apply('on');
    calls = [];
    await saver.apply('toggle');
    expect(i3()).to.deep.equal(['mode default', 'workspace --no-auto-back-and-forth "7"; workspace --no-auto-back-and-forth "3"']);
    expect(hooks()).to.deep.equal(['show']);
    expect(daemon.visualizers.changes.at(-1)).to.deep.equal(['preset', 'party']);
    expect(saver.summary()).to.deep.equal({ active: false });
    expect(await fs.pathExists(screensaverPath(runtimeDir))).to.equal(false);
  });

  it('says on screen that it turned off, once, and not with display.notify: off', async () => {
    notifications.length = 0;
    await saver.apply('on');
    await saver.apply('toggle');
    await saver.apply('off');
    expect(notifications.map(args => args.at(-1))).to.deep.equal([HINT, 'Screensaver off']);

    daemon.config = { get: () => ({ screensaver: settings, display: { notify: 'off' } }) };
    await saver.apply('on');
    await saver.apply('off');
    expect(notifications).to.have.length(2);
  });

  it('hides the pointer while it runs, unless hide_pointer is off', async () => {
    pointer.hidden = 0;
    pointer.released = 0;
    await saver.apply('on');
    expect(pointer).to.deep.equal({ hidden: 1, released: 0 });
    await saver.apply('off');
    expect(pointer).to.deep.equal({ hidden: 1, released: 1 });

    settings.hide_pointer = false;
    await saver.apply('on');
    await saver.apply('off');
    expect(pointer.hidden).to.equal(1);
  });

  it('keeps going when the pointer cannot be hidden', async () => {
    saver = new Screensaver(daemon, { hidePointer: async () => { throw new Error('no XFIXES'); } });
    await saver.apply('on');
    expect(saver.summary().active).to.equal(true);
    await saver.apply('off');
  });

  it('says how to leave on entering, and again on input at most once per gap', async () => {
    notifications.length = 0;
    let now = 1000;
    daemon.now = () => now;
    await saver.apply('on');
    const hints = () => notifications.filter(args => args.at(-1) === HINT).length;
    expect(hints()).to.equal(1);

    idleMs = 5000;
    await saver.checkInput();
    // Input: the idle time fell, but the entering hint was just now
    idleMs = 10;
    await saver.checkInput();
    expect(hints()).to.equal(1);

    now += HINT_GAP_MS;
    idleMs = 20;
    await saver.checkInput();
    // The idle time grew: nobody touched anything
    expect(hints()).to.equal(1);
    idleMs = 5;
    await saver.checkInput();
    expect(hints()).to.equal(2);
    await saver.apply('off');
    expect(saver.inputTimer).to.equal(null);
  });

  it('gives no hints with hint off', async () => {
    notifications.length = 0;
    settings.hint = false;
    await saver.apply('on');
    expect(saver.inputTimer).to.equal(null);
    await saver.apply('off');
    expect(notifications.map(args => args.at(-1))).to.deep.equal(['Screensaver off']);
  });

  it('on twice and off twice change nothing more', async () => {
    await saver.apply('off');
    expect(calls).to.have.length(0);
    await saver.apply('on');
    const entered = calls.length;
    await saver.apply('on');
    expect(calls).to.have.length(entered);
  });

  it('turns a visualizer that was off on for the time, and off again', async () => {
    daemon.visualizers.active = false;
    await saver.enter('key');
    expect(daemon.visualizers.changes[0]).to.deep.equal(['enabled', true]);
    await saver.leave();
    expect(daemon.visualizers.changes.at(-1)).to.deep.equal(['enabled', false]);
  });

  it('has a visualizer turned off again read the desktop\'s settings, not keep the screensaver\'s look', async () => {
    daemon.visualizers.active = false;
    let override;
    daemon.visualizers.configure = async () => { override = daemon.visualizers.presetOverride; daemon.visualizers.changes.push('configure'); };
    daemon.visualizers.presetOverride = 'bars';
    await saver.enter('key');
    await saver.leave();
    expect(daemon.visualizers.changes.at(-1)).to.equal('configure');
    expect(override).to.equal('bars');
  });

  it('keeps the running preset with preset null', async () => {
    settings.preset = null;
    await saver.enter('key');
    await saver.leave();
    expect(daemon.visualizers.changes).to.deep.equal([]);
  });

  it('still works without i3, and a failing hook stops nothing', async () => {
    failing = file => file === 'i3-msg' || file === 'sh';
    await saver.enter('key');
    expect(saver.summary().active).to.equal(true);
    expect(daemon.visualizers.changes).to.deep.equal([['preset', 'screensaver']]);
    await saver.leave();
    expect(saver.summary().active).to.equal(false);
  });

  it('leaves the visualizers alone when the daemon is stopping', async () => {
    await saver.enter('key');
    daemon.visualizers.changes = [];
    daemon.stopping = true;
    await saver.leave();
    expect(daemon.visualizers.changes).to.deep.equal([]);
    expect(i3()).to.include('mode default');
  });

  describe('recovering', () => {
    it('puts the desktop back from the record of a daemon that is gone', async () => {
      await saver.enter('key');
      calls = [];
      expect(await restoreDesktop(runtimeDir, { run: exec })).to.equal(true);
      expect(i3()[0]).to.equal('mode default');
      expect(hooks()).to.deep.equal(['show']);
      expect(await restoreDesktop(runtimeDir, { run: exec })).to.equal(false);
    });

    it('does so when the next daemon starts', async () => {
      await saver.enter('key');
      calls = [];
      await new Screensaver(daemon).begin();
      expect(i3()[0]).to.equal('mode default');
    });
  });

  describe('going idle', () => {
    beforeEach(() => { settings.idle = true; });

    it('starts after idle_minutes, not before', async () => {
      idleMs = 599_000;
      await saver.checkIdle();
      expect(saver.summary().active).to.equal(false);
      idleMs = 600_000;
      await saver.checkIdle();
      expect(saver.summary()).to.include({ active: true, trigger: 'idle' });
    });

    it('is off by default', async () => {
      settings.idle = false;
      idleMs = 10_000_000;
      await saver.checkIdle();
      expect(calls).to.have.length(0);
    });

    it('waits for the load to be under max_load, and never starts with everything off for load', async () => {
      idleMs = 600_000;
      settings.max_load = 4;
      loadValue = 5;
      await saver.checkIdle();
      expect(saver.summary().active).to.equal(false);
      loadValue = 3;
      daemon.load.off = true;
      await saver.checkIdle();
      expect(saver.summary().active).to.equal(false);
      daemon.load.off = false;
      await saver.checkIdle();
      expect(saver.summary().active).to.equal(true);
    });

    it('does nothing without xprintidle', async () => {
      failing = file => file === 'xprintidle';
      await saver.checkIdle();
      expect(saver.summary().active).to.equal(false);
    });
  });

  describe('a new song', () => {
    const screen = name => ({ monitor: { name }, client: { commands: [], command: async function (...args) { this.commands.push(args); } } });

    beforeEach(() => {
      daemon.screens = new Map([['DP-3', screen('DP-3')], ['HDMI-1', screen('HDMI-1')]]);
    });

    const nexts = () => [...daemon.screens.values()].map(({ client }) => client.commands);
    const playing = () => daemon.nowPlaying;

    it('moves every monitor to its next item on a new song sleeved names, following songs only while it runs', async () => {
      await saver.apply('on');
      expect([...playing().users]).to.deep.equal(['screensaver']);
      // The song already playing is not a change, nor the same song again, nor a message naming none
      await playing().say('spotify:one');
      await playing().say('spotify:one');
      await playing().say(null);
      expect(nexts()).to.deep.equal([[], []]);
      await playing().say('mpd:two');
      expect(nexts()).to.deep.equal([[['playlist-next', 'force']], [['playlist-next', 'force']]]);
      await saver.apply('off');
      expect(playing().users.size).to.equal(0);
      expect(playing().listeners.size).to.equal(0);
      // A song after leaving changes nothing, and the next time starts from the song then playing
      await playing().say('mpd:three');
      expect(nexts()[0]).to.have.length(1);
      await saver.apply('on');
      await playing().say('mpd:three');
      expect(nexts()[0]).to.have.length(1);
    });

    it('does nothing with next_on_song off, read on each song', async () => {
      settings.next_on_song = false;
      await saver.apply('on');
      await playing().say('spotify:one');
      await playing().say('spotify:two');
      expect(nexts()).to.deep.equal([[], []]);
      settings.next_on_song = true;
      await playing().say('spotify:three');
      expect(nexts()[0]).to.have.length(1);
    });

    it('still changes the other monitors when one fails', async () => {
      daemon.screens.get('DP-3').client.command = async () => { throw new Error('gone'); };
      await saver.apply('on');
      await playing().say('spotify:one');
      await playing().say('spotify:two');
      expect(nexts()[1]).to.have.length(1);
    });
  });

  describe('a song without lyrics', () => {
    let followers;
    const follower = options => {
      const made = { options, running: false, start() { this.running = true; }, stop() { this.running = false; } };
      followers.push(made);
      return made;
    };
    const lyricsMessage = (lines, loading = false) => ({ type: 'lyrics', key: 'spotify:1', loading, result: lines === null ? null : { best: lines.length ? { lyrics: { lines } } : null } });

    beforeEach(() => {
      followers = [];
      settings.preset_without_lyrics = 'screensaver-instrumental';
      saver = new Screensaver(daemon, { followLyrics: follower, lyricsWait: 30 });
    });

    it('follows the server\'s sleeved while the audio relay follows its lyrics, and moves with the route', async () => {
      saver.setSleevedRoute({ url: 'http://127.0.0.1:6621', socket: '/run/peer-sleeved.sock' });
      const entering = saver.apply('on');
      while (!followers.length) await new Promise(resolve => setImmediate(resolve));
      expect(followers[0].options.socket).to.equal('/run/peer-sleeved.sock');
      followers[0].options.onMessage(lyricsMessage([{ time: 0, text: 'la' }]));
      await entering;
      expect(daemon.visualizers.changes).to.deep.equal([['preset', 'screensaver']]);
      // Back to this machine's sleeved: the old one is left, the look kept until the new one says
      saver.setSleevedRoute(null);
      expect(followers[0].running).to.equal(false);
      expect(followers[1].options.socket).to.equal(undefined);
      expect(followers[1].running).to.equal(true);
      await followers[1].options.onMessage(lyricsMessage([]));
      expect(daemon.visualizers.changes.at(-1)).to.deep.equal(['preset', 'screensaver-instrumental']);
      await saver.apply('off');
      expect(followers[1].running).to.equal(false);
    });

    it('starts with the look for the song playing when sleeved says in time, and switches as lyrics come and go', async () => {
      const entering = saver.apply('on');
      while (!followers.length) await new Promise(resolve => setImmediate(resolve));
      followers[0].options.onMessage(lyricsMessage([]));
      await entering;
      expect(daemon.visualizers.changes).to.deep.equal([['preset', 'screensaver-instrumental']]);

      // A lookup still out changes nothing; lyrics found switch to the lyrics look
      await followers[0].options.onMessage(lyricsMessage(null, true));
      await followers[0].options.onMessage(lyricsMessage([{ time: 0, text: 'la' }]));
      expect(daemon.visualizers.changes.at(-1)).to.deep.equal(['preset', 'screensaver']);
      // The same again changes nothing
      const count = daemon.visualizers.changes.length;
      await followers[0].options.onMessage(lyricsMessage([{ time: 0, text: 'la' }]));
      expect(daemon.visualizers.changes).to.have.length(count);

      // sleeved going away counts as no lyrics
      await followers[0].options.onClose();
      expect(daemon.visualizers.changes.at(-1)).to.deep.equal(['preset', 'screensaver-instrumental']);

      await saver.apply('off');
      expect(followers[0].running).to.equal(false);
      expect(daemon.visualizers.changes.at(-1)).to.deep.equal(['preset', undefined]);
    });

    it('starts with preset when sleeved says nothing in time, and follows nothing without preset_without_lyrics', async () => {
      await saver.apply('on');
      expect(daemon.visualizers.changes).to.deep.equal([['preset', 'screensaver']]);
      await saver.apply('off');

      settings.preset_without_lyrics = null;
      followers.length = 0;
      await saver.apply('on');
      expect(followers).to.have.length(0);
    });
  });
});
