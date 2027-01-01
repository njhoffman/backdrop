import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { ConfigManager } from '../../src/config/ConfigManager.js';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { setPlaylistFilter } from '../../src/display/Playlist.js';
import { PlaylistService } from '../../src/services/PlaylistService.js';
import { silentLogger } from '../helpers/fakes.js';

describe('PlaylistService', () => {
  let dir, file, config, db, service;
  const refused = promise => promise.then(() => null, error => `${error.status}: ${error.message}`);

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'backdrop-playlists-'));
    file = path.join(dir, 'config.yaml');
    await fs.writeFile(file, '# mine\ndisplay:\n  wallpapers:\n    sea: { tag: ocean, video_duration: 90 }\n    tv: { streams: ["https://example.com/a"] }\n');
    config = new ConfigManager(file);
    await config.loadConfig();
    db = new DatabaseManager();
    db.initialize(':memory:');
    db.addMedia({ kind: 'video', source: 'local', source_id: '1', path: '/m/1', original_name: 'ocean.mp4', width: 1920, height: 1080 });
    service = new PlaylistService({ config, database: db, logger: silentLogger });
  });
  afterEach(async () => {
    db.close();
    await fs.remove(dir);
  });

  it('lists the saved ones and the built-in ones, but none of streams, with what they match', () => {
    setPlaylistFilter(db, { name: 'sea', tag: ['ocean'] });
    const list = service.list();
    expect(list[0]).to.deep.equal({ name: 'sea', kind: null, tag: ['ocean'], saved: true, active: true, count: 1 });
    expect(list.map(item => item.name)).to.include('3 star videos').and.not.include('tv');
    expect(list.find(item => item.name === '3 star videos')).to.deep.equal({ name: '3 star videos', kind: 'video', stars: 3, saved: false, active: false, count: 0 });
  });

  it('saves filters in the config file, replaces only when told to, and removes them', async () => {
    expect(await service.save('deep forest', { kind: 'video', stars: 2, where: ['dark green>30%'] })).to.deep.equal({ name: 'deep forest', mode: 'video', filter: { where: ['dark green>30%'], stars: 2 } });
    const text = await fs.readFile(file, 'utf8');
    expect(text).to.match(/^# mine\n/).and.include('deep forest:').and.include('dark green>30%');
    expect(await refused(service.save('sea', { tag: ['lake'] }))).to.equal('409: A playlist named "sea" exists');
    // Its duration, set by hand, stays
    await service.save('sea', { tag: ['lake'] }, { replace: true });
    expect(config.get().display.wallpapers.sea).to.deep.equal({ tag: ['lake'], video_duration: 90 });
    await service.remove('sea');
    expect(service.find('sea')).to.equal(null);
    expect(await fs.readFile(file, 'utf8')).to.not.include('sea:');
  });

  it('refuses what would save nothing, or is no filter, name or playlist of the user\'s', async () => {
    const save = (name, filters, options) => refused(service.save(name, filters, options));
    expect(await save('x', {})).to.include('400: Nothing to save');
    expect(await save(' ', { tag: ['a'] })).to.include('400: A playlist name');
    expect(await save('a"b', { tag: ['a'] })).to.include('400: A playlist name');
    expect(await save('x', { where: ['blurple'] })).to.include('no color or measure');
    expect(await save('tv', { tag: ['a'] }, { replace: true })).to.include('409').and.include('streams');
    expect(await refused(service.remove('all videos'))).to.equal('409: "all videos" is built in');
    expect(await refused(service.remove('none'))).to.include('404');
    expect(await refused(service.remove('tv'))).to.include('409').and.include('streams');
    config.set('visualizer', { ...config.get().visualizer, presets: { calm: { wallpaper: 'sea' } } });
    expect(await refused(service.remove('sea'))).to.include('409').and.include('visualizer preset calm');
  });
});
