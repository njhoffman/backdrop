import { expect } from 'chai';
import sinon from 'sinon';
import os from 'os';
import path from 'path';
import fs from 'fs-extra';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { SYNC_PROTOCOL, SyncService, serveCommand } from '../../src/services/SyncService.js';
import { SyncSchedule } from '../../src/display/daemon/Sync.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

// One machine: its folders, database, display control stand-in and sync service
async function machine(root, name) {
  const dir = path.join(root, name);
  const config = makeConfig({
    'paths.runtime': path.join(dir, 'run'), 'paths.media': path.join(dir, 'media'), 'paths.trash': path.join(dir, 'trash'),
    'paths.inbox': path.join(dir, 'inbox'), 'sync.peer': name === 'minerva' ? 'charon' : 'minerva'
  });
  for (const folder of ['media', 'trash', 'inbox']) await fs.ensureDir(path.join(dir, folder));
  const database = new DatabaseManager();
  database.initialize(':memory:');
  const control = { removeMedia: sinon.stub().resolves(), appendMedia: sinon.stub().resolves({}), refreshMedia: sinon.stub().resolves() };
  return { dir, config, database, control };
}

// A spawn standing in for ssh: the other machine's `backdrop sync --serve`, in this process over pipes
function sshTo(peer, calls = []) {
  return (file, args) => {
    calls.push([file, args]);
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => { child.stdin.end(); child.stdout.end(); };
    peer.serve(child.stdin, child.stdout).finally(() => {
      child.stdout.end();
      setImmediate(() => child.emit('close', 0));
    });
    return child;
  };
}

