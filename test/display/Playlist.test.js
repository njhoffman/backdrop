import { expect } from 'chai';
import sinon from 'sinon';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import {
  MODES, getMode, setMode, otherMode, modeOfKind, lastMediaKey, eligibleMedia, shuffle, orderPlaylist,
  modeProperties, loadPlaylist, syncPlaylist, appendToPlaylist, queueMatching, reshuffleOnWrap, randomOrder,
  playbackLimits, validVideoDuration, dropEntries, removeEntries, removeEntry, spreadOrder, separateRepeats, weightOf, reshuffleOnWrap as reshuffle, getPlaylistFilter, setPlaylistFilter, describePlaylistFilter, playlistMatch,
  countPlaylistMatches, PLAYLIST_FILTER, getWallpaperPreset, setWallpaperPreset, activePlaylistFilter, displayMode,
  loadStreams, streamFor, streamLimits
} from '../../src/display/Playlist.js';
import { bounceUrl } from '../../src/display/bounce.js';
import { FakeMpvClient, makeConfig } from '../helpers/fakes.js';
import { prescaleFilter } from '../../src/display/prescale.js';

const MONITOR = { name: 'DP-3', width: 2304, height: 1296, x: 0, y: 0 };

// Deterministic "random" that always picks index 0, so shuffle reverses rotation predictably
const firstPick = () => 0;

