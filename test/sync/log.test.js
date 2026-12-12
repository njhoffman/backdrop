import { expect } from 'chai';
import { DatabaseManager, syncItem } from '../../src/database/DatabaseManager.js';
import { applyEntries, applyPending, entriesAfter, seenVector, validEntry } from '../../src/sync/log.js';

// Two machines' databases, and an exchange both ways as `backdrop sync` makes it
function machine() {
  const database = new DatabaseManager();
  database.initialize(':memory:');
  return database;
}
const pexels = (id, extra = {}) => ({ kind: 'video', source: 'pexels', source_id: String(id), width: 1920, height: 1080, duration: 20, page_url: `https://pexels.example/${id}`, ...extra });

function exchange(a, b) {
  const toA = applyEntries(a, entriesAfter(b, seenVector(a)));
  const toB = applyEntries(b, entriesAfter(a, seenVector(b)));
  return { toA, toB };
}

describe('sync log', () => {
  let minerva;
  let charon;

  beforeEach(() => {
    minerva = machine();
    charon = machine();
  });

  afterEach(() => {
    minerva.close();
    charon.close();
  });

  it('gives each database its own host id and names items the same everywhere', () => {
    expect(minerva.syncHost()).to.match(/^[0-9a-f]{12}$/);
    expect(minerva.syncHost()).to.equal(minerva.syncHost());
    expect(minerva.syncHost()).to.not.equal(charon.syncHost());
    expect(syncItem({ source: 'pexels', source_id: '42' })).to.equal('pexels:42');
    expect(syncItem({ source: 'local', source_id: '7', sha256: 'abc' })).to.equal('sha256:abc');
    expect(syncItem({ source: 'local', source_id: '7', sha256: null })).to.equal(null);
  });

  it('carries a rating both ways, making a row with no file for an item the other machine lacks', () => {
    const here = minerva.addMedia(pexels(1, { path: '/m/remote-1.mp4' }));
    minerva.addRating(here, 0);
    const { toB } = exchange(minerva, charon);
    expect(toB.applied).to.equal(1);
    const there = charon.getMediaBySource('pexels', '1');
    expect(there).to.include({ path: null, status: 'skipped', page_url: 'https://pexels.example/1' });
    // Final there: undo on charon never takes back minerva's rating
    expect(charon.getLastRating()).to.equal(null);
    expect(toB.touched).to.deep.equal([{ id: there.id, path: null, status: 'new' }]);
    // Nothing new the second time, either way
    const again = exchange(minerva, charon);
    expect(again.toA.applied + again.toB.applied).to.equal(0);
  });

  it('takes a status from the latest rating by time, wherever it was made, and follows an undo made on either machine', () => {
    const a = minerva.addMedia(pexels(2));
    const b = charon.addMedia(pexels(2));
    minerva.addRating(a, 3);
    exchange(minerva, charon);
    expect(charon.getMedia(b).status).to.equal('kept');
    // charon skips it a second later (created_at is to the second)
    charon.db.prepare("UPDATE ratings SET created_at = '2000-01-01 00:00:00'").run();
    charon.db.prepare("UPDATE sync_log SET created_at = '2000-01-01 00:00:00'").run();
    minerva.db.prepare("UPDATE ratings SET created_at = '2000-01-01 00:00:00'").run();
    minerva.db.prepare("UPDATE sync_log SET created_at = '2000-01-01 00:00:00'").run();
    charon.addRating(b, 0);
    exchange(minerva, charon);
    expect(minerva.getMedia(a).status).to.equal('skipped');
    // charon takes its skip back: minerva follows, back to the keep
    charon.undoLastRating();
    expect(charon.getMedia(b).status).to.equal('kept');
    exchange(minerva, charon);
    expect(minerva.getMedia(a).status).to.equal('kept');
    expect(minerva.db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n).to.equal(1);
  });

  it('keeps the latest speed and bounce, and logs no change it was sent', () => {
    const a = minerva.addMedia(pexels(3));
    const b = charon.addMedia(pexels(3));
    charon.setSpeed(b, 0.5);
    minerva.setBounce(a, true);
    exchange(minerva, charon);
    expect(minerva.getMedia(a)).to.include({ speed: 0.5, bounce: true });
    expect(charon.getMedia(b)).to.include({ speed: 0.5, bounce: true });
    expect(minerva.db.prepare("SELECT COUNT(*) AS n FROM sync_log WHERE kind = 'speed'").get().n).to.equal(1);
    // An older change that arrives later loses
    minerva.db.prepare("UPDATE sync_log SET created_at = '2999-01-01 00:00:00' WHERE kind = 'speed'").run();
    charon.db.prepare("UPDATE sync_log SET created_at = '2999-01-01 00:00:00' WHERE kind = 'speed'").run();
    minerva.setSpeed(a, 2);
    minerva.db.prepare("UPDATE sync_log SET created_at = '2001-01-01 00:00:00' WHERE kind = 'speed' AND host = ?").run(minerva.syncHost());
    exchange(minerva, charon);
    expect(charon.getMedia(b).speed).to.equal(0.5);
  });

  it('holds entries for a local file the machine lacks until one with that hash is imported', () => {
    const a = minerva.addMedia({ kind: 'image', source: 'local', source_id: '1', sha256: 'f00d', path: '/m/local-1.jpg' });
    minerva.addRating(a, 0);
    exchange(minerva, charon);
    expect(charon.countMedia()).to.equal(0);
    expect(applyPending(charon).applied).to.equal(0);
    const imported = charon.addMedia({ kind: 'image', source: 'local', source_id: '9', sha256: 'f00d', path: '/i/local-9.jpg' });
    const pending = applyPending(charon);
    expect(pending.applied).to.equal(1);
    expect(pending.touched).to.deep.equal([{ id: imported, path: '/i/local-9.jpg', status: 'new' }]);
    expect(charon.getMedia(imported).status).to.equal('skipped');
  });

  it('keeps every rating both machines gave before they first synced, so the latest decides alike on both', () => {
    for (const database of [minerva, charon]) {
      const id = database.addMedia(pexels(4));
      database.addRating(id, 2);
      // As the v15 migration logs an older rating
      database.db.prepare("UPDATE sync_log SET payload = json_set(payload, '$.backfill', json('true'))").run();
    }
    exchange(minerva, charon);
    expect(minerva.db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n).to.equal(2);
    expect(charon.db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n).to.equal(2);
  });

  it('gives a row again to a rating 3.113.0 applied without one, unless it was undone', () => {
    const a = minerva.addMedia(pexels(6));
    const b = charon.addMedia(pexels(6));
    minerva.addRating(a, 2);
    exchange(minerva, charon);
    // As 3.113.0 left it: the entry applied, no rating row, the status not following
    charon.db.prepare('DELETE FROM ratings').run();
    charon.setStatus(b, 'new');
    const repaired = applyPending(charon);
    expect(repaired.applied).to.equal(1);
    expect(charon.getMedia(b).status).to.equal('kept');
    expect(applyPending(charon).applied).to.equal(0);
  });

  it('numbers new changes past this host\'s entries already logged, as after a restore from a backup', () => {
    const a = minerva.addMedia(pexels(7));
    minerva.addRating(a, 1);
    minerva.db.prepare("UPDATE sequences SET value = 0 WHERE name = 'sync'").run();
    minerva.addRating(a, 2);
    expect(minerva.db.prepare('SELECT seq FROM sync_log ORDER BY seq').all().map(row => row.seq)).to.deep.equal([1, 2]);
  });

  it('finds the item by its file\'s hash, or a duplicate\'s original, rather than adding a row without a file', () => {
    const imported = minerva.addMedia({ kind: 'video', source: 'local', source_id: '1', path: '/m/local-1.mp4', sha256: 'ab'.repeat(32) });
    const original = minerva.addMedia({ kind: 'video', source: 'pexels', source_id: '10', path: '/m/remote-10.mp4' });
    minerva.addMedia({ kind: 'video', source: 'pexels', source_id: '11', duplicate_of: original });
    const rating = (seq, item, media, rated = 2) => ({ host: 'abc', seq, kind: 'rating', item, created_at: '2026-12-12 10:00:00', payload: { rating: rated, media } });
    applyEntries(minerva, [
      rating(1, 'pexels:9', { kind: 'video', source: 'pexels', source_id: '9', sha256: 'ab'.repeat(32) }),
      rating(2, 'pexels:11', { kind: 'video', source: 'pexels', source_id: '11' }),
      { host: 'abc', seq: 3, kind: 'speed', item: 'pexels:9', created_at: '2026-12-12 10:01:00', payload: { speed: 0.5 } }
    ]);
    expect(minerva.getMediaBySource('pexels', '9')).to.equal(null);
    expect(minerva.getMedia(imported)).to.include({ status: 'kept', speed: 0.5 });
    expect(minerva.getMedia(original).status).to.equal('kept');
  });

  it('takes only the source fields of an item it lacks, whatever the peer sends', () => {
    const entry = { host: 'abc', seq: 1, kind: 'rating', item: 'pexels:8', created_at: '2026-12-12 10:00:00',
      payload: { rating: 1, media: { kind: 'video', source: 'pexels', source_id: '8', path: '/etc/passwd', speed: 4, sha256: 'x' } } };
    applyEntries(minerva, [entry]);
    expect(minerva.getMediaBySource('pexels', '8')).to.include({ path: null, speed: 1, sha256: null, status: 'kept' });
  });

  it('refuses malformed entries before storing them', () => {
    const good = { host: 'abc', seq: 1, kind: 'rating', item: 'pexels:1', payload: { rating: 1 }, created_at: '2026-12-12 10:00:00' };
    expect(validEntry(good)).to.equal(true);
    for (const bad of [null, { ...good, host: 'a b' }, { ...good, seq: 0 }, { ...good, kind: 'drop' }, { ...good, item: 'x' }, { ...good, created_at: 'now' }, { ...good, payload: null }]) {
      expect(validEntry(bad), JSON.stringify(bad)).to.equal(false);
    }
    expect(applyEntries(minerva, [{ ...good, kind: 'drop' }]).applied).to.equal(0);
  });
});
