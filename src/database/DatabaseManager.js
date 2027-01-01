import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import fs from 'fs-extra';
import { randomBytes } from 'crypto';
import { colorShare } from '../library/colors.js';
import { whereSql } from '../library/where.js';
import { LOOK_PREFIX, looksWith } from '../library/looks.js';
import { tagsFor } from '../library/tags.js';

export const SCHEMA_VERSION = 22;
export const IMPORT_STATUSES = ['imported', 'duplicate', 'too_small', 'unsupported', 'failed'];
export const MEDIA_KINDS = ['image', 'video', 'gif'];
export const MEDIA_STATUSES = ['new', 'kept', 'skipped'];

// The order that makes a rating an item's latest: one a person gave before the default an import gives, whatever their
// times; then its time, then its origin (host, then seq), which both machines hold alike, so a tie in one second decides
// the same on each; the row id last, for ratings from before sync
const LATEST_RATING = "is_default, created_at DESC, substr(origin, 1, instr(origin, ':') - 1) DESC, CAST(substr(origin, instr(origin, ':') + 1) AS INTEGER) DESC, id DESC";

// findMedia's orders; items with nothing to sort by (unrated, never sampled playing) come last, newest first
export const MEDIA_ORDERS = {
  id: 'm.id',
  newest: 'm.id DESC',
  oldest: 'm.id',
  largest: 'COALESCE(m.width, 0) * COALESCE(m.height, 0) DESC, m.id DESC',
  rating: `(SELECT rating FROM ratings WHERE media_id = m.id ORDER BY ${LATEST_RATING} LIMIT 1) DESC NULLS LAST, m.id DESC`,
  played: 'COALESCE((SELECT MAX(started_at) FROM plays WHERE media_id = m.id), (SELECT strftime(\'%Y-%m-%dT%H:%M:%SZ\', updated_at) FROM playback_stats WHERE media_id = m.id)) DESC NULLS LAST, m.id DESC',
  cost: '(SELECT cpu_seconds / seconds FROM playback_stats WHERE media_id = m.id AND seconds > 0) DESC NULLS LAST, m.id DESC'
};

// mpv accepts playback speeds in this range
import { MIN_SPEED, MAX_SPEED } from './limits.js';
import { makeBackup } from './backup.js';

// Columns callers may write through addMedia/updateMedia; id, status and timestamps are managed here
const MEDIA_FIELDS = [
  'kind', 'source', 'source_id', 'path', 'original_name', 'width', 'height', 'duration',
  'sha256', 'speed', 'dim', 'tags', 'variants', 'author', 'page_url', 'duplicate_of', 'fps', 'bounce', 'preview_url'
];
// Changing any of these rebuilds an item's derived tags
const TAG_FIELDS = ['source', 'original_name', 'page_url', 'tags'];
const JSON_FIELDS = ['tags', 'variants'];

// MIGRATIONS[n] upgrades a database from schema version n to n + 1: SQL, or a function for data changes
const MIGRATIONS = [`
  CREATE TABLE media (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'gif')),
    source TEXT NOT NULL,
    source_id TEXT NOT NULL,
    path TEXT UNIQUE,
    original_name TEXT,
    width INTEGER,
    height INTEGER,
    duration REAL,
    sha256 TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'kept', 'skipped')),
    status_changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    speed REAL NOT NULL DEFAULT 1.0,
    tags TEXT NOT NULL DEFAULT '[]',
    variants TEXT NOT NULL DEFAULT '[]',
    author TEXT,
    page_url TEXT,
    added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (source, source_id)
  );

  CREATE INDEX idx_media_kind_status ON media (kind, status);

  CREATE TABLE ratings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id INTEGER NOT NULL REFERENCES media (id) ON DELETE CASCADE,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 0 AND 3),
    orientation TEXT NOT NULL CHECK (orientation IN ('landscape', 'portrait')),
    resolution TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX idx_ratings_media ON ratings (media_id, id);

  CREATE TABLE searches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    query TEXT NOT NULL,
    params TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE search_results (
    search_id INTEGER NOT NULL REFERENCES searches (id) ON DELETE CASCADE,
    media_id INTEGER NOT NULL REFERENCES media (id) ON DELETE CASCADE,
    rank INTEGER NOT NULL,
    PRIMARY KEY (search_id, media_id)
  );

  CREATE TABLE sequences (
    name TEXT PRIMARY KEY,
    value INTEGER NOT NULL
  );
`, `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`, `
  CREATE TABLE imported_files (
    source_path TEXT PRIMARY KEY,
    size INTEGER NOT NULL,
    mtime_ms INTEGER NOT NULL,
    sha256 TEXT,
    media_id INTEGER REFERENCES media (id) ON DELETE SET NULL,
    status TEXT NOT NULL CHECK (status IN ('imported', 'duplicate', 'too_small', 'unsupported', 'failed')),
    detail TEXT,
    checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`, `
  ALTER TABLE ratings ADD COLUMN previous_path TEXT;
  ALTER TABLE ratings ADD COLUMN rated_path TEXT;
`, `
  ALTER TABLE media ADD COLUMN dim INTEGER NOT NULL DEFAULT 0;
`, `
  -- No foreign key on purpose: removing the original must not make its duplicate downloadable again,
  -- and media ids are never reused (AUTOINCREMENT)
  ALTER TABLE media ADD COLUMN duplicate_of INTEGER;
`, database => {
  database.db.exec(`
    ALTER TABLE media ADD COLUMN fps REAL;

    -- Words from file names, page slugs and descriptions; the media.tags column keeps the source's own text
    CREATE TABLE media_tags (
      media_id INTEGER NOT NULL REFERENCES media (id) ON DELETE CASCADE,
      tag TEXT NOT NULL,
      origin TEXT NOT NULL,
      PRIMARY KEY (media_id, tag)
    );
    CREATE INDEX idx_media_tags_tag ON media_tags (tag);
  `);
  for (const { id } of database.db.prepare('SELECT id FROM media').all()) database.refreshTags(id);
}, `
  -- What playing an item costs, sampled by the daemon: wall seconds observed and the CPU seconds mpv used
  -- in them, plus the decoder mpv last reported ('no' is software decoding)
  CREATE TABLE playback_stats (
    media_id INTEGER PRIMARY KEY REFERENCES media (id) ON DELETE CASCADE,
    seconds REAL NOT NULL DEFAULT 0,
    cpu_seconds REAL NOT NULL DEFAULT 0,
    hwdec TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`, `
  -- Final ratings stay in the history but undo skips them: their file was purged, or undo --discard dropped them
  ALTER TABLE ratings ADD COLUMN final INTEGER NOT NULL DEFAULT 0;
  UPDATE ratings SET final = 1 WHERE media_id IN (SELECT id FROM media WHERE path IS NULL AND status = 'skipped');
`, `
  -- Whether a video plays backwards at its end and forwards again: 1 or 0 for the item, NULL follows display.video_loop
  ALTER TABLE media ADD COLUMN bounce INTEGER;
`, `
  -- The FFmpeg version a source file was probed with, so an unsupported one is probed again after an upgrade
  ALTER TABLE imported_files ADD COLUMN ffprobe_version TEXT;
`, `
  -- The query and keyword filters look up an item's searches, and removing an item its search and import records
  CREATE INDEX IF NOT EXISTS idx_search_results_media ON search_results (media_id);
  CREATE INDEX IF NOT EXISTS idx_imported_files_media ON imported_files (media_id);
`, `
  -- Each item a monitor showed, for backdrop history: when it began and how long it stayed (null while it plays)
  CREATE TABLE IF NOT EXISTS plays (
    id INTEGER PRIMARY KEY,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    monitor TEXT NOT NULL,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    seconds REAL
  );
  CREATE INDEX IF NOT EXISTS idx_plays_started ON plays (started_at);
  CREATE INDEX IF NOT EXISTS idx_plays_media ON plays (media_id);
`, `
  -- A small picture of a source's item from the search, shown by the web Search panel before it is downloaded
  ALTER TABLE media ADD COLUMN preview_url TEXT;
`, database => {
  // Rating sync (docs/specs/sync.md): a host id, the change log, and the entry that made each rating; every rating,
  // speed and bounce there is goes into the log, so the first exchange carries the whole history
  database.db.exec(`
    CREATE TABLE IF NOT EXISTS sync_log (
      host TEXT NOT NULL,
      seq INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('rating', 'undo', 'speed', 'bounce')),
      item TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      applied INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (host, seq)
    );
    CREATE INDEX IF NOT EXISTS idx_sync_log_item ON sync_log (item);
    ALTER TABLE ratings ADD COLUMN origin TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ratings_origin ON ratings (origin);
  `);
  database.syncHost();
  const media = new Map();
  const mediaOf = id => media.get(id) ?? media.set(id, database.getMedia(id)).get(id);
  const setOrigin = database.db.prepare('UPDATE ratings SET origin = ? WHERE id = ?');
  for (const rating of database.db.prepare('SELECT * FROM ratings ORDER BY id').all()) {
    const origin = database.logChange('rating', mediaOf(rating.media_id), ratingPayload(rating, mediaOf(rating.media_id), { backfill: true }), rating.created_at);
    if (origin) setOrigin.run(origin, rating.id);
  }
  for (const item of database.db.prepare('SELECT * FROM media WHERE speed != 1 OR bounce IS NOT NULL ORDER BY id').all().map(row => database.getMedia(row.id))) {
    if (item.speed !== 1) database.logChange('speed', item, { speed: item.speed }, item.updated_at);
    if (item.bounce !== null) database.logChange('bounce', item, { bounce: item.bounce }, item.updated_at);
  }
}, `
  -- Times mpv stopped answering while it played an item, with the file's size and mtime then: past HANGS_TO_DROP the
  -- daemon leaves the item out until the file changes or backdrop retry --hung
  CREATE TABLE IF NOT EXISTS hangs (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    hangs INTEGER NOT NULL,
    size INTEGER,
    mtime_ms INTEGER,
    last_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
`, database => {
  // The rating an import gives by itself (library.default_import_rating) counts only while nobody has rated the item.
  // Imports from before this are not marked: nothing tells them from ratings a person gave.
  const columns = database.db.prepare('PRAGMA table_info(ratings)').all().map(column => column.name);
  if (!columns.includes('is_default')) database.db.exec('ALTER TABLE ratings ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0');
  // Ones a newer machine sent before this one had the column; the next sync moves the files to their new status's folder
  const sent = database.db.prepare(`
    SELECT r.id, r.media_id FROM ratings r JOIN sync_log l ON r.origin = l.host || ':' || l.seq
    WHERE l.kind = 'rating' AND json_extract(l.payload, '$.default') = 1
  `).all();
  for (const { id, media_id: mediaId } of sent) {
    database.db.prepare('UPDATE ratings SET is_default = 1 WHERE id = ?').run(id);
    const status = database.statusOf(mediaId);
    if (status !== database.getMedia(mediaId).status) database.setStatus(mediaId, status);
  }
}, `
  -- Difference hashes of each item's picture (src/library/similar.js), for near duplicates; sha256 names the file they
  -- are of, so a replaced one is hashed again. Empty for a picture too plain to compare
  CREATE TABLE IF NOT EXISTS fingerprints (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    hashes TEXT NOT NULL,
    sha256 TEXT
  );
`, `
  -- What each item looks like in numbers (src/library/measure.js); motion and jerk are NULL for images, colors a JSON
  -- list, and sha256 names the file they are of
  CREATE TABLE IF NOT EXISTS measures (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    brightness REAL NOT NULL, contrast REAL NOT NULL, dark REAL NOT NULL, color REAL NOT NULL, detail REAL NOT NULL,
    motion REAL, jerk REAL, colors TEXT NOT NULL DEFAULT '[]', sha256 TEXT
  );
`, database => {
  // How symmetric each item is; NULL for one measured before, which is measured again (withoutMeasure)
  const columns = database.db.prepare('PRAGMA table_info(measures)').all().map(column => column.name);
  if (!columns.includes('symmetry')) database.db.exec('ALTER TABLE measures ADD COLUMN symmetry REAL');
}, database => {
  // How much of each item every color covers, a JSON object (src/library/colors.js); NULL for one measured before, as above
  const columns = database.db.prepare('PRAGMA table_info(measures)').all().map(column => column.name);
  if (!columns.includes('shares')) database.db.exec('ALTER TABLE measures ADD COLUMN shares TEXT');
}, database => {
  // How many times a second a video flashes; NULL for an image, and for a video measured before, as above
  const columns = database.db.prepare('PRAGMA table_info(measures)').all().map(column => column.name);
  if (!columns.includes('flashes')) database.db.exec('ALTER TABLE measures ADD COLUMN flashes REAL');
}];

