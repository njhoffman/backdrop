import { expect } from 'chai';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import sinon from 'sinon';
import { Readable } from 'stream';
import axios from 'axios';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { DownloadCommand } from '../../src/commands/DownloadCommand.js';
import { SourceRegistry } from '../../src/sources/SourceRegistry.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

const variant = (width, height) => ({ url: `https://example.com/${width}`, width, height, mime: 'video/mp4' });

describe('DownloadCommand', () => {
  let dir, db, config, source, control, command, exitCode;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-download-'));
    db = new DatabaseManager(); db.initialize(':memory:');
    config = makeConfig({ 'paths.inbox': path.join(dir, 'inbox') });
    source = { name: 'fake', downloadVariants: async media => media.variants };
    control = { appendMedia: sinon.stub().resolves() };
    command = new DownloadCommand(config, db, silentLogger, { sources: new SourceRegistry(config, [source]), control,
      monitors: async () => [{ name: 'DP-1', width: 1920, height: 1080 }],
      probe: async () => ({ kind: 'video', width: 1920, height: 1080, duration: 12 }),
      fingerprint: async () => 'f', measure: async () => { throw new Error('no video'); }, transfer: sinon.spy(async (url, file) => fs.writeFile(file, url)) });
    exitCode = process.exitCode;
    sinon.stub(console, 'log'); sinon.stub(console, 'error');
  });
  afterEach(async () => { sinon.restore(); process.exitCode = exitCode; db.close(); await fs.remove(dir); });
  const add = (sourceId = 1, variants = [variant(3840, 2160), variant(640, 480), variant(1920, 1080)]) =>
    db.addMedia({ source: 'fake', source_id: sourceId, kind: 'video', width: 3840, height: 2160, variants });

  it('chooses the smallest fitting variant and stores measured dimensions, hash and inbox path', async () => {
    const id = add();
    const result = await command.download({ total: 1 });
    expect(result.downloaded).to.deep.equal([id]);
    expect(command.transfer.firstCall.args[0]).to.equal('https://example.com/1920');
    expect(db.getMedia(id)).to.include({ status: 'new', width: 1920, height: 1080, duration: 12 });
    expect(db.getMedia(id).sha256).to.have.length(64);
    expect(db.getMedia(id).path).to.equal(path.join(dir, 'inbox', `remote-${id}.mp4`));
    expect(control.appendMedia.calledOnceWithExactly([id])).to.be.true;
    expect(await fs.readdir(config.get().paths.inbox)).to.deep.equal([`remote-${id}.mp4`]);
  });

  it('keeps the real size of a variant listed larger than it is, and takes the next larger one, never that one again', async () => {
    const id = add(1, [variant(1920, 1080), variant(3840, 2160)]);
    command.probe = async file => ({ kind: 'video', duration: 12, ...((await fs.readFile(file, 'utf8')).endsWith('/1920') ? { width: 1900, height: 1068 } : { width: 3840, height: 2160 }) });
    expect((await command.download({ total: 1 })).downloaded).to.deep.equal([id]);
    expect(command.transfer.args.map(args => args[0])).to.deep.equal(['https://example.com/1920', 'https://example.com/3840']);
    expect(db.getMedia(id).variants[0]).to.include({ width: 1900, height: 1068 });

    const small = add(2, [variant(1920, 1080)]);
    expect(await command.download({ total: 1 })).to.deep.include({ failed: 1, unreached: [] });
    expect(await command.download({ total: 1 })).to.include({ failed: 0, skipped: 1 });
    expect(command.transfer.callCount).to.equal(3);
    expect(db.getMedia(small).path).to.equal(null);
  });

  it('names the items a rate limit or a lost connection kept from being tried', async () => {
    const [first, second] = [add(1), add(2)];
    command.transfer = sinon.stub().rejects(Object.assign(new Error('slow down'), { status: 429 }));
    expect((await command.download({ total: 5 })).unreached).to.have.members([first, second]);
    command.transfer = sinon.stub().rejects(Object.assign(new Error('no route'), { code: 'ENOTFOUND' }));
    expect((await command.download({ total: 5 })).unreached).to.have.members([first, second]);
    command.transfer = sinon.stub().rejects(new Error('gone'));
    expect((await command.download({ total: 5 })).unreached).to.deep.equal([]);
  });

  it('downloads items kept on another machine with kept (rating sync), keeping their status', async () => {
    const kept = add(1);
    db.setStatus(kept, 'kept');
    const fresh = add(2);
    const result = await command.download({ kept: true, ids: [kept, fresh], total: 5 });
    expect(result.downloaded).to.deep.equal([kept]);
    expect(db.getMedia(kept)).to.include({ status: 'kept', path: path.join(dir, 'inbox', `remote-${kept}.mp4`) });
    expect(db.getMedia(fresh).path).to.equal(null);
  });

  it('downloads a purged item again when it is kept elsewhere, though its hash is its own', async () => {
    const id = add();
    await command.download({ total: 1 });
    // Purged: the file gone, the hash kept; then kept on the other machine
    await fs.remove(db.getMedia(id).path);
    db.updateMedia(id, { path: null });
    db.setStatus(id, 'kept');
    const result = await command.download({ kept: true, ids: [id], total: 1 });
    expect(result).to.include({ failed: 0 });
    expect(result.downloaded).to.deep.equal([id]);
    expect(db.getMedia(id)).to.include({ status: 'kept', duplicate_of: null, path: path.join(dir, 'inbox', `remote-${id}.mp4`) });
  });

  it('ends at a cancel, the transfer under way included, without counting a failure', async () => {
    add(1); add(2);
    const controller = new AbortController();
    command.transfer = sinon.spy(async (url, file, onBytes, signal) => {
      controller.abort();
      expect(signal.aborted).to.equal(true);
      throw new Error('canceled');
    });
    const result = await command.download({ total: 5, signal: controller.signal });
    expect(result).to.include({ failed: 0, cancelled: true });
    expect(command.transfer.calledOnce).to.equal(true);
    expect(await fs.readdir(config.get().paths.inbox)).to.deep.equal([]);
  });

  it('skips undersized and already downloaded items and fills the requested successful count', async () => {
    add(1, [variant(640, 480)]);
    const done = add(2); db.updateMedia(done, { path: '/existing.mp4' });
    const next = add(3); add(4);
    const result = await command.download({ total: 1, type: 'videos', source: 'fake' });
    expect(result).to.include({ skipped: 1, failed: 0 });
    expect(result.downloaded).to.deep.equal([next]);
    expect(command.transfer.callCount).to.equal(1);
  });

  it('skips videos shorter than library.min_duration, by the stored and then the measured duration', async () => {
    const short = add(1);
    db.updateMedia(short, { duration: 4 });
    const unknown = add(2);
    const result = await command.download();
    expect(result).to.include({ short: 1, failed: 0 });
    expect(result.downloaded).to.deep.equal([unknown]);
    expect(command.transfer.callCount).to.equal(1);

    // The file turns out shorter than the source said
    const measured = add(3);
    command.probe = async () => ({ kind: 'video', width: 1920, height: 1080, duration: 3.2 });
    expect((await command.download()).failed).to.equal(1);
    expect(db.getMedia(measured).path).to.be.null;
    expect(await fs.readdir(config.get().paths.inbox)).to.deep.equal([`remote-${unknown}.mp4`]);

    // 0 is any length; distinct contents, so they are not duplicates of the first
    config.set('library.min_duration', 0);
    command.transfer = async (url, file) => fs.writeFile(file, file);
    command.probe = async () => ({ kind: 'video', width: 1920, height: 1080, duration: 3.2 });
    expect((await command.download()).downloaded.sort()).to.deep.equal([short, measured].sort());
  });

  it('rejects measured undersized files and cleans temporary data without marking downloaded', async () => {
    const id = add();
    command.probe = async () => ({ kind: 'video', width: 640, height: 480 });
    expect((await command.download()).failed).to.equal(1);
    expect(db.getMedia(id).path).to.be.null;
    expect(await fs.readdir(config.get().paths.inbox)).to.deep.equal([]);
    expect(process.exitCode).to.equal(1);
  });

  it('remembers what it measured through a later search of the same item', async () => {
    const id = add(1);
    command.probe = async () => ({ kind: 'video', width: 1920, height: 1080, duration: 3.2 });
    expect((await command.download()).failed).to.equal(1);
    db.upsertMedia({ source: 'fake', source_id: 1, kind: 'video', width: 3840, height: 2160, duration: 5, variants: [variant(3840, 2160), variant(640, 480), variant(1920, 1080)] });
    expect(db.getMedia(id).duration).to.equal(3.2);
    command.transfer.resetHistory();
    expect(await command.download()).to.include({ short: 1, failed: 0 });
    expect(command.transfer.called).to.equal(false);
  });

  it('stops at a full disk, leaving the rest for the next run', async () => {
    const ids = [add(1), add(2), add(3)];
    command.transfer = sinon.stub().rejects(Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }));
    const result = await command.download();
    expect(command.transfer.callCount).to.equal(1);
    expect(result.failed).to.equal(1);
    expect(result.unreached.sort()).to.deep.equal(ids.sort());
  });

  it('removes what interrupted downloads left, and nothing newer or of another name', async () => {
    const { inbox } = config.get().paths;
    const old = new Date(Date.now() - 2 * 3600_000);
    const names = ['remote-7.mp4.0f8fad5b-d9cb-469f-a165-70867728950e.partial', 'remote-8.mp4.1f8fad5b-d9cb-469f-a165-70867728950e.partial', 'mine.partial'];
    for (const name of names) await fs.outputFile(path.join(inbox, name), 'x');
    for (const name of [names[0], names[2]]) await fs.utimes(path.join(inbox, name), old, old);
    await command.download();
    expect((await fs.readdir(inbox)).sort()).to.deep.equal([names[2], names[1]].sort());
  });

  it('cleans partial files on failed transfers and continues to the next item', async () => {
    add(); const next = add(2);
    let attempts = 0;
    command.transfer = async (url, file) => {
      await fs.writeFile(file, url);
      if (++attempts === 1) throw new Error('connection reset');
    };
    const result = await command.download({ total: 1 });
    expect(result).to.include({ skipped: 0, failed: 1 });
    expect(result.downloaded).to.deep.equal([next]);
    expect(await fs.readdir(config.get().paths.inbox)).to.deep.equal([`remote-${next}.mp4`]);
  });

  it('stops at the first rate limit, since every later item would fail the same way', async () => {
    add(); add(2); add(3);
    let asked = 0;
    source.downloadVariants = async () => {
      asked++;
      throw Object.assign(new Error('Pexels rate limited until 14:05'), { status: 429 });
    };
    const result = await command.download({ total: 3 });
    expect(result).to.include({ failed: 1 });
    expect(asked).to.equal(1);
  });

  it('records duplicate content, moves its queries to the original and never fetches it again', async () => {
    const first = add();
    const firstSearch = db.addSearch('fake', 'ocean waves');
    db.addSearchResult(firstSearch, first, 1);
    await command.download({ total: 1 });
    const second = add(2);
    const secondSearch = db.addSearch('fake', 'night city');
    db.addSearchResult(secondSearch, second, 4);
    db.addSearchResult(firstSearch, second, 2);

    const result = await command.download();
    expect(result).to.include({ failed: 0 });
    expect(result.duplicates).to.deep.equal([second]);
    expect(db.getMedia(second)).to.include({ path: null, duplicate_of: first });
    expect(db.getQueries(first)).to.deep.equal(['ocean waves', 'night city']);
    expect(db.getQueries(second)).to.deep.equal([]);
    expect(db.getSearchResults(firstSearch).map(media => [media.id, media.rank])).to.deep.equal([[first, 1]]);
    expect(await fs.pathExists(db.getMedia(first).path)).to.be.true;
    expect(await fs.readdir(config.get().paths.inbox)).to.deep.equal([`remote-${first}.mp4`]);
    expect(process.exitCode).to.not.equal(1);

    command.transfer.resetHistory();
    expect((await command.download()).duplicates).to.deep.equal([]);
    expect(command.transfer.called).to.be.false;
  });

  it('prints each download with resolution, duration, size, path and queries', async () => {
    const id = add();
    db.addSearchResult(db.addSearch('fake', 'ocean waves'), id, 1);
    const result = await command.download({ total: 1 });
    const text = console.log.args.flat().join('\n');
    expect(text).to.include(`#${id}  video  1920x1080  0:12  landscape  fake`);
    expect(text).to.include(`    ${path.join(dir, 'inbox', `remote-${id}.mp4`)}`);
    expect(text).to.include('    "ocean waves"');
    expect(text).to.match(/Downloaded 1 \(24 B in \d+s\)  ·  duplicates 0  ·  no suitable variant 0  ·  failed 0  ·  pending 0/);
    expect(result.bytes).to.equal(24);
  });

  describe('pending', () => {
    it('lists pending items with the variant to download and counts by query, offline', async () => {
      const a = add(1);
      const b = db.addMedia({ source: 'fake', source_id: 2, kind: 'image', width: 800, height: 600, variants: [variant(800, 600)] });
      const done = add(3); db.updateMedia(done, { path: '/existing.mp4' });
      const ocean = db.addSearch('fake', 'ocean');
      db.addSearchResult(ocean, a, 1); db.addSearchResult(ocean, b, 2);
      db.addSearchResult(db.addSearch('fake', 'Ocean'), a, 1);
      db.addSearchResult(db.addSearch('fake', 'city'), a, 3);

      const result = await command.pending();
      const text = console.log.args.flat().join('\n');
      expect(result.items.map(media => media.id)).to.deep.equal([a, b]);
      expect(text).to.include(`#${a}  video  3840x2160  landscape  fake  1920x1080 video/mp4`);
      expect(text).to.include(`#${b}  image  800x600  landscape  fake  no suitable variant`);
      expect(text).to.include('    "ocean", "city"');
      expect(text).to.include([
        '         pending  images  videos  downloaded',
        '  "ocean"        2       1       1           0',
        '  "city"         1       0       1           0',
        '  total          2       1       1           0'
      ].join('\n'));
      expect(text).to.include('2 pending: 1 videos, 1 images  target 1920x1080, 1 without a suitable variant');
      expect(command.transfer.called).to.be.false;
    });

    it('counts items each query already downloaded, once each in the total, of the kinds listed', async () => {
      const pendingVideo = add(1);
      const doneVideo = add(2); db.updateMedia(doneVideo, { path: '/v2.mp4' });
      const doneImage = db.addMedia({ source: 'fake', source_id: 3, kind: 'image', width: 4000, height: 3000, path: '/i3.jpg' });
      const sky = db.addSearch('fake', 'sky');
      const Sky = db.addSearch('fake', 'Sky');
      for (const id of [pendingVideo, doneVideo, doneImage]) db.addSearchResult(sky, id, 1);
      db.addSearchResult(Sky, doneVideo, 1);
      db.addSearchResult(db.addSearch('fake', 'sea'), pendingVideo, 1);
      db.addSearchResult(db.addSearch('fake', 'sea'), doneVideo, 2);

      await command.pending();
      let text = console.log.args.flat().join('\n');
      expect(text).to.match(/"sky"\s+1\s+0\s+1\s+2\n/);
      expect(text).to.match(/"sea"\s+1\s+0\s+1\s+1\n/);
      // doneVideo was found by both queries but counts once
      expect(text).to.match(/total\s+1\s+0\s+1\s+2/);
      console.log.resetHistory();
      await command.pending({ type: 'videos' });
      text = console.log.args.flat().join('\n');
      expect(text).to.match(/"sky"\s+1\s+0\s+1\s+1\n/);
    });

    it('works without known monitors and filters by type and number', async () => {
      add(1); add(2);
      db.addMedia({ source: 'fake', source_id: 3, kind: 'image', width: 4000, height: 3000 });
      command.monitors = async () => [];
      const result = await command.pending({ type: 'videos', number: '1' });
      const text = console.log.args.flat().join('\n');
      expect(result.items).to.have.length(1);
      expect(text).to.include('2 pending: 2 videos (showing 1)');
      expect(text).to.include('--resolution');
      let caught; try { await command.pending({ resolution: 'big' }); } catch (error) { caught = error; }
      expect(caught.message).to.include('WIDTHxHEIGHT');
    });

    it('filters by query, tag and keywords and says when nothing matches', async () => {
      const a = add(1); const b = add(2); add(3);
      db.updateMedia(b, { page_url: 'https://www.pexels.com/video/sunset-over-the-sea-2/' });
      const search = db.addSearch('fake', 'Ocean Waves');
      db.addSearchResult(search, a, 1); db.addSearchResult(search, b, 2);

      expect((await command.pending({ query: ['ocean waves'] })).items.map(m => m.id)).to.deep.equal([a, b]);
      expect((await command.pending({ query: ['ocean waves'], tag: ['sunset'] })).items.map(m => m.id)).to.deep.equal([b]);
      expect((await command.pending({ keywords: ['sea'] })).items.map(m => m.id)).to.deep.equal([b]);
      expect((await command.pending({ tag: ['forest'] })).items).to.deep.equal([]);
      expect(console.log.args.flat().join('\n')).to.include('Nothing pending matches the filters');
    });

    it('reports an empty queue', async () => {
      expect((await command.pending()).items).to.deep.equal([]);
      expect(console.log.args.flat().join('\n')).to.include('Nothing pending');
    });
  });

  it('downloads only items matching the filters and counts what is left under them and overall', async () => {
    const a = add(1, [variant(2560, 1440)]); const b = add(2); add(3);
    db.updateMedia(b, { page_url: 'https://www.pexels.com/video/sunset-over-the-sea-2/' });
    const search = db.addSearch('fake', 'Ocean Waves');
    db.addSearchResult(search, a, 1); db.addSearchResult(search, b, 2);

    expect((await command.download({ query: ['ocean waves'], tag: ['sunset'] })).downloaded).to.deep.equal([b]);
    expect(console.log.args.flat().join('\n')).to.include('pending 0 (2 overall)');
    expect((await command.download({ query: ['Ocean Waves'], total: 5 })).downloaded).to.deep.equal([a]);
  });

  it('rejects a query no search used before downloading anything', async () => {
    add(1);
    db.addSearch('fake', 'Ocean Waves');
    let caught; try { await command.download({ query: ['ocean wave'] }); } catch (error) { caught = error; }
    expect(caught.message).to.equal('No search used the query "ocean wave"; closest: "Ocean Waves"');
    expect(command.transfer.called).to.be.false;
  });

  it('validates filters and does not contact sources without known monitor dimensions', async () => {
    add();
    for (const options of [{ total: '2bad' }, { type: 'audio' }, { source: 'bad' }]) {
      let caught; try { await command.download(options); } catch (error) { caught = error; }
      expect(caught).to.be.instanceOf(Error);
    }
    command.monitors = async () => [];
    let caught; try { await command.download(); } catch (error) { caught = error; }
    expect(caught.message).to.include('--resolution');
    expect(command.transfer.called).to.be.false;
  });

  it('reports received bytes against Content-Length while writing the file', async () => {
    sinon.stub(axios, 'get').resolves({ data: Readable.from([Buffer.alloc(3), Buffer.alloc(5)]), headers: { 'content-length': '8' } });
    const progress = [];
    const file = path.join(dir, 'partial');
    await command.downloadFile('https://example.com/v', file, (received, total) => progress.push([received, total]));
    expect(progress).to.deep.equal([[3, 8], [8, 8]]);
    expect((await fs.stat(file)).size).to.equal(8);
  });

  it('passes a byte progress callback to the transfer', async () => {
    add();
    await command.download({ total: 1 });
    expect(command.transfer.firstCall.args[2]).to.be.a('function');
  });

  describe('--upgrade', () => {
    let media, file;
    const upgradeVariants = [variant(1280, 720), variant(1920, 1080), variant(3840, 2160)];
    beforeEach(async () => {
      file = path.join(dir, 'media', 'remote-1.mp4');
      await fs.outputFile(file, 'small original');
      const id = db.addMedia({ source: 'fake', source_id: 1, kind: 'video', width: 1280, height: 720, path: file,
        speed: 0.7, dim: 20, variants: upgradeVariants });
      db.addRating(id, 3, '1920x1080');
      media = db.getMedia(id);
      control.refreshMedia = sinon.stub().resolves();
      control.mediaReplaced = sinon.stub().resolves();
    });

    it('upgrades only items matching the filters', async () => {
      expect((await command.download({ upgrade: true, tag: ['forest'] })).upgraded).to.deep.equal([]);
      expect(command.transfer.called).to.be.false;
      db.updateMedia(media.id, { page_url: 'https://www.pexels.com/video/forest-path-1/' });
      expect((await command.download({ upgrade: true, tag: ['forest'] })).upgraded).to.deep.equal([media.id]);
    });

    it('replaces a too-small file with the smallest fitting variant and keeps its history', async () => {
      const result = await command.download({ upgrade: true });

      expect(result.upgraded).to.deep.equal([media.id]);
      expect(command.transfer.firstCall.args[0]).to.equal('https://example.com/1920');
      expect(await fs.readFile(file, 'utf8')).to.equal('https://example.com/1920');
      expect(db.getMedia(media.id)).to.include({ path: file, width: 1920, height: 1080, speed: 0.7, dim: 20, status: 'kept' });
      expect(db.getLatestRating(media.id).rating).to.equal(3);
      expect(control.refreshMedia.calledOnceWith(sinon.match({ id: media.id, path: file }))).to.be.true;
      expect(control.appendMedia.calledOnceWithExactly([media.id])).to.be.true;
      // So the daemon makes the reversed and smoothed copies again at the new size
      expect(control.mediaReplaced.calledOnceWith(sinon.match({ id: media.id }))).to.be.true;
      expect((await fs.readdir(path.dirname(file))).sort()).to.deep.equal(['remote-1.mp4']);
    });

    it('tries the next larger variant when one is smaller than listed, and remembers its size', async () => {
      const sizes = { 1920: { width: 1280, height: 720 }, 3840: { width: 3840, height: 2160 } };
      command.probe = async partial => ({ kind: 'video', duration: 12, ...sizes[(await fs.readFile(partial, 'utf8')).split('/').at(-1)] });
      expect((await command.download({ upgrade: true })).upgraded).to.deep.equal([media.id]);
      expect(db.getMedia(media.id)).to.include({ width: 3840, height: 2160 });
      expect(db.getMedia(media.id).variants.find(item => item.url.endsWith('/1920'))).to.include({ width: 1280, height: 720, measured: true });
    });

    it('points rating paths at the new name when the upgrade changes the extension, so undo still works', async () => {
      db.deleteMedia(media.id);
      const mov = path.join(dir, 'media', 'remote-2.mov');
      await fs.outputFile(mov, 'small original');
      const id = db.addMedia({ source: 'fake', source_id: 2, kind: 'video', width: 1280, height: 720, path: mov, variants: upgradeVariants });
      db.addRating(id, 2, '1920x1080', { previousPath: path.join(dir, 'inbox', 'remote-2.mov'), ratedPath: mov });

      expect((await command.download({ upgrade: true })).upgraded).to.deep.equal([id]);
      const mp4 = path.join(dir, 'media', 'remote-2.mp4');
      expect(db.getMedia(id).path).to.equal(mp4);
      expect(db.getLatestRating(id)).to.include({ previous_path: path.join(dir, 'inbox', 'remote-2.mp4'), rated_path: mp4 });
    });

    it('skips media that already fits, local and skipped items, and items without a larger variant', async () => {
      const local = db.addMedia({ source: 'local', source_id: 9, kind: 'video', width: 640, height: 360, path: '/m/local-9.mp4' });
      const big = db.addMedia({ source: 'fake', source_id: 2, kind: 'video', width: 1920, height: 1080, path: '/m/big.mp4', variants: upgradeVariants });
      const skipped = db.addMedia({ source: 'fake', source_id: 3, kind: 'video', width: 640, height: 360, path: '/t/s.mp4', variants: upgradeVariants });
      db.addRating(skipped, 0);
      db.updateMedia(media.id, { variants: [variant(1280, 720)] });

      const result = await command.download({ upgrade: true });

      expect(result).to.deep.include({ upgraded: [], skipped: 1, failed: 0 });
      expect(command.transfer.called).to.be.false;
      expect([local, big].map(id => db.getMedia(id).width)).to.deep.equal([640, 1920]);
    });

    it('keeps the original file and row when the new file is too small or the item changed', async () => {
      command.probe = async () => ({ kind: 'video', width: 1280, height: 720, duration: 12 });
      let result = await command.download({ upgrade: true });
      expect(result.failed).to.equal(1);
      expect(await fs.readFile(file, 'utf8')).to.equal('small original');

      // Its measured size is remembered, so nothing larger is listed now
      expect(await command.download({ upgrade: true })).to.include({ skipped: 1, failed: 0 });

      db.updateMedia(media.id, { variants: upgradeVariants });
      command.probe = async () => ({ kind: 'video', width: 1920, height: 1080, duration: 12 });
      command.transfer = async (url, partial) => {
        await fs.writeFile(partial, url);
        db.updateMedia(media.id, { path: path.join(dir, 'moved.mp4') });
      };
      result = await command.download({ upgrade: true });
      expect(result.failed).to.equal(1);
      expect(await fs.readFile(file, 'utf8')).to.equal('small original');
      expect((await fs.readdir(path.dirname(file))).sort()).to.deep.equal(['remote-1.mp4']);
    });

    it('renames the file when the larger variant has another format', async () => {
      db.updateMedia(media.id, { kind: 'image', variants: [{ ...variant(1920, 1080), mime: 'image/png' }] });
      command.probe = async () => ({ kind: 'image', width: 1920, height: 1080, duration: null });

      await command.download({ upgrade: true, type: 'images' });

      const upgraded = db.getMedia(media.id);
      expect(upgraded.path).to.equal(path.join(dir, 'media', 'remote-1.png'));
      expect(await fs.pathExists(file)).to.be.false;
      expect(await fs.pathExists(upgraded.path)).to.be.true;
    });
  });

  it('propagates response stream errors rather than leaving a hung download', async () => {
    const stream = new Readable({ read() { this.destroy(new Error('stream failed')); } });
    sinon.stub(axios, 'get').resolves({ data: stream });
    let caught;
    try { await command.downloadFile('https://example.com/v', path.join(dir, 'partial')); } catch (error) { caught = error; }
    expect(caught.message).to.equal('stream failed');
  });

  it('fails a download whose body stops arriving', async () => {
    const stream = new Readable({ read() {} });
    stream.push(Buffer.alloc(4));
    sinon.stub(axios, 'get').resolves({ data: stream, headers: { 'content-length': '10' } });
    command.stallTimeout = 30;
    let caught;
    try { await command.downloadFile('https://example.com/v', path.join(dir, 'partial')); } catch (error) { caught = error; }
    expect(caught.message).to.equal('Download stalled: no data for 0 s');
    expect(axios.get.firstCall.args[1].signal.aborted).to.equal(true);
  });

  it('fails a download that sends more than its Content-Length', async () => {
    sinon.stub(axios, 'get').resolves({ data: Readable.from([Buffer.alloc(6), Buffer.alloc(6)]), headers: { 'content-length': '8' } });
    let caught;
    try { await command.downloadFile('https://example.com/v', path.join(dir, 'partial')); } catch (error) { caught = error; }
    expect(caught.message).to.equal('Download sent more than its Content-Length (12 of 8 bytes)');
  });
});
