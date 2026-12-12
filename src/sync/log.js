// The sync log's exchange and merge (docs/specs/sync.md): what another machine has not seen, and applying what it sends.
// Database work only, in one transaction; moving files and updating playlists is SyncService's.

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
  const rows = database.db.prepare('SELECT host, seq, kind, item, payload, created_at FROM sync_log ORDER BY host, seq').all();
  return rows.filter(row => row.seq > (Number(seen[row.host]) || 0)).map(row => ({ ...row, payload: JSON.parse(row.payload) }));
}

// An entry as another machine sent it: checked before anything of it is stored
export function validEntry(entry) {
  return Boolean(entry && typeof entry === 'object' && HOST.test(entry.host ?? '') && Number.isInteger(entry.seq) && entry.seq > 0
    && SYNC_KINDS.includes(entry.kind) && typeof entry.item === 'string' && /^[\w-]+:./.test(entry.item)
    && entry.payload && typeof entry.payload === 'object' && TIME.test(entry.created_at ?? ''));
}

// Undo comes after the rating it takes back, wherever each was made
const byTime = (a, b) => a.created_at.localeCompare(b.created_at) || a.host.localeCompare(b.host) || a.seq - b.seq;

// The media row an item names here, or null
export function mediaForItem(database, item) {
  const index = item.indexOf(':');
  const [prefix, rest] = [item.slice(0, index), item.slice(index + 1)];
  if (prefix === 'sha256') return database.db.prepare('SELECT id FROM media WHERE sha256 = ?').get(rest)?.id ?? null;
  return database.getMediaBySource(prefix, rest)?.id ?? null;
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
  });
  return { applied, touched: [...touched.values()] };
}

// Applies one stored entry, marking it applied; false while its item is not here
function applyLogged(database, entry, touched) {
  let mediaId = mediaForItem(database, entry.item);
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
  const { sha256, ...rest } = fields;
  try {
    return database.addMedia({ ...rest, source_id: String(fields.source_id) });
  } catch {
    return null;
  }
}

function applyRating(database, media, entry, origin) {
  const { rating, orientation = 'landscape', resolution = null, backfill } = entry.payload;
  if (!Number.isInteger(rating) || rating < 0 || rating > 3) return;
  // Taken back already (an undo that came first)
  const undone = database.db.prepare("SELECT 1 FROM sync_log WHERE kind = 'undo' AND applied = 1 AND json_extract(payload, '$.origin') = ?").get(origin);
  if (undone) return;
  // Both machines rated it the same before they first synced: once is enough
  if (backfill && database.db.prepare('SELECT 1 FROM ratings WHERE media_id = ? AND rating = ?').get(media.id, rating)) return;
  database.db.prepare(`
    INSERT OR IGNORE INTO ratings (media_id, rating, orientation, resolution, created_at, origin, final)
    VALUES (?, ?, ?, ?, ?, ?, 1)
  `).run(media.id, rating, orientation === 'portrait' ? 'portrait' : 'landscape', resolution, entry.created_at, origin);
}

// Speed and bounce: the latest change wins, by created_at and then host
function applyAttribute(database, media, entry) {
  const latest = database.db.prepare(`
    SELECT host, created_at FROM sync_log WHERE item = ? AND kind = ? AND applied = 1 AND NOT (host = ? AND seq = ?)
    ORDER BY created_at DESC, host DESC LIMIT 1
  `).get(entry.item, entry.kind, entry.host, entry.seq);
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