// The item an entry of the sync log names on every machine: SOURCE:SOURCE_ID, or sha256:HASH for a local import (its
// source id is this machine's own); null for one with neither, which is not synced
export function syncItem(media) {
  if (!media) return null;
  if (media.source !== 'local') return `${media.source}:${media.source_id}`;
  return media.sha256 ? `sha256:${media.sha256}` : null;
}

// The source fields another machine needs to make a row for an item it lacks
export const SYNCED_MEDIA_FIELDS = ['kind', 'source', 'source_id', 'width', 'height', 'duration', 'sha256', 'tags', 'variants', 'author', 'page_url', 'preview_url', 'original_name'];

export function ratingPayload(rating, media, { backfill = false, isDefault = false } = {}) {
  return {
    rating: rating.rating, orientation: rating.orientation ?? null, resolution: rating.resolution ?? null,
    media: Object.fromEntries(SYNCED_MEDIA_FIELDS.filter(field => media[field] !== undefined).map(field => [field, media[field]])),
    ...(backfill ? { backfill: true } : {}),
    ...(isDefault ? { default: true } : {})
  };
}

// Now, as SQLite's CURRENT_TIMESTAMP writes it (UTC, to the second)
export function sqlNow(date = new Date()) {
  return date.toISOString().replace('T', ' ').slice(0, 19);
}

// The plays kept for backdrop history: the newest this many
export const PLAYS_KEPT = 5000;

export function orientationOf(resolution) {
  const match = /^(\d+)x(\d+)$/.exec(resolution || '');
  if (!match) {
    return 'landscape';
  }
  return Number(match[2]) > Number(match[1]) ? 'portrait' : 'landscape';
}

function statusForRating(rating) {
  return rating === 0 ? 'skipped' : 'kept';
}

function serialize(field, value) {
  if (field === 'bounce') return typeof value === 'boolean' ? Number(value) : null;
  return JSON_FIELDS.includes(field) ? JSON.stringify(value ?? []) : value ?? null;
}

function parseMedia(row) {
  if (!row) {
    return null;
  }
  const media = { ...row };
  for (const field of JSON_FIELDS) {
    media[field] = JSON.parse(media[field]);
  }
  if ('bounce' in media) media.bounce = media.bounce === null ? null : Boolean(media.bounce);
  return media;
}

// Hangs further apart than this count apart, each the first
export const HANG_WINDOW_MS = 24 * 60 * 60_000;

export class DatabaseManager {
  constructor() {
    this.db = null;
    this.dbPath = null;
    this.transactionDepth = 0;
    // What the start did about a backup before a migration: { path } or { error }, for the log
    this.migrationBackup = null;
  }

  initialize(dbPath, { backupKeep } = {}) {
    this.dbPath = dbPath;

    try {
      if (dbPath !== ':memory:') {
        fs.ensureDirSync(path.dirname(dbPath));
      }

      this.db = new DatabaseSync(dbPath);
      this.db.exec('PRAGMA foreign_keys = ON');
      this.db.exec('PRAGMA busy_timeout = 5000');
      // lower() for every script: SQLite's folds ASCII only, so a filter for 'Ünïcode' missed 'ünïcode'
      this.db.function('fold', { deterministic: true }, value => (value === null || value === undefined ? value : String(value).toLowerCase()));
      this.db.function('color_share', { deterministic: true }, (shares, colors) => colorShare(shares === null ? null : JSON.parse(shares), colors));
      if (dbPath !== ':memory:') {
        this.db.exec('PRAGMA journal_mode = WAL');
      }

      this.backupBeforeMigrating(backupKeep);
      this.migrate();
    } catch (error) {
      throw new Error(`Failed to initialize database: ${error.message}`);
    }
  }

