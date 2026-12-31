import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { Smooth } from '../../src/display/daemon/Smooth.js';
import { UNAVAILABLE } from '../../src/display/daemon/Bounce.js';
import { bounceUrl } from '../../src/display/bounce.js';
import { RifeTimeoutError, smoothWorkPath, smoothedPath, smoothedReversedPath, smoothedSizePath } from '../../src/library/smooth.js';
import { FakeMpvClient, fakeSha, makeConfig, silentLogger } from '../helpers/fakes.js';

// A copy folder's entries but the record of checked copies (CHECKED_FILE)
const listed = async folder => (await fs.readdir(folder)).filter(name => name !== '.checked.json');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const OLD = new Date('2020-01-01');

describe('Smooth (daemon)', () => {
  let dir, db, config, daemon, smooth, made, reversed, swapped;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-smoothq-'));
    db = new DatabaseManager();
    db.initialize(':memory:');
    config = makeConfig({ 'paths.smooth': path.join(dir, 'smooth'), 'paths.bounce': path.join(dir, 'bounce'), 'display.smooth': true,
      // No wait for an idle machine, but in the tests of the gate
      'display.smooth_idle_load': null });
    made = [];
    reversed = [];
    swapped = [];
    daemon = {
      config, database: db, logger: silentLogger, stopping: false, screens: new Map(), monitors: new Map([['DP-1', { name: 'DP-1', width: 1920, height: 1080 }]]),
      load: { level: 'normal' }, now: () => Date.now(), monotonic: () => daemon.now(),
      enqueue: task => task(),
      probeCopy: async () => ({ codec: 'h264', pixFmt: 'yuv420p', frames: 10 }),
      bounce: { pending: new Set(), swap: async ids => { if (ids) swapped.push([...ids]); } },
      smoothVideo: async (media, { dir: out, size, signal }) => {
        made.push({ id: media.id, size });
        if (signal.aborted) return null;
        await fs.outputFile(smoothedPath(media, out), 'smoothed');
        await fs.writeJson(smoothedSizePath(media, out), size);
        return smoothedPath(media, out);
      },
      reverse: async (copy, { dir: out }) => {
        reversed.push(copy);
        const file = path.join(out, `${copy.copyKey}.mp4`);
        await fs.outputFile(file, 'reversed');
        return file;
      }
    };
    // As the daemon does with no offload host
    daemon.reverseAnywhere = (media, target, options) => daemon.reverse(media, options);
    smooth = new Smooth(daemon);
  });

  afterEach(async () => {
    await smooth.stop();
    db.close();
    await fs.remove(dir);
  });

  async function video(n, { speed = 0.5, fps = 30, bounce = false } = {}) {
    const file = path.join(dir, 'media', `${n}.mp4`);
    await fs.outputFile(file, 'video');
    await fs.utimes(file, OLD, OLD);
    return db.getMedia(db.addMedia({ kind: 'video', source: 'local', source_id: n, sha256: fakeSha(n), path: file, width: 2560, height: 1440, duration: 10, fps, speed, bounce }));
  }

  const settle = async () => {
    for (let i = 0; i < 100 && (smooth.running || smooth.queue.size); i++) await wait(5);
  };

  it('works through the slowed videos, the highest rated first, at the largest monitor\'s size', async () => {
    const low = await video(1);
    const high = await video(2);
    await video(3, { speed: 1 });
    db.addRating(high.id, 3);
    await smooth.begin();
    await settle();
    expect(made.map(item => item.id)).to.deep.equal([high.id, low.id]);
    expect(made[0].size).to.deep.equal({ width: 1920, height: 1080 });
    // Each finished item's entries are swapped for its copy
    expect(swapped.map(ids => ids.at(-1))).to.deep.equal([high.id, low.id]);
  });

  it('puts a job begun on the other machine back in the queue when the host goes during its reversal, not reversing here', async () => {
    const asked = [];
    daemon.offload = {
      canSmooth: true,
      smooth: async (media, target, { size }) => {
        await fs.outputFile(target, 'smoothed');
        await fs.writeJson(smoothedSizePath(media, path.dirname(target)), size);
        return target;
      }
    };
    // As the daemon's: the host gone, a job that may run here reverses here, one that may not gets UNAVAILABLE
    daemon.reverseAnywhere = async (media, target, options) => {
      asked.push(options.local);
      daemon.offload.canSmooth = false;
      return options.local === false ? UNAVAILABLE : daemon.reverse(media, options);
    };
    const item = await video(1, { bounce: true });
    // The load not normal: the job put back must wait for this machine's gates, not start here at once
    daemon.load.level = 'high';
    smooth.want(item);
    smooth.kick();
    for (let i = 0; i < 100 && smooth.running; i++) await wait(5);
    // Not allowed to fall back to this machine, which the job's gates never checked
    expect(asked).to.deep.equal([false]);
    expect(reversed).to.deep.equal([]);
    expect([...smooth.queue.keys()]).to.include(item.id);
    // Once the gates allow it, it is made here
    daemon.load.level = 'normal';
    smooth.kick();
    await settle();
    expect(asked).to.deep.equal([false, true]);
    expect(reversed).to.have.length(1);
  });

  it('shares one encode slot with the bounce queue, which goes first', async () => {
    daemon.bounce.running = Promise.resolve();
    smooth.want(await video(1));
    await settle();
    expect(made).to.deep.equal([]);
    // Nothing reversing, but a reversal could start: it takes the slot
    daemon.bounce.running = null;
    daemon.bounce.canStart = () => true;
    smooth.kick();
    await settle();
    expect(made).to.deep.equal([]);
    daemon.bounce.canStart = () => false;
    // A job ending offers the slot to the bounce queue before the next job
    let offered = 0;
    daemon.bounce.kick = () => {
      offered++;
      return false;
    };
    smooth.want(await video(2));
    smooth.kick();
    await settle();
    expect(made.map(item => item.id)).to.have.length(2);
    expect(offered).to.equal(2);
  });

  it('starts no job while no monitor is known, so no copy is made at the video\'s own size', async () => {
    const media = await video(1);
    const monitors = daemon.monitors;
    daemon.monitors = new Map();
    smooth.want(media);
    await settle();
    expect(made).to.deep.equal([]);
    expect([...smooth.queue.keys()]).to.deep.equal([media.id]);
    daemon.monitors = monitors;
    smooth.kick();
    await settle();
    expect(made).to.deep.equal([{ id: media.id, size: { width: 1920, height: 1080 } }]);
  });

  it('makes no copy of a video that plays smoothly enough, nor blends it, and keeps a copy made for it before', async () => {
    // 0.75 of 30 shows 22.5 frames a second, above smooth_below (20)
    const mild = await video(1, { speed: 0.75 });
    const stuttering = await video(2, { speed: 0.75, fps: 24 });
    smooth.want(mild);
    smooth.want(stuttering);
    await settle();
    expect(made.map(item => item.id)).to.deep.equal([stuttering.id]);

    const client = new FakeMpvClient();
    const screen = { monitor: { name: 'DP-1' }, client };
    await smooth.applyBlend(screen, mild, mild.path);
    expect(client.commands).to.deep.equal([]);
    await smooth.applyBlend(screen, stuttering, stuttering.path);
    expect(client.properties).to.include({ interpolation: true });

    // A copy from when the threshold was higher stays
    await fs.outputFile(smoothedPath(mild, config.get().paths.smooth), 'copy');
    expect(await smooth.prune()).to.deep.equal([]);
    // and a lower threshold queues the mild one
    config.set('display.smooth_below', 24);
    await fs.remove(smoothedPath(mild, config.get().paths.smooth));
    smooth.want(mild);
    await settle();
    expect(made.map(item => item.id)).to.deep.equal([stuttering.id, mild.id]);
  });

  it('carries on with an item a stopped job left chunks for before the rest of the backlog', async () => {
    const high = await video(1);
    const started = await video(2);
    db.addRating(high.id, 3);
    await fs.ensureDir(smoothWorkPath(started, config.get().paths.smooth));
    await smooth.begin();
    await settle();
    expect(made.map(item => item.id)).to.deep.equal([started.id, high.id]);
  });

  it('renames copies named for the id on start, keeping their size, so they play without being made again', async () => {
    const media = await video(1);
    const dirSmooth = config.get().paths.smooth;
    await fs.outputFile(path.join(dirSmooth, '1@0.5.mp4'), 'smoothed');
    await fs.writeJson(path.join(dirSmooth, '1@0.5.json'), { width: 1920, height: 1080 });
    await smooth.begin();
    await settle();
    expect((await listed(dirSmooth)).sort()).to.deep.equal([`${media.sha256}@0.5.json`, `${media.sha256}@0.5.mp4`]);
    expect(made).to.deep.equal([]);
  });

  it('removes a copy that cannot be played on start, with its size, and makes it again', async () => {
    const media = await video(1);
    const dirSmooth = config.get().paths.smooth;
    await fs.outputFile(smoothedPath(media, dirSmooth), 'smoothed');
    await fs.writeJson(smoothedSizePath(media, dirSmooth), { width: 1920, height: 1080 });
    daemon.probeCopy = async () => ({ codec: 'h264', pixFmt: null, frames: 300 });
    await smooth.begin();
    await settle();
    expect(made.map(item => item.id)).to.deep.equal([media.id]);
  });

  it('deletes kept work of items that no longer want that copy', async () => {
    const kept = await video(1);
    const respeeded = await video(2);
    const dirSmooth = config.get().paths.smooth;
    for (const media of [kept, respeeded]) await fs.ensureDir(smoothWorkPath(media, dirSmooth));
    await fs.ensureDir(path.join(dirSmooth, `${fakeSha(99)}@0.5.smooth.work`));
    db.updateMedia(respeeded.id, { speed: 0.75 });
    await smooth.prune();
    expect(await listed(dirSmooth)).to.deep.equal([`${kept.sha256}@0.5.smooth.work`]);
  });

  it('makes a bouncing video\'s reversed copy from its smoothed one', async () => {
    const media = await video(1, { bounce: true });
    smooth.want(media);
    await settle();
    expect(reversed).to.have.length(1);
    expect(reversed[0]).to.include({ id: media.id, copyKey: `${media.sha256}@0.5.reversed`, path: smoothedPath(media, config.get().paths.smooth), fps: 60, width: 1920 });
    expect(await fs.pathExists(smoothedReversedPath(media, config.get().paths.smooth))).to.equal(true);
  });

  it('puts the playing and next items first, and blends frames while a slowed one plays without its copy', async () => {
    const backlog = await video(1);
    const playing = await video(2);
    const next = await video(3);
    smooth.want(backlog, { start: false });
    const client = new FakeMpvClient({ playlist: [{ filename: playing.path, current: true }, { filename: next.path }] });
    const screen = { monitor: { name: 'DP-1' }, client };
    daemon.load.level = 'images';
    await smooth.onLoaded(screen, playing, playing.path);
    expect([...smooth.queue.keys()]).to.deep.equal([next.id, playing.id, backlog.id]);
    expect(client.properties).to.include({ 'video-sync': 'display-resample', interpolation: true });

    // Its smoothed copy plays: no blending
    const copyUrl = bounceUrl(smoothedPath(playing, config.get().paths.smooth), null, playing.path);
    await smooth.applyBlend(screen, playing, copyUrl);
    expect(client.properties).to.include({ 'video-sync': 'audio', interpolation: false });
    // An unslowed video: none either, and nothing is sent when nothing changes
    client.commands.length = 0;
    await smooth.applyBlend(screen, await video(4, { speed: 1 }), '/m/4.mp4');
    expect(client.commands).to.deep.equal([]);
  });

  it('waits while the load is up, and starts again on the item it stopped', async () => {
    const media = await video(1);
    let release;
    daemon.smoothVideo = (item, { signal }) => new Promise(resolve => {
      release = resolve;
      signal.addEventListener('abort', () => resolve(null));
    });
    smooth.want(media);
    // As the load shedding does: the level rises, then the job is paused
    daemon.load.level = 'images';
    smooth.pause();
    await settle();
    expect([...smooth.queue.keys()]).to.deep.equal([media.id]);
    expect(release).to.be.a('function');
  });

  it('deletes copies for another speed, of items gone or skipped, and keeps the rest when smoothing is turned off', async () => {
    const kept = await video(1);
    const respeeded = await video(2);
    const gone = await video(3);
    const dirSmooth = config.get().paths.smooth;
    for (const media of [kept, respeeded, gone]) await fs.outputFile(smoothedPath(media, dirSmooth), 'copy');
    await fs.outputFile(smoothedReversedPath(kept, dirSmooth), 'reversed of an item that does not bounce');
    db.updateMedia(respeeded.id, { speed: 0.75 });
    db.addRating(gone.id, 0);
    expect((await smooth.prune()).sort()).to.deep.equal([kept.id, respeeded.id, gone.id].sort());
    expect(await listed(dirSmooth)).to.deep.equal([`${kept.sha256}@0.5.mp4`]);
    expect(swapped).to.have.length(1);

    // Off: no new copies, and the ones made stay for when it is turned on again, as does a stopped job's work
    config.set('display.smooth', false);
    await fs.ensureDir(smoothWorkPath(kept, dirSmooth));
    smooth.want(await video(9));
    expect(smooth.queue.size).to.equal(0);
    expect(await smooth.prune()).to.deep.equal([]);
    await smooth.reconfigure();
    expect((await listed(dirSmooth)).sort()).to.deep.equal([`${kept.sha256}@0.5.mp4`, `${kept.sha256}@0.5.smooth.work`]);
  });

  it('keeps a stopped reversal of a smoothed copy only while its item bounces at that speed', async () => {
    const bouncing = await video(1, { bounce: true });
    const plain = await video(2);
    const dirSmooth = config.get().paths.smooth;
    const work = (media, speed = media.speed) => path.join(dirSmooth, `${media.sha256}@${speed}.reversed.reverse.work`);
    for (const file of [work(bouncing), work(bouncing, 0.75), work(plain)]) await fs.outputFile(path.join(file, 'c00000.mp4'), 'chunk');
    await smooth.prune();
    expect(await listed(dirSmooth)).to.deep.equal([path.basename(work(bouncing))]);
  });

  it('keeps the cache limit while smoothing is off', async () => {
    const low = await video(1);
    const high = await video(2);
    db.addRating(high.id, 3);
    const dirSmooth = config.get().paths.smooth;
    await fs.outputFile(smoothedPath(low, dirSmooth), Buffer.alloc(800));
    await fs.outputFile(smoothedPath(high, dirSmooth), Buffer.alloc(800));
    config.set('display.smooth', false);
    config.set('display.smooth_cache_gb', 1000 / 1024 ** 3);
    expect(await smooth.prune()).to.deep.equal([low.id]);
    expect(await listed(dirSmooth)).to.deep.equal([`${high.sha256}@0.5.mp4`]);
  });

  it('makes a new copy after a speed change, first in line', async () => {
    const other = await video(1);
    const media = await video(2);
    await fs.outputFile(smoothedPath(media, config.get().paths.smooth), 'copy for 0.5');
    smooth.want(other, { start: false });
    db.updateMedia(media.id, { speed: 0.6 });
    daemon.load.level = 'images';
    await smooth.changed(media.id);
    expect([...smooth.queue.keys()]).to.deep.equal([media.id, other.id]);
    expect(await fs.pathExists(smoothedPath(media, config.get().paths.smooth))).to.equal(false);
  });

  it('smooths again from the new path when a rating moved the file during the job', async () => {
    const media = await video(1);
    const moved = path.join(dir, 'library', '1.mp4');
    const paths = [];
    daemon.smoothVideo = async item => {
      paths.push(item.path);
      if (paths.length === 1) {
        await fs.move(media.path, moved);
        db.updateMedia(media.id, { path: moved });
        return null;
      }
      return null;
    };
    smooth.want(media);
    await settle();
    expect(paths).to.deep.equal([media.path, moved]);
    // The second failure, with the file where it is, is a real one
    expect([...smooth.failed]).to.deep.equal([media.id]);
  });

  it('marks an item failed when no copy could be made, and does not try it again', async () => {
    daemon.smoothVideo = sinon.stub().resolves(null);
    const media = await video(1);
    smooth.want(media);
    await settle();
    smooth.want(media);
    await settle();
    expect(daemon.smoothVideo.callCount).to.equal(1);
  });

  describe('copy size', () => {
    const hd = { width: 1920, height: 1080 };

    it('makes a copy again when the monitors need it larger, and keeps the one that covers them', async () => {
      const dirSmooth = config.get().paths.smooth;
      const media = await video(1);
      await fs.outputFile(smoothedPath(media, dirSmooth), 'copy at 1080p');
      await fs.writeJson(smoothedSizePath(media, dirSmooth), hd);
      expect(smooth.needs(media)).to.equal(false);
      // A 1440p monitor appears: the 2560x1440 source is made again at its full size
      daemon.monitors.set('DP-2', { name: 'DP-2', width: 2560, height: 1440 });
      expect(smooth.needs(media)).to.equal(true);
      smooth.want(media);
      await settle();
      expect(made).to.deep.equal([{ id: media.id, size: { width: 2560, height: 1440 } }]);
      expect(await fs.readJson(smoothedSizePath(media, dirSmooth))).to.deep.equal({ width: 2560, height: 1440 });
      expect(smooth.needs(media)).to.equal(false);
    });

    it('also remakes a too-small copy of a video that no longer stutters, since that copy would play', async () => {
      const dirSmooth = config.get().paths.smooth;
      const media = await video(1, { speed: 0.75 });
      config.set('display.smooth_below', 20);
      await fs.outputFile(smoothedPath(media, dirSmooth), 'copy');
      await fs.writeJson(smoothedSizePath(media, dirSmooth), { width: 1280, height: 720 });
      expect(smooth.needs(media)).to.equal(true);
      await fs.writeJson(smoothedSizePath(media, dirSmooth), hd);
      expect(smooth.needs(media)).to.equal(false);
    });

    it('probes copies with no recorded size on start, and swaps every entry after', async () => {
      const dirSmooth = config.get().paths.smooth;
      const media = await video(1);
      await fs.outputFile(smoothedPath(media, dirSmooth), 'copy from before');
      await fs.outputFile(smoothedReversedPath(media, dirSmooth), 'its reversed copy');
      const probed = [];
      daemon.probe = async file => { probed.push(path.basename(file)); return { width: 1920, height: 1080 }; };
      await smooth.begin();
      await settle();
      expect(probed).to.deep.equal([`${media.sha256}@0.5.mp4`]);
      expect(await fs.readJson(smoothedSizePath(media, dirSmooth))).to.deep.equal(hd);
      expect(made).to.deep.equal([]);
    });

    it('deletes the copies of a replaced file (download --upgrade, a new sha256), with their size, and makes them again', async () => {
      const dirSmooth = config.get().paths.smooth;
      const media = await video(1, { bounce: true });
      config.set('display.video_loop', 'bounce');
      for (const file of [smoothedPath(media, dirSmooth), smoothedReversedPath(media, dirSmooth)]) await fs.outputFile(file, 'old');
      await fs.writeJson(smoothedSizePath(media, dirSmooth), hd);
      db.updateMedia(media.id, { sha256: fakeSha(50) });
      // Of content no item has: deleted, with no id to return, and every entry checked
      expect((await smooth.prune())).to.deep.equal([]);
      expect(await listed(dirSmooth)).to.deep.equal([]);
      await smooth.changed(media.id);
      await settle();
      expect(made.map(item => item.id)).to.deep.equal([media.id]);
      expect(reversed).to.have.length(1);
    });
  });

  describe('display.smooth_cache_gb', () => {
    const KB = 1024 / 1024 ** 3;
    const kilobytes = n => 'x'.repeat(1024 * n);

    it('deletes the lowest-rated items\' copies over the limit, the newest first, forward and reversed together', async () => {
      const dirSmooth = config.get().paths.smooth;
      const high = await video(1, { bounce: true });
      const lowOld = await video(2, { bounce: true });
      const lowNew = await video(3, { bounce: true });
      const playing = await video(4);
      db.addRating(high.id, 3);
      db.addRating(lowOld.id, 1);
      db.addRating(lowNew.id, 1);
      let mtime = Date.now() / 1000;
      for (const media of [high, lowOld, lowNew, playing]) {
        for (const file of [smoothedPath(media, dirSmooth), smoothedReversedPath(media, dirSmooth)]) {
          if (media === playing && file.includes('reversed')) continue;
          await fs.outputFile(file, kilobytes(1));
          await fs.utimes(file, mtime, mtime++);
        }
      }
      daemon.screens = new Map([['DP-1', { media: playing }]]);
      // 7 KB of copies: room for 4, the playing item's counted but kept
      config.set('display.smooth_cache_gb', 4 * KB);
      expect((await smooth.prune()).sort()).to.deep.equal([lowOld.id, lowNew.id].sort());
      expect((await listed(dirSmooth)).sort()).to.deep.equal([`${high.sha256}@0.5.mp4`, `${high.sha256}@0.5.reversed.mp4`, `${playing.sha256}@0.5.mp4`]);
      expect(smooth.usage).to.deep.equal({ bytes: 3 * 1024, items: 2 });
      expect(swapped).to.have.length(1);

      // 0 is no limit
      await fs.outputFile(smoothedPath(lowNew, dirSmooth), kilobytes(8));
      config.set('display.smooth_cache_gb', 0);
      expect(await smooth.prune()).to.deep.equal([]);
    });

    it('stops the backlog once the cache is full, and still makes copies for what plays now and next', async () => {
      daemon.smoothVideo = async (media, { dir: out }) => {
        made.push({ id: media.id });
        await fs.outputFile(smoothedPath(media, out), kilobytes(2));
        return smoothedPath(media, out);
      };
      config.set('display.smooth_cache_gb', 5 * KB);
      const items = [];
      for (let n = 1; n <= 4; n++) {
        items.push(await video(n));
        db.addRating(items.at(-1).id, 3);
      }
      await smooth.begin();
      await settle();
      // Two copies (4 KB) leave no room for a third of the same size
      const first = made.map(item => item.id);
      expect(first).to.have.length(2);
      expect(smooth.queue.size).to.equal(0);

      const next = await video(5);
      smooth.want(next, { first: true });
      await settle();
      expect(made.map(item => item.id)).to.deep.equal([...first, next.id]);
      // The new, unrated copy was protected while it was made: a backlog copy went instead, so the cache fits again
      const dirSmooth = config.get().paths.smooth;
      expect(await fs.pathExists(smoothedPath(next, dirSmooth))).to.equal(true);
      expect(await listed(dirSmooth)).to.have.length(2);
      expect(smooth.usage.bytes).to.be.at.most(5 * 1024);
    });
  });

  describe('on a GPU', () => {
    let lines, followed, stopped, gpus;

    beforeEach(() => {
      config.set('display.smooth_gpu', 0);
      config.set('display.smooth_rife', '/opt/rife/rife-ncnn-vulkan');
      followed = 0;
      stopped = 0;
      gpus = [];
      lines = null;
      daemon.kernelLog = {
        readable: async () => true,
        follow: onLine => {
          followed++;
          lines = onLine;
          return { stop: () => { stopped++; } };
        }
      };
      daemon.writeState = sinon.stub().resolves();
    });

    // A job that waits until stopped on a GPU, and finishes at once on the CPU
    function hangingOnGpu() {
      daemon.smoothVideo = async (media, { dir: out, size, gpu, signal }) => {
        gpus.push(gpu);
        if (gpu >= 0) {
          await new Promise(resolve => signal.addEventListener('abort', resolve));
          return null;
        }
        await fs.outputFile(smoothedPath(media, out), 'smoothed');
        await fs.writeJson(smoothedSizePath(media, out), size);
        return smoothedPath(media, out);
      };
    }

    it('follows the kernel log, and moves to the CPU on a fence timeout naming RIFE, resuming the job there', async () => {
      hangingOnGpu();
      const media = await video(1);
      smooth.want(media);
      for (let i = 0; i < 100 && !lines; i++) await wait(5);
      expect(smooth.summary()).to.include({ gpu: 0, device: 0, fallback: null });
      // Another process's trouble, or RIFE's ordinary lines, change nothing
      lines('Fence expiration time out i915-0000:00:02.0:Xorg[3087]:96ce4!');
      lines('rife-ncnn-vulka: something else');
      await wait(10);
      expect(gpus).to.deep.equal([0]);
      lines('Fence expiration time out i915-0000:00:02.0:rife-ncnn-vulka[429491]:8!');
      await settle();
      expect(gpus).to.deep.equal([0, -1]);
      expect(await fs.pathExists(smoothedPath(media, config.get().paths.smooth))).to.equal(true);
      expect(followed).to.equal(1);
      expect(stopped).to.equal(1);
      const { fallback, device } = smooth.summary();
      expect(device).to.equal(-1);
      expect(fallback.reason).to.include('the GPU timed out a fence');
      expect(daemon.writeState.called).to.equal(true);
      // For the daemon's life: the next job starts on the CPU without watching
      smooth.want(await video(2));
      await settle();
      expect(gpus).to.deep.equal([0, -1, -1]);
      expect(followed).to.equal(1);
    });

    it('moves to the CPU on a GPU hang too', async () => {
      hangingOnGpu();
      smooth.want(await video(1));
      for (let i = 0; i < 100 && !lines; i++) await wait(5);
      lines('i915 0000:00:02.0: [drm] GPU HANG: ecode 12:1:8fddfff9, in rife-ncnn-vulka [381556]');
      await settle();
      expect(gpus).to.deep.equal([0, -1]);
      expect(smooth.summary().fallback.reason).to.include('the GPU hung');
    });

    it('stays on the CPU when the kernel log cannot be read', async () => {
      daemon.kernelLog.readable = async () => false;
      hangingOnGpu();
      smooth.want(await video(1));
      await settle();
      expect(gpus).to.deep.equal([-1]);
      expect(followed).to.equal(0);
      expect(smooth.summary().fallback.reason).to.include('kernel log cannot be read');
    });

    it('moves to the CPU when a chunk runs past its time limit, but gives up the item when that happens on the CPU', async () => {
      daemon.smoothVideo = async (media, { gpu }) => {
        gpus.push(gpu);
        throw new RifeTimeoutError(60);
      };
      const media = await video(1);
      smooth.want(media);
      await settle();
      expect(gpus).to.deep.equal([0, -1]);
      expect(smooth.summary().fallback.reason).to.include('time limit');
      expect(smooth.failed.has(media.id)).to.equal(true);
      expect(stopped).to.equal(1);
    });
  });

  it('runs on the CPU and never reads the kernel log by default', async () => {
    const gpus = [];
    daemon.kernelLog = { readable: sinon.stub().resolves(true), follow: sinon.stub() };
    const original = daemon.smoothVideo;
    daemon.smoothVideo = (media, options) => {
      gpus.push(options.gpu);
      return original(media, options);
    };
    smooth.want(await video(1));
    await settle();
    expect(gpus).to.deep.equal([-1]);
    expect(daemon.kernelLog.readable.called).to.equal(false);
    expect(daemon.kernelLog.follow.called).to.equal(false);
    expect(smooth.summary()).to.include({ gpu: -1, device: -1, fallback: null });
  });

  describe('load gate', () => {
    let load, clock;

    beforeEach(() => {
      load = [8, 8, 8];
      clock = 0;
      config.set('display.smooth_idle_load', 0.25);
      config.set('display.smooth_idle_minutes', 10);
      config.set('display.smooth_stop_load', 0.75);
      daemon.now = () => clock;
      daemon.writeState = sinon.stub().resolves();
      smooth = new Smooth(daemon, { loadavg: () => load, cpus: 8 });
    });

    it('starts nothing until the load has stayed low long enough, then smooths', async () => {
      await smooth.begin();
      smooth.want(await video(1));
      await settle();
      expect(made).to.deep.equal([]);
      // Under 2 on 8 CPUs, but not for 10 minutes yet
      load = [1, 1.5, 3];
      await smooth.tick();
      clock = 9 * 60_000;
      await smooth.tick();
      expect(smooth.gate.allowed).to.equal(false);
      expect(smooth.summary().gate).to.include({ open: false, low_since: 0, cpus: 8, idle_load: 0.25 });
      // A rise starts the wait again
      load = [3, 2.5, 3];
      await smooth.tick();
      expect(smooth.gate.lowSince).to.equal(null);
      load = [1, 1.5, 1];
      clock = 10 * 60_000;
      await smooth.tick();
      clock = 20 * 60_000;
      await smooth.tick();
      await settle();
      expect(made.map(item => item.id)).to.have.length(1);
      expect(daemon.writeState.called).to.equal(true);
    });

    it('stops a running job when the load rises, keeping it queued, and stays open in between', async () => {
      let stopped = 0;
      daemon.smoothVideo = (item, { signal }) => new Promise(resolve => signal.addEventListener('abort', () => {
        stopped++;
        resolve(null);
      }));
      load = [0.5, 0.5, 0.5];
      config.set('display.smooth_idle_minutes', 0);
      await smooth.begin();
      expect(smooth.gate.allowed).to.equal(true);
      const media = await video(1);
      smooth.want(media);
      await wait(10);
      expect(smooth.encoding).to.equal(media.id);
      // RIFE's own load: over the idle threshold, under the stop one
      load = [4, 3, 1];
      await smooth.tick();
      expect(smooth.gate.allowed).to.equal(true);
      expect(stopped).to.equal(0);
      load = [7, 4, 2];
      await smooth.tick();
      await settle();
      expect(stopped).to.equal(1);
      expect(smooth.gate.allowed).to.equal(false);
      expect([...smooth.queue.keys()]).to.deep.equal([media.id]);
    });

    it('starts as soon as smooth_idle_load is set to null while items wait', async () => {
      await smooth.begin();
      smooth.want(await video(1));
      await settle();
      expect(made).to.deep.equal([]);
      config.set('display.smooth_idle_load', null);
      await smooth.tick();
      await settle();
      expect(made).to.have.length(1);
    });

    describe('forced (backdrop encodes force smooth)', () => {
      it('smooths whatever the gate and the load level say, without stopping for a rise, then ends its force', async () => {
        let stopped = 0;
        let finish;
        daemon.smoothVideo = (item, { dir: out, size, signal }) => new Promise(resolve => {
          signal.addEventListener('abort', () => {
            stopped++;
            resolve(null);
          });
          finish = async () => {
            await fs.outputFile(smoothedPath(item, out), 'smoothed');
            await fs.writeJson(smoothedSizePath(item, out), size);
            resolve(smoothedPath(item, out));
          };
        });
        daemon.load.level = 'off';
        await smooth.begin();
        const media = await video(1);
        smooth.want(media);
        await wait(10);
        expect(smooth.encoding).to.equal(null);
        smooth.setForced(true);
        smooth.kick();
        await wait(10);
        expect(smooth.encoding).to.equal(media.id);
        expect(smooth.summary()).to.include({ forced: true });
        load = [64, 64, 64];
        await smooth.tick();
        smooth.pause();
        expect(stopped).to.equal(0);
        await finish();
        await settle();
        expect(smooth.forced).to.equal(false);
      });

      it('takes the shared slot before a reversal that could start but is not forced', async () => {
        daemon.bounce.canStart = () => true;
        daemon.bounce.forced = false;
        await smooth.begin();
        smooth.want(await video(1));
        await settle();
        expect(made).to.deep.equal([]);
        smooth.setForced(true);
        smooth.kick();
        await settle();
        expect(made).to.have.length(1);
      });

      it('lets a forced reversal go first', async () => {
        daemon.bounce.canStart = () => true;
        daemon.bounce.forced = true;
        await smooth.begin();
        smooth.want(await video(1));
        smooth.setForced(true);
        smooth.kick();
        await settle();
        expect(made).to.deep.equal([]);
      });
    });

    it('leaves the gate open with smooth_idle_load null', async () => {
      config.set('display.smooth_idle_load', null);
      load = [64, 64, 64];
      expect(smooth.gate.allowed).to.equal(true);
      smooth.want(await video(1));
      await settle();
      expect(made).to.have.length(1);
    });
  });
});
