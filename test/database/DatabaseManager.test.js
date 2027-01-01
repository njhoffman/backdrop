import { expect } from 'chai';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { DatabaseManager, SCHEMA_VERSION, orientationOf } from '../../src/database/DatabaseManager.js';

function video(overrides = {}) {
  return {
    kind: 'video',
    source: 'pexels',
    source_id: 123,
    width: 3840,
    height: 2160,
    duration: 30,
    ...overrides
  };
}

describe('DatabaseManager', () => {
  let db;

  beforeEach(() => {
    db = new DatabaseManager();
    db.initialize(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  describe('initialization', () => {
    it('has its schema version and every table in docs/specs/database.md', () => {
      const spec = fs.readFileSync(new URL('../../docs/specs/database.md', import.meta.url), 'utf8');
      expect(spec).to.include(`(currently ${SCHEMA_VERSION})`);
      const headings = spec.split('\n').filter(line => line.startsWith('## ')).flatMap(line => line.slice(3).split(', '));
      const tables = db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(table => table.name);
      expect(tables.filter(table => !headings.includes(table))).to.deep.equal([]);
    });

    it('creates the schema and records its version', () => {
      const tables = db.db.prepare(`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      `).all().map(t => t.name);

      expect(tables).to.include.members([
        'media', 'ratings', 'searches', 'search_results', 'sequences', 'settings', 'imported_files'
      ]);
      expect(db.db.prepare('PRAGMA user_version').get().user_version).to.equal(SCHEMA_VERSION);
      // The filters' and removals' lookups by item use an index, not a scan
      const plan = sql => db.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map(row => row.detail).join(' ');
      expect(plan('SELECT 1 FROM search_results WHERE media_id = 1')).to.include('idx_search_results_media');
      expect(plan('SELECT 1 FROM imported_files WHERE media_id = 1')).to.include('idx_imported_files_media');
    });

    it('enables foreign keys', () => {
      expect(db.db.prepare('PRAGMA foreign_keys').get().foreign_keys).to.equal(1);
    });

    describe('on disk', () => {
      let tempDir;

      beforeEach(async () => {
        tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'backdrop-db-test-'));
      });

      afterEach(async () => {
        await fs.remove(tempDir);
      });

      it('creates missing parent directories and reopens an existing database', () => {
        const dbPath = path.join(tempDir, 'nested', 'backdrop.db');
        const first = new DatabaseManager();
        first.initialize(dbPath);
        first.addMedia(video());
        first.close();

        const second = new DatabaseManager();
        second.initialize(dbPath);
        expect(second.getMediaBySource('pexels', 123)).to.not.be.null;
        second.close();
      });

      it('upgrades a version 1 database in place, keeping its data', () => {
        const dbPath = path.join(tempDir, 'backdrop.db');
        const first = new DatabaseManager();
        first.initialize(dbPath);
        first.addMedia(video());
        first.db.exec('DROP TABLE settings');
        first.db.exec('DROP TABLE imported_files');
        first.db.exec('ALTER TABLE ratings DROP COLUMN previous_path');
        first.db.exec('ALTER TABLE ratings DROP COLUMN rated_path');
        first.db.exec('ALTER TABLE media DROP COLUMN dim');
        first.db.exec('ALTER TABLE media DROP COLUMN duplicate_of');
        first.db.exec('ALTER TABLE media DROP COLUMN fps'); first.db.exec('DROP TABLE media_tags');
        first.db.exec('DROP TABLE playback_stats'); first.db.exec('DROP INDEX idx_ratings_origin; ALTER TABLE ratings DROP COLUMN origin; DROP TABLE sync_log'); first.db.exec('ALTER TABLE ratings DROP COLUMN final'); first.db.exec('ALTER TABLE media DROP COLUMN bounce'); first.db.exec('ALTER TABLE media DROP COLUMN preview_url'); first.db.exec('PRAGMA user_version = 1');
        first.close();

        const second = new DatabaseManager();
        second.initialize(dbPath);
        expect(second.db.prepare('PRAGMA user_version').get().user_version).to.equal(SCHEMA_VERSION);
        expect(second.getMediaBySource('pexels', 123)).to.not.be.null;
        second.setSetting('mode', 'image');
        expect(second.getSetting('mode')).to.equal('image');
        second.close();
      });

      it('upgrades v4 media with an undimmed default and validates dim', () => {
        const dbPath = path.join(tempDir, 'v4.db');
        const first = new DatabaseManager(); first.initialize(dbPath);
        const id = first.addMedia(video());
        first.db.exec('ALTER TABLE media DROP COLUMN dim');
        first.db.exec('ALTER TABLE media DROP COLUMN duplicate_of');
        first.db.exec('ALTER TABLE media DROP COLUMN fps'); first.db.exec('DROP TABLE media_tags');
        first.db.exec('DROP TABLE playback_stats'); first.db.exec('DROP INDEX idx_ratings_origin; ALTER TABLE ratings DROP COLUMN origin; DROP TABLE sync_log'); first.db.exec('ALTER TABLE ratings DROP COLUMN final'); first.db.exec('ALTER TABLE media DROP COLUMN bounce'); first.db.exec('ALTER TABLE media DROP COLUMN preview_url'); first.db.exec('ALTER TABLE imported_files DROP COLUMN ffprobe_version'); first.db.exec('PRAGMA user_version = 4'); first.close();
        const second = new DatabaseManager(); second.initialize(dbPath);
        expect(second.getMedia(id).dim).to.equal(0);
        second.setDim(id, 40);
        expect(second.getMedia(id).dim).to.equal(40);
        for (const bad of [-1, 101, 2.5, '10']) expect(() => second.setDim(id, bad)).to.throw('Dim');
        second.close();
      });

      it('upgrades v6 media with frame rates and tags derived from names, pages and descriptions', () => {
        const dbPath = path.join(tempDir, 'v6.db');
        const first = new DatabaseManager(); first.initialize(dbPath);
        const remote = first.addMedia(video({ page_url: 'https://www.pexels.com/video/aerial-view-of-ocean-waves-1234/',
          tags: ['Waves crashing on rocks'], original_name: 'remote-1.mp4' }));
        const local = first.addMedia({ kind: 'image', source: 'local', source_id: 1, original_name: 'MistyForest_4k-2160p.JPG' });
        first.db.exec('ALTER TABLE media DROP COLUMN fps'); first.db.exec('DROP TABLE media_tags');
        first.db.exec('DROP TABLE playback_stats'); first.db.exec('DROP INDEX idx_ratings_origin; ALTER TABLE ratings DROP COLUMN origin; DROP TABLE sync_log'); first.db.exec('ALTER TABLE ratings DROP COLUMN final'); first.db.exec('ALTER TABLE media DROP COLUMN bounce'); first.db.exec('ALTER TABLE media DROP COLUMN preview_url'); first.db.exec('ALTER TABLE imported_files DROP COLUMN ffprobe_version'); first.db.exec('PRAGMA user_version = 6'); first.close();
        const second = new DatabaseManager(); second.initialize(dbPath);
        expect(second.getMedia(remote).fps).to.be.null;
        expect(second.getTags(remote)).to.deep.equal(['aerial', 'ocean', 'waves', 'crashing', 'rocks']);
        expect(second.getTags(local)).to.deep.equal(['misty', 'forest']);
        expect(second.findMedia({ tags: ['Ocean', 'rocks'] }).map(m => m.id)).to.deep.equal([remote]);
        second.close();
      });

      it('skips the steps another process took while it waited for the write lock', () => {
        const db = new DatabaseManager();
        db.initialize(path.join(tempDir, 'raced.db'));
        const prepare = db.db.prepare.bind(db.db);
        let first = true;
        // The version read before the other process migrated
        db.db.prepare = sql => {
          if (!first || sql !== 'PRAGMA user_version') return prepare(sql);
          first = false;
          return { get: () => ({ user_version: 9 }) };
        };
        db.migrate();
        db.db.prepare = prepare;
        expect(prepare('PRAGMA user_version').get().user_version).to.equal(SCHEMA_VERSION);
        db.close();
      });

      it('refuses a database from a newer schema version', () => {
        const dbPath = path.join(tempDir, 'backdrop.db');
        const first = new DatabaseManager();
        first.initialize(dbPath);
        first.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
        first.close();

        expect(() => new DatabaseManager().initialize(dbPath)).to.throw(/newer than this version/);
      });

      it('upgrades v3 ratings without losing history and stores reversible path changes', () => {
        const dbPath = path.join(tempDir, 'v3.db');
        const first = new DatabaseManager(); first.initialize(dbPath);
        const id = first.addMedia(video()); first.addRating(id, 2, '1920x1080');
        first.db.exec('ALTER TABLE ratings DROP COLUMN previous_path');
        first.db.exec('ALTER TABLE ratings DROP COLUMN rated_path');
        first.db.exec('ALTER TABLE media DROP COLUMN dim');
        first.db.exec('ALTER TABLE media DROP COLUMN duplicate_of');
        first.db.exec('ALTER TABLE media DROP COLUMN fps'); first.db.exec('DROP TABLE media_tags');
        first.db.exec('DROP TABLE playback_stats'); first.db.exec('DROP INDEX idx_ratings_origin; ALTER TABLE ratings DROP COLUMN origin; DROP TABLE sync_log'); first.db.exec('ALTER TABLE ratings DROP COLUMN final'); first.db.exec('ALTER TABLE media DROP COLUMN bounce'); first.db.exec('ALTER TABLE media DROP COLUMN preview_url'); first.db.exec('ALTER TABLE imported_files DROP COLUMN ffprobe_version'); first.db.exec('PRAGMA user_version = 3'); first.close();
        const second = new DatabaseManager(); second.initialize(dbPath);
        expect(second.getLatestRating(id)).to.include({ rating: 2, previous_path: null, rated_path: null });
        second.addRating(id, 0, '1920x1080', { previousPath: '/media/a.mp4', ratedPath: '/trash/a.mp4' });
        expect(second.getLastRating()).to.include({ previous_path: '/media/a.mp4', rated_path: '/trash/a.mp4' });
        expect(second.undoLastRating().media.status).to.equal('kept');
        second.close();
      });
    });
  });

  describe('final ratings', () => {
    it('leaves an import\'s own rating out of undo', () => {
      const mine = db.addMedia({ kind: 'video', source: 'local', source_id: 'a', path: '/media/a.mp4' });
      const rated = db.addRating(mine, 3, null);
      const imported = db.addMedia({ kind: 'video', source: 'local', source_id: 'b', path: '/media/b.mp4' });
      db.addRating(imported, 1, null, { isDefault: true });
      expect(db.getLastRating().id).to.equal(rated);
    });

    it('leaves final ratings out of undo and moves recorded paths along with a renamed file', () => {
      const id = db.addMedia({ kind: 'video', source: 'pexels', source_id: 'video:1', path: '/media/remote-1.mov' });
      const first = db.addRating(id, 2, '1920x1080', { previousPath: '/inbox/remote-1.mov', ratedPath: '/media/remote-1.mov' });
      const second = db.addRating(id, 3, '1920x1080');
      db.finalizeRating(second);
      expect(db.getLastRating().id).to.equal(first);
      expect(db.undoLastRating(first).media.status).to.equal('kept');
      expect(db.getLastRating()).to.be.null;

      const again = db.addRating(id, 1, null, { previousPath: '/media/remote-1.mov', ratedPath: '/elsewhere/other.mov' });
      db.renameRatingPaths(id, 'remote-1.mov', 'remote-1.mp4');
      expect(db.getLastRating()).to.include({ id: again, previous_path: '/media/remote-1.mp4', rated_path: '/elsewhere/other.mov' });
      db.finalizeRatings(id);
      expect(db.getLastRating()).to.be.null;
    });

    it('marks the ratings of items already purged as final on upgrade', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'backdrop-db-v8-'));
      const dbPath = path.join(dir, 'v8.db');
      const first = new DatabaseManager(); first.initialize(dbPath);
      const purged = first.addMedia(video({ source_id: 1 }));
      first.addRating(purged, 0, null); first.updateMedia(purged, { path: null });
      const kept = first.addMedia(video({ source_id: 2, path: '/m/k.mp4' }));
      first.addRating(kept, 2, null);
      first.db.exec('DROP INDEX idx_ratings_origin; ALTER TABLE ratings DROP COLUMN origin; DROP TABLE sync_log'); first.db.exec('ALTER TABLE ratings DROP COLUMN final'); first.db.exec('ALTER TABLE media DROP COLUMN bounce'); first.db.exec('ALTER TABLE media DROP COLUMN preview_url'); first.db.exec('ALTER TABLE imported_files DROP COLUMN ffprobe_version'); first.db.exec('PRAGMA user_version = 8'); first.close();
      const second = new DatabaseManager(); second.initialize(dbPath);
      expect(second.getLastRating().media_id).to.equal(kept);
      second.close();
      await fs.remove(dir);
    });

    it('logs every rating, speed and bounce there was for rating sync on upgrade to v15', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'backdrop-db-v14-'));
      const dbPath = path.join(dir, 'v14.db');
      const first = new DatabaseManager(); first.initialize(dbPath);
      const pexels = first.addMedia(video({ source_id: 1, path: '/m/1.mp4' }));
      first.addRating(pexels, 2, '1080x1920');
      first.updateMedia(pexels, { speed: 0.5, bounce: true });
      // A local import with no hash yet is not logged
      const unhashed = first.addMedia({ kind: 'image', source: 'local', source_id: 'x', path: '/m/x.jpg' });
      first.addRating(unhashed, 0);
      first.db.exec('DROP INDEX idx_ratings_origin; ALTER TABLE ratings DROP COLUMN origin; DROP TABLE sync_log; PRAGMA user_version = 14');
      first.db.exec("DELETE FROM settings WHERE key = 'sync.host'"); first.close();
      const second = new DatabaseManager(); second.initialize(dbPath);
      const host = second.syncHost();
      const log = second.db.prepare('SELECT host, seq, kind, item, payload FROM sync_log ORDER BY seq').all().map(row => ({ ...row, payload: JSON.parse(row.payload) }));
      expect(log.map(row => [row.host, row.kind, row.item])).to.deep.equal([[host, 'rating', 'pexels:1'], [host, 'speed', 'pexels:1'], [host, 'bounce', 'pexels:1']]);
      expect(log[0].payload).to.include({ rating: 2, orientation: 'portrait', resolution: '1080x1920', backfill: true });
      expect(log[0].payload.media).to.include({ kind: 'video', source: 'pexels', source_id: '1' });
      expect(second.getLatestRating(pexels).origin).to.equal(`${host}:${log[0].seq}`);
      expect(second.getLatestRating(unhashed).origin).to.equal(null);
      second.close();
      await fs.remove(dir);
    });
  });

  it('marks the import ratings a newer machine sent as defaults on upgrade to v17, and corrects the status', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'backdrop-db-v16-'));
    const dbPath = path.join(dir, 'v16.db');
    const first = new DatabaseManager(); first.initialize(dbPath);
    const id = first.addMedia(video());
    const older = first.addMedia(video({ source_id: 124, path: '/m/124.mp4' }));
    first.addRating(id, 0);
    first.addRating(older, 2);
    // The other machine's import, a second later, as v16 stored it: an ordinary rating, which won
    first.db.prepare("INSERT INTO sync_log (host, seq, kind, item, payload, created_at) VALUES ('peer', 1, 'rating', 'pexels:123', ?, '2999-01-01 00:00:00')")
      .run(JSON.stringify({ rating: 2, default: true }));
    first.db.prepare("INSERT INTO ratings (media_id, rating, orientation, created_at, origin, final) VALUES (?, 2, 'landscape', '2999-01-01 00:00:00', 'peer:1', 1)").run(id);
    first.setStatus(id, 'kept');
    first.db.exec('ALTER TABLE ratings DROP COLUMN is_default; PRAGMA user_version = 16');
    first.close();

    const second = new DatabaseManager(); second.initialize(dbPath);
    expect(second.getMedia(id).status).to.equal('skipped');
    expect(second.getLatestRating(id)).to.include({ rating: 0, is_default: 0 });
    expect(second.getLatestRating(older)).to.include({ rating: 2, is_default: 0 });
    second.close();
    await fs.remove(dir);
  });

  describe('ordering and paging media', () => {
    it('orders by rating, last played and playback cost, unrated and unplayed last, and pages with a count', () => {
      const ids = [1, 2, 3, 4].map(n => db.addMedia({ kind: 'video', source: 'local', source_id: n, path: `/m/${n}.mp4`, width: n * 1000, height: 1000 }));
      db.addRating(ids[0], 2);
      db.addRating(ids[2], 3);
      db.addPlaybackSample(ids[1], 100, 50);
      db.addPlaybackSample(ids[3], 100, 5);
      db.db.prepare("UPDATE playback_stats SET updated_at = '2026-01-01 00:00:00' WHERE media_id = ?").run(ids[1]);
      const order = name => db.findMedia({ order: name }).map(item => item.id);
      expect(order('rating')).to.deep.equal([ids[2], ids[0], ids[3], ids[1]]);
      expect(order('played')).to.deep.equal([ids[3], ids[1], ids[2], ids[0]]);
      expect(order('cost')).to.deep.equal([ids[1], ids[3], ids[2], ids[0]]);
      expect(order('largest')).to.deep.equal([ids[3], ids[2], ids[1], ids[0]]);
      expect(order(undefined)).to.deep.equal(ids);
      expect(db.findMedia({ order: 'newest', limit: 2, offset: 1 }).map(item => item.id)).to.deep.equal([ids[2], ids[1]]);
      expect(db.countMedia({ kind: 'video', minRating: 2 })).to.equal(2);
      expect(() => db.findMedia({ order: 'name' })).to.throw('Unknown media order: name');
    });
  });

  describe('latest rating', () => {
    it('takes the latest by when it was made in the star filter and stats, not the highest id', () => {
      const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/1.mp4', width: 1920, height: 1080 });
      db.addRating(id, 3, '1920x1080');
      // A rating from the peer made earlier arrives later, so it gets the higher id
      db.db.prepare(`INSERT INTO ratings (media_id, rating, orientation, created_at, origin)
        VALUES (?, 1, 'landscape', '2000-01-01 00:00:00', 'peer:1')`).run(id);
      expect(db.findMedia({ minRating: 3 }).map(item => item.id)).to.deep.equal([id]);
      expect(db.countMedia({ minRating: 2 })).to.equal(1);
      const ratings = db.getDetailedStats().ratings;
      expect(ratings.map(row => [row.rating, row.count])).to.deep.equal([[3, 1]]);
    });
  });

  describe('tag counts', () => {
    it('counts the tags of downloaded items, most common first', () => {
      db.addMedia({ kind: 'video', source: 'local', source_id: 1, original_name: 'ocean night.mp4', path: '/m/1.mp4' });
      db.addMedia({ kind: 'video', source: 'local', source_id: 2, original_name: 'ocean.mp4', path: '/m/2.mp4' });
      db.addMedia({ kind: 'video', source: 'local', source_id: 3, original_name: 'ocean storm.mp4' });
      expect(db.getTagCounts()).to.deep.equal([{ tag: 'ocean', count: 2 }, { tag: 'night', count: 1 }]);
      expect(db.getTagCounts(1)).to.deep.equal([{ tag: 'ocean', count: 2 }]);
    });

    it('narrows the counts by prefix, kind and status, and lists every tag with no limit', () => {
      db.addMedia({ kind: 'video', source: 'local', source_id: 1, original_name: 'ocean night.mp4', path: '/m/1.mp4' });
      db.addMedia({ kind: 'image', source: 'local', source_id: 2, original_name: 'ocean oak.jpg', path: '/m/2.jpg' });
      const skipped = db.addMedia({ kind: 'video', source: 'local', source_id: 3, original_name: 'ocean.mp4', path: '/m/3.mp4' });
      db.addRating(skipped, 0, '1920x1080');
      expect(db.getTagCounts(null, { prefix: 'o' })).to.deep.equal([{ tag: 'ocean', count: 3 }, { tag: 'oak', count: 1 }]);
      expect(db.getTagCounts(null, { kinds: ['image'] })).to.deep.equal([{ tag: 'oak', count: 1 }, { tag: 'ocean', count: 1 }]);
      expect(db.getTagCounts(null, { statuses: ['new', 'kept'] }).find(row => row.tag === 'ocean').count).to.equal(2);
      // LIKE's wildcards in a prefix are taken literally
      expect(db.getTagCounts(null, { prefix: '%' })).to.deep.equal([]);
    });
  });

  describe('bounce', () => {
    it('stores true, false or null to follow display.video_loop, and knows when any item bounces', () => {
      const id = db.addMedia(video());
      expect(db.getMedia(id).bounce).to.equal(null);
      expect(db.hasBounceOverrides()).to.equal(false);
      db.setBounce(id, false);
      expect(db.getMedia(id).bounce).to.equal(false);
      expect(db.hasBounceOverrides()).to.equal(false);
      db.setBounce(id, true);
      expect(db.getMedia(id).bounce).to.equal(true);
      expect(db.hasBounceOverrides()).to.equal(true);
      db.setBounce(id, null);
      expect(db.getMedia(id).bounce).to.equal(null);
      expect(() => db.setBounce(id, 1)).to.throw('Bounce must be');
    });
  });

  describe('playback stats', () => {
    it('adds sampled intervals, keeps the last decoder and groups cost by kind, size and decoder', () => {
      const big = db.addMedia({ kind: 'video', source: 'local', source_id: 1, width: 3840, height: 2160 });
      const small = db.addMedia({ kind: 'video', source: 'local', source_id: 2, width: 1920, height: 1080 });
      db.setDecoder(big, 'no');
      db.addPlaybackSample(big, 60, 120);
      db.addPlaybackSample(big, 90, 240);
      db.addPlaybackSample(small, 200, 20);
      db.setDecoder(small, 'vaapi');
      expect(db.getPlaybackStats(big)).to.include({ seconds: 150, cpu_seconds: 360, hwdec: 'no' });

      const cost = db.getPlaybackCost({ minSeconds: 100 });
      expect(cost.groups.map(row => [row.bucket, row.decoder, row.cpu_seconds / row.seconds]))
        .to.deep.equal([['4K', 'software', 2.4], ['1080p', 'hardware', 0.1]]);
      expect(cost.expensive.map(media => media.id)).to.deep.equal([big, small]);
      expect(cost.software).to.equal(1);
      db.deleteMedia(big);
      expect(db.getPlaybackStats(big)).to.be.null;
    });
  });

  describe('tags and frame rate', () => {
    it('derives tags on insert and rebuilds them when the name, page or description changes', () => {
      const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, original_name: 'red-fox.mp4' });
      expect(db.getTags(id)).to.deep.equal(['red', 'fox']);
      db.updateMedia(id, { original_name: 'grey_wolf.mp4' });
      expect(db.getTags(id)).to.deep.equal(['grey', 'wolf']);
      db.updateMedia(id, { speed: 0.5 });
      expect(db.getTags(id)).to.deep.equal(['grey', 'wolf']);
    });

    it('filters by every given tag and matches tags in keyword searches', () => {
      const fox = db.addMedia({ kind: 'video', source: 'local', source_id: 1, original_name: 'red fox.mp4' });
      db.addMedia({ kind: 'video', source: 'local', source_id: 2, original_name: 'red sunset.mp4' });
      expect(db.findMedia({ tags: ['red', 'fox'] }).map(m => m.id)).to.deep.equal([fox]);
      expect(db.findMedia({ tags: ['red'] })).to.have.length(2);
      expect(db.findMedia({ keywords: ['fox'] }).map(m => m.id)).to.deep.equal([fox]);
    });

    it('filters by any of the given search queries, exactly apart from case, and lists distinct queries', () => {
      const [waves, rain, both] = [1, 2, 3].map(n => db.addMedia({ kind: 'video', source: 'pexels', source_id: n }));
      db.addMedia({ kind: 'video', source: 'pexels', source_id: 4 });
      const ocean = db.addSearch('pexels', 'Ocean Waves');
      db.addSearchResult(ocean, waves, 1); db.addSearchResult(ocean, both, 2);
      const window = db.addSearch('pexels', 'rainy window');
      db.addSearchResult(window, rain, 1); db.addSearchResult(window, both, 2);
      db.addSearch('pexels', 'ocean waves');

      expect(db.findMedia({ queries: ['ocean waves'] }).map(m => m.id)).to.deep.equal([waves, both]);
      expect(db.findMedia({ queries: ['OCEAN WAVES', 'rainy window'] }).map(m => m.id)).to.deep.equal([waves, rain, both]);
      expect(db.findMedia({ queries: ['ocean'] })).to.deep.equal([]);
      expect(db.getSearchQueries()).to.deep.equal(['Ocean Waves', 'rainy window']);
    });

    it('stores a frame rate and drops tags with the item', () => {
      const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, original_name: 'rain.mp4', fps: 29.97 });
      expect(db.getMedia(id).fps).to.equal(29.97);
      db.deleteMedia(id);
      expect(db.getTags(id)).to.deep.equal([]);
    });
  });

  describe('media', () => {
    it('adds media and returns its id', () => {
      const id = db.addMedia(video({ tags: ['ocean'], variants: [{ url: 'u', width: 1920, height: 1080 }] }));
      const media = db.getMedia(id);

      expect(media.kind).to.equal('video');
      expect(media.source_id).to.equal('123');
      expect(media.status).to.equal('new');
      expect(media.speed).to.equal(1);
      expect(media.tags).to.deep.equal(['ocean']);
      expect(media.variants).to.deep.equal([{ url: 'u', width: 1920, height: 1080 }]);
    });

    it('defaults JSON fields to empty arrays', () => {
      const media = db.getMedia(db.addMedia(video()));
      expect(media.tags).to.deep.equal([]);
      expect(media.variants).to.deep.equal([]);
    });

    it('rejects invalid kinds and missing source fields', () => {
      expect(() => db.addMedia(video({ kind: 'audio' }))).to.throw('Invalid media kind');
      expect(() => db.addMedia(video({ source: undefined }))).to.throw('requires source');
      expect(() => db.addMedia(video({ source_id: null }))).to.throw('requires source');
    });

    it('enforces one row per source item', () => {
      db.addMedia(video());
      expect(() => db.addMedia(video())).to.throw(/UNIQUE/);
    });

    it('enforces unique paths and hashes', () => {
      db.addMedia(video({ source_id: 1, path: '/m/a.mp4', sha256: 'h1' }));
      expect(() => db.addMedia(video({ source_id: 2, path: '/m/a.mp4' }))).to.throw(/UNIQUE/);
      expect(() => db.addMedia(video({ source_id: 3, sha256: 'h1' }))).to.throw(/UNIQUE/);
    });

    it('looks media up by source, path and hash', () => {
      const id = db.addMedia(video({ path: '/m/a.mp4', sha256: 'abc' }));

      expect(db.getMediaBySource('pexels', '123').id).to.equal(id);
      expect(db.getMediaByPath('/m/a.mp4').id).to.equal(id);
      expect(db.getMediaBySha256('abc').id).to.equal(id);
      expect(db.getMedia(999)).to.be.null;
      expect(db.getMediaByPath('/nope')).to.be.null;
    });

    it('upserts source metadata without touching local state', () => {
      const id = db.addMedia(video({ path: '/m/a.mp4', speed: 0.5 }));
      db.addRating(id, 2);

      const again = db.upsertMedia(video({ width: 7680, height: 4320, tags: ['new'], path: '/other.mp4', speed: 3 }));
      const media = db.getMedia(again);

      expect(again).to.equal(id);
      expect(media.width).to.equal(3840);
      expect(media.tags).to.deep.equal(['new']);
      expect(media.path).to.equal('/m/a.mp4');
      expect(media.speed).to.equal(0.5);
      expect(media.status).to.equal('kept');
    });

    it('refreshes dimensions from source metadata before download', () => {
      const id = db.addMedia(video());
      db.upsertMedia(video({ width: 7680, height: 4320 }));
      expect(db.getMedia(id)).to.include({ width: 7680, height: 4320 });
    });

    it('upserts new items by inserting them', () => {
      const id = db.upsertMedia(video({ source_id: 'fresh' }));
      expect(db.getMedia(id).source_id).to.equal('fresh');
    });

    it('updates allowed fields and rejects managed ones', () => {
      const id = db.addMedia(video());
      db.updateMedia(id, { path: '/m/b.mp4', sha256: 'x' });

      expect(db.getMedia(id).path).to.equal('/m/b.mp4');
      expect(() => db.updateMedia(id, { status: 'kept' })).to.throw('Cannot update media fields: status');
      expect(() => db.updateMedia(id, { id: 5 })).to.throw('Cannot update');
    });

    it('deletes media together with its ratings and search results', () => {
      const id = db.addMedia(video());
      db.addRating(id, 1);
      db.addSearchResult(db.addSearch('pexels', 'ocean'), id, 1);

      db.deleteMedia(id);

      expect(db.getMedia(id)).to.be.null;
      expect(db.db.prepare('SELECT COUNT(*) AS c FROM ratings').get().c).to.equal(0);
      expect(db.db.prepare('SELECT COUNT(*) AS c FROM search_results').get().c).to.equal(0);
    });
  });

  describe('speed', () => {
    it('stores one speed per media item', () => {
      const id = db.addMedia(video());
      db.setSpeed(id, 0.75);
      expect(db.getMedia(id).speed).to.equal(0.75);
    });

    it('rejects speeds outside the mpv range or non-numbers', () => {
      const id = db.addMedia(video());
      for (const bad of [0, -1, 0.001, 101, NaN, Infinity, '1.5']) {
        expect(() => db.setSpeed(id, bad), String(bad)).to.throw('Speed must be');
      }
      expect(() => db.addMedia(video({ source_id: 9, speed: 0 }))).to.throw('Speed must be');
    });
  });

  describe('sequences', () => {
    it('counts up per name starting at 1', () => {
      expect(db.nextSequence('local')).to.equal(1);
      expect(db.nextSequence('local')).to.equal(2);
      expect(db.nextSequence('other')).to.equal(1);
    });

    it('never reuses a value after the media using it is deleted', () => {
      const n = db.nextSequence('local');
      const id = db.addMedia(video({ source: 'local', source_id: n }));
      db.deleteMedia(id);

      expect(db.nextSequence('local')).to.equal(n + 1);
    });
  });

  describe('ratings', () => {
    let id;

    beforeEach(() => {
      id = db.addMedia(video());
    });

    it('keeps an item on ratings 1-3 and skips it on 0', () => {
      db.addRating(id, 3);
      expect(db.getMedia(id).status).to.equal('kept');

      db.addRating(id, 0);
      expect(db.getMedia(id).status).to.equal('skipped');
    });

    it('records orientation from the monitor resolution', () => {
      db.addRating(id, 2, '1080x1920');
      expect(db.getLatestRating(id)).to.include({ orientation: 'portrait', resolution: '1080x1920' });

      db.addRating(id, 2, '1920x1080');
      expect(db.getLatestRating(id).orientation).to.equal('landscape');
    });

    it('validates the rating and media', () => {
      for (const bad of [-1, 4, 1.5, '2']) {
        expect(() => db.addRating(id, bad), String(bad)).to.throw('Rating must be');
      }
      expect(() => db.addRating(999, 1)).to.throw('Media 999 not found');
    });

    it('undo removes the latest rating and restores the previous status', () => {
      db.addRating(id, 2);
      db.addRating(id, 0);

      const undone = db.undoLastRating();

      expect(undone.rating.rating).to.equal(0);
      expect(undone.media.status).to.equal('kept');
      expect(db.getLatestRating(id).rating).to.equal(2);
    });

    it('undo of the only rating returns the item to new', () => {
      db.addRating(id, 1);
      expect(db.undoLastRating().media.status).to.equal('new');
      expect(db.getLatestRating(id)).to.be.null;
    });

    it('undo applies to the most recent rating across all media', () => {
      const other = db.addMedia(video({ source_id: 456 }));
      db.addRating(id, 1);
      db.addRating(other, 0);

      expect(db.undoLastRating().media.id).to.equal(other);
      expect(db.getMedia(id).status).to.equal('kept');
    });

    it('undo with no ratings returns null', () => {
      expect(db.undoLastRating()).to.be.null;
    });
  });

  describe('findMedia', () => {
    let fourK;
    let hd;
    let image;

    beforeEach(() => {
      fourK = db.addMedia(video({ source_id: 1, width: 3840, height: 2160, path: '/m/1.mp4' }));
      hd = db.addMedia(video({ source_id: 2, width: 1920, height: 1080 }));
      image = db.addMedia({ kind: 'image', source: 'local', source_id: 1, width: 2560, height: 1440, path: '/m/1.jpg' });
    });

    const ids = rows => rows.map(row => row.id);

    it('returns everything without filters', () => {
      expect(ids(db.findMedia())).to.deep.equal([fourK, hd, image]);
    });

    it('filters by kind, source and status (single value or list)', () => {
      db.addRating(hd, 0);

      expect(ids(db.findMedia({ kind: 'image' }))).to.deep.equal([image]);
      expect(ids(db.findMedia({ source: 'pexels' }))).to.deep.equal([fourK, hd]);
      expect(ids(db.findMedia({ status: ['new', 'kept'] }))).to.deep.equal([fourK, image]);
    });

    it('applies a resolution floor so nothing is upscaled', () => {
      expect(ids(db.findMedia({ minWidth: 2560, minHeight: 1440 }))).to.deep.equal([fourK, image]);
      expect(ids(db.findMedia({ minWidth: 3000 }))).to.deep.equal([fourK]);
    });

    it('excludes media with unknown dimensions from a resolution floor', () => {
      const unknown = db.addMedia(video({ source_id: 3, width: undefined, height: undefined }));
      expect(ids(db.findMedia({ minWidth: 1 }))).to.not.include(unknown);
    });

    it('filters by downloaded state', () => {
      expect(ids(db.findMedia({ downloaded: true }))).to.deep.equal([fourK, image]);
      expect(ids(db.findMedia({ downloaded: false }))).to.deep.equal([hd]);
    });

    it('filters by the latest rating and its orientation', () => {
      db.addRating(fourK, 3, '1920x1080');
      db.addRating(hd, 3, '1080x1920');
      db.addRating(hd, 1, '1920x1080');

      expect(ids(db.findMedia({ minRating: 2 }))).to.deep.equal([fourK]);
      expect(ids(db.findMedia({ minRating: 1 }))).to.deep.equal([fourK, hd]);
      expect(ids(db.findMedia({ orientation: 'portrait' }))).to.deep.equal([]);
      expect(ids(db.findMedia({ orientation: 'landscape', minRating: 1 }))).to.deep.equal([fourK, hd]);
    });

    it('limits results', () => {
      expect(ids(db.findMedia({ limit: 2 }))).to.deep.equal([fourK, hd]);
    });
  });

  describe('trash expiry', () => {
    it('returns skipped items with a file older than the retention period', () => {
      const old = db.addMedia(video({ source_id: 1, path: '/trash/1.mp4' }));
      const recent = db.addMedia(video({ source_id: 2, path: '/trash/2.mp4' }));
      const kept = db.addMedia(video({ source_id: 3, path: '/media/3.mp4' }));
      const purged = db.addMedia(video({ source_id: 4 }));
      for (const id of [old, recent, purged]) db.addRating(id, 0);
      db.addRating(kept, 2);
      db.db.prepare(`UPDATE media SET status_changed_at = datetime('now', '-31 days') WHERE id IN (?, ?, ?)`).run(old, kept, purged);

      expect(db.getExpiredTrash(30).map(m => m.id)).to.deep.equal([old]);
      expect(db.getExpiredTrash(0).map(m => m.id)).to.deep.equal([old, recent]);
    });
  });

  describe('searches', () => {
    it('records searches and ranked results', () => {
      const a = db.addMedia(video({ source_id: 1 }));
      const b = db.addMedia(video({ source_id: 2 }));
      const searchId = db.addSearch('pexels', 'ocean', { per_page: 80 });

      db.addSearchResult(searchId, b, 1);
      db.addSearchResult(searchId, a, 2);

      const results = db.getSearchResults(searchId);
      expect(results.map(r => [r.id, r.rank])).to.deep.equal([[b, 1], [a, 2]]);
      expect(JSON.parse(db.db.prepare('SELECT params FROM searches WHERE id = ?').get(searchId).params))
        .to.deep.equal({ per_page: 80 });
    });

    it('updates the rank when the same result is recorded twice', () => {
      const a = db.addMedia(video());
      const searchId = db.addSearch('pexels', 'ocean');
      db.addSearchResult(searchId, a, 5);
      db.addSearchResult(searchId, a, 2);

      expect(db.getSearchResults(searchId)[0].rank).to.equal(2);
    });
  });

  describe('transactions', () => {
    it('commits nested transactions with the outer one', () => {
      db.transaction(() => {
        db.addMedia(video({ source_id: 1 }));
        db.transaction(() => db.addMedia(video({ source_id: 2 })));
      });
      expect(db.findMedia()).to.have.length(2);
    });

    it('rolls back when the COMMIT itself fails, so the next transaction works and the first error is the one thrown', () => {
      const exec = db.db.exec.bind(db.db);
      let failing = true;
      db.db.exec = sql => {
        if (sql === 'COMMIT' && failing) { failing = false; throw new Error('database or disk is full'); }
        return exec(sql);
      };
      try {
        expect(() => db.transaction(() => db.addMedia(video({ source_id: 1 })))).to.throw('database or disk is full');
        expect(db.db.isTransaction ?? false).to.equal(false);
        expect(db.transactionDepth).to.equal(0);
        db.transaction(() => db.addMedia(video({ source_id: 2 })));
        expect(db.findMedia().map(m => m.source_id)).to.deep.equal(['2']);
      } finally {
        db.db.exec = exec;
      }
    });

    it('rolls back on a Node that does not say whether a transaction is open (before 22.16)', () => {
      const real = db.db;
      db.db = new Proxy(real, {
        get: (target, key) => {
          if (key === 'isTransaction') return undefined;
          return typeof target[key] === 'function' ? target[key].bind(target) : target[key];
        }
      });
      try {
        expect(() => db.transaction(() => {
          db.addMedia(video({ source_id: 1 }));
          throw new Error('outer');
        })).to.throw('outer');
        expect(db.findMedia()).to.have.length(0);
        // One SQLite has ended already is no trouble of its own
        let thrown;
        try {
          db.transaction(() => { db.db.exec('ROLLBACK'); throw new Error('ended'); });
        } catch (error) {
          thrown = error;
        }
        expect([thrown.message, thrown.rollback]).to.deep.equal(['ended', undefined]);
        db.transaction(() => db.addMedia(video({ source_id: 2 })));
        expect(db.findMedia().map(m => m.source_id)).to.deep.equal(['2']);
      } finally {
        db.db = real;
      }
    });

    it('rolls back only the inner work when an inner transaction fails and is caught', () => {
      db.transaction(() => {
        db.addMedia(video({ source_id: 1 }));
        expect(() => db.transaction(() => {
          db.addMedia(video({ source_id: 2 }));
          throw new Error('inner');
        })).to.throw('inner');
      });
      expect(db.findMedia().map(m => m.source_id)).to.deep.equal(['1']);
    });

    it('rolls back everything when the outer transaction fails', () => {
      expect(() => db.transaction(() => {
        db.transaction(() => db.addMedia(video({ source_id: 1 })));
        throw new Error('outer');
      })).to.throw('outer');
      expect(db.findMedia()).to.have.length(0);
      expect(db.transactionDepth).to.equal(0);
    });
  });

  describe('imported files', () => {
    it('records and updates the outcome per source path', () => {
      db.recordImportedFile({ source_path: '/src/a.jpg', size: 10, mtime_ms: 1000.7, status: 'too_small', detail: '320x240' });
      expect(db.getImportedFile('/src/a.jpg')).to.include({ size: 10, mtime_ms: 1000, status: 'too_small', detail: '320x240' });

      const id = db.addMedia(video());
      db.recordImportedFile({ source_path: '/src/a.jpg', size: 20, mtime_ms: 2000, sha256: 'h', media_id: id, status: 'imported' });
      expect(db.getImportedFile('/src/a.jpg')).to.include({ size: 20, media_id: id, status: 'imported', detail: null });
      expect(db.getImportedFile('/src/other.jpg')).to.be.null;
    });

    it('rejects unknown statuses', () => {
      expect(() => db.recordImportedFile({ source_path: '/a', size: 1, mtime_ms: 1, status: 'maybe' }))
        .to.throw('Invalid import status');
    });

    it('keeps the record but clears the link when the media is deleted', () => {
      const id = db.addMedia(video());
      db.recordImportedFile({ source_path: '/src/a.mp4', size: 1, mtime_ms: 1, media_id: id, status: 'imported' });
      db.deleteMedia(id);
      expect(db.getImportedFile('/src/a.mp4').media_id).to.be.null;
    });
  });

  describe('settings', () => {
    it('returns the default for missing keys', () => {
      expect(db.getSetting('mode')).to.be.null;
      expect(db.getSetting('mode', 'video')).to.equal('video');
    });

    it('stores and overwrites JSON values', () => {
      db.setSetting('mode', 'image');
      db.setSetting('last', { id: 3 });
      db.setSetting('mode', 'video');

      expect(db.getSetting('mode')).to.equal('video');
      expect(db.getSetting('last')).to.deep.equal({ id: 3 });
    });
  });

  describe('stats', () => {
    it('counts media by kind and status, plus searches and ratings', () => {
      const a = db.addMedia(video({ source_id: 1 }));
      db.addMedia(video({ source_id: 2 }));
      db.addMedia({ kind: 'gif', source: 'local', source_id: 1 });
      db.addRating(a, 2);
      db.addSearch('pexels', 'ocean');

      const stats = db.getStats();
      expect(stats.media.video).to.deep.equal({ new: 1, kept: 1, skipped: 0 });
      expect(stats.media.gif.new).to.equal(1);
      expect(stats.media.image).to.deep.equal({ new: 0, kept: 0, skipped: 0 });
      expect(stats.searches).to.equal(1);
      expect(stats.ratings).to.equal(1);
    });
  });

  describe('duplicates and queries', () => {
    it('lists distinct queries per item, oldest first and case-insensitively', () => {
      const id = db.addMedia(video());
      for (const query of ['ocean', 'night city', 'Ocean']) db.addSearchResult(db.addSearch('pexels', query), id, 1);
      expect(db.getQueries(id)).to.deep.equal(['ocean', 'night city']);
      expect(db.getQueries(id + 1)).to.deep.equal([]);
    });

    it('marks a duplicate, moves its search results to the original and hides it from pending', () => {
      const original = db.addMedia(video({ source_id: 1, path: '/m/a.mp4' }));
      const copy = db.addMedia(video({ source_id: 2 }));
      const shared = db.addSearch('pexels', 'ocean');
      const other = db.addSearch('pexels', 'coast');
      db.addSearchResult(shared, original, 5);
      db.addSearchResult(shared, copy, 2);
      db.addSearchResult(other, copy, 7);

      db.markDuplicate(copy, original);

      expect(db.getMedia(copy).duplicate_of).to.equal(original);
      expect(db.getQueries(original)).to.deep.equal(['ocean', 'coast']);
      expect(db.getSearchResults(shared).map(media => [media.id, media.rank])).to.deep.equal([[original, 2]]);
      expect(db.findMedia({ downloaded: false })).to.deep.equal([]);
      expect(db.getStats()).to.include({ pending: 0, duplicates: 1 });
      expect(db.getStats().media.video.new).to.equal(1);
    });

    it('moves a duplicate\'s ratings, a keep synced from the other machine, to the original', () => {
      const original = db.addMedia(video({ source_id: 1, path: '/m/a.mp4' }));
      const copy = db.addMedia(video({ source_id: 2 }));
      db.db.prepare(`INSERT INTO ratings (media_id, rating, orientation, created_at, origin, final) VALUES (?, 2, 'landscape', CURRENT_TIMESTAMP, 'charon:4', 1)`).run(copy);
      db.setStatus(copy, 'kept');

      expect(db.markDuplicate(copy, original)).to.deep.equal({ id: original, path: '/m/a.mp4', status: 'new' });

      expect(db.getMedia(original).status).to.equal('kept');
      expect(db.getLatestRating(original)).to.include({ rating: 2, origin: 'charon:4' });
      expect(db.getMedia(copy).status).to.equal('new');
      expect(db.findMedia({ downloaded: false, status: 'kept' })).to.deep.equal([]);
    });

    it('replaces a repeated search\'s pending results and prunes pending items no search lists, keeping the rest', () => {
      const params = { kind: 'video' };
      const first = db.addSearch('pexels', 'ocean', params);
      const gone = db.addMedia(video({ source_id: 10 }));
      const both = db.addMedia(video({ source_id: 11 }));
      const downloaded = db.addMedia(video({ source_id: 12, path: '/m/12.mp4' }));
      const skipped = db.addMedia(video({ source_id: 13 }));
      db.addRating(skipped, 0);
      const elsewhere = db.addMedia(video({ source_id: 14 }));
      for (const id of [gone, both, downloaded, skipped]) db.addSearchResult(first, id, id);
      db.addSearchResult(db.addSearch('pexels', 'coast', params), elsewhere, 1);
      // Another search's parameters: a different search
      const portrait = db.addSearch('pexels', 'ocean', { kind: 'video', orientation: 'portrait' });
      db.addSearchResult(portrait, both, 1);
      const again = db.addSearch('pexels', 'ocean', params);
      db.addSearchResult(again, both, 1);

      expect(db.replaceSearchResults(again)).to.deep.equal({ replaced: 2, pruned: 1 });
      expect(db.getMedia(gone)).to.equal(null);
      expect(db.getQueries(downloaded)).to.deep.equal(['ocean']);
      expect(db.getMedia(skipped)).to.not.equal(null);
      expect(db.getMedia(elsewhere)).to.not.equal(null);
      expect(db.getSearchResults(portrait).map(media => media.id)).to.deep.equal([both]);
    });

    it('refuses self-references and items that were downloaded meanwhile', () => {
      const original = db.addMedia(video({ source_id: 1, path: '/m/a.mp4' }));
      const downloaded = db.addMedia(video({ source_id: 2, path: '/m/b.mp4' }));
      expect(() => db.markDuplicate(original, original)).to.throw('itself');
      expect(() => db.markDuplicate(downloaded, original)).to.throw('changed');
      expect(db.getMedia(downloaded).duplicate_of).to.be.null;
    });

    it('keeps a duplicate hidden after its original is deleted', () => {
      const original = db.addMedia(video({ source_id: 1, path: '/m/a.mp4' }));
      const copy = db.addMedia(video({ source_id: 2 }));
      db.markDuplicate(copy, original);
      db.deleteMedia(original);
      expect(db.findMedia({ downloaded: false })).to.deep.equal([]);
    });
  });

  describe('filters in any script', () => {
    it('matches tags, keywords and queries without regard to case beyond ASCII', () => {
      const id = db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.jpg', original_name: 'Été.jpg', tags: ['Ünïcode'] });
      db.addSearchResult(db.addSearch('pexels', 'Ørken'), id, 1);
      const ids = filters => db.findMedia(filters).map(media => media.id);
      expect(ids({ tags: ['ÜNÏCODE'] })).to.deep.equal([id]);
      expect(ids({ keywords: ['ÉTÉ'] })).to.deep.equal([id]);
      expect(ids({ keywords: ['ünï'] })).to.deep.equal([id]);
      expect(ids({ queries: ['ØRKEN'] })).to.deep.equal([id]);
      expect(ids({ keywords: ['ørk'] })).to.deep.equal([id]);
    });
  });

  describe('hangs', () => {
    it('counts the hangs on one copy of a file, starting again when the file changed, and forgets them', () => {
      const a = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/a.mp4' });
      const b = db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/b.mp4' });
      expect(db.recordHang(a, { size: 10, mtimeMs: 5 })).to.equal(1);
      expect(db.recordHang(a, { size: 10, mtimeMs: 5 })).to.equal(2);
      expect(db.recordHang(a, { size: 11, mtimeMs: 6 })).to.equal(1);
      expect(db.recordHang(a, { size: 11, mtimeMs: 6 })).to.equal(2);
      expect(db.recordHang(b)).to.equal(1);
      expect(db.hungMedia(2).map(row => [row.media_id, row.hangs, row.size, row.mtime_ms, row.path])).to.deep.equal([[a, 2, 11, 6, '/m/a.mp4']]);
      expect(db.hungMedia().map(row => row.media_id)).to.deep.equal([a, b]);
      expect(db.clearHangs([b, 99])).to.equal(1);
      expect(db.clearHangs()).to.equal(1);
      expect(db.hungMedia()).to.deep.equal([]);
      // Hangs a day apart count each as the first
      const day = 24 * 60 * 60_000;
      expect(db.recordHang(a, { size: 1, mtimeMs: 1 }, { now: 0 })).to.equal(1);
      expect(db.recordHang(a, { size: 1, mtimeMs: 1 }, { now: day - 1000 })).to.equal(2);
      expect(db.recordHang(a, { size: 1, mtimeMs: 1 }, { now: 3 * day })).to.equal(1);
      // A play through forgets a hang short of a drop, not a drop
      expect(db.clearPassingHang(a, 2)).to.equal(1);
      db.recordHang(a);
      db.recordHang(a);
      expect(db.clearPassingHang(a, 2)).to.equal(0);
      db.clearHangs();
      // Removing the item removes its hangs
      db.recordHang(b);
      db.db.prepare('DELETE FROM media WHERE id = ?').run(b);
      expect(db.db.prepare('SELECT COUNT(*) AS n FROM hangs').get().n).to.equal(0);
    });
  });

  describe('plays', () => {
    it('closes the plays a stopped daemon left open, at the next play or the last sample', () => {
      const a = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/a.mp4' });
      const b = db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/b.mp4' });
      const first = db.startPlay(a, 'DP-1');
      const second = db.startPlay(b, 'DP-1');
      const other = db.startPlay(a, 'HDMI-1');
      const ended = db.startPlay(b, 'HDMI-1');
      db.endPlay(ended, 7);
      const set = (id, at) => db.db.prepare('UPDATE plays SET started_at = ? WHERE id = ?').run(at, id);
      set(first, '2026-12-12T10:00:00Z');
      set(second, '2026-12-12T10:01:30Z');
      set(other, '2026-12-12T10:00:00Z');
      set(ended, '2026-12-12T10:00:45Z');
      db.addPlaybackSample(b, 30, 1);
      db.db.prepare("UPDATE playback_stats SET updated_at = '2026-12-12 10:02:00' WHERE media_id = ?").run(b);
      expect(db.closeOpenPlays()).to.equal(3);
      const seconds = id => db.db.prepare('SELECT seconds FROM plays WHERE id = ?').get(id).seconds;
      expect([seconds(first), seconds(second), seconds(other), seconds(ended)]).to.deep.equal([90, 30, 45, 7]);
      expect(db.closeOpenPlays()).to.equal(0);
    });
  });

  describe('orientationOf', () => {
    it('is portrait only when height exceeds width', () => {
      expect(orientationOf('1080x1920')).to.equal('portrait');
      expect(orientationOf('1920x1080')).to.equal('landscape');
      expect(orientationOf('1000x1000')).to.equal('landscape');
    });

    it('defaults to landscape for missing or malformed input', () => {
      expect(orientationOf(null)).to.equal('landscape');
      expect(orientationOf('wide')).to.equal('landscape');
    });
  });

  describe('close', () => {
    it('is safe to call twice', () => {
      db.close();
      expect(() => db.close()).to.not.throw();
    });
  });
});
