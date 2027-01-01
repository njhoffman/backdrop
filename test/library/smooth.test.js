import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import {
  RifeTimeoutError, covers, listSmoothWork, rifeArgs, rifeTimeLimit, listSmoothed, removeStaleSmoothWork, rifeModel, smoothFactor, smoothSize, smoothVideo as smoothVideoProbed, smoothWorkPath, smoothedPath, smoothedReady,
  smoothedSize, smoothedSizePath,
  smoothedReversedPath, stutters, wantsSmoothing
} from '../../src/library/smooth.js';
import { DiskFullError, ENCODER_ORDER } from '../../src/library/reverse.js';
import { fakeSha, silentLogger } from '../helpers/fakes.js';

// Ten frames a part, and the joined copy as many as the parts listed for the join
async function fakeProbe(file) {
  if (path.basename(file) !== 'smoothed.mp4') return { codec: 'h264', pixFmt: 'yuv420p', frames: 10 };
  const list = await fs.readFile(path.join(path.dirname(file), 'parts.txt'), 'utf8');
  return { codec: 'h264', pixFmt: 'yuv420p', frames: 10 * list.trim().split('\n').length };
}
const smoothVideo = (media, dir, options = {}) => smoothVideoProbed(media, dir, { probe: fakeProbe, ...options });

const S3 = fakeSha(3);
const S7 = fakeSha(7);