  // A failed one (a full disk) does not stop the migration, which is transactional: backdrop would not run at all
  backupBeforeMigrating(keep) {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get();
    if (this.dbPath === ':memory:' || version === 0 || version >= SCHEMA_VERSION) return;
    try {
      const made = makeBackup(this.db, this.dbPath, { version, keep });
      if (made) this.migrationBackup = { path: made };
    } catch (error) {
      this.migrationBackup = { error: error.message };
    }
  }

  migrate() {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get();

    if (version > SCHEMA_VERSION) {
      throw new Error(`Database schema v${version} is newer than this version of backdrop supports (v${SCHEMA_VERSION})`);
    }
    for (let next = version; next < SCHEMA_VERSION; next++) {
      this.transaction(() => {
        // Another process may have migrated it while this one waited for the write lock
        if (this.db.prepare('PRAGMA user_version').get().user_version > next) return;
        const step = MIGRATIONS[next];
        if (typeof step === 'function') step(this);
        else this.db.exec(step);
        this.db.exec(`PRAGMA user_version = ${next + 1}`);
      });
    }
  }

  // Nested calls join the outermost transaction through savepoints
  // The depth goes down only once the COMMIT or RELEASE went through: one that fails (disk full, I/O, busy) rolls back
  // like any other failure, and the transaction never stays open holding the write lock
  transaction(fn) {
    const outermost = this.transactionDepth === 0;
    const savepoint = `sp${this.transactionDepth}`;
    this.db.exec(outermost ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepoint}`);
    this.transactionDepth++;
    try {
      const result = fn();
      this.db.exec(outermost ? 'COMMIT' : `RELEASE ${savepoint}`);
      this.transactionDepth--;
      return result;
    } catch (error) {
      this.transactionDepth--;
      try {
        if (outermost) {
          // A failed COMMIT can end it by itself. Node before 22.16 does not say (undefined): then SQLite does
          if (this.db.isTransaction !== false) this.db.exec('ROLLBACK');
        } else {
          this.db.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
        }
      } catch (rollback) {
        // The first error is the one that says what went wrong
        if (!/no transaction is active/.test(rollback.message)) error.rollback = rollback.message;
      }
      throw error;
    }
  }

  // This database's id in the sync log, made once
  syncHost() {
    let host = this.getSetting('sync.host');
    if (!host) {
      host = randomBytes(6).toString('hex');
      this.setSetting('sync.host', host);
    }
    return host;
  }

  // Every key the sync log may have an item under: its own, its content hash (a file imported on one machine and
  // downloaded on the other), those its ratings came under, and its duplicates'
  syncItems(id) {
    const rows = this.db.prepare('SELECT source, source_id, sha256 FROM media WHERE id = ? OR duplicate_of = ?').all(id, id);
    const rated = this.db.prepare(`SELECT DISTINCT l.item FROM ratings r
      JOIN sync_log l ON l.host = substr(r.origin, 1, instr(r.origin, ':') - 1) AND l.seq = CAST(substr(r.origin, instr(r.origin, ':') + 1) AS INTEGER)
      WHERE r.media_id = ?`).all(id);
    return [...new Set([...rows.flatMap(row => [syncItem(row), row.sha256 ? `sha256:${row.sha256}` : null]), ...rated.map(row => row.item)].filter(Boolean))];
  }

  // When a change made here to an item happens: now, or a second past the newest change to it already logged, when
  // a clock running behind the other machine's would put this one before it
  changeTime(media) {
    const now = sqlNow();
    const items = syncItem(media) ? this.syncItems(media.id) : [];
    const newest = items.length ? this.db.prepare(`SELECT MAX(created_at) AS at FROM sync_log WHERE item IN (${items.map(() => '?').join(', ')})`).get(...items)?.at : null;
    if (!newest || newest < now) return now;
    return sqlNow(new Date(Date.parse(`${newest.replace(' ', 'T')}Z`) + 1000));
  }

  // Adds a change made here to the sync log (docs/specs/sync.md); returns its HOST:SEQ, or null for an item that is
  // not synced (a local import not yet hashed)
  logChange(kind, media, payload, createdAt = this.changeTime(media)) {
    const item = syncItem(media);
    if (!item) return null;
    const host = this.syncHost();
    // Past any entry of this host already in the log: a database restored from a backup gets back from the other
    // machine the entries it made after that backup, and must not number new ones the same
    let seq = this.nextSequence('sync');
    const highest = this.db.prepare('SELECT MAX(seq) AS seq FROM sync_log WHERE host = ?').get(host)?.seq ?? 0;
    if (seq <= highest) {
      seq = highest + 1;
      this.db.prepare("UPDATE sequences SET value = ? WHERE name = 'sync'").run(seq);
    }
    this.db.prepare('INSERT INTO sync_log (host, seq, kind, item, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(host, seq, kind, item, JSON.stringify(payload), createdAt);
    return `${host}:${seq}`;
  }

  // Returns the next value of a named counter; values are never reused, even after rows are deleted
  nextSequence(name) {
    return this.db.prepare(`
      INSERT INTO sequences (name, value) VALUES (?, 1)
      ON CONFLICT (name) DO UPDATE SET value = value + 1
      RETURNING value
    `).get(name).value;
  }

  addMedia(item) {
    if (!MEDIA_KINDS.includes(item.kind)) {
      throw new Error(`Invalid media kind: ${item.kind}`);
    }
    if (!item.source || item.source_id === undefined || item.source_id === null) {
      throw new Error('Media requires source and source_id');
    }
    if (item.speed !== undefined) {
      this.validateSpeed(item.speed);
    }

    const fields = MEDIA_FIELDS.filter(field => item[field] !== undefined);
    const values = fields.map(field => field === 'source_id' ? String(item[field]) : serialize(field, item[field]));

    const result = this.db.prepare(`
      INSERT INTO media (${fields.join(', ')})
      VALUES (${fields.map(() => '?').join(', ')})
    `).run(...values);

    const id = Number(result.lastInsertRowid);
    this.refreshTags(id);
    return id;
  }

  // Inserts a media item or refreshes the source metadata of an existing one,
  // leaving local state and measured dimensions of downloaded files untouched
  upsertMedia(item) {
    const existing = this.getMediaBySource(item.source, item.source_id);
    if (!existing) {
      return this.addMedia(item);
    }

    const metadata = {};
    for (const field of ['width', 'height', 'duration', 'tags', 'variants', 'author', 'page_url', 'preview_url']) {
      if (existing.path && ['width', 'height', 'duration'].includes(field)) continue;
      if (item[field] !== undefined) {
        metadata[field] = item[field];
      }
    }
    // What a download measured holds over what the source lists (DownloadCommand.fetchFitting): the size of a variant, and
    // the length, which they share
    const measured = (existing.variants ?? []).filter(variant => variant.measured);
    if (measured.length && metadata.variants) {
      metadata.variants = metadata.variants.map(variant => measured.find(item => item.url === variant.url) ?? variant);
    }
    const length = measured.find(variant => variant.duration !== undefined)?.duration;
    if (length !== undefined && metadata.duration !== undefined) metadata.duration = length;
    this.updateMedia(existing.id, metadata);
    return existing.id;
  }

  updateMedia(id, changes) {
    const fields = Object.keys(changes);
    const invalid = fields.filter(field => !MEDIA_FIELDS.includes(field));
    if (invalid.length) {
      throw new Error(`Cannot update media fields: ${invalid.join(', ')}`);
    }
    if (changes.speed !== undefined) {
      this.validateSpeed(changes.speed);
    }
    if (changes.dim !== undefined) {
      this.validateDim(changes.dim);
    }
    if (!fields.length) {
      return;
    }

    const assignments = fields.map(field => `${field} = ?`).join(', ');
    const values = fields.map(field => serialize(field, changes[field]));
    this.db.prepare(`
      UPDATE media SET ${assignments}, updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(...values, id);
    if (fields.some(field => TAG_FIELDS.includes(field))) this.refreshTags(id);
  }

