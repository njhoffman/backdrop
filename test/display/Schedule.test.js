import { expect } from 'chai';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { Schedule, scheduledRule } from '../../src/display/daemon/Schedule.js';
import { activePlaylistFilter, getScheduled, setPlaylistFilter, setWallpaperPreset } from '../../src/display/Playlist.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

describe('display.schedule', () => {
  let db, config, clock, loads, daemon;
  // Local times, since the rules are
  const at = (hours, minutes = 0) => new Date(2026, 11, 12, hours, minutes).getTime();
  const rules = [{ time: '21:00-06:00', tag: 'dark' }, { time: '12:00-13:00', query: ['noon', 'sun'] }];

  beforeEach(() => {
    db = new DatabaseManager(); db.initialize(':memory:');
    config = makeConfig({ 'display.schedule': rules });
    clock = sinon.useFakeTimers({ now: at(20, 59), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    loads = [];
    daemon = {
      config, database: db, logger: silentLogger, stopping: false,
      screens: new Map([['DP-1', { monitor: { name: 'DP-1' } }], ['DP-2', { monitor: { name: 'DP-2' } }]]),
      wallpaperPresetOn: name => (name === 'DP-2' ? { name: 'stills' } : null),
      loadScreenPlaylist: async screen => { loads.push(screen.monitor.name); },
      enqueue: fn => fn()
    };
  });
  afterEach(() => { clock.restore(); db.close(); });

  it('finds the first rule whose time holds a moment, across midnight too', () => {
    expect(scheduledRule(rules, at(23))).to.equal(rules[0]);
    expect(scheduledRule(rules, at(5, 59))).to.equal(rules[0]);
    expect(scheduledRule(rules, at(6))).to.equal(null);
    expect(scheduledRule(rules, at(12, 30))).to.equal(rules[1]);
  });

  it('lays the rule\'s filter over the user\'s at its start and takes it off at its end, loading the playlists again', async () => {
    setPlaylistFilter(db, { tag: ['ocean'] });
    const schedule = new Schedule(daemon, { now: () => Date.now() });
    await schedule.apply();
    expect(getScheduled(db)).to.equal(null);
    expect(activePlaylistFilter(db, { name: 'DP-1' })).to.deep.equal({ tag: ['ocean'] });
    await clock.tickAsync(62_000);
    expect(getScheduled(db)).to.deep.equal({ filter: { tag: ['dark'] }, time: '21:00-06:00' });
    expect(activePlaylistFilter(db, { name: 'DP-1' })).to.deep.equal({ tag: ['dark'] });
    // A monitor a wallpaper preset holds keeps it
    expect(loads).to.deep.equal(['DP-1']);
    await clock.tickAsync(9 * 3600_000);
    expect(getScheduled(db)).to.equal(null);
    expect(loads).to.deep.equal(['DP-1', 'DP-1']);
    schedule.stop();
  });

  it('gives way to a wallpaper preset, and counts only while its daemon runs', async () => {
    clock.setSystemTime(at(22));
    const schedule = new Schedule(daemon, { now: () => Date.now() });
    await schedule.apply();
    setWallpaperPreset(db, { name: 'stills', filter: { tag: ['still'] } });
    expect(activePlaylistFilter(db, { name: 'DP-1' })).to.deep.equal({ tag: ['still'] });
    expect(getScheduled(db, { alive: () => false })).to.equal(null);
    schedule.stop();
    expect(getScheduled(db)).to.equal(null);
  });

  it('follows a changed schedule at once', async () => {
    clock.setSystemTime(at(10));
    const schedule = new Schedule(daemon, { now: () => Date.now() });
    await schedule.apply();
    expect(getScheduled(db)).to.equal(null);
    config.set('display.schedule', [{ time: '09:00-11:00', keywords: 'blue' }]);
    await schedule.apply();
    expect(getScheduled(db).filter).to.deep.equal({ keywords: ['blue'] });
    schedule.stop();
  });
});
