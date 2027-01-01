// The sync log's exchange and merge (docs/specs/sync.md): what another machine has not seen, and applying what it sends.
// Database work only, in one transaction; moving files and updating playlists is SyncService's.

import { SYNCED_MEDIA_FIELDS } from '../database/DatabaseManager.js';

// A new kind needs SYNC_PROTOCOL (SyncService.js) raised with it: an older machine drops entries of a kind it does not
// know, and the newer one's seen mark passes them, so they would never be sent again. Machines on different protocols
// refuse to sync at the hello instead, keeping every entry until both run the new version.
export const SYNC_KINDS = ['rating', 'undo', 'speed', 'bounce'];
const HOST = /^[\w-]{1,64}$/;
const TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;

// For each host in the log, the highest seq held
export function seenVector(database) {
  const rows = database.db.prepare('SELECT host, MAX(seq) AS seq FROM sync_log GROUP BY host').all();
  return Object.fromEntries(rows.map(row => [row.host, row.seq]));
}

// Every entry a machine whose seenVector is seen lacks, oldest first
export function entriesAfter(database, seen = {}) {
  const hosts = database.db.prepare('SELECT DISTINCT host FROM sync_log ORDER BY host').all().map(row => row.host);
  const after = database.db.prepare('SELECT host, seq, kind, item, payload, created_at FROM sync_log WHERE host = ? AND seq > ? ORDER BY seq');
  return hosts.flatMap(host => after.all(host, Number(seen[host]) || 0)).map(row => ({ ...row, payload: JSON.parse(row.payload) }));
}

// How far this database's own entries went out: { host, seq }. Written before they are sent, so a peer never holds one
// past it, unless this database was restored from a backup and the peer has what was made after that backup.
const SENT_SETTING = 'sync.sent';

const highestOwn = (host, entries) => entries.reduce((highest, entry) => (entry.host === host ? Math.max(highest, entry.seq) : highest), 0);

// peerSeen: the other machine's seen; entries: what is about to go to it
export function markSent(database, peerSeen = {}, entries = []) {
  const host = database.syncHost();
  const sent = database.getSetting(SENT_SETTING);
  const seq = Math.max(sent?.host === host ? sent.seq : 0, Number(peerSeen?.[host]) || 0, highestOwn(host, entries));
  if (sent?.host !== host || sent.seq !== seq) database.setSetting(SENT_SETTING, { host, seq });
}

// After a restore from a backup, changes made here took numbers the peer already holds for others, and it would take
// them as seen. They move to a new host id, which the peer has seen nothing of; the old id's lost entries then come
// back from the peer. Returns the old host id when that happened, else null: a database from before SENT_SETTING, or
// one restored with nothing changed since, needs nothing.
// An entry made before the backup and first sent after it comes back under its old number too: the item's history
// then has that change twice, with one time, which decides nothing.
export function renumberRestored(database, peerSeen = {}) {
  const host = database.syncHost();
  const sent = database.getSetting(SENT_SETTING);
  if (sent?.host !== host || !((Number(peerSeen?.[host]) || 0) > sent.seq)) return null;
  return database.transaction(() => {
    const rows = database.db.prepare('SELECT seq FROM sync_log WHERE host = ? AND seq > ? ORDER BY seq').all(host, sent.seq);
    if (!rows.length) return null;
    database.deleteSetting('sync.host');
    const fresh = database.syncHost();
    const move = database.db.prepare('UPDATE sync_log SET host = ?, seq = ? WHERE host = ? AND seq = ?');
    const origin = database.db.prepare('UPDATE ratings SET origin = ? WHERE origin = ?');
    const undo = database.db.prepare("UPDATE sync_log SET payload = json_set(payload, '$.origin', ?) WHERE kind = 'undo' AND json_extract(payload, '$.origin') = ?");
    rows.forEach(({ seq }, index) => {
      const [from, to] = [`${host}:${seq}`, `${fresh}:${index + 1}`];
      move.run(fresh, index + 1, host, seq);
      origin.run(to, from);
      undo.run(to, from);
    });
    database.db.prepare("UPDATE sequences SET value = ? WHERE name = 'sync'").run(rows.length);
    database.setSetting(SENT_SETTING, { host: fresh, seq: 0 });
    return host;
  });
}

