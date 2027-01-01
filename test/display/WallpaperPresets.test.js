import { expect } from 'chai';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { WallpaperPresets } from '../../src/display/daemon/WallpaperPresets.js';
import { getPlaylistFilter, setPlaylistFilter, getMode, getWallpaperPreset, setMode } from '../../src/display/Playlist.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';
import { notifications } from '../helpers/setup.js';

describe('WallpaperPresets', () => {
  let db, daemon, calls;

  beforeEach(() => {
    db = new DatabaseManager();
    db.initialize(':memory:');
    calls = [];
    notifications.length = 0;
    daemon = {
      config: makeConfig(), database: db, logger: silentLogger, stopping: false, wallpaperPreset: null,
      screens: new Map([['DP-1', { monitor: { name: 'DP-1' } }], ['DP-2', { monitor: { name: 'DP-2' } }]]),
      loadScreenPlaylist: async screen => { calls.push(`load ${screen.monitor.name}`); },
      applyDurations: async () => { calls.push('durations'); },
      writeState: async () => { calls.push('state'); }
    };
  });

  afterEach(() => db.close());

  it('lays the named preset over the user\'s choices, loading every playlist again, and clears it', async () => {
    setMode(db, 'image');
    const presets = new WallpaperPresets(daemon);
    await presets.follow('3 star videos');
    expect(daemon.wallpaperPreset).to.deep.equal({ name: '3 star videos', mode: 'video', filter: { stars: 3 }, image_duration: null, video_duration: null });
    expect(getMode(db)).to.equal('video');
    expect(calls).to.deep.equal(['load DP-1', 'load DP-2', 'durations', 'state']);
    // The same again changes nothing
    calls.length = 0;
    await presets.follow('3 star videos');
    expect(calls).to.deep.equal([]);
    await presets.follow(null);
    expect(getWallpaperPreset(db)).to.equal(null);
    expect(getMode(db)).to.equal('image');
    expect(calls).to.have.length(4);
    presets.clear();
    expect(daemon.wallpaperPreset).to.equal(null);
  });

  it('resolves the name again when display.wallpapers changes, and warns of one there is none of', async () => {
    daemon.config.set('display.wallpapers', { mine: { kind: 'video', tag: ['storm'] } });
    const presets = new WallpaperPresets(daemon);
    await presets.follow('mine');
    daemon.config.set('display.wallpapers', { mine: { kind: 'video', tag: ['rain'] } });
    await presets.apply();
    expect(daemon.wallpaperPreset.filter).to.deep.equal({ tag: ['rain'] });
    await presets.follow('gone');
    expect(daemon.wallpaperPreset).to.equal(null);
    expect(notifications.at(-1).at(-1)).to.include('No wallpaper preset named "gone"');
  });

  it('keeps the playlist picked by name as the config has it, and without the name once it is gone', async () => {
    daemon.schedule = { reload: async () => { calls.push('reload'); } };
    const presets = new WallpaperPresets(daemon);
    setPlaylistFilter(db, { tag: ['rain'] });
    await presets.followPlaylist();
    expect([getPlaylistFilter(db), calls]).to.deep.equal([{ tag: ['rain'] }, []]);
    daemon.config.set('display.wallpapers', { mine: { where: ['dark blue>30%'], stars: 2 } });
    setPlaylistFilter(db, { name: 'mine', tag: ['rain'] });
    await presets.followPlaylist();
    expect([getPlaylistFilter(db), calls]).to.deep.equal([{ name: 'mine', where: ['dark blue>30%'], stars: 2 }, ['reload']]);
    await presets.followPlaylist();
    expect(calls).to.deep.equal(['reload']);
    daemon.config.set('display.wallpapers', {});
    await presets.followPlaylist();
    expect([getPlaylistFilter(db), calls]).to.deep.equal([{ where: ['dark blue>30%'], stars: 2 }, ['reload']]);
  });

  it('gives a monitor with its own visualizer preset that preset\'s wallpaper, loading only the monitors it changes', async () => {
    setMode(db, 'image');
    const presets = new WallpaperPresets(daemon);
    await presets.follow(null, { 'DP-2': '3 star videos' });
    expect(daemon.wallpaperPreset).to.equal(null);
    expect(daemon.monitorWallpaperPresets['DP-2']).to.include({ name: '3 star videos', mode: 'video' });
    expect(calls).to.deep.equal(['load DP-2', 'durations', 'state']);
    expect(getMode(db)).to.equal('image');
    expect(getMode(db, 'DP-2')).to.equal('video');
    expect(getWallpaperPreset(db, { monitor: { name: 'DP-2' } }).filter).to.deep.equal({ stars: 3 });
    expect(getWallpaperPreset(db, { monitor: 'DP-1' })).to.equal(null);
    // The look for every monitor names one, the monitor's own preset none: that monitor keeps the user's choices
    calls.length = 0;
    await presets.follow('3 star videos', { 'DP-2': null });
    expect(calls).to.deep.equal(['load DP-1', 'load DP-2', 'durations', 'state']);
    calls.length = 0;
    await presets.follow('3 star videos', {});
    expect(calls).to.deep.equal(['load DP-2', 'durations', 'state']);
    await presets.follow('3 star videos', { 'DP-2': null });
    expect(getMode(db, 'DP-1')).to.equal('video');
    expect(getMode(db, 'DP-2')).to.equal('image');
    presets.clear();
    expect(getWallpaperPreset(db, { monitor: 'DP-2' })).to.equal(null);
  });

  it('reads a preset stored before 3.108, with no look or monitors', () => {
    db.setSetting('wallpaper_preset', { name: 'old', mode: 'video', filter: null, pid: process.pid });
    expect(getWallpaperPreset(db, { monitor: 'DP-1' })).to.include({ name: 'old', mode: 'video' });
  });
});
