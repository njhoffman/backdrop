import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { DatabaseManager, syncItem } from '../../src/database/DatabaseManager.js';
import { SYNC_KINDS, applyEntries, applyPending, compactSeen, entriesAfter, seenVector, validEntry } from '../../src/sync/log.js';
import { Importer } from '../../src/library/Importer.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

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

  it('lets a peer\'s rating older than the local one, which arrives last, change neither the star filter nor stats', () => {
    const a = minerva.addMedia(pexels(9, { path: '/m/9.mp4' }));
    const b = charon.addMedia(pexels(9));
    // charon's 1 star was given before minerva's 3 stars, though it reaches minerva after them
    charon.addRating(b, 1);
    charon.db.prepare("UPDATE ratings SET created_at = '2000-01-01 00:00:00'").run();
    charon.db.prepare("UPDATE sync_log SET created_at = '2000-01-01 00:00:00'").run();
    minerva.addRating(a, 3);
    exchange(minerva, charon);
    expect(minerva.db.prepare('SELECT COUNT(*) AS n FROM ratings').get().n).to.equal(2);
    expect(minerva.findMedia({ minRating: 3 }).map(media => media.id)).to.deep.equal([a]);
    expect(minerva.getDetailedStats().ratings.map(row => [row.rating, row.count])).to.deep.equal([[3, 1]]);
    expect(charon.findMedia({ minRating: 3 }).map(media => media.id)).to.deep.equal([b]);
    // The rating order takes the latest too, not the last row
    const two = minerva.addMedia(pexels(10, { path: '/m/10.mp4' }));
    minerva.addRating(two, 2);
    expect(minerva.findMedia({ order: 'rating' }).map(media => media.id)).to.deep.equal([a, two]);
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

  for (const [name, change, values] of [
    ['speed', (db, id, value) => db.setSpeed(id, value), [0.5, 0.75]],
    ['bounce', (db, id, value) => db.setBounce(id, value), [true, false]]
  ]) {
    for (const first of ['imported', 'downloaded']) {
      it(`takes the latest ${name} of a file imported on one machine and downloaded on the other, the ${first} one's first`, () => {
        const sha256 = 'cd'.repeat(32);
        const a = minerva.addMedia({ kind: 'video', source: 'local', source_id: '1', path: '/m/local-1.mp4', sha256 });
        const b = charon.addMedia(pexels(21, { path: '/m/remote-21.mp4', sha256 }));
        charon.addRating(b, 2);
        exchange(minerva, charon);
        const sides = [[minerva, a], [charon, b]];
        if (first === 'downloaded') sides.reverse();
        sides.forEach(([database, id], index) => {
          change(database, id, values[index]);
          database.db.prepare('UPDATE sync_log SET created_at = ? WHERE kind = ?').run(`2030-01-01 00:00:0${index}`, name);
        });
        exchange(minerva, charon);
        const wanted = values[1];
        expect([minerva.getMedia(a)[name], charon.getMedia(b)[name]]).to.deep.equal([wanted, wanted]);
        // A change made here now comes after both, whichever key they are under
        change(minerva, a, values[0]);
        exchange(minerva, charon);
        expect(charon.getMedia(b)[name]).to.equal(values[0]);
      });
    }
  }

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

  describe('with the same file imported on both machines', () => {
    let dir;
    const age = database => {
      for (const table of ['ratings', 'sync_log']) database.db.prepare(`UPDATE ${table} SET created_at = '2000-01-01 00:00:00'`).run();
    };
    const importInto = async (database, name) => {
      const file = path.join(dir, name, 'source', 'wall.jpg');
      await fs.outputFile(file, 'the same picture');
      const config = makeConfig({ 'paths.media': path.join(dir, name, 'media'), 'paths.trash': path.join(dir, name, 'trash') });
      const importer = new Importer({ fingerprint: async () => 'f', measure: async () => null, config, database, logger: silentLogger, probeVersion: async () => '8',
        probe: async () => ({ kind: 'image', width: 3840, height: 2160, duration: null }) });
      return (await importer.importFile(file)).mediaId;
    };

    beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-sync-import-')); });
    afterEach(() => fs.remove(dir));

    for (const [rating, status] of [[0, 'skipped'], [3, 'kept'], [1, 'kept']]) {
      it(`keeps a ${rating} given on one when the other imports it later`, async () => {
        const a = await importInto(minerva, 'minerva');
        expect(minerva.getMedia(a).status).to.equal('kept');
        minerva.addRating(a, rating);
        age(minerva);
        exchange(minerva, charon);
        const b = await importInto(charon, 'charon');
        applyPending(charon);
        exchange(minerva, charon);
        for (const [database, id] of [[minerva, a], [charon, b]]) {
          expect(database.getLatestRating(id).rating).to.equal(rating);
          expect(database.getMedia(id).status).to.equal(status);
          expect(database.latestRatings().get(id)).to.equal(rating);
        }
      });

      it(`takes a ${rating} given on one over the other's earlier import`, async () => {
        const b = await importInto(charon, 'charon');
        age(charon);
        const a = await importInto(minerva, 'minerva');
        minerva.addRating(a, rating);
        exchange(minerva, charon);
        for (const [database, id] of [[minerva, a], [charon, b]]) {
          expect(database.getLatestRating(id).rating).to.equal(rating);
          expect(database.getMedia(id).status).to.equal(status);
        }
      });
    }

    it('goes back to the import\'s rating when the one given is undone', async () => {
      const a = await importInto(minerva, 'minerva');
      minerva.addRating(a, 0);
      expect(minerva.getMedia(a).status).to.equal('skipped');
      minerva.undoLastRating();
      expect(minerva.getLatestRating(a)).to.include({ rating: 2, is_default: 1 });
      expect(minerva.getMedia(a).status).to.equal('kept');
    });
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

  it('stamps a change here past the newest one known for the item, so a slow clock does not lose it', () => {
    const a = minerva.addMedia(pexels(12));
    const ahead = new Date(Date.now() + 3600_000).toISOString().replace('T', ' ').slice(0, 19);
    applyEntries(minerva, [{ host: 'abc', seq: 1, kind: 'rating', item: 'pexels:12', created_at: ahead, payload: { rating: 0 } }]);
    expect(minerva.getMedia(a).status).to.equal('skipped');
    minerva.addRating(a, 2);
    expect(minerva.getMedia(a).status).to.equal('kept');
    expect(minerva.getLatestRating(a).created_at > ahead).to.equal(true);
  });

  it('decides a tie in one second the same way on both machines, by origin', () => {
    const at = '2026-12-12 10:00:00';
    const entries = [
      { host: 'aaa', seq: 1, kind: 'rating', item: 'pexels:13', created_at: at, payload: { rating: 0, media: { kind: 'video', source: 'pexels', source_id: '13' } } },
      { host: 'bbb', seq: 1, kind: 'rating', item: 'pexels:13', created_at: at, payload: { rating: 2, media: { kind: 'video', source: 'pexels', source_id: '13' } } }
    ];
    applyEntries(minerva, entries);
    // charon gets them in two syncs, the other order: its row ids are the other way round
    applyEntries(charon, [entries[1]]);
    applyEntries(charon, [entries[0]]);
    // Applied in another order (other row ids), the same rating decides
    expect(minerva.getMediaBySource('pexels', '13').status).to.equal(charon.getMediaBySource('pexels', '13').status);
    expect(minerva.getMediaBySource('pexels', '13').status).to.equal('kept');
  });

  it('keeps its kinds to the protocol: a new kind raises SYNC_PROTOCOL, so an older machine refuses rather than drops it', async () => {
    const { SYNC_PROTOCOL } = await import('../../src/services/SyncService.js');
    expect({ protocol: SYNC_PROTOCOL, kinds: SYNC_KINDS }).to.deep.equal({ protocol: 1, kinds: ['rating', 'undo', 'speed', 'bounce'] });
  });

  it('drops the bulk of rating entries the other machine has seen, keeping what names the item', () => {
    const a = minerva.addMedia({ ...pexels(14), variants: [{ url: 'https://x', width: 1, height: 1 }], tags: ['sea'], author: 'someone', sha256: 'cd'.repeat(32) });
    minerva.addRating(a, 2);
    const host = minerva.syncHost();
    const payload = () => JSON.parse(minerva.db.prepare('SELECT payload FROM sync_log WHERE host = ?').get(host).payload);
    expect(compactSeen(minerva, { [host]: 0 })).to.equal(0);
    expect(payload().media.variants).to.have.length(1);
    expect(compactSeen(minerva, { [host]: 1 })).to.equal(1);
    expect(payload()).to.deep.include({ rating: 2 });
    expect(payload().media).to.include({ source: 'pexels', source_id: '14', sha256: 'cd'.repeat(32) });
    expect(payload().media).to.not.have.any.keys('variants', 'tags', 'author');
    expect(compactSeen(minerva, { [host]: 1 })).to.equal(0);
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