describe('Playlist', () => {
  let db;

  beforeEach(() => {
    db = new DatabaseManager();
    db.initialize(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  function add(kind, id, { width = 2560, height = 1440, downloaded = true } = {}) {
    return db.addMedia({ kind, source: 'local', source_id: id, width, height, path: downloaded ? `/m/${id}` : undefined });
  }

  describe('mode', () => {
    it('defaults to video and persists changes', () => {
      expect(getMode(db)).to.equal('video');
      setMode(db, 'image');
      expect(getMode(db)).to.equal('image');
    });

    it('rejects unknown modes and ignores corrupt stored values', () => {
      expect(() => setMode(db, 'slideshow')).to.throw('Unknown mode');
      db.setSetting('mode', 'slideshow');
      expect(getMode(db)).to.equal('video');
    });

    it('toggles and maps kinds to modes', () => {
      expect(MODES).to.deep.equal(['video', 'image']);
      expect(otherMode('video')).to.equal('image');
      expect(otherMode('image')).to.equal('video');
      expect(modeOfKind('gif')).to.equal('video');
      expect(modeOfKind('image')).to.equal('image');
    });

    it('keys the last item by mode and monitor', () => {
      expect(lastMediaKey('video', 'DP-3')).to.equal('last_media:video:DP-3');
    });
  });

  describe('playlist filter', () => {
    const named = (kind, id, name, options = {}) => db.addMedia({
      kind, source: 'local', source_id: id, width: 2560, height: 1440, path: `/m/${id}`, original_name: name, ...options
    });

    it('is stored until cleared, keeping only the filter keys with values', () => {
      expect(getPlaylistFilter(db)).to.equal(null);
      setPlaylistFilter(db, { tag: ['ocean'], query: [], keywords: undefined, random: true });
      expect(getPlaylistFilter(db)).to.deep.equal({ tag: ['ocean'] });
      setPlaylistFilter(db, null);
      expect(getPlaylistFilter(db)).to.equal(null);
      // A corrupt stored value counts as none
      db.setSetting(PLAYLIST_FILTER, 'ocean');
      expect(getPlaylistFilter(db)).to.equal(null);
    });

    it('describes itself in a few words', () => {
      expect(describePlaylistFilter({ tag: ['ocean', 'night'], query: ['sea'], keywords: ['blue'] })).to.equal('tags ocean, night · query "sea" · words blue');
      expect(describePlaylistFilter(null)).to.equal(null);
    });

    it('narrows every playlist to items with all its tags', () => {
      const both = named('video', 1, 'ocean night.mp4');
      named('video', 2, 'ocean day.mp4');
      named('image', 3, 'ocean night.jpg');
      setPlaylistFilter(db, { tag: ['ocean', 'night'] });
      expect(playlistMatch(db, 'video', MONITOR)).to.deep.include({ filter: { tag: ['ocean', 'night'] }, fallback: false });
      expect(eligibleMedia(db, 'video', MONITOR).map(m => m.id)).to.deep.equal([both]);
      // A dropped item counts as gone: with the only match dropped, the filter falls back
      expect(playlistMatch(db, 'video', MONITOR, { exclude: [both] })).to.deep.include({ fallback: true });
      expect(eligibleMedia(db, 'video', MONITOR, { exclude: [both] })).to.have.length(1);
      // filter: null looks past it
      expect(eligibleMedia(db, 'video', MONITOR, { filter: null })).to.have.length(2);
    });

    it('falls back to every eligible item where it matches nothing', () => {
      const video = named('video', 1, 'forest.mp4');
      named('video', 2, 'ocean.mp4', { width: 1280, height: 720 });
      setPlaylistFilter(db, { tag: ['ocean'] });
      const match = playlistMatch(db, 'video', MONITOR);
      expect(match.fallback).to.equal(true);
      expect(match.media.map(m => m.id)).to.deep.equal([video]);
      // Upscaling lets the small one in
      expect(playlistMatch(db, 'video', MONITOR, { allowUpscale: true }).fallback).to.equal(false);
    });

    it('counts the playable items a filter matches, of any kind and size', () => {
      named('image', 1, 'ocean.jpg', { width: 640, height: 480 });
      const skipped = named('video', 2, 'ocean.mp4');
      db.addRating(skipped, 0, '1920x1080');
      expect(countPlaylistMatches(db, { tag: ['ocean'] })).to.equal(1);
      expect(countPlaylistMatches(db, { tag: ['forest'] })).to.equal(0);
    });
  });

  describe('wallpaper preset', () => {
    const named = (kind, id, name) => db.addMedia({ kind, source: 'local', source_id: id, width: 2560, height: 1440, path: `/m/${id}`, original_name: name });

    it('lays its kind and filter over the user\'s own while its daemon runs, which apply again once cleared', () => {
      setMode(db, 'image');
      setPlaylistFilter(db, { tag: ['ocean'] });
      setWallpaperPreset(db, { name: '3 star videos', mode: 'video', filter: { stars: 3 } });
      expect(getWallpaperPreset(db)).to.include({ name: '3 star videos', mode: 'video', pid: process.pid });
      expect(getMode(db)).to.equal('video');
      expect(activePlaylistFilter(db)).to.deep.equal({ stars: 3 });
      // The user's own stay apart
      expect(getPlaylistFilter(db)).to.deep.equal({ tag: ['ocean'] });
      // One with no filter plays everything, whatever the user's filter
      setWallpaperPreset(db, { name: 'all images', mode: 'image', filter: null });
      expect(activePlaylistFilter(db)).to.equal(null);
      setWallpaperPreset(db, null);
      expect(getMode(db)).to.equal('image');
      expect(activePlaylistFilter(db)).to.deep.equal({ tag: ['ocean'] });
      // One left by a daemon that no longer runs counts for nothing
      setWallpaperPreset(db, { name: 'all videos', mode: 'video', filter: null }, 999999999);
      expect(getWallpaperPreset(db)).to.equal(null);
      expect(getWallpaperPreset(db, { alive: () => true })).to.include({ name: 'all videos' });
    });

    it('plays items rated at least its stars, by their latest rating', () => {
      const three = named('video', 1, 'a.mp4');
      const two = named('video', 2, 'b.mp4');
      const rerated = named('video', 3, 'c.mp4');
      db.addRating(three, 3);
      db.addRating(two, 2);
      db.addRating(rerated, 3);
      db.addRating(rerated, 1);
      setWallpaperPreset(db, { name: 'stars', mode: 'video', filter: { stars: 3 } });
      expect(eligibleMedia(db, 'video', MONITOR).map(item => item.id)).to.deep.equal([three]);
      setWallpaperPreset(db, { name: 'stars', mode: 'video', filter: { stars: 2 } });
      expect(eligibleMedia(db, 'video', MONITOR).map(item => item.id)).to.deep.equal([three, two]);
      expect(describePlaylistFilter({ stars: 2, tag: ['storm'] })).to.equal('tags storm · 2+ stars');
    });

    it('keeps the chosen mode on a monitor with nothing of the preset\'s kind, and gives way to the load hold', () => {
      named('image', 1, 'a.jpg');
      setMode(db, 'image');
      setWallpaperPreset(db, { name: 'all videos', mode: 'video', filter: null });
      expect(displayMode(db, MONITOR)).to.equal('image');
      named('video', 2, 'b.mp4');
      expect(displayMode(db, MONITOR)).to.equal('video');
      db.setSetting('mode_hold', `image:${process.pid}`);
      expect(displayMode(db, MONITOR)).to.equal('image');
    });
  });

  describe('eligibleMedia', () => {
    it('keeps modes separate, with GIFs in video mode', () => {
      const video = add('video', 1);
      const gif = add('gif', 2);
      const image = add('image', 3);

      expect(eligibleMedia(db, 'video', MONITOR).map(m => m.id)).to.deep.equal([video, gif]);
      expect(eligibleMedia(db, 'image', MONITOR).map(m => m.id)).to.deep.equal([image]);
    });

    it('excludes media smaller than the monitor in either dimension', () => {
      const big = add('video', 1);
      add('video', 2, { width: 1920, height: 1080 });
      add('video', 3, { width: 4000, height: 1080 });
      const exact = add('video', 4, { width: 2304, height: 1296 });

      expect(eligibleMedia(db, 'video', MONITOR).map(m => m.id)).to.deep.equal([big, exact]);
    });

    it('includes smaller media when upscaling is allowed', () => {
      add('video', 1, { width: 1280, height: 720 });
      expect(eligibleMedia(db, 'video', MONITOR, { allowUpscale: true })).to.have.length(1);
    });

    it('shows new and kept items but not skipped or undownloaded ones', () => {
      const fresh = add('video', 1);
      const kept = add('video', 2);
      const skipped = add('video', 3);
      add('video', 4, { downloaded: false });
      db.addRating(kept, 2);
      db.addRating(skipped, 0);

      expect(eligibleMedia(db, 'video', MONITOR).map(m => m.id)).to.deep.equal([fresh, kept]);
    });

    it('leaves out the items the daemon dropped', () => {
      const shown = add('video', 1);
      const dropped = add('video', 2);
      expect(eligibleMedia(db, 'video', MONITOR, { exclude: [dropped] }).map(m => m.id)).to.deep.equal([shown]);
      expect(eligibleMedia(db, 'video', MONITOR, { exclude: new Set([dropped]) }).map(m => m.id)).to.deep.equal([shown]);
      expect(eligibleMedia(db, 'video', MONITOR, { exclude: null })).to.have.length(2);
    });
  });

  describe('ordering', () => {
    it('shuffles without losing or duplicating items', () => {
      const items = [1, 2, 3, 4, 5];
      const shuffled = shuffle(items);
      expect([...shuffled].sort()).to.deep.equal(items);
      expect(items).to.deep.equal([1, 2, 3, 4, 5]);
    });

    it('puts the last played item first', () => {
      const media = [{ id: 1 }, { id: 2 }, { id: 3 }];
      expect(orderPlaylist(media, 2, firstPick)[0].id).to.equal(2);
      expect(orderPlaylist(media, 3, Math.random)[0].id).to.equal(3);
    });

    it('keeps the shuffle when the last item is missing or unset', () => {
      const media = [{ id: 1 }, { id: 2 }, { id: 3 }];
      expect(orderPlaylist(media, 99, firstPick)).to.deep.equal(shuffle(media, firstPick));
      expect(orderPlaylist(media, null, firstPick)).to.have.length(3);
    });
  });

  it('sets per-mode mpv properties', () => {
    expect(modeProperties('video', 300)).to.deep.equal({ 'loop-file': 'inf', end: 'none' });
    expect(modeProperties('image', 60)).to.deep.equal({ 'loop-file': 'no', end: 'none', 'image-display-duration': 60 });
  });

  describe('playbackLimits', () => {
    const video = (duration, speed = 1, kind = 'video') => ({ kind, duration, speed });

    it('loops short videos as many whole times as fit in the timeout', () => {
      expect(playbackLimits(video(18), 600)).to.deep.equal({ 'loop-file': 32, end: 'none' });
      expect(playbackLimits(video(2, 1, 'gif'), 10)).to.deep.equal({ 'loop-file': 4, end: 'none' });
      expect(playbackLimits(video(400), 600)).to.deep.equal({ 'loop-file': 'no', end: 'none' });
      expect(playbackLimits(video(600), 600)).to.deep.equal({ 'loop-file': 'no', end: 'none' });
    });

    it('asks only for the loops still due after the current one when the timeout changes mid-play', () => {
      // 18s clip, 50s into a new 120s limit: 4s left of this play, then 3 more fit in the remaining 66s
      expect(playbackLimits(video(18), 120, 50)).to.deep.equal({ 'loop-file': 3, end: 'none' });
      // Past the new limit already: this play is the last
      expect(playbackLimits(video(18), 60, 70)).to.deep.equal({ 'loop-file': 'no', end: 'none' });
      // A long video keeps its end in media time; mpv stops it at once when that has passed
      expect(playbackLimits(video(1800), 60, 300)).to.deep.equal({ 'loop-file': 'no', end: '60' });
    });

    it('counts from mpv\'s position after a speed change mid-play', () => {
      // 18s clip at half speed (36s a pass), 9s into it after 50s of a 120s limit: 18s left of this pass, 1 more fits
      expect(playbackLimits(video(18, 0.5), 120, 50, 9)).to.deep.equal({ 'loop-file': 1, end: 'none' });
      // Doubled, 9s a pass: 4.5s left of this one, then 7 more in the 70s left
      expect(playbackLimits(video(18, 2), 120, 50, 9)).to.deep.equal({ 'loop-file': 7, end: 'none' });
      // A long video ends the wall time left from where it is, in media time
      expect(playbackLimits(video(1800, 2), 120, 30, 30)).to.deep.equal({ 'loop-file': 'no', end: '210' });
      // Past the limit already: it ends where it is
      expect(playbackLimits(video(1800, 0.5), 60, 90, 40)).to.deep.equal({ 'loop-file': 'no', end: '40' });
      // A clip that no longer fits twice plays out this pass
      expect(playbackLimits(video(400, 0.5), 600, 100, 100)).to.deep.equal({ 'loop-file': 'no', end: '350' });
    });

    it('counts playback speed, so a slowed video loops fewer times', () => {
      expect(playbackLimits(video(20, 0.5), 600)).to.deep.equal({ 'loop-file': 14, end: 'none' });
    });

    it('stops videos longer than the timeout at the timeout, in media time', () => {
      expect(playbackLimits(video(1800), 600)).to.deep.equal({ 'loop-file': 'no', end: '600' });
      expect(playbackLimits(video(1800, 0.5), 600)).to.deep.equal({ 'loop-file': 'no', end: '300' });
    });

    it('loops forever with no timeout or an unknown duration, and only clears end for images', () => {
      expect(playbackLimits(video(18), 0)).to.deep.equal({ 'loop-file': 'inf', end: 'none' });
      expect(playbackLimits(video(null), 600)).to.deep.equal({ 'loop-file': 'inf', end: 'none' });
      expect(playbackLimits({ kind: 'image', duration: null, speed: 1 }, 600)).to.deep.equal({ end: 'none' });
      expect(playbackLimits(null, 600)).to.deep.equal({ end: 'none' });
    });

    it('rejects a negative or non-numeric video_duration', () => {
      expect(validVideoDuration(0)).to.equal(0);
      expect(() => validVideoDuration(-1)).to.throw('display.video_duration');
      // The same times the CLI takes
      expect(validVideoDuration('10m')).to.equal(600);
      expect(() => validVideoDuration('ten')).to.throw('display.video_duration');
    });
  });

  describe('appendToPlaylist', () => {
    const config = makeConfig().get();

    it('appends only the given items that fit the mode and monitor', async () => {
      const client = new FakeMpvClient();
      const fits = add('video', 1);
      add('video', 2);
      const small = add('video', 3, { width: 640, height: 480 });
      const image = add('image', 4);

      const added = await appendToPlaylist(client, {
        database: db, config, mode: 'video', monitor: MONITOR, mediaIds: [fits, small, image]
      });

      expect(added).to.equal(1);
      expect(client.commands).to.deep.equal([['get_property', 'playlist'], ['loadfile', '/m/1', 'append-play']]);
    });

    it('does nothing for an empty list', async () => {
      const client = new FakeMpvClient();
      add('video', 1);
      expect(await appendToPlaylist(client, { database: db, config, mode: 'video', monitor: MONITOR, mediaIds: [] })).to.equal(0);
      expect(client.commands).to.deep.equal([]);
    });

    it('does not duplicate media already in the playlist when a rating changes', async () => {
      const client = new FakeMpvClient({ playlist: [{ filename: '/m/1' }] });
      const id = add('video', 1);
      expect(await appendToPlaylist(client, { database: db, config, mode: 'video', monitor: MONITOR, mediaIds: [id] })).to.equal(0);
      expect(client.commands.some(cmd => cmd[0] === 'loadfile')).to.be.false;
    });
  });

  describe('syncPlaylist', () => {
    const config = makeConfig().get();
    const sync = client => syncPlaylist(client, { database: db, config, mode: 'video', monitor: MONITOR });
    const edits = client => client.commands.filter(command => command[0] !== 'get_property');

    it('keeps the playing entry, removes ineligible ones at their positions then and appends new ones', async () => {
      add('video', 1);
      add('video', 2);
      add('video', 4);
      add('video', 5);
      // 3 and 6 became too small; 4 and 5 newly eligible
      add('video', 3, { width: 640, height: 480 });
      add('video', 6, { width: 640, height: 480 });
      const client = new FakeMpvClient({ playlist: [
        { filename: '/m/3' }, { filename: '/m/1', current: true }, { filename: '/m/6' }, { filename: '/m/2' }
      ] });
      expect(await sync(client)).to.deep.equal({ removed: 2, added: 2, count: 4 });
      const commands = edits(client);
      // The highest first, so 3 is still at 0 once 6 is gone; one reading of the playlist for both
      expect(commands.slice(0, 2)).to.deep.equal([['playlist-remove', 2], ['playlist-remove', 0]]);
      expect(client.properties.playlist.slice(0, 2).map(entry => entry.filename)).to.deep.equal(['/m/1', '/m/2']);
      expect(commands.slice(2).map(([name, , flag]) => [name, flag])).to.deep.equal([['loadfile', 'append-play'], ['loadfile', 'append-play']]);
      expect(commands.slice(2).map(command => command[1])).to.have.members(['/m/4', '/m/5']);
    });

    it('removes the playing entry last, after the appends, when it is no longer eligible', async () => {
      add('video', 1);
      add('video', 2);
      add('video', 3, { width: 640, height: 480 });
      add('video', 4, { width: 640, height: 480 });
      const client = new FakeMpvClient({ playlist: [
        { filename: '/m/4' }, { filename: '/m/1' }, { filename: '/m/3', current: true }
      ] });
      expect(await sync(client)).to.deep.equal({ removed: 2, added: 1, count: 2 });
      // 4 went first, shifting the playing entry from 2 to 1
      expect(edits(client)).to.deep.equal([['playlist-remove', 0], ['loadfile', '/m/2', 'append-play'], ['playlist-remove', 1]]);
    });

    it('changes nothing when the playlist already matches, and fills an idle one', async () => {
      add('video', 1);
      const client = new FakeMpvClient({ playlist: [{ filename: '/m/1', current: true }] });
      expect(await sync(client)).to.deep.equal({ removed: 0, added: 0, count: 1 });
      expect(edits(client)).to.deep.equal([]);

      const idle = new FakeMpvClient();
      expect(await sync(idle)).to.deep.equal({ removed: 0, added: 1, count: 1 });
      expect(edits(idle)).to.deep.equal([['loadfile', '/m/1', 'append-play']]);
    });

    it('clears and stops mpv when nothing is eligible any more', async () => {
      add('video', 1, { width: 640, height: 480 });
      const client = new FakeMpvClient({ playlist: [{ filename: '/m/1', current: true }] });
      expect(await sync(client)).to.deep.equal({ removed: 1, added: 0, count: 0 });
      expect(edits(client)).to.deep.equal([['playlist-clear'], ['stop']]);
      const empty = new FakeMpvClient();
      await sync(empty);
      expect(edits(empty)).to.deep.equal([]);
    });
  });

  describe('loadPlaylist', () => {
    let tempDir;
    let client;
    const config = makeConfig({ 'display.image_duration': 45 }).get();

    beforeEach(async () => {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-playlist-'));
      client = new FakeMpvClient();
    });

    afterEach(async () => {
      await fs.remove(tempDir);
    });

    const load = mode => loadPlaylist(client, { database: db, config, mode, monitor: MONITOR, runtimeDir: tempDir });

    it('loads the last item first, replacing the playlist, and appends the rest', async () => {
      add('image', 1);
      const last = add('image', 2);
      add('image', 3);
      db.setSetting(lastMediaKey('image', 'DP-3'), last);

      expect(await load('image')).to.equal(3);

      expect(client.commands.slice(0, 4)).to.deep.equal([
        ['set_property', 'loop-file', 'no'],
        ['set_property', 'end', 'none'],
        ['set_property', 'image-display-duration', 45],
        ['loadfile', '/m/2', 'replace']
      ]);
      expect(client.commands.slice(4)).to.have.deep.members([['loadfile', '/m/1', 'append'], ['loadfile', '/m/3', 'append']]);
      expect(await fs.pathExists(path.join(tempDir, 'DP-3.m3u'))).to.be.false;
    });

    it('gives an image far larger than the monitor its own prescale', async () => {
      add('image', 1, { width: 7499, height: 14998 });
      add('image', 2);
      db.setSetting(lastMediaKey('image', 'DP-3'), 1);

      await load('image');

      expect(client.commands[3]).to.deep.equal(['loadfile', '/m/1', 'replace', -1, `vf=${prescaleFilter({ kind: 'image', width: 7499, height: 14998 }, MONITOR)}`]);
      expect(client.commands[4]).to.deep.equal(['loadfile', '/m/2', 'append']);
    });

    it('ignores the other mode\'s last item', async () => {
      add('video', 1);
      db.setSetting(lastMediaKey('image', 'DP-3'), 1);
      await load('video');
      expect(client.commands[0]).to.deep.equal(['set_property', 'loop-file', 'inf']);
    });

    it('clears and stops mpv when nothing is eligible', async () => {
      add('video', 1, { width: 640, height: 480 });

      expect(await load('video')).to.equal(0);
      expect(client.commands.slice(-2)).to.deep.equal([['playlist-clear'], ['stop']]);
      expect(await fs.pathExists(path.join(tempDir, 'DP-3.m3u'))).to.be.false;
    });
  });

  describe('random order', () => {
    it('uses --random or display.order and rejects unknown orders', () => {
      expect(randomOrder({ order: 'shuffle' })).to.be.false;
      expect(randomOrder({ order: 'shuffle' }, true)).to.be.true;
      expect(randomOrder({ order: 'random' })).to.be.true;
      expect(randomOrder({})).to.be.true;
      expect(randomOrder({ order: 'random' }, false)).to.be.false;
      expect(() => randomOrder({ order: 'sorted' })).to.throw('display.order must be shuffle or random, not "sorted"');
    });
  });

  describe('queueMatching', () => {
    const playlist = () => [
      { filename: '/m/a' }, { filename: '/m/b' }, { filename: '/m/c', current: true }, { filename: '/m/d' }, { filename: '/m/e' }
    ];

    it('queues the first matching entry after the current one, wrapping to the start', async () => {
      const client = new FakeMpvClient({ playlist: playlist() });
      expect(await queueMatching(client, new Set(['/m/b', '/m/e']))).to.include({ filename: '/m/e' });
      expect(await queueMatching(client, new Set(['/m/a', '/m/b', '/m/c']))).to.include({ filename: '/m/a' });
      expect(client.commands.filter(cmd => cmd[0] === 'playlist-move')).to.deep.equal([
        ['playlist-move', 4, 3], ['playlist-move', 0, 3]
      ]);
    });

    it('picks with random among matching entries still ahead, so played ones do not repeat', async () => {
      const client = new FakeMpvClient({ playlist: playlist() });
      const paths = new Set(['/m/a', '/m/d', '/m/e']);
      expect(await queueMatching(client, paths, { random: true, rng: () => 0 })).to.include({ filename: '/m/d' });
      expect(await queueMatching(client, paths, { random: true, rng: () => 0.99 })).to.include({ filename: '/m/e' });
      expect(client.commands.filter(cmd => cmd[0] === 'playlist-move')).to.deep.equal([
        ['playlist-move', 3, 3], ['playlist-move', 4, 3]
      ]);
    });

    it('picks with random among earlier ones when none is ahead, skipping copies of the playing file', async () => {
      const client = new FakeMpvClient({ playlist: [
        { filename: '/m/a' }, { filename: '/m/b' }, { filename: '/m/c', current: true }, { filename: '/m/c' }
      ] });
      const paths = new Set(['/m/a', '/m/b', '/m/c']);
      expect(await queueMatching(client, paths, { random: true, rng: () => 0.99 })).to.include({ filename: '/m/b' });
      expect(client.commands.filter(cmd => cmd[0] === 'playlist-move')).to.deep.equal([['playlist-move', 1, 3]]);
    });

    it('does nothing when only the playing file or no entry matches', async () => {
      const client = new FakeMpvClient({ playlist: playlist() });
      expect(await queueMatching(client, new Set(['/m/c']))).to.be.null;
      expect(await queueMatching(client, new Set(['/m/z']), { random: true })).to.be.null;
      expect(client.commands.some(cmd => cmd[0] === 'playlist-move')).to.be.false;
    });
  });

  describe('reshuffleOnWrap', () => {
    // Entries with mpv ids; current marks the one playing
    const entries = (ids, current) => ids.map(id => ({ id, filename: `/m/${id}`, ...(id === current ? { current: true } : {}) }));

    it('reshuffles when playback wraps from the last entry, keeping the playing one first', async () => {
      const client = new FakeMpvClient({ playlist: entries([5, 6, 7, 8], 5) });
      client.command = async function (...args) {
        if (args[0] === 'playlist-shuffle') this.properties.playlist = entries([7, 6, 5, 8], 5);
        return FakeMpvClient.prototype.command.apply(this, args);
      };

      expect(await reshuffleOnWrap(client, 8)).to.equal(5);
      expect(client.commands.filter(cmd => !cmd[0].startsWith('get_'))).to.deep.equal([
        ['playlist-shuffle'], ['playlist-move', 2, 0]
      ]);
    });

    it('leaves the order alone for other moves, first loads and short playlists', async () => {
      for (const [playlist, previous, playing] of [
        [entries([5, 6, 7, 8], 7), 6, 7],
        [entries([5, 6, 7, 8], 5), 6, 5],
        [entries([5, 6, 7, 8], 5), undefined, 5],
        [entries([5, 6], 5), 6, 5]
      ]) {
        const client = new FakeMpvClient({ playlist });
        expect(await reshuffleOnWrap(client, previous)).to.equal(playing);
        expect(client.commands.every(cmd => cmd[0] === 'get_property')).to.be.true;
      }
    });

    it('is not fooled by positions that shifted since the last load', async () => {
      // The previous item was at the last position when it loaded, but an append moved it to the middle:
      // the first entry playing next is an ordinary advance after a jump, not a wrap
      const client = new FakeMpvClient({ playlist: entries([5, 6, 7, 8, 9], 5) });
      expect(await reshuffleOnWrap(client, 8)).to.equal(5);
      expect(client.commands.every(cmd => cmd[0] === 'get_property')).to.be.true;
      // A removal before the playing entry shifts it to the front without a wrap either
      const removed = new FakeMpvClient({ playlist: entries([6, 7, 8], 6) });
      expect(await reshuffleOnWrap(removed, 5)).to.equal(6);
      expect(removed.commands.every(cmd => cmd[0] === 'get_property')).to.be.true;
    });
  });

  describe('rating weights', () => {
    // A seeded generator, so the orders are the same on every run
    const seeded = (seed = 7) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const repeatsNextToEachOther = order => order.some((item, index) => index && item === order[index - 1]);

    it('holds each item its weight\'s times per cycle, never two of one in a row', () => {
      const items = ['a', 'b', 'c', 'd'].map(id => ({ id }));
      const counts = { a: 3, b: 2, c: 1, d: 1 };
      for (let seed = 1; seed < 40; seed++) {
        const order = spreadOrder(items, item => counts[item.id], { random: seeded(seed) }).map(item => item.id);
        expect(order).to.have.length(7);
        expect(order.filter(id => id === 'a')).to.have.length(3);
        expect(repeatsNextToEachOther(order), order.join('')).to.equal(false);
      }
    });

    it('keeps the repeats it cannot separate when one item outnumbers the rest', () => {
      const order = separateRepeats([{ id: 1 }, { id: 1 }, { id: 2 }, { id: 1 }]).map(item => item.id);
      expect(order.filter((id, index) => index && id === order[index - 1])).to.have.length(1);
      expect(separateRepeats([{ id: 1 }, { id: 1 }, { id: 2 }, { id: 3 }]).map(item => item.id)).to.deep.equal([1, 2, 1, 3]);
    });

    it('weighs new items by new and rated ones by their latest rating, once for anything else', () => {
      const weights = { new: 1, 2: 2, 3: 3 };
      const ratings = new Map([[2, 3], [3, 1]]);
      expect(weightOf({ id: 1, status: 'new' }, weights, ratings)).to.equal(1);
      expect(weightOf({ id: 2, status: 'kept' }, weights, ratings)).to.equal(3);
      expect(weightOf({ id: 3, status: 'kept' }, weights, ratings)).to.equal(1);
      expect(weightOf(null, weights, ratings)).to.equal(1);
      expect(weightOf({ id: 2, status: 'kept' }, null, ratings)).to.equal(1);
    });

    it('arranges a wrapped playlist into a weighted cycle in mpv, the playing entry first', async () => {
      const client = new FakeMpvClient({ playlist: [
        { filename: '/m/a.mp4', id: 1, current: true }, { filename: '/m/b.mp4', id: 2 }, { filename: '/m/b.mp4', id: 3 },
        { filename: '/m/c.mp4', id: 4 }, { filename: '/m/c.mp4', id: 5 }, { filename: '/m/d.mp4', id: 6 }
      ] });
      const counts = { '/m/a.mp4': 3, '/m/b.mp4': 1, '/m/c.mp4': 2, '/m/d.mp4': 1 };
      expect(await reshuffle(client, 6, { counts: file => counts[file], random: seeded(3) })).to.equal(1);
      const files = client.properties.playlist.map(entry => entry.filename);
      expect(files[0]).to.equal('/m/a.mp4');
      expect(client.properties.playlist[0].id).to.equal(1);
      expect(files.filter(file => file === '/m/a.mp4')).to.have.length(3);
      expect(files.filter(file => file === '/m/b.mp4')).to.have.length(1);
      expect(files.filter(file => file === '/m/c.mp4')).to.have.length(2);
      expect(files).to.have.length(7);
      expect(repeatsNextToEachOther(files), files.join(' ')).to.equal(false);
    });
  });

  describe('removeEntry', () => {
    it('removes the entry by its id, reading the playlist again when another process moved it in between', async () => {
      const client = new FakeMpvClient({ playlist: [{ filename: '/m/a.mp4', id: 1 }, { filename: '/m/b.mp4', id: 2, current: true }, { filename: '/m/c.mp4', id: 3 }] });
      const getProperty = client.getProperty.bind(client);
      let moved = false;
      // A filtered next moves c to the front between the read and the removal
      client.getProperty = async name => {
        if (name === 'playlist/2/id' && !moved) {
          moved = true;
          client.properties.playlist.unshift(client.properties.playlist.pop());
        }
        return getProperty(name);
      };
      const removed = await removeEntry(client, 3);
      expect(removed.entry.filename).to.equal('/m/c.mp4');
      expect(client.properties.playlist.map(entry => entry.id)).to.deep.equal([1, 2]);
    });

    it('is null for an entry already gone', async () => {
      expect(await removeEntry(new FakeMpvClient({ playlist: [{ filename: '/m/a.mp4', id: 1 }] }), 9)).to.equal(null);
    });
  });

  describe('removeEntries', () => {
    it('reads the playlist once for many removals, and again only for an entry that moved', async () => {
      const client = new FakeMpvClient({ playlist: [1, 2, 3, 4, 5, 6].map(id => ({ id, filename: `/m/${id}.mp4` })) });
      const reads = sinon.spy(client, 'getProperty');
      expect(await removeEntries(client, [2, 4, 6])).to.equal(3);
      expect(reads.getCalls().filter(call => call.args[0] === 'playlist')).to.have.length(1);
      expect(client.properties.playlist.map(entry => entry.id)).to.deep.equal([1, 3, 5]);
      // Read before another process removed entry 1: 5 is no longer at 2
      const before = client.properties.playlist.map(entry => ({ ...entry }));
      client.properties.playlist.shift();
      expect(await removeEntries(client, [5], before)).to.equal(1);
      expect(client.properties.playlist.map(entry => entry.id)).to.deep.equal([3]);
    });
  });

  describe('dropEntries', () => {
    it('removes every entry of a file, a bounce entry included, each at its position then', async () => {
      const client = new FakeMpvClient({
        playlist: [
          { id: 1, filename: '/m/a.mp4' },
          { id: 2, filename: bounceUrl('/m/a.mp4', '/c/a-reversed.mp4') },
          { id: 3, filename: '/m/b.mp4', current: true },
          { id: 4, filename: '/m/a.mp4' }
        ]
      });
      expect(await dropEntries(client, '/m/a.mp4')).to.equal(3);
      expect(client.commands.filter(command => command[0] === 'playlist-remove')).to.deep.equal([
        ['playlist-remove', 3], ['playlist-remove', 1], ['playlist-remove', 0]
      ]);
      expect(client.properties.playlist.map(entry => entry.id)).to.deep.equal([3]);
      expect(await dropEntries(new FakeMpvClient(), '/m/a.mp4')).to.equal(0);
    });
  });

  describe('streams', () => {
    const streams = [{ url: 'https://a.example/1', title: 'rain', speed: 1 }, { url: 'https://a.example/2', title: null, speed: 0.5 }];

    it('loads a wallpaper preset\'s streams in order, each playing once', async () => {
      const client = new FakeMpvClient();
      expect(await loadStreams(client, { streams, shuffle: false })).to.equal(2);
      expect(client.commands.filter(args => args[0] === 'loadfile')).to.deep.equal([
        ['loadfile', 'https://a.example/1', 'replace'], ['loadfile', 'https://a.example/2', 'append-play']
      ]);
      expect(client.properties).to.include({ 'loop-file': 'no', end: 'none' });
    });

    it('shuffles them unless told not to', async () => {
      const client = new FakeMpvClient();
      await loadStreams(client, { streams, random: () => 0 });
      expect(client.commands.filter(args => args[0] === 'loadfile').map(args => args[1])).to.deep.equal(['https://a.example/2', 'https://a.example/1']);
    });

    it('finds a loaded stream by its link, and limits one to the video duration from where it starts, at its speed', () => {
      expect(streamFor(streams, 'https://a.example/2')).to.equal(streams[1]);
      expect(streamFor(streams, '/media/local-1.mp4')).to.equal(null);
      expect(streamFor(null, 'https://a.example/2')).to.equal(null);
      expect(streamLimits(streams[0], 0)).to.deep.equal({ 'loop-file': 'no', end: 'none' });
      expect(streamLimits(streams[0], 60, 1000)).to.deep.equal({ 'loop-file': 'no', end: '1060' });
      expect(streamLimits(streams[1], 60, undefined)).to.deep.equal({ 'loop-file': 'no', end: '30' });
    });
  });
});