describe('smooth', () => {
  let dir;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-smooth-'));
  });

  afterEach(async () => {
    await fs.remove(dir);
  });

  it('raises the frame rate by a whole factor until the speed shows the target', () => {
    expect(smoothFactor(30, 0.5, 60)).to.equal(4);
    expect(smoothFactor(30, 0.75, 60)).to.equal(3);
    expect(smoothFactor(25, 0.5, 60)).to.equal(5);
    expect(smoothFactor(59.94, 0.5, 60)).to.equal(2);
    expect(smoothFactor(29.97, 0.5, 60)).to.equal(4);
    expect(smoothFactor(23.976, 0.5, 60)).to.equal(5);
    expect(smoothFactor(60, 0.5, 60)).to.equal(2);
    expect(smoothFactor(60, 1, 60)).to.equal(1);
    expect(smoothFactor(30, 0.5, 30)).to.equal(2);
    // The default target is 30: 0.5 doubles a 30 fps video, 0.75 too (45 a second), 59.94 at 0.5 already shows 30
    expect(smoothFactor(30, 0.5)).to.equal(2);
    expect(smoothFactor(30, 0.75)).to.equal(2);
    expect(smoothFactor(59.94, 0.5)).to.equal(1);
    expect(smoothFactor(0, 0.5)).to.equal(1);
  });

  it('counts a slowed video as stuttering below smooth_below frames a second, 20 by default', () => {
    const video = { kind: 'video', speed: 0.5, fps: 30 };
    expect(stutters(video)).to.equal(true);
    // 0.75 of 30 shows 22.5, 0.75 of 24 shows 18
    expect(stutters({ ...video, speed: 0.75 })).to.equal(false);
    expect(stutters({ ...video, speed: 0.75, fps: 24 })).to.equal(true);
    expect(stutters({ ...video, speed: 0.75 }, 24)).to.equal(true);
    expect(stutters({ ...video, speed: 1, fps: 15 })).to.equal(false);
    expect(stutters({ ...video, fps: null })).to.equal(false);
  });

  it('wants slowed, downloaded videos that show fewer frames than the target', () => {
    const video = { kind: 'video', path: '/m/v.mp4', speed: 0.5, fps: 30, duration: 10 };
    expect(wantsSmoothing(video)).to.equal(true);
    expect(wantsSmoothing({ ...video, speed: 1 })).to.equal(false);
    expect(wantsSmoothing({ ...video, kind: 'image' })).to.equal(false);
    expect(wantsSmoothing({ ...video, path: null })).to.equal(false);
    expect(wantsSmoothing({ ...video, fps: null })).to.equal(false);
    expect(wantsSmoothing({ ...video, fps: 240 })).to.equal(false);
    expect(wantsSmoothing({ ...video, fps: 59.94 })).to.equal(false);
    expect(wantsSmoothing({ ...video, fps: 59.94 }, 60)).to.equal(true);
  });

  it('makes the copy just large enough to cover the largest monitor, never larger than the video', () => {
    const media = { width: 2560, height: 1440 };
    expect(smoothSize(media, [{ width: 1920, height: 1080 }])).to.deep.equal({ width: 1920, height: 1080 });
    expect(smoothSize(media, [{ width: 1080, height: 1920 }])).to.deep.equal({ width: 2560, height: 1440 });
    expect(smoothSize({ width: 1280, height: 720 }, [{ width: 1920, height: 1080 }])).to.deep.equal({ width: 1280, height: 720 });
    expect(smoothSize({ width: 3840, height: 2160 }, [{ width: 1920, height: 1080 }, { width: 2560, height: 1440 }])).to.deep.equal({ width: 2560, height: 1440 });
    expect(smoothSize({ width: null, height: 1 })).to.equal(null);
  });

  it('names copies by content and speed, and finds the model beside the binary', async () => {
    const media = { id: 7, sha256: S7, speed: 0.5, path: path.join(dir, 'v.mp4') };
    expect(smoothedPath(media, dir)).to.equal(path.join(dir, `${S7}@0.5.mp4`));
    expect(smoothedReversedPath(media, dir)).to.equal(path.join(dir, `${S7}@0.5.reversed.mp4`));
    // No sha256, no name, so nothing is ever made or found for it
    expect(smoothedPath({ id: 7, speed: 0.5 }, dir)).to.equal(null);
    expect(smoothedReady({ id: 7, speed: 0.5, path: media.path }, dir)).to.equal(false);
    expect(rifeModel('/opt/rife/rife-ncnn-vulkan')).to.equal('/opt/rife/rife-v4.6');
    await fs.outputFile(media.path, 'video');
    expect(smoothedReady(media, dir)).to.equal(false);
    await fs.outputFile(smoothedPath(media, dir), 'copy');
    expect(smoothedReady(media, dir)).to.equal(true);
    expect(smoothedReady({ ...media, speed: 0.75 }, dir)).to.equal(false);
    await fs.outputFile(path.join(dir, `${S7}@0.5.reversed.mp4`), 'r');
    await fs.outputFile(path.join(dir, 'notes.txt'), 'x');
    // Names from before 2.87 (the item's id) are not copies until the daemon renames them
    await fs.outputFile(path.join(dir, '7@0.5.mp4'), 'old');
    expect((await listSmoothed(dir)).map(({ sha256, speed, reversed }) => ({ sha256, speed, reversed })).sort((a, b) => a.reversed - b.reversed))
      .to.deep.equal([{ sha256: S7, speed: 0.5, reversed: false }, { sha256: S7, speed: 0.5, reversed: true }]);
  });

  it('counts a copy ready for monitors only when its recorded size covers what they need, whatever its age', async () => {
    const media = { id: 7, sha256: S7, speed: 0.5, path: path.join(dir, 'v.mp4') };
    await fs.outputFile(media.path, 'video');
    await fs.utimes(media.path, 1000, 1000);
    await fs.outputFile(smoothedPath(media, dir), 'copy');
    const hd = { width: 1920, height: 1080 };
    // No size recorded: ready without a need, not for one
    expect(smoothedReady(media, dir)).to.equal(true);
    expect(smoothedReady(media, dir, hd)).to.equal(false);
    await fs.writeJson(smoothedSizePath(media, dir), hd);
    expect(smoothedSize(media, dir)).to.deep.equal(hd);
    expect(smoothedReady(media, dir, hd)).to.equal(true);
    expect(smoothedReady(media, dir, { width: 2560, height: 1440 })).to.equal(false);
    expect(covers(hd, { width: 1920, height: 1082 })).to.equal(false);
    expect(covers(null, hd)).to.equal(false);
    // A video newer than its copy (a rating moved it) still has it: a replaced file would have another sha256
    await fs.utimes(media.path, new Date(Date.now() + 86_400_000), new Date(Date.now() + 86_400_000));
    expect(smoothedReady(media, dir)).to.equal(true);
  });

  it('lists kept work folders, and clears only temporary leftovers', async () => {
    await fs.ensureDir(path.join(dir, `${S7}@0.5.smooth.work`));
    await fs.ensureDir(path.join(dir, '8.1234.smooth.tmp'));
    await fs.outputFile(path.join(dir, '9.mp4.tmp'), 'x');
    expect((await listSmoothWork(dir)).map(({ sha256, speed }) => ({ sha256, speed }))).to.deep.equal([{ sha256: S7, speed: 0.5 }]);
    await removeStaleSmoothWork(dir);
    expect(await fs.readdir(dir)).to.deep.equal([`${S7}@0.5.smooth.work`]);
  });

  describe('smoothVideo', () => {
    let media, calls;

    beforeEach(async () => {
      const file = path.join(dir, 'media', 'v.mp4');
      await fs.outputFile(file, 'video');
      // 2.5 s at 10 fps: chunks of 20 frames from frames 0 and 20, the second the last
      media = { id: 3, sha256: S3, kind: 'video', path: file, duration: 2.5, fps: 10, speed: 0.5, width: 640, height: 360 };
      calls = [];
    });

    // Stands in for ffmpeg and RIFE: extraction writes the frames asked for (taken, at most), RIFE writes -n frames
    function fakeExec({ taken = count => count, fail = () => false } = {}) {
      return async (file, args) => {
        calls.push([file, ...args]);
        if (fail(file, args)) throw new Error('failed');
        if (file === 'ffmpeg' && args.includes('-frames:v') && args.some(arg => arg.endsWith('%06d.png'))) {
          const count = taken(Number(args[args.indexOf('-frames:v') + 1]));
          for (let i = 1; i <= count; i++) await fs.outputFile(path.join(path.dirname(args.at(-1)), `${String(i).padStart(6, '0')}.png`), 'f');
        } else if (file === '/opt/rife') {
          const n = Number(args[args.indexOf('-n') + 1]);
          for (let i = 1; i <= n; i++) await fs.outputFile(path.join(args[args.indexOf('-o') + 1], `${String(i).padStart(8, '0')}.png`), 'f');
        } else {
          await fs.outputFile(args.at(-1), 'out');
        }
      };
    }

    it('keeps no joined copy that cannot be played', async () => {
      const warnings = [];
      const logger = { ...silentLogger, warn: (message, meta) => warnings.push([message, meta]) };
      const probe = async file => (path.basename(file) === 'smoothed.mp4' ? { codec: 'h264', pixFmt: 'yuv420p', frames: 15 } : fakeProbe(file));
      const copy = await smoothVideoProbed(media, dir, {
        rife: '/opt/rife', size: { width: 640, height: 360 }, exec: fakeExec(), probe, nice: false, logger, encoders: ['x264'], target: 60
      });
      expect(copy).to.equal(null);
      expect(await fs.pathExists(path.join(dir, `${S3}@0.5.mp4`))).to.equal(false);
      expect(await fs.pathExists(path.join(dir, `${S3}@0.5.json`))).to.equal(false);
      expect(warnings.map(([, meta]) => meta.error)).to.include('the joined copy cannot be played: 15 frames where 20 were joined');
    });

    it('interpolates each chunk with the next one\'s first frame, drops that frame and joins the chunks', async () => {
      const exec = fakeExec({ taken: count => (count === 21 ? 21 : 5) });
      const copy = await smoothVideo(media, dir, {
        rife: '/opt/rife', size: { width: 640, height: 360 }, exec, nice: false, logger: silentLogger, encoders: ['x264'], target: 60
      });
      expect(copy).to.equal(path.join(dir, `${S3}@0.5.mp4`));
      expect(await fs.readJson(path.join(dir, `${S3}@0.5.json`))).to.deep.equal({ width: 640, height: 360 });
      const extracts = calls.filter(call => call[0] === 'ffmpeg' && call.some(arg => String(arg).endsWith('%06d.png')));
      // Chunk starts half a frame early so the seek lands on frames 0 and 20
      expect(extracts.map(call => [call[call.indexOf('-ss') + 1], call[call.indexOf('-frames:v') + 1]])).to.deep.equal([['0', '21'], ['1.975', '20']]);
      const rife = calls.filter(call => call[0] === '/opt/rife');
      // 10 fps at 0.5 shows 5 a second, so 60 needs a factor of 12: (21 - 1) * 12 + 1 and (5 - 1) * 12 + 1
      expect(rife.map(call => call[call.indexOf('-n') + 1])).to.deep.equal(['241', '49']);
      // On the CPU unless a GPU is asked for
      expect(rife[0]).to.include.members(['-m', '/opt/rife-v4.6', '-g', '-1']);
      expect(rife[0]).to.not.include('-j');
      const encodes = calls.filter(call => call[0] === 'ffmpeg' && call.includes('-framerate'));
      // The shared frame is dropped from the first chunk; the last keeps all
      expect(encodes.map(call => [call[call.indexOf('-framerate') + 1], call[call.indexOf('-frames:v') + 1]])).to.deep.equal([['120', '240'], ['120', '49']]);
      expect(calls.at(-1)).to.include.members(['-f', 'concat', '-c', 'copy']);
      expect(await fs.readdir(dir)).to.include.members([`${S3}@0.5.mp4`, 'media']);
      expect((await fs.readdir(dir)).filter(name => name.endsWith('.tmp'))).to.deep.equal([]);
    });

    it('starts again with libx264 when VAAPI fails', async () => {
      const copy = await smoothVideo(media, dir, {
        rife: '/opt/rife', size: { width: 640, height: 360 }, exec: fakeExec({ fail: (file, args) => args.includes('h264_vaapi') }), nice: false, logger: silentLogger
      });
      expect(copy).to.equal(path.join(dir, `${S3}@0.5.mp4`));
    });

    it('tries a chunk again when RIFE crashes, and keeps the finished ones for the next try when it goes on', async () => {
      const logged = [];
      const logger = { ...silentLogger, warn: (message, meta) => logged.push([message, meta]), info: (message, meta) => logged.push([message, meta]) };
      const crash = Object.assign(new Error('Command failed: nice -n 19 /opt/rife -i in'), { code: null, signal: 'SIGSEGV', stderr: '12.50%\nvkQueueSubmit failed -4\n' });
      const inner = fakeExec();
      let crashes = 0;
      // The second chunk's RIFE crashes this often
      const exec = times => async (file, args, ...rest) => {
        if (file === '/opt/rife' && calls.filter(call => call[0] === '/opt/rife').length && crashes < times) {
          crashes++;
          throw crash;
        }
        return inner(file, args, ...rest);
      };
      const options = { rife: '/opt/rife', size: { width: 640, height: 360 }, nice: false, logger, retryDelay: 0 };
      expect(await smoothVideo(media, dir, { ...options, exec: exec(3) })).to.equal(null);
      expect(crashes).to.equal(3);
      expect(logged.filter(([message]) => message === 'RIFE failed on a chunk, trying it again')).to.have.length(2);
      expect(logged.at(-1)).to.deep.equal(['Smoothing failed', { mediaId: media.id, encoder: ENCODER_ORDER[0], error: 'vkQueueSubmit failed -4', signal: 'SIGSEGV' }]);
      expect(await fs.pathExists(path.join(dir, `${S3}@0.5.smooth.work`, 'p00000.mp4')), 'the first chunk').to.equal(true);
      // One crash is got over, and the first chunk is not made again
      crashes = 0;
      expect(await smoothVideo(media, dir, { ...options, exec: exec(1) })).to.equal(path.join(dir, `${S3}@0.5.mp4`));
      expect(logged.some(([message, meta]) => message === 'Resuming smoothing' && /^1 of/.test(meta.chunks))).to.equal(true);
    });

    it('keeps its chunks and says so when the disk is full', async () => {
      const full = Object.assign(new Error('Command failed: ffmpeg'), { code: 1, stderr: 'av_interleaved_write_frame(): No space left on device' });
      const inner = fakeExec();
      const exec = async (file, args, ...rest) => {
        if (args.some(arg => String(arg).endsWith('partial-p00001.mp4'))) throw full;
        return inner(file, args, ...rest);
      };
      let caught;
      try { await smoothVideo(media, dir, { rife: '/opt/rife', size: { width: 640, height: 360 }, nice: false, logger: silentLogger, exec }); } catch (error) { caught = error; }
      expect(caught).to.be.instanceOf(DiskFullError);
      expect(await fs.pathExists(path.join(dir, `${S3}@0.5.smooth.work`, 'p00000.mp4'))).to.equal(true);
    });

    const options = (exec, extra = {}) => ({ rife: '/opt/rife', size: { width: 640, height: 360 }, exec, nice: false, logger: silentLogger, encoders: ['x264'], ...extra });
    const extractions = () => calls.filter(call => call[0] === 'ffmpeg' && call.some(arg => String(arg).endsWith('%06d.png'))).map(call => call[call.indexOf('-ss') + 1]);

    // Stops the job (as a load rise or a daemon restart does) once the first chunk is encoded
    async function stopAfterFirstChunk(extra) {
      const controller = new AbortController();
      const inner = fakeExec();
      const exec = async (file, args, ...rest) => {
        await inner(file, args, ...rest);
        if (file === 'ffmpeg' && args.includes('-framerate')) controller.abort();
      };
      expect(await smoothVideo(media, dir, options(exec, { signal: controller.signal, ...extra }))).to.equal(null);
    }

    it('keeps the finished chunks of a stopped job, and the next one carries on from them', async () => {
      await stopAfterFirstChunk();
      const work = smoothWorkPath(media, dir);
      expect(work).to.equal(path.join(dir, `${S3}@0.5.smooth.work`));
      expect((await fs.readdir(work)).filter(name => name.endsWith('.mp4'))).to.deep.equal(['p00000.mp4']);
      // The frames of the chunk under way go (made again on resuming), only the chunks and the job kept
      expect((await fs.readdir(work)).sort()).to.deep.equal(['job.json', 'p00000.mp4']);
      calls = [];
      const reports = [];
      const copy = await smoothVideo(media, dir, options(fakeExec(), { onProgress: report => reports.push(report) }));
      expect(copy).to.equal(smoothedPath(media, dir));
      // Progress counts the kept chunk from the start
      expect(reports).to.deep.equal([{ done: 1, total: 2 }, { done: 2, total: 2 }]);
      // Only the second chunk is extracted again; the join takes both
      expect(extractions()).to.deep.equal(['1.975']);
      expect(await fs.pathExists(work)).to.equal(false);
      // A file moved since (a rating) is the same source: same size and modification time
      await stopAfterFirstChunk();
      const moved = path.join(dir, 'library', 'v.mp4');
      await fs.move(media.path, moved);
      media.path = moved;
      calls = [];
      await smoothVideo(media, dir, options(fakeExec()));
      expect(extractions()).to.deep.equal(['1.975']);
    });

    it('keeps its chunks and tries no other encoder when a rating moves the file mid-job', async () => {
      const warnings = [];
      const logger = { ...silentLogger, warn: (message, meta) => warnings.push([message, meta]) };
      const inner = fakeExec();
      let encodes = 0;
      const moved = path.join(dir, 'library', 'v.mp4');
      const exec = async (file, args, ...rest) => {
        // The first chunk encodes, then the rating moves the file and the second chunk cannot read it
        if (file === 'ffmpeg' && args.includes('-framerate') && ++encodes === 2) {
          await fs.move(media.path, moved);
          throw new Error('No such file or directory');
        }
        await inner(file, args, ...rest);
      };
      expect(await smoothVideo(media, dir, options(exec, { logger, encoders: ['vaapi', 'x264'] }))).to.equal(null);
      expect(warnings).to.deep.equal([]);
      expect(calls.some(call => call.includes('libx264'))).to.equal(false);
      // The retry from the new path carries on from the kept chunk
      media.path = moved;
      calls = [];
      expect(await smoothVideo(media, dir, options(fakeExec(), { encoders: ['vaapi', 'x264'] }))).to.equal(smoothedPath(media, dir));
      expect(extractions()).to.deep.equal(['1.975']);
    });

    it('starts afresh when the kept chunks were made another way, and resumes with the encoder they used', async () => {
      await stopAfterFirstChunk();
      calls = [];
      // Another size: the chunks no longer fit
      await smoothVideo(media, dir, options(fakeExec(), { size: { width: 320, height: 180 } }));
      expect(extractions()).to.deep.equal(['0', '1.975']);

      // VAAPI failed before, so the kept chunks are libx264's: the next job goes on with libx264
      await fs.remove(smoothedPath(media, dir));
      await stopAfterFirstChunk({ encoders: ['x264'] });
      calls = [];
      await smoothVideo(media, dir, options(fakeExec(), { encoders: ['vaapi', 'x264'] }));
      expect(extractions()).to.deep.equal(['1.975']);
      expect(calls.some(call => call.includes('h264_vaapi'))).to.equal(false);
    });

    it('does nothing for a video that needs no smoothing, and stops without a copy when aborted', async () => {
      expect(await smoothVideo({ ...media, speed: 1 }, dir, { rife: '/opt/rife', size: { width: 640, height: 360 }, exec: fakeExec() })).to.equal(null);
      const controller = new AbortController();
      const exec = async (...args) => {
        controller.abort();
        return fakeExec()(...args);
      };
      expect(await smoothVideo(media, dir, { rife: '/opt/rife', size: { width: 640, height: 360 }, exec, signal: controller.signal, nice: false, encoders: ['x264'] })).to.equal(null);
      expect(await fs.pathExists(smoothedPath(media, dir))).to.equal(false);
    });

    it('runs RIFE on the GPU asked for, one frame at a time', async () => {
      const exec = fakeExec();
      expect(await smoothVideo(media, dir, options(exec, { gpu: 1 }))).to.equal(smoothedPath(media, dir));
      const rife = calls.find(call => call[0] === '/opt/rife');
      expect(rife.slice(rife.indexOf('-g'), rife.indexOf('-g') + 4)).to.deep.equal(['-g', '1', '-j', '1:1:1']);
    });

    it('stops a RIFE chunk past its time limit, keeping the finished chunks, and throws', async () => {
      const inner = fakeExec();
      let rifeRuns = 0;
      // The second chunk's RIFE never finishes until it is stopped
      const exec = async (file, args, { signal } = {}) => {
        if (file === '/opt/rife' && ++rifeRuns === 2) {
          calls.push([file, ...args]);
          await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('killed'))));
        }
        return inner(file, args);
      };
      const limits = [];
      const timeLimit = work => {
        limits.push(work);
        return work.rate === null ? 5000 : 20;
      };
      let error;
      try {
        await smoothVideo(media, dir, options(exec, { timeLimit }));
      } catch (caught) {
        error = caught;
      }
      expect(error).to.be.instanceOf(RifeTimeoutError);
      expect(error.message).to.include('time limit');
      // The first chunk was timed, so the second's limit came from its rate
      expect(limits.map(work => [work.frames, work.pixels, work.rate === null])).to.deep.equal([[121, 640 * 360, true], [115, 640 * 360, false]]);
      expect((await fs.readdir(smoothWorkPath(media, dir))).filter(name => name.endsWith('.mp4'))).to.deep.equal(['p00000.mp4']);
      // No other encoder was tried for it
      expect(calls.filter(call => call[0] === '/opt/rife')).to.have.length(2);
    });

    it('sets a chunk\'s RIFE arguments and time limit', () => {
      expect(rifeArgs({ rife: '/opt/rife', input: 'in', output: 'out', frames: 9 })).to.deep.equal(['-i', 'in', '-o', 'out', '-m', '/opt/rife-v4.6', '-n', '9', '-g', '-1', '-f', '%08d.png']);
      const device = args => args.slice(args.indexOf('-g'), -2);
      expect(device(rifeArgs({ rife: '/opt/rife', input: 'in', output: 'out', frames: 9, gpu: 'x' }))).to.deep.equal(['-g', '-1']);
      expect(device(rifeArgs({ rife: '/opt/rife', input: 'in', output: 'out', frames: 9, gpu: 0 }))).to.deep.equal(['-g', '0', '-j', '1:1:1']);
      const pixels = 1920 * 1080;
      // 30 s a 1080p frame before any chunk is timed, a minute on top
      expect(rifeTimeLimit({ frames: 10, pixels })).to.be.closeTo(360000, 1);
      // Four times the slowest rate measured, here 2 s a megapixel frame
      expect(rifeTimeLimit({ frames: 10, pixels: 1e6, rate: 2 })).to.equal(140000);
    });
  });
});