describe('SyncService', () => {
  let root;
  let minerva;
  let charon;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-sync-'));
    minerva = await machine(root, 'minerva');
    charon = await machine(root, 'charon');
    charon.service = new SyncService({ ...charon, logger: silentLogger, hostname: 'charon' });
  });

  afterEach(async () => {
    minerva.database.close();
    charon.database.close();
    await fs.remove(root);
  });

  const roomy = async () => ({ bavail: 1e9, bsize: 4096 });
  const service = (options = {}) => new SyncService({ ...minerva, logger: silentLogger, hostname: 'minerva', spawn: sshTo(charon.service, options.calls), statfs: roomy, ...options });

  // minerva is restored from a backup, rates again (reusing numbers charon holds), and either side starts the syncs
  for (const [role, start] of [['client', 'minerva'], ['server', 'charon']]) {
    it(`brings both databases together after one was restored from a backup, as the ${role}`, async () => {
      const item = id => ({ kind: 'image', source: 'pexels', source_id: String(id) });
      for (const id of [1, 2, 3, 4]) for (const each of [minerva, charon]) each.database.addMedia(item(id));
      const peers = () => ({
        minerva: () => new SyncService({ ...minerva, logger: silentLogger, hostname: 'minerva', spawn: sshTo(charon.service), statfs: roomy }),
        charon: () => new SyncService({ ...charon, logger: silentLogger, hostname: 'charon', statfs: roomy,
          spawn: sshTo(new SyncService({ ...minerva, logger: silentLogger, hostname: 'minerva' })) })
      });
      const sync = () => peers()[start]().run({ download: false });
      const rate = (id, value) => minerva.database.addRating(minerva.database.getMediaBySource('pexels', String(id)).id, value);
      rate(1, 3);
      await sync();
      await sync();
      const backup = path.join(minerva.dir, 'backup.db');
      minerva.database.db.prepare('VACUUM INTO ?').run(backup);
      rate(2, 3);
      rate(3, 3);
      await sync();
      // Restored: 2 and 3 are lost here, and new ratings take their numbers and one more
      minerva.database.close();
      minerva.database = new DatabaseManager();
      minerva.database.initialize(backup);
      rate(4, 1);
      rate(4, 2);
      rate(4, 3);
      minerva.database.undoLastRating();
      await sync();
      await sync();
      const ratings = each => [1, 2, 3, 4].map(id => {
        const media = each.database.getMediaBySource('pexels', String(id));
        return each.database.getLatestRating(media.id)?.rating ?? null;
      });
      expect(ratings(minerva)).to.deep.equal([3, 3, 3, 2]);
      expect(ratings(charon)).to.deep.equal([3, 3, 3, 2]);
      const again = await sync();
      expect([again.received, again.sent]).to.deep.equal([0, 0]);
    });
  }

  it('exchanges both ways over the peer\'s backdrop sync --serve, moving files to where their status puts them', async () => {
    // Both have the item, in the inbox; charon skips it, minerva keeps another
    const file = path.join(minerva.dir, 'inbox', 'remote-1.mp4');
    await fs.outputFile(file, 'video');
    const here = minerva.database.addMedia({ kind: 'video', source: 'pexels', source_id: '1', path: file });
    const there = charon.database.addMedia({ kind: 'video', source: 'pexels', source_id: '1', path: path.join(charon.dir, 'inbox', 'remote-1.mp4') });
    await fs.outputFile(path.join(charon.dir, 'inbox', 'remote-1.mp4'), 'video');
    charon.database.addRating(there, 0);
    const mine = path.join(minerva.dir, 'inbox', 'remote-2.mp4');
    await fs.outputFile(mine, 'video');
    const kept = minerva.database.addMedia({ kind: 'video', source: 'pexels', source_id: '2', path: mine });
    minerva.database.addRating(kept, 2);

    const calls = [];
    const result = await service({ calls }).run({ download: false });
    expect(result).to.include({ peer: 'charon', peer_name: 'charon', received: 1, sent: 1, moved: 1, downloaded: 0 });
    expect(calls[0][1].slice(-3)).to.deep.equal(['charon', '--', serveCommand('backdrop sync --serve')]);
    // The skip from charon: minerva's file in the trash and out of its playlists
    expect(minerva.database.getMedia(here)).to.include({ status: 'skipped', path: path.join(minerva.dir, 'trash', 'remote-1.mp4') });
    expect(await fs.pathExists(path.join(minerva.dir, 'trash', 'remote-1.mp4'))).to.equal(true);
    expect(minerva.control.removeMedia.calledOnce).to.equal(true);
    // minerva's keep: a row with no file on charon, kept
    expect(charon.database.getMediaBySource('pexels', '2')).to.include({ status: 'kept', path: null });
    // The result for status
    expect(await service().status()).to.include({ ok: true, received: 1, sent: 1 });
  });

  it('moves the files after the exchange, so a slow playlist update cannot run it past its timeout', async () => {
    const file = path.join(minerva.dir, 'inbox', 'remote-7.mp4');
    await fs.outputFile(file, 'video');
    const here = minerva.database.addMedia({ kind: 'video', source: 'pexels', source_id: '7', path: file });
    const there = charon.database.addMedia({ kind: 'video', source: 'pexels', source_id: '7' });
    charon.database.addRating(there, 0);
    minerva.control.removeMedia = sinon.stub().callsFake(() => new Promise(resolve => setTimeout(resolve, 300)));
    const result = await service({ timeout: 150 }).run({ download: false });
    expect(result).to.include({ received: 1, moved: 1 });
    expect(minerva.database.getMedia(here).path).to.equal(path.join(minerva.dir, 'trash', 'remote-7.mp4'));
  });

  it('downloads the items kept elsewhere that have no file here, into the library', async () => {
    const remote = charon.database.addMedia({ kind: 'image', source: 'pexels', source_id: '5' });
    charon.database.db.prepare("UPDATE media SET path = '/x/remote-5.jpg' WHERE id = ?").run(remote);
    charon.database.addRating(remote, 1);
    const download = sinon.stub().callsFake(async ({ ids }) => {
      const file = path.join(minerva.dir, 'inbox', 'remote-5.jpg');
      await fs.outputFile(file, 'jpeg');
      minerva.database.updateMedia(ids[0], { path: file });
      return { downloaded: ids };
    });
    const result = await service({ download: async () => ({ download }) }).run();
    expect(download.firstCall.args[0]).to.include({ kept: true, total: 1 });
    expect(result.downloaded).to.equal(1);
    expect(minerva.database.getMediaBySource('pexels', '5').path).to.equal(path.join(minerva.dir, 'media', 'remote-5.jpg'));
  });

  it('takes a rating from the other machine while it downloads, and runs one lot of downloads at a time', async () => {
    const remote = charon.database.addMedia({ kind: 'image', source: 'pexels', source_id: '5' });
    charon.database.db.prepare("UPDATE media SET path = '/x/remote-5.jpg' WHERE id = ?").run(remote);
    charon.database.addRating(remote, 1);
    let during;
    const download = async () => {
      during = [await service().run({ download: false }), await service().runDownloads()];
      return { downloaded: [] };
    };
    await service({ download: async () => ({ download }) }).run();
    expect(during[0]).to.include({ received: 0, downloaded: 0 });
    expect(during[1]).to.deep.equal({ busy: true, downloaded: 0 });
    expect(await service().status()).to.include({ ok: true, downloaded: 0 });
  });

  it('moves the file a sync stopped before moving, at the next sync, and leaves items rated only here', async () => {
    const file = path.join(minerva.dir, 'inbox', 'remote-3.mp4');
    await fs.outputFile(file, 'video');
    const here = minerva.database.addMedia({ kind: 'video', source: 'pexels', source_id: '3', path: file });
    const there = charon.database.addMedia({ kind: 'video', source: 'pexels', source_id: '3' });
    charon.database.addRating(there, 0);
    // Stored by an earlier sync that died before moving the file
    const { applyEntries, entriesAfter } = await import('../../src/sync/log.js');
    applyEntries(minerva.database, entriesAfter(charon.database));
    expect(minerva.database.getMedia(here)).to.include({ status: 'skipped', path: file });
    // Skipped here, by hand, with its file left in the media folder on purpose: not the sync's to move
    const own = path.join(minerva.dir, 'media', 'local-1.png');
    await fs.outputFile(own, 'image');
    const mine = minerva.database.addMedia({ kind: 'image', source: 'local', source_id: '1', path: own });
    minerva.database.setStatus(mine, 'skipped');

    const result = await service().run({ download: false });
    expect(result.moved).to.equal(1);
    expect(minerva.database.getMedia(here).path).to.equal(path.join(minerva.dir, 'trash', 'remote-3.mp4'));
    expect(minerva.database.getMedia(mine).path).to.equal(own);
    expect(minerva.control.removeMedia.calledOnce).to.equal(true);
  });

  it('keeps the original when a kept item\'s download duplicates it, moving its file into the library', async () => {
    const file = path.join(minerva.dir, 'inbox', 'local-1.jpg');
    await fs.outputFile(file, 'jpeg');
    const original = minerva.database.addMedia({ kind: 'image', source: 'local', source_id: '1', path: file });
    const remote = charon.database.addMedia({ kind: 'image', source: 'pexels', source_id: '5' });
    charon.database.db.prepare("UPDATE media SET path = '/x/remote-5.jpg' WHERE id = ?").run(remote);
    charon.database.addRating(remote, 2);
    // As the real download finding the same content here
    const download = sinon.stub().callsFake(async ({ ids }) => ({ downloaded: [], duplicates: ids, originals: [minerva.database.markDuplicate(ids[0], original)] }));
    await service({ download: async () => ({ download }) }).run();
    expect(minerva.database.getMedia(original)).to.include({ status: 'kept', path: path.join(minerva.dir, 'media', 'local-1.jpg') });
    expect(minerva.control.appendMedia.calledWith([original])).to.equal(true);
    // Done with, not tried again
    expect(minerva.database.findMedia({ downloaded: false, status: 'kept' })).to.deep.equal([]);
  });

  it('leaves the kept items for later on a nearly full disk, and keeps to the hourly limit', async () => {
    for (let n = 20; n < 26; n++) charon.database.addRating(charon.database.addMedia({ kind: 'image', source: 'pexels', source_id: String(n) }), 1);
    // As a real download: the item gets its file
    const download = sinon.stub().callsFake(async ({ ids }) => {
      for (const id of ids) minerva.database.updateMedia(id, { path: path.join(minerva.dir, 'inbox', `remote-${id}.jpg`) });
      return { downloaded: ids };
    });
    const full = async () => ({ bavail: 1000, bsize: 4096 });
    expect((await service({ download: async () => ({ download }), statfs: full }).run()).downloaded).to.equal(0);
    expect(download.called).to.equal(false);
    minerva.config.set('sync.downloads_per_hour', 4);
    let clock = 1_000_000_000;
    const now = () => clock;
    expect((await service({ download: async () => ({ download }), now }).run()).downloaded).to.equal(4);
    expect((await service({ download: async () => ({ download }), now }).run()).downloaded).to.equal(0);
    clock += 3600_001;
    expect((await service({ download: async () => ({ download }), now }).run()).downloaded).to.equal(2);
  });

  it('leaves a kept item that did not download for a day, so it holds no slot', async () => {
    const remote = charon.database.addMedia({ kind: 'image', source: 'pexels', source_id: '6' });
    charon.database.addRating(remote, 1);
    const download = sinon.stub().resolves({ downloaded: [] });
    await service({ download: async () => ({ download }) }).run();
    await service({ download: async () => ({ download }) }).run();
    expect(download.callCount).to.equal(1);
  });

  it('tries again at the next sync what a rate limit or lost connection kept from being tried', async () => {
    for (const id of ['6', '7']) charon.database.addRating(charon.database.addMedia({ kind: 'image', source: 'pexels', source_id: id }), 1);
    const download = sinon.stub().callsFake(async ({ ids }) => ({ downloaded: [], unreached: ids.slice(1) }));
    await service({ download: async () => ({ download }) }).run();
    await service({ download: async () => ({ download }) }).run();
    expect(download.secondCall.args[0].ids).to.deep.equal(download.firstCall.args[0].ids.slice(1));
  });

  it('says once that the disk holds kept items back, records it, and says when they go on', async () => {
    charon.database.addRating(charon.database.addMedia({ kind: 'image', source: 'pexels', source_id: '6' }), 1);
    const notify = sinon.stub().resolves();
    const logger = { ...silentLogger, warn: sinon.spy(), info: sinon.spy() };
    const download = sinon.stub().resolves({ downloaded: [] });
    const options = { download: async () => ({ download }), notify, logger };
    const full = async () => ({ bavail: 1000, bsize: 4096 });
    for (let turn = 0; turn < 3; turn++) await service({ ...options, statfs: full }).run();
    expect(notify.callCount).to.equal(1);
    expect(logger.warn.callCount).to.equal(1);
    const status = () => service().status();
    expect((await status()).kept).to.deep.equal({ missing: 1, failed: 0, held: { reason: 'disk', free_gb: 0, min_free_gb: 10 } });
    await service(options).run();
    expect(logger.info.calledWithMatch('the disk has room')).to.equal(true);
    expect((await status()).kept).to.deep.equal({ missing: 1, failed: 1, held: null });
  });

  it('moves a file back when its path cannot be saved, and takes one an earlier sync left moved', async () => {
    const file = path.join(minerva.dir, 'inbox', 'remote-3.mp4');
    const target = path.join(minerva.dir, 'trash', 'remote-3.mp4');
    await fs.outputFile(file, 'video');
    const here = minerva.database.addMedia({ kind: 'video', source: 'pexels', source_id: '3', path: file });
    charon.database.addRating(charon.database.addMedia({ kind: 'video', source: 'pexels', source_id: '3' }), 0);
    const locked = sinon.stub(minerva.database, 'updateMedia').throws(new Error('database is locked'));
    await service().run();
    expect(await fs.pathExists(file)).to.equal(true);
    expect(await fs.pathExists(target)).to.equal(false);
    locked.restore();
    await fs.move(file, target);
    await service().run();
    expect(minerva.database.getMedia(here).path).to.equal(target);
  });

  it('gives up a client that goes quiet, so that the next one gets the lock', async () => {
    const quick = new SyncService({ ...charon, logger: silentLogger, hostname: 'charon', timeout: 30 });
    const input = new PassThrough();
    const output = new PassThrough();
    input.write(`${JSON.stringify(service().hello())}\n`);
    expect(await quick.serve(input, output)).to.deep.equal({ applied: 0 });
    const said = [];
    for (let chunk = output.read(); chunk; chunk = output.read()) said.push(chunk.toString());
    expect(said.join('')).to.include('no changes came in time');
    expect((await service().run()).ok ?? true).to.equal(true);
    expect((await quick.serve(new PassThrough(), new PassThrough())).applied).to.equal(0);
  });

  it('says why a sync failed, records it, and runs one at a time', async () => {
    const silent = () => {
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => {};
      setImmediate(() => {
        child.stderr.write('ssh: connect to host charon port 22: No route to host\n');
        child.stdout.end();
        setImmediate(() => child.emit('close', 255));
      });
      return child;
    };
    const error = await service({ spawn: silent }).run().catch(caught => caught);
    expect(error.message).to.equal('Sync with charon failed: no answer (ssh: connect to host charon port 22: No route to host)');
    expect(await service().status()).to.include({ ok: false });
    const none = await service({ config: makeConfig({ 'paths.runtime': minerva.config.get().paths.runtime }) }).run().catch(caught => caught.message);
    expect(none).to.equal('No machine to sync with: set sync.peer (or pass --peer)');
  });

  it('fails, rather than crashing, when the peer exits after its hello', async () => {
    const dying = () => {
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => {};
      // The peer answers hello, then is gone: writing to it fails as a closed pipe does
      child.stdin.once('data', () => {
        child.stdout.write(`${JSON.stringify({ type: 'hello', protocol: SYNC_PROTOCOL, host: 'charon-db', name: 'charon', seen: {}, entries: [] })}\n`);
        child.stdin.write = () => {
          setImmediate(() => child.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })));
          return false;
        };
        child.stdout.end();
        setImmediate(() => child.emit('close', 255));
      });
      return child;
    };
    const error = await service({ spawn: dying }).run().catch(caught => caught);
    expect(error.message).to.match(/^Sync with charon failed: it did not confirm/);
    expect(await service().status()).to.include({ ok: false });
  });

  it('refuses a peer that is this same database, and one busy with a sync of its own', async () => {
    const elsewhere = makeConfig({ 'paths.runtime': path.join(root, 'other-run') });
    const self = new SyncService({ ...minerva, config: elsewhere, logger: silentLogger });
    const error = await service({ spawn: sshTo(self) }).run().catch(caught => caught);
    expect(error.message).to.match(/it is this database/);
    // The same runtime dir: the client's own lock is held, so the other end answers busy
    const busy = new SyncService({ ...minerva, logger: silentLogger });
    const refused = await service({ spawn: sshTo(busy) }).run().catch(caught => caught);
    expect(refused.message).to.equal('Sync with charon failed: a sync is running there');
  });
});

