import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { purgeTrash, trashDays } from '../../src/library/purge.js';
import { PurgeCommand } from '../../src/commands/PurgeCommand.js';
import { fakeSha, makeConfig, silentLogger } from '../helpers/fakes.js';

describe('trash purge', () => {
  let dir, db, config;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-purge-'));
    config = makeConfig({ 'paths.trash': path.join(dir, 'trash'), 'library.trash_days': 30 });
    db = new DatabaseManager();
    db.initialize(':memory:');
  });

  afterEach(async () => {
    sinon.restore();
    db.close();
    await fs.remove(dir);
  });

  // A skipped item whose file sits in `folder`, skipped `age` days ago
  async function skipped(name, { age = 31, folder = 'trash' } = {}) {
    const file = path.join(dir, folder, name);
    await fs.outputFile(file, 'media');
    const id = db.addMedia({ kind: 'image', source: 'pexels', source_id: name, path: file });
    db.updateMedia(id, { sha256: fakeSha(id) });
    db.addRating(id, 0);
    db.db.prepare(`UPDATE media SET status_changed_at = datetime('now', ?) WHERE id = ?`).run(`-${age} days`, id);
    return id;
  }

  const run = (options = {}) => purgeTrash({ config, database: db, logger: silentLogger, ...options });

  it('deletes expired trash files and keeps their rows and ratings with no path', async () => {
    const old = await skipped('old.jpg');
    const recent = await skipped('recent.jpg', { age: 5 });
    const file = db.getMedia(old).path;

    const result = await run();

    expect(result.purged.map(m => m.id)).to.deep.equal([old]);
    expect(await fs.pathExists(file)).to.be.false;
    expect(db.getMedia(old)).to.include({ path: null, status: 'skipped' });
    expect(db.getLatestRating(old)).to.include({ rating: 0, final: 1 });
    // Undo skips the purged item and reaches the recent skip, whose file still exists
    expect(db.getLastRating().media_id).to.equal(recent);
    expect(await fs.pathExists(db.getMedia(recent).path)).to.be.true;
    expect((await run()).purged).to.deep.equal([]);
  });

  it('deletes the reversed copy of a purged video', async () => {
    config.set('paths.bounce', path.join(dir, 'bounce'));
    const id = await skipped('old.mp4');
    const copy = path.join(dir, 'bounce', `${fakeSha(id)}.mp4`);
    await fs.outputFile(copy, 'reversed');
    await run();
    expect(await fs.pathExists(copy)).to.be.false;
  });

  it('removes the thumbnails of purged and removed items, keeping the rest', async () => {
    const thumbnails = path.join(dir, 'thumbnails');
    config.set('paths.thumbnails', thumbnails);
    const purged = await skipped('old.jpg');
    const kept = await skipped('recent.jpg', { age: 5 });
    const removed = 999;
    const names = id => [`${id}.jpg`, `${id}.still.jpg`];
    for (const name of [...names(purged), ...names(kept), ...names(removed), 'notes.txt']) await fs.outputFile(path.join(thumbnails, name), 'x');

    const result = await run();

    expect(result.thumbnails).to.equal(4);
    expect((await fs.readdir(thumbnails)).sort()).to.deep.equal([...names(kept), 'notes.txt'].sort());
  });

  it('removes the search pictures of results downloaded, removed or without a picture, and old pieces', async () => {
    const previews = path.join(dir, 'thumbnails', 'previews');
    config.set('paths.thumbnails', path.join(dir, 'thumbnails'));
    const shown = db.addMedia({ kind: 'image', source: 'pexels', source_id: 'a', preview_url: 'https://images.pexels.com/a.jpg' });
    const downloaded = db.addMedia({ kind: 'image', source: 'pexels', source_id: 'b', path: path.join(dir, 'b.jpg'), preview_url: 'https://images.pexels.com/b.jpg' });
    const bare = db.addMedia({ kind: 'image', source: 'pexels', source_id: 'c' });
    for (const name of [shown, downloaded, bare, 998].map(id => `${id}.jpg`)) await fs.outputFile(path.join(previews, name), 'x');
    await fs.outputFile(path.join(previews, `${shown}.jpg.1.part`), 'x');
    const old = path.join(previews, `${bare}.jpg.2.part`);
    await fs.outputFile(old, 'x');
    const hourAgo = new Date(Date.now() - 3600_000);
    await fs.utimes(old, hourAgo, hourAgo);

    const result = await run();

    expect(result.thumbnails).to.equal(4);
    expect((await fs.readdir(previews)).sort()).to.deep.equal([`${shown}.jpg`, `${shown}.jpg.1.part`]);
  });

  it('lists without deleting on a dry run', async () => {
    const id = await skipped('old.jpg');
    const result = await run({ dryRun: true });
    expect(result.purged.map(m => m.id)).to.deep.equal([id]);
    expect(await fs.pathExists(db.getMedia(id).path)).to.be.true;
  });

  it('treats an already missing file as purged', async () => {
    const id = await skipped('old.jpg');
    await fs.remove(db.getMedia(id).path);
    expect((await run()).purged.map(m => m.id)).to.deep.equal([id]);
    expect(db.getMedia(id).path).to.be.null;
  });

  it('keeps the row of a file moved out of the trash while purge ran (a sync keeping it, an undo)', async () => {
    const first = await skipped('first.jpg');
    const second = await skipped('second.jpg');
    const kept = path.join(dir, 'media', 'second.jpg');
    // Moved while the first is purged: the second's file and row change before its turn
    const unlink = sinon.spy(async file => {
      if (file.endsWith('first.jpg')) {
        await fs.move(db.getMedia(second).path, kept);
        db.updateMedia(second, { path: kept });
        db.addRating(second, 2);
      }
      await fs.unlink(file);
    });
    const result = await run({ unlink });
    expect(result.purged.map(m => m.id)).to.deep.equal([first]);
    expect(unlink.callCount).to.equal(1);
    expect(db.getMedia(second)).to.include({ path: kept, status: 'kept' });
    expect(await fs.pathExists(kept)).to.equal(true);
  });

  it('keeps the row when the file went during the unlink itself, found by its row', async () => {
    const id = await skipped('moving.jpg');
    const moved = path.join(dir, 'media', 'moving.jpg');
    const result = await run({ unlink: async file => {
      await fs.move(file, moved);
      db.updateMedia(id, { path: moved });
      throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    } });
    expect(result.purged).to.deep.equal([]);
    expect(db.getMedia(id).path).to.equal(moved);
  });

  it('leaves the row for the next run when unlink fails', async () => {
    const id = await skipped('old.jpg');
    const unlink = async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
    const result = await run({ unlink });
    expect(result.failed.map(m => m.id)).to.deep.equal([id]);
    expect(db.getMedia(id).path).to.not.be.null;
  });

  it('never deletes skipped files outside the trash folder', async () => {
    const id = await skipped('stray.jpg', { folder: 'media' });
    const result = await run();
    expect(result.failed.map(m => m.id)).to.deep.equal([id]);
    expect(await fs.pathExists(db.getMedia(id).path)).to.be.true;
  });

  it('is disabled by trash_days 0 and rejects invalid values', async () => {
    const id = await skipped('old.jpg');
    config.set('library.trash_days', 0);
    expect(await run()).to.deep.include({ disabled: true, purged: [] });
    expect(await fs.pathExists(db.getMedia(id).path)).to.be.true;
    for (const bad of [-1, 1.5, '30']) {
      config.set('library.trash_days', bad);
      expect(() => trashDays(config)).to.throw('trash_days');
    }
  });

  describe('PurgeCommand', () => {
    beforeEach(() => {
      sinon.stub(console, 'log');
      sinon.stub(console, 'error');
    });
    afterEach(() => { process.exitCode = undefined; });

    it('reports what was purged or would be', async () => {
      const id = await skipped('old.jpg');
      const command = new PurgeCommand(config, db, silentLogger);
      await command.purge({ dryRun: true });
      expect(console.log.calledWithMatch(`Would purge #${id}`)).to.be.true;
      await command.purge();
      expect(console.log.calledWithMatch(`Purged #${id}`)).to.be.true;
      expect(console.log.calledWithMatch('Purged 1 item(s) skipped more than 30 day(s) ago')).to.be.true;
    });

    it('says when purging is disabled and fails when an item could not be purged', async () => {
      const command = new PurgeCommand(config, db, silentLogger);
      config.set('library.trash_days', 0);
      await command.purge();
      expect(console.log.calledWithMatch('disabled')).to.be.true;

      config.set('library.trash_days', 30);
      await skipped('stray.jpg', { folder: 'media' });
      await command.purge();
      expect(process.exitCode).to.equal(1);
    });
  });
});
