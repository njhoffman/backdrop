import { expect } from 'chai';
import { WallpaperFade, fadeOutBeforeSwitch } from '../../src/display/daemon/WallpaperFade.js';
import { plannedPlay, playbackLimits } from '../../src/display/Playlist.js';
import { FakeMpvClient, makeConfig, silentLogger } from '../helpers/fakes.js';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

describe('plannedPlay', () => {
  const video = { kind: 'video', duration: 30, speed: 1 };

  it('gives how long an item plays under its limits', () => {
    expect(plannedPlay({ kind: 'image' }, { end: 'none' }, { imageDuration: 300 })).to.equal(300);
    expect(plannedPlay({ kind: 'image' }, { end: 'none' }, { imageDuration: 'inf' })).to.be.null;
    // Cut at the limit, at half speed twice as long
    expect(plannedPlay({ kind: 'video', duration: 600, speed: 1 }, playbackLimits({ kind: 'video', duration: 600, speed: 1 }, 120))).to.equal(120);
    expect(plannedPlay({ kind: 'video', duration: 600, speed: 0.5 }, { 'loop-file': 'no', end: '60' })).to.equal(120);
    // Four passes of a 30 s video fill a 120 s limit: the one playing and three loops
    expect(plannedPlay(video, playbackLimits(video, 120))).to.equal(120);
    expect(plannedPlay(video, { 'loop-file': 'no', end: 'none' }, { position: 10 })).to.equal(20);
    expect(plannedPlay(video, { 'loop-file': 'inf', end: 'none' })).to.be.null;
    expect(plannedPlay(null, {})).to.be.null;
  });
});

describe('WallpaperFade', () => {
  let config, daemon, screen, fade;

  beforeEach(() => {
    config = makeConfig({ 'display.fade_ms': 60 });
    screen = { monitor: { name: 'DP-1' }, client: new FakeMpvClient({ brightness: 0, pause: false }) };
    daemon = { config, logger: silentLogger, stopping: false, screens: new Map([['DP-1', screen]]) };
    fade = new WallpaperFade(daemon, { step: 10 });
  });

  afterEach(() => fade.stop(screen));

  const brightness = () => screen.client.commands.filter(call => call[0] === 'set_property' && call[1] === 'brightness').map(call => call[2]);

  it('fades an item in only after the last one faded out', async () => {
    await fade.loaded(screen);
    expect(brightness()).to.deep.equal([]);
    screen.client.properties.brightness = -100;
    await fade.loaded(screen);
    expect(brightness()).to.deep.equal([-67, -33, 0]);
  });

  it('fades out half the fade before the planned end, waiting while paused, and comes back without a load', async () => {
    fade.schedule(screen, 0.1);
    await wait(60);
    expect(brightness()).to.deep.equal([]);
    await wait(60);
    expect(brightness()).to.deep.equal([-33, -67, -100]);

    // A load ends the fade out and its recovery
    await fade.loaded(screen);
    expect(brightness().at(-1)).to.equal(0);

    screen.client.commands = [];
    screen.client.properties.pause = true;
    fade.schedule(screen, 0.05);
    await wait(80);
    expect(brightness()).to.deep.equal([]);
    fade.stop(screen);
  });

  it('schedules nothing without an end, for an item shorter than the fade, or with fade_ms 0', () => {
    fade.schedule(screen, null);
    expect(screen.fadeOutTimer).to.be.null;
    fade.schedule(screen, 0.05);
    expect(screen.fadeOutTimer).to.be.null;
    config.set('display.fade_ms', 0);
    fade.schedule(screen, 300);
    expect(screen.fadeOutTimer).to.be.null;
  });

  it('a later fade stops an earlier one where it is', async () => {
    const out = fade.out(screen);
    await wait(15);
    screen.client.properties.brightness = -33;
    await fade.loaded(screen);
    await out;
    expect(brightness().at(-1)).to.equal(0);
    expect(brightness().filter(value => value === -100)).to.be.empty;
  });

  it('fades out on the CLI side before a switch, and not while idle', async () => {
    await fadeOutBeforeSwitch(screen.client, 30, 10);
    expect(brightness()).to.deep.equal([-33, -67, -100]);
    const idle = new FakeMpvClient({ brightness: 0, 'idle-active': true });
    await fadeOutBeforeSwitch(idle, 30, 10);
    expect(idle.commands.some(call => call[0] === 'set_property')).to.be.false;
  });
});