// The other machine has seen these entries (its hello's seen), so no machine needs their item's source fields to make
// a row any more: a rating entry keeps what names the item (source, id, kind, size, hash) and drops the bulk
// (variants, tags, attribution: most of an entry). Entries not applied here keep everything. Returns how many shrank.
export function compactSeen(database, seen = {}) {
  const shrink = database.db.prepare(`
    UPDATE sync_log SET payload = json_remove(payload, '$.media.variants', '$.media.tags', '$.media.author', '$.media.page_url', '$.media.preview_url', '$.media.original_name')
    WHERE host = ? AND seq <= ? AND kind = 'rating' AND applied = 1
      AND (json_extract(payload, '$.media.variants') IS NOT NULL OR json_extract(payload, '$.media.tags') IS NOT NULL
        OR json_extract(payload, '$.media.author') IS NOT NULL OR json_extract(payload, '$.media.page_url') IS NOT NULL
        OR json_extract(payload, '$.media.preview_url') IS NOT NULL OR json_extract(payload, '$.media.original_name') IS NOT NULL)
  `);
  let shrunk = 0;
  for (const [host, seq] of Object.entries(seen ?? {})) {
    if (HOST.test(host) && Number.isInteger(seq)) shrunk += Number(shrink.run(host, seq).changes);
  }
  return shrunk;
}

// An entry as another machine sent it: checked before anything of it is stored
export function validEntry(entry) {
  return Boolean(entry && typeof entry === 'object' && HOST.test(entry.host ?? '') && Number.isInteger(entry.seq) && entry.seq > 0
    && SYNC_KINDS.includes(entry.kind) && typeof entry.item === 'string' && /^[\w-]+:./.test(entry.item)
    && entry.payload && typeof entry.payload === 'object' && TIME.test(entry.created_at ?? ''));
}

// Undo comes after the rating it takes back, wherever each was made
const byTime = (a, b) => a.created_at.localeCompare(b.created_at) || a.host.localeCompare(b.host) || a.seq - b.seq;

// The media row an item names here, or null: by its source and id, else by the content hash its entry carries (a
// file imported here from a copy of the download), else where a rating of it landed; a duplicate's original, which
// holds the file, in its place
export function mediaForItem(database, item, payload = null) {
  const index = item.indexOf(':');
  const [prefix, rest] = [item.slice(0, index), item.slice(index + 1)];
  const byHash = hash => (hash ? database.db.prepare('SELECT id FROM media WHERE sha256 = ?').get(hash)?.id ?? null : null);
  // An undo, speed or bounce carries no hash: the item a rating of the same key landed on
  const byRating = () => database.db.prepare(`SELECT r.media_id AS id FROM ratings r JOIN sync_log l ON r.origin = l.host || ':' || l.seq
    WHERE l.item = ? LIMIT 1`).get(item)?.id ?? null;
  const found = (prefix === 'sha256' ? byHash(rest) : database.getMediaBySource(prefix, rest)?.id ?? byHash(payload?.media?.sha256)) ?? byRating();
  if (found === null) return null;
  const original = database.getMedia(found)?.duplicate_of;
  return original && database.getMedia(original) ? original : found;
}

// Stores and applies entries from another machine; ones already held are skipped. Returns { applied, touched }, touched
// listing each changed item as it was before ({ id, path, status }), for its file and the playlists.
export function applyEntries(database, entries) {
  const touched = new Map();
  let applied = 0;
  const insert = database.db.prepare('INSERT OR IGNORE INTO sync_log (host, seq, kind, item, payload, created_at, applied) VALUES (?, ?, ?, ?, ?, ?, 0)');
  database.transaction(() => {
    for (const entry of entries.filter(validEntry).sort(byTime)) {
      if (!insert.run(entry.host, entry.seq, entry.kind, entry.item, JSON.stringify(entry.payload), entry.created_at).changes) continue;
      applied++;
      applyLogged(database, entry, touched);
    }
  });
  return { applied, touched: [...touched.values()] };
}

// Entries stored but not applied, for items this machine lacked then: applied once the item is here (a local file
// imported since). Returns { applied, touched } as applyEntries.
export function applyPending(database) {
  const touched = new Map();
  let applied = 0;
  database.transaction(() => {
    const rows = database.db.prepare('SELECT host, seq, kind, item, payload, created_at FROM sync_log WHERE applied = 0').all()
      .map(row => ({ ...row, payload: JSON.parse(row.payload) })).sort(byTime);
    for (const entry of rows) if (applyLogged(database, entry, touched)) applied++;
    applied += restoreDeduped(database, touched);
  });
  return { applied, touched: [...touched.values()] };
}