  // Rebuilds the tags derived from an item's name, page and description
  refreshTags(id) {
    const media = this.getMedia(id);
    if (!media) return;
    this.transaction(() => {
      this.db.prepare("DELETE FROM media_tags WHERE media_id = ? AND origin <> 'look'").run(id);
      const insert = this.db.prepare('INSERT INTO media_tags (media_id, tag, origin) VALUES (?, ?, ?)');
      for (const { tag, origin } of tagsFor(media)) insert.run(id, tag, origin);
    });
  }

  // Tag words in the order they were derived: file name, then page, then description, and what it looks like last (look:dark)
  getTags(id) {
    return this.db.prepare("SELECT tag FROM media_tags WHERE media_id = ? ORDER BY origin = 'look', rowid").all(id).map(row => row.tag);
  }

  getMedia(id) {
    return parseMedia(this.db.prepare('SELECT * FROM media WHERE id = ?').get(id));
  }

  getMediaBySource(source, sourceId) {
    return parseMedia(this.db.prepare('SELECT * FROM media WHERE source = ? AND source_id = ?')
      .get(source, String(sourceId)));
  }

  getMediaByPath(filePath) {
    return parseMedia(this.db.prepare('SELECT * FROM media WHERE path = ?').get(filePath));
  }

  getMediaBySha256(sha256) {
    return parseMedia(this.db.prepare('SELECT * FROM media WHERE sha256 = ?').get(sha256));
  }

  // Filters: kind, status, source, minWidth/minHeight (resolution floor), minRating, tags (all must match),
  // queries (a search with any of them returned the item, exact apart from case), keywords,
  // orientation (rated on a monitor of that orientation), downloaded, limit.
  // downloaded: false leaves out items whose download turned out to duplicate another item.
  // Media matching filters (see mediaConditions), ordered by filters.order (MEDIA_ORDERS, id by default), at most
  // filters.limit from filters.offset
  findMedia(filters = {}) {
    const { conditions, params } = this.mediaConditions(filters);
    let query = 'SELECT m.* FROM media m';
    if (conditions.length) {
      query += ` WHERE ${conditions.join(' AND ')}`;
    }
    if (filters.order !== undefined && !Object.hasOwn(MEDIA_ORDERS, filters.order)) {
      throw new Error(`Unknown media order: ${filters.order}`);
    }
    query += ` ORDER BY ${MEDIA_ORDERS[filters.order ?? 'id']}`;
    if (filters.limit) {
      query += ' LIMIT ?';
      params.push(filters.limit);
      if (filters.offset) {
        query += ' OFFSET ?';
        params.push(filters.offset);
      }
    }

    return this.db.prepare(query).all(...params).map(parseMedia);
  }

  // How many media findMedia would give for filters, without limit
  countMedia(filters = {}) {
    const { conditions, params } = this.mediaConditions(filters);
    const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
    return Number(this.db.prepare(`SELECT COUNT(*) AS count FROM media m${where}`).get(...params).count);
  }

  // The WHERE conditions for findMedia's filters: kind, status and source (a value or list), minWidth, minHeight,
  // downloaded, excludeLocal, tags, queries, keywords, where (src/library/where.js), minRating and
  // orientation
  mediaConditions(filters) {
    const conditions = [];
    const params = [];

    for (const [filter, column] of [['kind', 'kind'], ['status', 'status'], ['source', 'source']]) {
      if (filters[filter] !== undefined) {
        const values = [].concat(filters[filter]);
        conditions.push(`m.${column} IN (${values.map(() => '?').join(', ')})`);
        params.push(...values);
      }
    }
    if (filters.minWidth) {
      conditions.push('m.width >= ?');
      params.push(filters.minWidth);
    }
    if (filters.minHeight) {
      conditions.push('m.height >= ?');
      params.push(filters.minHeight);
    }
    if (filters.downloaded !== undefined) {
      conditions.push(filters.downloaded ? 'm.path IS NOT NULL' : 'm.path IS NULL AND m.duplicate_of IS NULL');
    }
    if (filters.excludeLocal) conditions.push("m.source <> 'local'");
    for (const tag of filters.tags ?? []) {
      conditions.push('EXISTS (SELECT 1 FROM media_tags t WHERE t.media_id = m.id AND t.tag = fold(?))');
      params.push(tag);
    }
    if (filters.queries?.length) {
      conditions.push(`EXISTS (SELECT 1 FROM search_results sr JOIN searches s ON s.id = sr.search_id
        WHERE sr.media_id = m.id AND fold(s.query) IN (${filters.queries.map(() => 'fold(?)').join(', ')}))`);
      params.push(...filters.queries);
    }
    for (const text of filters.where ?? []) {
      const condition = whereSql(text);
      conditions.push(condition.sql);
      params.push(...condition.params);
    }
    for (const keyword of filters.keywords ?? []) {
      conditions.push(`(instr(fold(COALESCE(m.original_name, '')), fold(?)) > 0
        OR instr(fold(m.tags), fold(?)) > 0 OR EXISTS (
          SELECT 1 FROM media_tags t WHERE t.media_id = m.id AND t.origin <> 'look' AND instr(t.tag, fold(?)) > 0) OR EXISTS (
          SELECT 1 FROM search_results sr JOIN searches s ON s.id = sr.search_id
          WHERE sr.media_id = m.id AND instr(fold(s.query), fold(?)) > 0))`);
      params.push(keyword, keyword, keyword, keyword);
    }
    if (filters.minRating !== undefined || filters.orientation !== undefined) {
      const ratingConditions = ['r.media_id = m.id'];
      if (filters.minRating !== undefined) {
        ratingConditions.push('r.rating >= ?');
        params.push(filters.minRating);
      }
      if (filters.orientation !== undefined) {
        ratingConditions.push('r.orientation = ?');
        params.push(filters.orientation);
      }
      // Only the latest rating counts, so an item re-rated lower drops out of higher filters; latest by when it was
      // made, as for the status, since a synced rating gets a higher id than a newer one here
      ratingConditions.push(`r.id = (SELECT id FROM ratings WHERE media_id = m.id ORDER BY ${LATEST_RATING} LIMIT 1)`);
      conditions.push(`EXISTS (SELECT 1 FROM ratings r WHERE ${ratingConditions.join(' AND ')})`);
    }
    return { conditions, params };
  }

  deleteMedia(id) {
    this.db.prepare('DELETE FROM media WHERE id = ?').run(id);
  }