describe('SyncSchedule', () => {
  const daemon = (peer = 'charon') => {
    let head = 0;
    const state = { clock: 0 };
    return {
      state,
      setHead: value => { head = value; },
      daemon: {
        stopping: false, now: () => state.clock, logger: silentLogger,
        config: { get: () => ({ sync: { peer, interval_minutes: 5 } }) },
        database: { findMedia: () => state.kept ?? [], syncHost: () => 'me', db: { prepare: () => ({ get: () => ({ seq: head }) }) } }
      }
    };
  };

  it('syncs at once, after a change made here, and every interval otherwise', async () => {
    const { daemon: fake, state, setHead } = daemon();
    const run = sinon.stub().resolves();
    const schedule = new SyncSchedule(fake, { run });
    await schedule.tick();
    expect(run.callCount).to.equal(1);
    state.clock = 15_000;
    expect(schedule.tick()).to.equal(null);
    setHead(4);
    await schedule.tick();
    expect(run.callCount).to.equal(2);
    state.clock = 15_000 + 5 * 60_000;
    await schedule.tick();
    expect(run.callCount).to.equal(3);
  });

  it('syncs a change made while kept items download, which one run at a time does', async () => {
    const { daemon: fake, state, setHead } = daemon();
    const run = sinon.stub().resolves();
    let finish;
    const fetch = sinon.stub().callsFake(() => new Promise(resolve => { finish = resolve; }));
    const schedule = new SyncSchedule(fake, { run, fetch });
    await schedule.tick();
    expect(schedule.fetching).to.equal(null);
    state.kept = [{ source: 'pexels' }];
    for (const head of [4, 5]) {
      setHead(head);
      await schedule.tick();
    }
    expect(run.callCount).to.equal(3);
    expect(fetch.callCount).to.equal(1);
    const { fetching } = schedule;
    finish();
    await fetching;
    setHead(6);
    await schedule.tick();
    expect(fetch.callCount).to.equal(2);
    finish();
  });

  it('warns of a machine that is off once, not at every interval', async () => {
    const { daemon: fake, state } = daemon();
    const warn = sinon.stub();
    fake.logger = { ...silentLogger, warn };
    const schedule = new SyncSchedule(fake, { run: sinon.stub().rejects(new Error('No route to host')) });
    for (let turn = 0; turn < 4; turn++) {
      state.clock = turn * 5 * 60_000;
      await schedule.tick();
    }
    expect(warn.callCount).to.equal(1);
  });

  it('waits for the interval after a failure, whatever changes, and does nothing without a peer', async () => {
    const { daemon: fake, state, setHead } = daemon();
    const run = sinon.stub().rejects(new Error('No route to host'));
    const schedule = new SyncSchedule(fake, { run });
    await schedule.tick();
    state.clock = 30_000;
    setHead(9);
    expect(schedule.tick()).to.equal(null);
    expect(run.callCount).to.equal(1);
    const none = daemon(null);
    expect(new SyncSchedule(none.daemon, { run }).tick()).to.equal(null);
  });
});