// Ratings from the other machine applied without a row: 3.113.0 left out a backfilled rating whose value the item
// already had, which could leave the two machines with different statuses. Each gets its row now, unless undone.
function restoreDeduped(database, touched) {
  const rows = database.db.prepare(`
    SELECT l.host, l.seq, l.kind, l.item, l.payload, l.created_at FROM sync_log l
    WHERE l.kind = 'rating' AND l.applied = 1 AND l.host != ?
      AND NOT EXISTS (SELECT 1 FROM ratings r WHERE r.origin = l.host || ':' || l.seq)
      AND NOT EXISTS (SELECT 1 FROM sync_log u WHERE u.item = l.item AND u.kind = 'undo' AND json_extract(u.payload, '$.origin') = l.host || ':' || l.seq)
  `).all(database.syncHost()).map(row => ({ ...row, payload: JSON.parse(row.payload) }));
  let restored = 0;
  for (const entry of rows) {
    const mediaId = mediaForItem(database, entry.item, entry.payload);
    if (mediaId === null) continue;
    const media = database.getMedia(mediaId);
    if (!touched.has(mediaId)) touched.set(mediaId, { id: mediaId, path: media.path, status: media.status });
    applyRating(database, media, entry, `${entry.host}:${entry.seq}`);
    const status = database.statusOf(mediaId);
    if (status !== media.status) database.setStatus(mediaId, status);
    restored++;
  }
  return restored;
}

// Applies one stored entry, marking it applied; false while its item is not here
function applyLogged(database, entry, touched) {
  let mediaId = mediaForItem(database, entry.item, entry.payload);
  if (mediaId === null && entry.kind === 'rating') mediaId = createFromRating(database, entry);
  if (mediaId === null) return false;
  const media = database.getMedia(mediaId);
  if (!touched.has(mediaId)) touched.set(mediaId, { id: mediaId, path: media.path, status: media.status });
  const origin = `${entry.host}:${entry.seq}`;
  if (entry.kind === 'rating') applyRating(database, media, entry, origin);
  else if (entry.kind === 'undo') database.db.prepare('DELETE FROM ratings WHERE origin = ?').run(String(entry.payload.origin ?? ''));
  else applyAttribute(database, media, entry);
  if (entry.kind === 'rating' || entry.kind === 'undo') {
    const status = database.statusOf(mediaId);
    if (status !== database.getMedia(mediaId).status) database.setStatus(mediaId, status);
  }
  database.db.prepare('UPDATE sync_log SET applied = 1 WHERE host = ? AND seq = ?').run(entry.host, entry.seq);
  return true;
}

// A source's item this machine lacks: a row with no file, so a skip keeps it from being downloaded and a keep queues
// it. A local import has no source to fetch from: its entries wait for the file.
function createFromRating(database, entry) {
  const fields = entry.payload.media ?? {};
  if (!fields.source || fields.source === 'local' || fields.source_id === undefined) return null;
  // Only the source fields, whatever a newer or faulty peer sends (never a path, link or local setting); no sha256, which
  // names the other machine's file
  const picked = Object.fromEntries(SYNCED_MEDIA_FIELDS.filter(field => field !== 'sha256' && fields[field] !== undefined).map(field => [field, fields[field]]));
  try {
    return database.addMedia({ ...picked, source_id: String(fields.source_id) });
  } catch {
    return null;
  }
}

function applyRating(database, media, entry, origin) {
  const { rating, orientation = 'landscape', resolution = null } = entry.payload;
  if (!Number.isInteger(rating) || rating < 0 || rating > 3) return;
  // Taken back already (an undo that came first); the item's own entries, through its index
  const undone = database.db.prepare("SELECT 1 FROM sync_log WHERE item = ? AND kind = 'undo' AND applied = 1 AND json_extract(payload, '$.origin') = ?").get(entry.item, origin);
  if (undone) return;
  // Every rating is kept, also one both machines gave before they first synced: leaving out one of the same value
  // whatever its time made the latest differ between the machines
  database.db.prepare(`
    INSERT OR IGNORE INTO ratings (media_id, rating, orientation, resolution, created_at, origin, final, is_default)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
  `).run(media.id, rating, orientation === 'portrait' ? 'portrait' : 'landscape', resolution, entry.created_at, origin, entry.payload.default === true ? 1 : 0);
}

// Speed and bounce: the latest change wins, by created_at and then host, among all the keys that name the item (one
// imported here by its hash, downloaded there by its source)
function applyAttribute(database, media, entry) {
  const items = [...new Set([entry.item, ...database.syncItems(media.id)])];
  const latest = database.db.prepare(`
    SELECT host, created_at FROM sync_log WHERE item IN (${items.map(() => '?').join(', ')}) AND kind = ? AND applied = 1 AND NOT (host = ? AND seq = ?)
    ORDER BY created_at DESC, host DESC LIMIT 1
  `).get(...items, entry.kind, entry.host, entry.seq);
  if (latest && byTime(latest, { ...entry, seq: 0 }) > 0) return;
  try {
    if (entry.kind === 'speed') {
      database.validateSpeed(entry.payload.speed);
      database.setSpeed(media.id, entry.payload.speed, { log: false });
    } else {
      const { bounce } = entry.payload;
      if (bounce === null || typeof bounce === 'boolean') database.setBounce(media.id, bounce, { log: false });
    }
  } catch {
    // A value this version refuses (out of range) is left alone
  }
}
