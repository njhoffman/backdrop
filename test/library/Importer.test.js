import { expect } from 'chai';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { Importer, hashFile } from '../../src/library/Importer.js';
import { UnsupportedMedia } from '../../src/library/probe.js';
import { ImportLock, importLockPath } from '../../src/library/importLock.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

// Fake ffprobe: files are text whose content names their kind and size, e.g. "video 3840x2160"
async function fakeProbe(file) {
  const match = /^(image|video|gif) (\d+)x(\d+)/.exec(await fs.readFile(file, 'utf8'));
  if (!match) {
    return null;
  }
  return { kind: match[1], width: Number(match[2]), height: Number(match[3]), duration: match[1] === 'image' ? null : 10 };
}

const MEASURED = { brightness: 0.1, contrast: 0.2, dark: 0.7, color: 0.2, detail: 0.05, symmetry: 0.3, motion: null, jerk: null, flashes: null, colors: ['#102030'], shares: { 'blue.0.1': 0.6, 'none.3.0': 0.4 } };

describe('Importer', () => {
  let tempDir;
  let source;
  let db;
  let config;
  let importer;
  // The FFmpeg version the importer reads at the start of each run
  let ffmpeg;

  beforeEach(async () => {
    ffmpeg = '7.1';
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-import-'));
    source = path.join(tempDir, 'source');
    await fs.ensureDir(source);
    db = new DatabaseManager();
    db.initialize(':memory:');
    config = makeConfig({
      'paths.media': path.join(tempDir, 'library', 'media'),
      'paths.trash': path.join(tempDir, 'library', 'trash')
    });
    importer = new Importer({ config, database: db, logger: silentLogger, probe: fakeProbe, probeVersion: async () => ffmpeg, fingerprint: async media => `f:${path.basename(media.path)}`, measure: async () => MEASURED });
  });

  afterEach(async () => {
    db.close();
    await fs.remove(tempDir);
  });

  async function write(relative, content) {
    const file = path.join(source, relative);
    await fs.outputFile(file, content);
    return file;
  }

  const run = (options) => importer.importDirs([source], options);

  it('reports the file total before importing and a running count after each file', async () => {
    await write('a.jpg', 'image 2560x1440');
    await write('b.jpg', 'image 2560x1440');
    const events = [];

    await run({ onStart: total => events.push(['start', total]), onFile: (file, outcome, done) => events.push([path.basename(file), done]) });

    expect(events).to.deep.equal([['start', 2], ['a.jpg', 1], ['b.jpg', 2]]);
  });

  it('copies files into the library as local-<n> with the original name kept', async () => {
    const original = await write('Beach Sunset.JPG', 'image 2560x1440');

    const summary = await run();
    const media = db.getMedia(summary.imported[0]);

    expect(media.path).to.equal(path.join(tempDir, 'library', 'media', 'local-1.jpg'));
    expect(media).to.include({ kind: 'image', source: 'local', source_id: '1', original_name: 'Beach Sunset.JPG', width: 2560, height: 1440 });
    expect(media.sha256).to.equal(await hashFile(original));
    expect(await fs.readFile(media.path, 'utf8')).to.equal('image 2560x1440');
    expect(db.getMeasure(media.id)).to.deep.equal(MEASURED);
    expect(db.getTags(media.id)).to.include('look:dark');
    expect(db.fingerprints()).to.deep.include.members([{ id: media.id, kind: 'image', width: 2560, height: 1440, duration: null, fingerprint: 'f:Beach Sunset.JPG' }]);
    expect(await fs.pathExists(original)).to.be.true;
  });

  it('marks imports as kept with the default rating against the given resolution', async () => {
    await write('a.mp4', 'video 3840x2160');
    config.set('library.default_import_rating', 3);

    const { imported } = await run({ resolution: '1080x1920' });

    expect(db.getMedia(imported[0]).status).to.equal('kept');
    expect(db.getLatestRating(imported[0])).to.include({ rating: 3, orientation: 'portrait', resolution: '1080x1920' });
  });

  it('numbers files in path order and never reuses a number', async () => {
    await write('b.png', 'image 2000x2000');
    await write('a.png', 'image 2000x2001');

    const first = await run();
    expect(first.imported.map(id => path.basename(db.getMedia(id).path))).to.deep.equal(['local-1.png', 'local-2.png']);

    db.deleteMedia(first.imported[1]);
    await write('c.png', 'image 2000x2002');
    const second = await run();
    expect(path.basename(db.getMedia(second.imported[0]).path)).to.equal('local-3.png');
  });

  it('searches subdirectories but skips hidden paths, other extensions and its own library', async () => {
    await write('nested/deep/a.webm', 'video 1920x1080');
    await write('.cache/b.png', 'image 1920x1080');
    await write('nested/.c.png', 'image 1920x1080');
    await write('notes.txt', 'image 1920x1080');
    config.set('paths.media', path.join(source, 'library'));
    await write('library/local-9.png', 'image 1920x1080');

    const summary = await run();

    expect(summary.scanned).to.equal(1);
    expect(db.getMedia(summary.imported[0]).original_name).to.equal('a.webm');
  });

  it('imports links to regular files as the files they reach, leaving broken links and links into the library', async () => {
    const elsewhere = path.join(tempDir, 'elsewhere');
    await fs.outputFile(path.join(elsewhere, 'real.png'), 'image 1920x1080');
    await fs.symlink(path.join(elsewhere, 'real.png'), path.join(source, 'linked.png'));
    await fs.symlink(path.join(elsewhere, 'missing.png'), path.join(source, 'broken.png'));
    const media = path.join(tempDir, 'library', 'media');
    await fs.outputFile(path.join(media, 'local-7.png'), 'image 1920x1080');
    await fs.symlink(path.join(media, 'local-7.png'), path.join(source, 'ours.png'));

    const summary = await run();

    expect(summary.scanned).to.equal(1);
    const item = db.getMedia(summary.imported[0]);
    expect(item.original_name).to.equal('linked.png');
    // A copy of the file, not a link to it
    expect((await fs.lstat(item.path)).isSymbolicLink()).to.equal(false);
    expect(await fs.readFile(item.path, 'utf8')).to.equal('image 1920x1080');
  });

  it('follows a linked folder once, never one holding the import folder or inside the library', async () => {
    const elsewhere = path.join(tempDir, 'elsewhere');
    await fs.outputFile(path.join(elsewhere, 'a.png'), 'image 1920x1080 a');
    await write('own.png', 'image 1920x1080 own');
    await fs.symlink(elsewhere, path.join(source, 'linked'));
    await fs.symlink(elsewhere, path.join(source, 'again'));
    await fs.symlink(tempDir, path.join(source, 'up'));
    await fs.symlink(source, path.join(source, 'self'));
    const media = path.join(tempDir, 'library', 'media');
    await fs.outputFile(path.join(media, 'local-1.png'), 'image 1920x1080 lib');
    await fs.symlink(media, path.join(source, 'lib'));

    const files = await importer.findFiles([source]);

    expect(files.map(file => path.relative(source, file))).to.deep.equal(['again/a.png', 'own.png']);
  });

  it('skips a folder it cannot read and imports the rest', async function () {
    if (process.getuid?.() === 0) this.skip();
    await write('ok.png', 'image 1920x1080');
    const locked = path.join(source, 'locked');
    await fs.outputFile(path.join(locked, 'x.png'), 'image 1920x1080 x');
    await fs.chmod(locked, 0o000);
    try {
      const summary = await run();
      expect(summary.scanned).to.equal(1);
    } finally {
      await fs.chmod(locked, 0o755);
    }
  });

  it('imports a single media file given in place of a folder', async () => {
    const file = await write('one.png', 'image 1920x1080');
    const summary = await importer.importDirs([file]);
    expect(summary.imported).to.have.length(1);
    expect(db.getMedia(summary.imported[0]).original_name).to.equal('one.png');
  });

  it('removes its partial copy when the copy fails', async () => {
    await write('a.png', 'image 1920x1080');
    const copy = fs.copy;
    fs.copy = async (from, to, options) => {
      await copy(from, to, options);
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    };
    try {
      const summary = await run();
      expect(summary.imported).to.deep.equal([]);
    } finally {
      fs.copy = copy;
    }
    expect(await fs.readdir(path.join(tempDir, 'library', 'media'))).to.deep.equal([]);
  });

  it('rejects anything below the minimum resolution, in either orientation', async () => {
    await write('small.png', 'image 1023x768');
    await write('portrait.png', 'image 768x1024');
    await write('tiny.gif', 'gif 320x240');

    const summary = await run();

    expect(summary.tooSmall).to.equal(2);
    expect(summary.imported).to.have.length(1);
    expect(db.getImportedFile(path.join(source, 'tiny.gif'))).to.include({ status: 'too_small', detail: '320x240' });
  });

  it('respects a configured minimum', async () => {
    config.set('library.min_width', 3840);
    config.set('library.min_height', 2160);
    await write('hd.mp4', 'video 1920x1080');

    expect((await run()).tooSmall).to.equal(1);
  });

  it('records duplicates by content without copying them', async () => {
    await write('a.png', 'image 2000x2000');
    await write('copy/a-again.png', 'image 2000x2000');

    const summary = await run();

    expect(summary.imported).to.have.length(1);
    expect(summary.duplicates).to.equal(1);
    expect(db.getImportedFile(path.join(source, 'copy', 'a-again.png')).media_id).to.equal(summary.imported[0]);
    expect(await fs.readdir(config.getPath('media'))).to.deep.equal(['local-1.png']);
  });

  describe('an item whose file was purged', () => {
    let file, id;
    beforeEach(async () => {
      file = await write('a.jpg', 'image 2560x1440');
      [id] = (await run()).imported;
      db.addRating(id, 0, null);
      await fs.remove(db.getMedia(id).path);
      db.updateMedia(id, { path: null });
      db.finalizeRatings(id);
    });

    it('gets its file back from a folder scan once it is kept again, keeping its rating', async () => {
      expect((await run()).unchanged).to.equal(1);
      expect(db.getMedia(id)).to.include({ path: null, status: 'skipped' });
      db.addRating(id, 3, null);
      const summary = await run();
      expect(summary.restored).to.deep.equal([id]);
      expect(db.getMedia(id)).to.include({ path: path.join(tempDir, 'library', 'media', 'local-1.jpg'), status: 'kept' });
      expect(await fs.readFile(db.getMedia(id).path, 'utf8')).to.equal('image 2560x1440');
      expect(db.getLatestRating(id).rating).to.equal(3);
      // The next pass has nothing to do, and an imported copy elsewhere is a duplicate again
      expect((await run()).unchanged).to.equal(1);
      await write('copy.jpg', 'image 2560x1440');
      expect((await run()).duplicates).to.equal(1);
    });

    it('stays skipped when its file, or a copy, is named, and says so', async () => {
      const copy = path.join(tempDir, 'elsewhere.jpg');
      await fs.copy(file, copy);
      const outcomes = [];
      const summary = await importer.importDirs([file, copy], { onFile: (each, outcome) => outcomes.push([path.basename(each), outcome.status, outcome.detail]) });
      expect(outcomes).to.have.deep.members([
        ['a.jpg', 'unchanged', `skipped before as #${id}`], ['elsewhere.jpg', 'duplicate', `skipped before as #${id}`]
      ]);
      expect(summary).to.include({ unchanged: 1, duplicates: 1 });
      expect(summary.restored ?? []).to.deep.equal([]);
      expect(db.getMedia(id)).to.include({ path: null, status: 'skipped' });
      expect(await fs.pathExists(path.join(tempDir, 'library', 'media', 'local-1.jpg'))).to.equal(false);
    });
  });

  it('records files ffprobe cannot read as unsupported', async () => {
    await write('broken.jpg', 'garbage');
    const summary = await run();

    expect(summary.unsupported).to.equal(1);
    expect(db.findMedia()).to.have.length(0);
  });

  it('skips unchanged files on later runs without reading them', async () => {
    await write('a.png', 'image 2000x2000');
    await write('small.png', 'image 100x100');
    await run();

    let probes = 0;
    importer.probe = async file => { probes++; return fakeProbe(file); };
    const summary = await run();

    expect(summary).to.include({ scanned: 2, unchanged: 2, tooSmall: 0 });
    expect(probes).to.equal(0);
  });

  it('re-checks a file whose size or modification time changed', async () => {
    const file = await write('a.png', 'image 100x100');
    await run();

    await fs.writeFile(file, 'image 3000x2000');
    const summary = await run();

    expect(summary.imported).to.have.length(1);
    expect(db.getImportedFile(file).status).to.equal('imported');
  });

  it('records failures and keeps going', async () => {
    await write('a.png', 'image 2000x2000');
    await write('b.png', 'image 2001x2000');
    // Probes run in parallel, so the failure is tied to a file rather than to the first call
    importer.probe = async file => {
      if (file.endsWith('a.png')) {
        throw new Error('probe crashed');
      }
      return fakeProbe(file);
    };
    importer.addToLibrary = async () => { throw new Error('disk full'); };

    const summary = await run();

    expect(summary.unsupported).to.equal(1);
    expect(summary.failed).to.equal(1);
    expect(db.getImportedFile(path.join(source, 'b.png'))).to.include({ status: 'failed', detail: 'disk full' });
  });

  it('treats losing a race to a concurrent import as a duplicate and removes its copy', async () => {
    const file = await write('a.png', 'image 2000x2000');
    const sha256 = await hashFile(file);
    const winner = db.addMedia({ kind: 'image', source: 'local', source_id: 'other', sha256 });
    // The other import commits between this import's duplicate checks and its insert
    const realLookup = db.getMediaBySha256.bind(db);
    let lookups = 0;
    db.getMediaBySha256 = hash => (++lookups <= 2 ? null : realLookup(hash));

    const summary = await run();

    expect(summary.duplicates).to.equal(1);
    expect(db.getImportedFile(file).media_id).to.equal(winner);
    expect(await fs.readdir(config.getPath('media'))).to.deep.equal([]);
  });

  it('warns about missing directories and stops between files when asked', async () => {
    await write('a.png', 'image 2000x2000');
    await write('b.png', 'image 2000x2001');
    const warnings = [];
    importer.logger = { ...silentLogger, warn: (message, meta) => warnings.push(meta.dir) };

    let stop = false;
    const summary = await importer.importDirs([path.join(tempDir, 'missing'), source], {
      shouldStop: () => stop,
      onFile: () => { stop = true; }
    });

    expect(warnings).to.deep.equal([path.join(tempDir, 'missing')]);
    expect(summary.scanned).to.equal(1);
  });

  it('probes several files at once but adds them in path order', async () => {
    for (const name of ['a', 'b', 'c', 'd', 'e']) await write(`${name}.png`, `image 2000x2000 ${name}`);
    let running = 0;
    let most = 0;
    // Later files finish probing first
    const delays = { 'a.png': 40, 'b.png': 30, 'c.png': 20, 'd.png': 10, 'e.png': 0 };
    importer.probe = async file => {
      running++;
      most = Math.max(most, running);
      await new Promise(resolve => setTimeout(resolve, delays[path.basename(file)]));
      running--;
      return fakeProbe(file);
    };

    const summary = await run({ concurrency: 3 });

    expect(most).to.equal(3);
    expect(summary.imported.map(id => db.getMedia(id).original_name)).to.deep.equal(['a.png', 'b.png', 'c.png', 'd.png', 'e.png']);
    expect(summary.imported.map(id => db.getMedia(id).source_id)).to.deep.equal(['1', '2', '3', '4', '5']);
  });

  it('keeps one copy of content that appears twice in the same run', async () => {
    await write('a.png', 'image 2000x2000');
    await write('copy/a.png', 'image 2000x2000');

    const summary = await run({ concurrency: 4 });

    expect(summary.imported).to.have.length(1);
    expect(summary.duplicates).to.equal(1);
    expect(await fs.readdir(config.getPath('media'))).to.deep.equal(['local-1.png']);
  });

  it('tries a failed file again an hour later, and a probe that did not finish is no word on the file', async () => {
    const file = path.join(source, 'late.png');
    await fs.outputFile(file, 'late');
    importer.probe = async () => { throw Object.assign(new Error('ffprobe did not finish in 60 s'), { passing: true }); };
    await importer.importDirs([source]);
    expect(db.getImportedFile(file)).to.include({ status: 'failed', detail: 'ffprobe did not finish in 60 s' });
    const known = db.getImportedFile(file);
    const checked = Date.parse(`${known.checked_at.replace(' ', 'T')}Z`);
    importer.now = () => checked + 60_000;
    expect(importer.recheck(known)).to.equal(false);
    importer.now = () => checked + 3600_000;
    expect(importer.recheck(known)).to.equal(true);
  });

  it('records a file that fails to read as failed without stopping the run', async () => {
    await write('a.png', 'image 2000x2000');
    await write('b.png', 'image 2000x2000 b');
    const realHash = importer.prepare.bind(importer);
    importer.prepare = file => (file.endsWith('a.png') ? Promise.reject(new Error('EIO')) : realHash(file));

    const summary = await run();

    expect(summary.failed).to.equal(1);
    expect(summary.imported).to.have.length(1);
    expect(db.getImportedFile(path.join(source, 'a.png'))).to.include({ status: 'failed', detail: 'EIO' });
  });

  describe('with another import running', () => {
    let other;
    beforeEach(async () => {
      await write('a.png', 'image 2000x2000');
      // Another live process (this test's parent) holds the lock
      other = new ImportLock(importLockPath(config), { pid: process.ppid });
      expect(other.tryAcquire()).to.be.true;
      importer.lock.pollMs = 5;
    });
    afterEach(() => other.release());

    it('skips at once when asked to, reporting the lock', async () => {
      const summary = await run({ whenLocked: 'skip' });

      expect(summary).to.include({ locked: true, scanned: 0 });
      expect(await fs.pathExists(config.getPath('media'))).to.be.false;
    });

    it('otherwise waits for it, then imports and frees the lock', async () => {
      const waits = [];
      setTimeout(() => other.release(), 30);

      const summary = await run({ onWait: holder => waits.push(holder) });

      expect(waits).to.deep.equal([{ pid: process.ppid }]);
      expect(summary.imported).to.have.length(1);
      expect(await fs.pathExists(importLockPath(config))).to.be.false;
    });
  });

  it('frees the lock when an import throws', async () => {
    importer.findFiles = async () => { throw new Error('EACCES'); };

    let error;
    await run().catch(caught => { error = caught; });

    expect(error.message).to.equal('EACCES');
    expect(await fs.pathExists(importLockPath(config))).to.be.false;
  });

  it('leaves files changed within the settle time for a later pass, recording nothing', async () => {
    const file = await write('a.png', 'image 2000x2000');

    const early = await run({ settle: 60_000 });
    expect(early).to.include({ recent: 1, scanned: 1 });
    expect(early.imported).to.deep.equal([]);
    expect(db.getImportedFile(file)).to.not.be.ok;

    // Time has to pass for the file to count as settled, which a fast machine can beat
    await new Promise(resolve => setTimeout(resolve, 20));
    const later = await run({ settle: 1 });
    expect(later.imported).to.have.length(1);
  });

  describe('checking unchanged files again', () => {
    let probed;
    beforeEach(() => {
      probed = [];
      const probe = importer.probe;
      importer.probe = async file => { probed.push(path.basename(file)); return probe(file); };
    });

    it('probes an unsupported file again after an FFmpeg upgrade, recording the version, and only once', async () => {
      const file = await write('a.webp', 'animated');
      await run();
      expect(db.getImportedFile(file)).to.include({ status: 'unsupported', ffprobe_version: '7.1' });
      // Same FFmpeg: left alone
      expect((await run()).unchanged).to.equal(1);
      // FFmpeg 8 reads it now; the file has not changed, so its recorded hash is reused
      ffmpeg = '8.0';
      importer.probe = async name => { probed.push(path.basename(name)); return { kind: 'gif', width: 2560, height: 1440, duration: 3 }; };
      const summary = await run();
      expect(summary.imported).to.have.length(1);
      expect(db.getImportedFile(file)).to.include({ status: 'imported', ffprobe_version: '8.0' });
      expect(probed).to.deep.equal(['a.webp', 'a.webp']);
      expect((await run()).unchanged).to.equal(1);
    });

    it('takes an unsupported file recorded before versions were, and ignores a version ffprobe did not give', async () => {
      const file = await write('a.webp', 'animated');
      await run();
      db.db.prepare('UPDATE imported_files SET ffprobe_version = NULL').run();
      ffmpeg = null;
      expect((await run()).unchanged).to.equal(1);
      ffmpeg = '7.1';
      expect((await run()).unsupported).to.equal(1);
      expect(db.getImportedFile(file).ffprobe_version).to.equal('7.1');
    });

    it('lets a too small file in once the minimum size allows it', async () => {
      const file = await write('tiny.jpg', 'image 1280x720');
      await run();
      expect(db.getImportedFile(file)).to.include({ status: 'too_small', detail: '1280x720' });
      expect((await run()).unchanged).to.equal(1);
      config.set('library.min_width', 1280);
      config.set('library.min_height', 720);
      expect((await run()).imported).to.have.length(1);
    });

    it('checks unsupported, too small and failed files again with retry, but not imported or duplicate ones', async function () {
      // root reads a file whatever its mode, so nothing fails
      if (process.getuid?.() === 0) this.skip();
      await write('bad.webp', 'animated');
      await write('tiny.jpg', 'image 320x240');
      await write('good.jpg', 'image 2560x1440');
      await write('copy.jpg', 'image 2560x1440');
      // Unreadable: hashing it fails, which records failed
      const broken = await write('broken.jpg', 'image 2560x1440');
      await fs.chmod(broken, 0o000);
      await run();
      expect(db.getImportedFile(broken).status).to.equal('failed');
      probed.length = 0;
      expect((await run()).unchanged).to.equal(5);
      expect(probed).to.deep.equal([]);
      const summary = await run({ retry: true });
      expect(probed.sort()).to.deep.equal(['bad.webp', 'tiny.jpg']);
      // The unreadable one is read again too (its hash first, so the probe never sees it), and fails again
      expect(summary).to.include({ unchanged: 2, unsupported: 1, tooSmall: 1, failed: 1 });
      await fs.chmod(broken, 0o644);
      expect((await run({ retry: true })).imported).to.have.length(0);
      expect(db.getImportedFile(broken).status).to.equal('duplicate');
    });
  });

  it('records why a file is unsupported when the probe says', async () => {
    const file = await write('a.webp', 'animated');
    importer.probe = async () => { throw new UnsupportedMedia('animated WebP'); };

    const summary = await run();

    expect(summary.unsupported).to.equal(1);
    expect(db.getImportedFile(file)).to.include({ status: 'unsupported', detail: 'animated WebP' });
  });
});