  validateSpeed(speed) {
    if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < MIN_SPEED || speed > MAX_SPEED) {
      throw new Error(`Speed must be a number between ${MIN_SPEED} and ${MAX_SPEED}`);
    }
  }

  // log: false for a change from another machine, already in the log
  setSpeed(id, speed, { log = true } = {}) {
    this.transaction(() => {
      this.updateMedia(id, { speed });
      if (log) this.logChange('speed', this.getMedia(id), { speed });
    });
  }

  // 0 (full brightness) to 100 (black); applied as mpv contrast -dim
  validateDim(dim) {
    if (!Number.isInteger(dim) || dim < 0 || dim > 100) {
      throw new Error('Dim must be a whole number from 0 to 100');
    }
  }

  setDim(id, dim) {
    this.updateMedia(id, { dim });
  }

  // true or false for the item, null to follow display.video_loop
  setBounce(id, bounce, { log = true } = {}) {
    if (bounce !== null && typeof bounce !== 'boolean') throw new Error('Bounce must be true, false or null');
    this.transaction(() => {
      this.updateMedia(id, { bounce });
      if (log) this.logChange('bounce', this.getMedia(id), { bounce });
    });
  }

  // Whether any item bounces on its own, so the daemon looks ahead for bounces with display.video_loop: loop
  hasBounceOverrides() {
    return Boolean(this.db.prepare('SELECT 1 FROM media WHERE bounce = 1 LIMIT 1').get());
  }

  // rating 0 skips the item, 1-3 keeps it; status follows the latest rating. isDefault: an import gave it, not a
  // person, so any other rating of the item here or on the other machine goes before it (LATEST_RATING)
  addRating(mediaId, rating, resolution = null, { previousPath = null, ratedPath = null, isDefault = false } = {}) {
    if (!Number.isInteger(rating) || rating < 0 || rating > 3) {
      throw new Error('Rating must be an integer from 0 to 3');
    }
    if (!this.getMedia(mediaId)) {
      throw new Error(`Media ${mediaId} not found`);
    }

    return this.transaction(() => {
      const createdAt = this.changeTime(this.getMedia(mediaId));
      const fields = { rating, orientation: orientationOf(resolution), resolution };
      const origin = this.logChange('rating', this.getMedia(mediaId), ratingPayload(fields, this.getMedia(mediaId), { isDefault }), createdAt);
      const result = this.db.prepare(`
        INSERT INTO ratings (media_id, rating, orientation, resolution, previous_path, rated_path, created_at, origin, is_default)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(mediaId, rating, fields.orientation, resolution, previousPath, ratedPath, createdAt, origin, isDefault ? 1 : 0);

      this.setStatus(mediaId, this.statusOf(mediaId));
      return Number(result.lastInsertRowid);
    });
  }

  // The rating that decides an item's status: its latest (LATEST_RATING), wherever it was made, as statusOf
  // takes it; except leaves one rating out (the one undo takes back)
  getLatestRating(mediaId, { except = null } = {}) {
    return this.db.prepare(`SELECT * FROM ratings WHERE media_id = ? AND id IS NOT ? ORDER BY ${LATEST_RATING} LIMIT 1`).get(mediaId, except) ?? null;
  }

  // The status an item's ratings give: its latest (LATEST_RATING), wherever it was made; new with none.
  // except: as it would be without that rating
  statusOf(mediaId, { except = null } = {}) {
    const latest = this.getLatestRating(mediaId, { except });
    return latest ? statusForRating(latest.rating) : 'new';
  }

  // Every item's latest rating, as a Map of media id to 0-3 (display.rating_weights)
  latestRatings() {
    const rows = this.db.prepare(`SELECT r.media_id, r.rating FROM ratings r WHERE r.id = (SELECT id FROM ratings WHERE media_id = r.media_id ORDER BY ${LATEST_RATING} LIMIT 1)`).all();
    return new Map(rows.map(row => [row.media_id, row.rating]));
  }

  // The latest rating undo can act on; final ratings are skipped, and so are the ones an import gave by itself
  getLastRating() {
    return this.db.prepare('SELECT * FROM ratings WHERE final = 0 AND is_default = 0 ORDER BY id DESC LIMIT 1').get() ?? null;
  }

  // Takes one rating, or every rating of an item, out of undo's reach without changing the item
  finalizeRating(ratingId) {
    this.db.prepare('UPDATE ratings SET final = 1 WHERE id = ?').run(ratingId);
  }

  finalizeRatings(mediaId) {
    this.db.prepare('UPDATE ratings SET final = 1 WHERE media_id = ?').run(mediaId);
  }

  // Files moved from one folder to another (the inbox leaving the cache): recorded rating paths in it, where undo
  // puts a file back, point at the new folder. Returns the number of ratings changed.
  relocateRatingPaths(fromDir, toDir) {
    const prefix = path.join(fromDir, path.sep);
    let changed = 0;
    for (const column of ['previous_path', 'rated_path']) {
      changed += Number(this.db.prepare(
        `UPDATE ratings SET ${column} = ? || substr(${column}, ?) WHERE substr(${column}, 1, ?) = ?`
      ).run(path.join(toDir, path.sep), prefix.length + 1, prefix.length, prefix).changes);
    }
    return changed;
  }

  // After a file is renamed (download --upgrade changing the extension), points recorded rating paths with
  // the old name at the new one, so undo still finds the file and restores it under its current name
  renameRatingPaths(mediaId, oldName, newName) {
    const rename = recorded => (recorded && path.basename(recorded) === oldName ? path.join(path.dirname(recorded), newName) : recorded);
    const update = this.db.prepare('UPDATE ratings SET previous_path = ?, rated_path = ? WHERE id = ?');
    for (const rating of this.db.prepare('SELECT id, previous_path, rated_path FROM ratings WHERE media_id = ?').all(mediaId)) {
      update.run(rename(rating.previous_path), rename(rating.rated_path), rating.id);
    }
  }

  // Removes the most recent rating undo can act on and restores the item's previous status.
  // Returns { rating, media } so the caller can move the file back, or null if nothing to undo.
  undoLastRating(expectedId = null) {
    return this.transaction(() => {
      const rating = this.getLastRating();
      if (expectedId !== null && rating?.id !== expectedId) {
        throw new Error('Rating changed while undoing; try again');
      }
      if (!rating) {
        return null;
      }

      this.db.prepare('DELETE FROM ratings WHERE id = ?').run(rating.id);
      if (rating.origin) this.logChange('undo', this.getMedia(rating.media_id), { origin: rating.origin });
      this.setStatus(rating.media_id, this.statusOf(rating.media_id));

      return { rating: { ...rating }, media: this.getMedia(rating.media_id) };
    });
  }

  setStatus(mediaId, status) {
    if (!MEDIA_STATUSES.includes(status)) {
      throw new Error(`Invalid media status: ${status}`);
    }
    this.db.prepare(`
      UPDATE media
      SET status = ?, status_changed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(status, mediaId);
  }

  // Skipped items still holding a file whose status is older than the trash retention period
  // Items whose file sits directly in a folder (not below it)
  findMediaInFolder(folder) {
    const prefix = path.join(folder, path.sep);
    return this.db.prepare('SELECT * FROM media WHERE substr(path, 1, ?) = ? ORDER BY id').all(prefix.length, prefix)
      .map(parseMedia).filter(media => path.dirname(media.path) === path.resolve(folder));
  }

  getExpiredTrash(days) {
    return this.db.prepare(`
      SELECT * FROM media
      WHERE status = 'skipped' AND path IS NOT NULL AND status_changed_at <= datetime('now', ?)
      ORDER BY id
    `).all(`-${Number(days)} days`).map(parseMedia);
  }

  addSearch(source, query, params = {}) {
    const result = this.db.prepare('INSERT INTO searches (source, query, params) VALUES (?, ?, ?)')
      .run(source, query, JSON.stringify(params));
    return Number(result.lastInsertRowid);
  }

  // After a complete run of a search: earlier runs of the same search (source, query and params) give up their results
  // for pending items, which this one has afresh, and pending items no search lists any more are deleted. A downloaded
  // or rated item keeps every query that found it, which --query filters by. Kept out: an item with a file,
  // a rating (a skip keeps it from coming back; a synced keep queues it), a duplicate mark (it hides the copy) or a
  // source of local. The earlier runs' rows stay, for stats. Returns { replaced, pruned }.
  replaceSearchResults(searchId) {
    return this.transaction(() => {
      const search = this.db.prepare('SELECT source, query, params FROM searches WHERE id = ?').get(searchId);
      if (!search) return { replaced: 0, pruned: 0 };
      const replaced = this.db.prepare(`
        DELETE FROM search_results WHERE search_id IN (
          SELECT id FROM searches WHERE source = ? AND query = ? AND params = ? AND id != ?
        ) AND media_id IN (
          SELECT id FROM media WHERE path IS NULL AND NOT EXISTS (SELECT 1 FROM ratings r WHERE r.media_id = media.id)
        )
      `).run(search.source, search.query, search.params, searchId).changes;
      const pruned = this.db.prepare(`
        DELETE FROM media WHERE path IS NULL AND source != 'local' AND duplicate_of IS NULL
          AND NOT EXISTS (SELECT 1 FROM search_results sr WHERE sr.media_id = media.id)
          AND NOT EXISTS (SELECT 1 FROM ratings r WHERE r.media_id = media.id)
          AND NOT EXISTS (SELECT 1 FROM media d WHERE d.duplicate_of = media.id)
      `).run().changes;
      return { replaced, pruned };
    });
  }

  // A search and its results
  deleteSearch(id) {
    this.db.prepare('DELETE FROM search_results WHERE search_id = ?').run(id);
    this.db.prepare('DELETE FROM searches WHERE id = ?').run(id);
  }

  addSearchResult(searchId, mediaId, rank) {
    this.db.prepare(`
      INSERT INTO search_results (search_id, media_id, rank) VALUES (?, ?, ?)
      ON CONFLICT (search_id, media_id) DO UPDATE SET rank = excluded.rank
    `).run(searchId, mediaId, rank);
  }

  // Records that a pending item's download matched an existing item, so it is not fetched again,
  // and moves its search results to that item so the original keeps every query that found it. Its ratings move too
  // (a keep synced from the other machine made the row and queued the download): the original's status follows from
  // them as a rating there would. Returns the original as it was before ({ id, path, status }), for its file.
  markDuplicate(mediaId, originalId) {
    if (mediaId === originalId) throw new Error('An item cannot duplicate itself');
    return this.transaction(() => {
      const media = this.getMedia(mediaId);
      const original = this.getMedia(originalId);
      if (!media || media.path || !original) throw new Error('Media changed during download');
      this.updateMedia(mediaId, { duplicate_of: originalId });
      if (this.db.prepare('UPDATE ratings SET media_id = ? WHERE media_id = ?').run(originalId, mediaId).changes) {
        const status = this.statusOf(originalId);
        if (status !== original.status) this.setStatus(originalId, status);
        if (media.status !== 'new') this.setStatus(mediaId, 'new');
      }
      this.db.prepare(`
        INSERT INTO search_results (search_id, media_id, rank)
        SELECT search_id, ?, rank FROM search_results WHERE media_id = ?
        ON CONFLICT (search_id, media_id) DO UPDATE SET rank = MIN(rank, excluded.rank)
      `).run(originalId, mediaId);
      this.db.prepare('DELETE FROM search_results WHERE media_id = ?').run(mediaId);
      return { id: original.id, path: original.path, status: original.status };
    });
  }

  // Distinct search queries that returned an item, oldest first
  getQueries(mediaId) {
    return this.db.prepare(`
      SELECT s.query FROM search_results sr JOIN searches s ON s.id = sr.search_id
      WHERE sr.media_id = ?
      GROUP BY fold(s.query)
      ORDER BY MIN(s.id)
    `).all(mediaId).map(row => row.query);
  }

  // Items with a file that each search query found, by lower-cased query, and how many distinct items
  // that is across all queries; kinds limits both to those kinds
  getDownloadedByQuery(kinds = null) {
    const kindFilter = kinds ? ` AND m.kind IN (${kinds.map(() => '?').join(', ')})` : '';
    const params = kinds ?? [];
    const from = `FROM search_results r JOIN searches s ON s.id = r.search_id JOIN media m ON m.id = r.media_id
      WHERE m.path IS NOT NULL AND m.duplicate_of IS NULL${kindFilter}`;
    const rows = this.db.prepare(`SELECT fold(s.query) AS query, COUNT(DISTINCT m.id) AS count ${from} GROUP BY fold(s.query)`)
      .all(...params);
    const { total } = this.db.prepare(`SELECT COUNT(DISTINCT m.id) AS total ${from}`).get(...params);
    return { byQuery: new Map(rows.map(row => [row.query, row.count])), total };
  }

  // The most common tags of downloaded items, as [{ tag, count }], most common first (the library page's filter,
  // `backdrop tags`, stats). limit null for all; prefix: only tags starting with it; kinds and statuses narrow the
  // items counted (the playable ones: status ['new', 'kept'])
  getTagCounts(limit = 100, { prefix, kinds, statuses, looks = true } = {}) {
    const conditions = ['m.path IS NOT NULL', ...(looks ? [] : ["t.origin <> 'look'"])];
    const params = [];
    if (prefix) {
      conditions.push("t.tag LIKE ? ESCAPE '\\'");
      params.push(`${String(prefix).toLowerCase().replace(/[\\%_]/g, '\\$&')}%`);
    }
    if (kinds?.length) {
      conditions.push(`m.kind IN (${kinds.map(() => '?').join(', ')})`);
      params.push(...kinds);
    }
    if (statuses?.length) {
      conditions.push(`m.status IN (${statuses.map(() => '?').join(', ')})`);
      params.push(...statuses);
    }
    return this.db.prepare(`
      SELECT t.tag, COUNT(*) AS count FROM media_tags t JOIN media m ON m.id = t.media_id
      WHERE ${conditions.join(' AND ')} GROUP BY t.tag ORDER BY count DESC, t.tag${limit === null ? '' : ' LIMIT ?'}
    `).all(...params, ...(limit === null ? [] : [limit])).map(row => ({ tag: row.tag, count: Number(row.count) }));
  }

  // Distinct queries of every saved search, oldest first
  getSearchQueries() {
    return this.db.prepare('SELECT query FROM searches GROUP BY fold(query) ORDER BY MIN(id)').all().map(row => row.query);
  }

  getSearchResults(searchId) {
    return this.db.prepare(`
      SELECT m.*, sr.rank FROM search_results sr
      JOIN media m ON m.id = sr.media_id
      WHERE sr.search_id = ?
      ORDER BY sr.rank
    `).all(searchId).map(parseMedia);
  }

  // One more time mpv stopped answering on an item whose files are now { size, mtimeMs } (null when unknown): the count
  // starts again when they changed since the last one, or when that was longer than withinMs ago (most hangs are the
  // driver's, at random, and two months apart say nothing about the item). Returns the count.
  recordHang(mediaId, { size = null, mtimeMs = null } = {}, { withinMs = HANG_WINDOW_MS, now = Date.now() } = {}) {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT * FROM hangs WHERE media_id = ?').get(mediaId);
      const recent = row && now - Date.parse(row.last_at) < withinMs;
      const same = recent && row.size === size && row.mtime_ms === mtimeMs;
      const hangs = same ? row.hangs + 1 : 1;
      this.db.prepare(`
        INSERT INTO hangs (media_id, hangs, size, mtime_ms, last_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (media_id) DO UPDATE SET hangs = excluded.hangs, size = excluded.size, mtime_ms = excluded.mtime_ms, last_at = excluded.last_at
      `).run(mediaId, hangs, size, mtimeMs, new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z'));
      return hangs;
    });
  }

  // Items mpv hung on at least `least` times: [{ media_id, hangs, size, mtime_ms, last_at, path }], by id
  hungMedia(least = 1) {
    return this.db.prepare(`
      SELECT h.*, m.path FROM hangs h JOIN media m ON m.id = h.media_id WHERE h.hangs >= ? ORDER BY h.media_id
    `).all(least);
  }

  // An item played through: a hang it had, short of being dropped (fewer than least), is forgotten
  clearPassingHang(mediaId, least) {
    return Number(this.db.prepare('DELETE FROM hangs WHERE media_id = ? AND hangs < ?').run(mediaId, least).changes);
  }

  // Forgets the hangs of the given items, or of every item; returns how many were forgotten
  clearHangs(ids = null) {
    if (ids === null) return Number(this.db.prepare('DELETE FROM hangs').run().changes);
    const remove = this.db.prepare('DELETE FROM hangs WHERE media_id = ?');
    return this.transaction(() => ids.reduce((count, id) => count + Number(remove.run(id).changes), 0));
  }

  // Persistent key/value state such as the display mode; values are stored as JSON
  setFingerprint(mediaId, hashes, sha256 = null) {
    this.db.prepare(`INSERT INTO fingerprints (media_id, hashes, sha256) VALUES (?, ?, ?)
      ON CONFLICT (media_id) DO UPDATE SET hashes = excluded.hashes, sha256 = excluded.sha256`).run(mediaId, hashes, sha256 ?? null);
  }

  // An item's numbers (measure.js), with what they come to as its look: tags
  setMeasure(mediaId, item, sha256 = null) {
    const { brightness, contrast, dark, color, detail, symmetry = null, motion = null, jerk = null, flashes = null, colors = [], shares = null } = item;
    this.transaction(() => {
      this.db.prepare(`INSERT OR REPLACE INTO measures (media_id, brightness, contrast, dark, color, detail, symmetry, motion, jerk, flashes, colors, shares, sha256)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(mediaId, brightness, contrast, dark, color, detail, symmetry, motion, jerk, flashes, JSON.stringify(colors), shares ? JSON.stringify(shares) : null, sha256 ?? null);
      this.tagLooks(mediaId);
    });
  }

  // The named looks (looks.js): the built-in ones and the user's (library.looks). Every item gets its tags again when they are not the
  // ones the tags were made by
  setLooks(own) {
    this.looks = looksWith(own);
    // Their words too, which the completions read
    const now = Object.entries(this.looks).map(([name, { about, where }]) => [name, where, about]).sort(([a], [b]) => (a < b ? -1 : 1));
    if (JSON.stringify(this.getSetting('looks', null)) === JSON.stringify(now)) return;
    this.transaction(() => {
      this.tagLooks();
      this.setSetting('looks', now);
    });
  }

  // Tags an item, or every one, with the looks whose conditions it meets
  tagLooks(mediaId = null) {
    const one = mediaId === null ? [] : [mediaId];
    this.db.prepare(`DELETE FROM media_tags WHERE origin = 'look'${one.length ? ' AND media_id = ?' : ''}`).run(...one);
    for (const [name, { where }] of Object.entries(this.looks ??= looksWith())) {
      const conditions = where.map(whereSql);
      this.db.prepare(`INSERT INTO media_tags (media_id, tag, origin) SELECT m.id, ?, 'look' FROM media m
        WHERE ${conditions.map(({ sql }) => sql).join(' AND ')}${one.length ? ' AND m.id = ?' : ''}`)
        .run(LOOK_PREFIX + name, ...conditions.flatMap(({ params }) => params), ...one);
    }
  }

  // The names of an item's looks
  getLooks(mediaId) {
    return this.getTags(mediaId).filter(tag => tag.startsWith(LOOK_PREFIX)).map(tag => tag.slice(LOOK_PREFIX.length));
  }

  // How the measured items that can play are spread over each measure: { name: its value at every twentieth of them, least first }
  measureSpread(names) {
    const values = Object.fromEntries(names.map(name => [name, []]));
    for (const row of this.db.prepare(`SELECT f.* FROM measures f JOIN media m ON m.id = f.media_id WHERE m.path IS NOT NULL AND m.status != 'skipped'`).all()) {
      for (const name of names) if (row[name] !== null) values[name].push(row[name]);
    }
    return Object.fromEntries(names.filter(name => values[name].length).map(name => {
      const sorted = values[name].sort((a, b) => a - b);
      return [name, Array.from({ length: 21 }, (_, step) => sorted[Math.round((sorted.length - 1) * step / 20)])];
    }));
  }

  // { brightness, contrast, dark, color, detail, symmetry, motion, jerk, flashes, colors, shares }, or null when not measured
  getMeasure(mediaId) {
    const row = this.db.prepare('SELECT brightness, contrast, dark, color, detail, symmetry, motion, jerk, flashes, colors, shares FROM measures WHERE media_id = ?').get(mediaId);
    return row ? { ...row, colors: JSON.parse(row.colors), shares: row.shares === null ? null : JSON.parse(row.shares) } : null;
  }

  // Items with a file and no numbers of it, or not all (symmetry, shares and a video's flashes came later)
  withoutMeasure() {
    return this.db.prepare(`SELECT m.* FROM media m LEFT JOIN measures f ON f.media_id = m.id AND f.sha256 IS m.sha256
      WHERE m.path IS NOT NULL AND (f.symmetry IS NULL OR f.shares IS NULL OR (m.kind != 'image' AND f.flashes IS NULL)) ORDER BY m.id`).all().map(parseMedia);
  }

  // Items with a file and no fingerprint of it, skipped ones left out
  withoutFingerprint() {
    return this.db.prepare(`SELECT m.* FROM media m LEFT JOIN fingerprints f ON f.media_id = m.id AND f.sha256 IS m.sha256
      WHERE m.path IS NOT NULL AND m.status != 'skipped' AND f.media_id IS NULL ORDER BY m.id`).all().map(parseMedia);
  }

  // Every item with a file, skipped ones left out, as similarPairs takes them
  fingerprints() {
    return this.db.prepare(`SELECT m.id, m.kind, m.width, m.height, m.duration, f.hashes AS fingerprint FROM media m
      JOIN fingerprints f ON f.media_id = m.id AND f.sha256 IS m.sha256 WHERE m.path IS NOT NULL AND m.status != 'skipped' ORDER BY m.id`).all();
  }

  getSetting(key, defaultValue = null) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : defaultValue;
  }

  setSetting(key, value) {
    this.db.prepare(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value
    `).run(key, JSON.stringify(value));
  }

  deleteSetting(key) {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  }

  // Outcome of the last import attempt for a source file, keyed by its path
  getImportedFile(sourcePath) {
    return this.db.prepare('SELECT * FROM imported_files WHERE source_path = ?').get(sourcePath) ?? null;
  }

  // Source files whose last import attempt ended with this detail, e.g. probe.js's ANIMATED_WEBP
  importedFilesWithDetail(detail) {
    return this.db.prepare('SELECT * FROM imported_files WHERE detail = ? ORDER BY source_path').all(detail);
  }

  recordImportedFile({ source_path, size, mtime_ms, sha256 = null, media_id = null, status, detail = null, ffprobe_version = null }) {
    if (!IMPORT_STATUSES.includes(status)) {
      throw new Error(`Invalid import status: ${status}`);
    }
    this.db.prepare(`
      INSERT INTO imported_files (source_path, size, mtime_ms, sha256, media_id, status, detail, ffprobe_version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (source_path) DO UPDATE SET
        size = excluded.size, mtime_ms = excluded.mtime_ms, sha256 = excluded.sha256,
        media_id = excluded.media_id, status = excluded.status, detail = excluded.detail,
        ffprobe_version = excluded.ffprobe_version, checked_at = CURRENT_TIMESTAMP
    `).run(source_path, size, Math.trunc(mtime_ms), sha256, media_id, status, detail, ffprobe_version);
  }

  getStats() {
    const byKindStatus = this.db.prepare(`
      SELECT kind, status, COUNT(*) AS count FROM media WHERE duplicate_of IS NULL GROUP BY kind, status
    `).all();
    const media = {};
    for (const kind of MEDIA_KINDS) {
      media[kind] = Object.fromEntries(MEDIA_STATUSES.map(status => [status, 0]));
    }
    for (const row of byKindStatus) {
      media[row.kind][row.status] = row.count;
    }

    const { count: searches } = this.db.prepare('SELECT COUNT(*) AS count FROM searches').get();
    const { count: ratings } = this.db.prepare('SELECT COUNT(*) AS count FROM ratings').get();
    const { count: pending } = this.db.prepare(`
      SELECT COUNT(*) AS count FROM media WHERE path IS NULL AND status = 'new' AND duplicate_of IS NULL
    `).get();
    const { count: duplicates } = this.db.prepare('SELECT COUNT(*) AS count FROM media WHERE duplicate_of IS NOT NULL').get();

    return { media, searches, ratings, pending, duplicates };
  }

  // Breakdowns for `backdrop stats`; duplicates are left out everywhere
  getDetailedStats({ since = null, topQueries = 5 } = {}) {
    const all = sql => this.db.prepare(sql).all();
    // Current rating of every rated item: its latest rating row, by when it was made (LATEST_RATING)
    const current = `
      SELECT r.* FROM ratings r
      WHERE r.id = (SELECT id FROM ratings WHERE media_id = r.media_id ORDER BY ${LATEST_RATING} LIMIT 1)`;

    const kinds = all(`
      SELECT kind,
        SUM(path IS NULL AND status = 'new') AS pending,
        SUM(CASE WHEN path IS NOT NULL AND status != 'skipped' THEN COALESCE(duration, 0) ELSE 0 END) AS duration
      FROM media WHERE duplicate_of IS NULL GROUP BY kind`);
    const ratings = all(`
      SELECT c.rating, c.orientation, COUNT(*) AS count FROM (${current}) c
      JOIN media m ON m.id = c.media_id WHERE m.duplicate_of IS NULL
      GROUP BY c.rating, c.orientation`);
    // Short side, so portrait media lands in the same bucket as its landscape equivalent
    const resolutions = all(`
      SELECT CASE
          WHEN MIN(width, height) >= 4320 THEN '8K'
          WHEN MIN(width, height) >= 2160 THEN '4K'
          WHEN MIN(width, height) >= 1440 THEN '1440p'
          WHEN MIN(width, height) >= 1080 THEN '1080p'
          WHEN width IS NULL OR height IS NULL THEN 'unknown'
          ELSE 'smaller' END AS bucket,
        COUNT(*) AS count
      FROM media WHERE path IS NOT NULL AND status != 'skipped' AND duplicate_of IS NULL GROUP BY bucket`);
    const sources = all(`
      SELECT m.source, COUNT(*) AS total,
        SUM(m.path IS NOT NULL) AS downloaded,
        SUM(m.status = 'kept') AS kept,
        SUM(m.status = 'skipped') AS skipped,
        SUM(m.path IS NULL AND m.status = 'new') AS pending,
        AVG(CASE WHEN m.status = 'kept' THEN c.rating END) AS average
      FROM media m LEFT JOIN (${current}) c ON c.media_id = m.id
      WHERE m.duplicate_of IS NULL GROUP BY m.source ORDER BY total DESC, m.source`);
    const queries = this.db.prepare(`
      SELECT MIN(s.query) AS query, COUNT(DISTINCT r.media_id) AS results,
        COUNT(DISTINCT CASE WHEN m.status = 'kept' THEN m.id END) AS kept,
        COUNT(DISTINCT CASE WHEN m.path IS NOT NULL THEN m.id END) AS downloaded
      FROM searches s JOIN search_results r ON r.search_id = s.id JOIN media m ON m.id = r.media_id
      WHERE m.duplicate_of IS NULL
      GROUP BY LOWER(s.query) ORDER BY results DESC, query LIMIT ?`).all(topQueries);
    const recent = since === null ? null : this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM media WHERE added_at >= ? AND path IS NOT NULL AND duplicate_of IS NULL) AS added,
        (SELECT COUNT(*) FROM ratings WHERE created_at >= ?) AS ratings,
        (SELECT COUNT(*) FROM searches WHERE created_at >= ?) AS searches`).get(since, since, since);
    const { last: lastRating } = this.db.prepare('SELECT MAX(created_at) AS last FROM ratings').get();

    return { kinds, ratings, resolutions, sources, queries, recent, lastRating };
  }

  // A monitor began showing an item (the daemon, on each load); returns the play's id for endPlay. Plays past the
  // newest PLAYS_KEPT are dropped now and then.
  startPlay(mediaId, monitor) {
    const id = Number(this.db.prepare('INSERT INTO plays (media_id, monitor) VALUES (?, ?)').run(mediaId, monitor).lastInsertRowid);
    if (id % 100 === 0) this.db.prepare('DELETE FROM plays WHERE id <= ?').run(id - PLAYS_KEPT);
    return id;
  }

  endPlay(id, seconds) {
    this.db.prepare('UPDATE plays SET seconds = ? WHERE id = ? AND seconds IS NULL').run(Math.max(0, Math.round(seconds * 10) / 10), id);
  }

  // Plays a daemon that died left open (SIGKILL, power loss), so history no longer shows them playing for good: each
  // ends where the next play on its monitor began, else at the item's last playback sample (the health check's, at
  // most 30 s short), else where it began. Run before a daemon records its own; returns how many it closed.
  closeOpenPlays() {
    return Number(this.db.prepare(`
      UPDATE plays SET seconds = MAX(0, ROUND(86400 * (COALESCE(
        (SELECT MIN(julianday(n.started_at)) FROM plays n WHERE n.monitor = plays.monitor AND n.id > plays.id),
        (SELECT julianday(s.updated_at) FROM playback_stats s WHERE s.media_id = plays.media_id AND julianday(s.updated_at) >= julianday(plays.started_at)),
        julianday(plays.started_at)) - julianday(plays.started_at)), 1))
      WHERE seconds IS NULL
    `).run().changes);
  }

  // What the monitors showed, newest first: [{ id, media_id, monitor, started_at, seconds, media, rating }], the item
  // as getMedia gives it and its latest rating (0-3, or null). monitor: only that one.
  recentPlays({ monitor = null, limit = 20 } = {}) {
    const rows = this.db.prepare(`
      SELECT p.*, (SELECT rating FROM ratings WHERE media_id = p.media_id ORDER BY ${LATEST_RATING} LIMIT 1) AS rating
      FROM plays p ${monitor ? 'WHERE p.monitor = ?' : ''} ORDER BY p.id DESC LIMIT ?
    `).all(...(monitor ? [monitor, limit] : [limit]));
    return rows.map(row => ({ ...row, media: this.getMedia(row.media_id) })).filter(row => row.media);
  }

  // Adds a sampled interval of playback to an item's totals
  addPlaybackSample(mediaId, seconds, cpuSeconds) {
    this.db.prepare(`
      INSERT INTO playback_stats (media_id, seconds, cpu_seconds) VALUES (?, ?, ?)
      ON CONFLICT (media_id) DO UPDATE SET seconds = seconds + excluded.seconds,
        cpu_seconds = cpu_seconds + excluded.cpu_seconds, updated_at = CURRENT_TIMESTAMP
    `).run(mediaId, seconds, cpuSeconds);
  }

  setDecoder(mediaId, hwdec) {
    this.db.prepare(`
      INSERT INTO playback_stats (media_id, hwdec) VALUES (?, ?)
      ON CONFLICT (media_id) DO UPDATE SET hwdec = excluded.hwdec, updated_at = CURRENT_TIMESTAMP
    `).run(mediaId, hwdec);
  }

  getPlaybackStats(mediaId) {
    return this.db.prepare('SELECT * FROM playback_stats WHERE media_id = ?').get(mediaId) ?? null;
  }

  // Playback cost for `backdrop stats`: average CPU by kind, resolution bucket and decoder, the most
  // expensive items with at least minSeconds sampled, and how many items mpv last decoded in software
  getPlaybackCost({ minSeconds = 120, top = 5 } = {}) {
    const groups = this.db.prepare(`
      SELECT m.kind,
        CASE
          WHEN MIN(m.width, m.height) >= 2160 THEN '4K'
          WHEN MIN(m.width, m.height) >= 1440 THEN '1440p'
          WHEN MIN(m.width, m.height) >= 1080 THEN '1080p'
          ELSE 'smaller' END AS bucket,
        CASE WHEN p.hwdec IS NULL THEN 'unknown' WHEN p.hwdec IN ('no', '') THEN 'software' ELSE 'hardware' END AS decoder,
        COUNT(*) AS items, SUM(p.seconds) AS seconds, SUM(p.cpu_seconds) AS cpu_seconds
      FROM playback_stats p JOIN media m ON m.id = p.media_id
      WHERE p.seconds > 0
      GROUP BY m.kind, bucket, decoder
      ORDER BY m.kind, SUM(p.cpu_seconds) / SUM(p.seconds) DESC`).all();
    const expensive = this.db.prepare(`
      SELECT m.*, p.seconds AS sampled_seconds, p.cpu_seconds, p.hwdec
      FROM playback_stats p JOIN media m ON m.id = p.media_id
      WHERE p.seconds >= ?
      ORDER BY p.cpu_seconds / p.seconds DESC LIMIT ?`).all(minSeconds, top).map(parseMedia);
    const { count: software } = this.db.prepare(`
      SELECT COUNT(*) AS count FROM playback_stats WHERE hwdec IN ('no', '')`).get();
    return { groups, expensive, software };
  }

  close() {
    if (this.db?.isOpen) {
      this.db.close();
    }
    this.db = null;
  }
}
