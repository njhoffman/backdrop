import { expect } from 'chai';
import { execFileSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { fingerprint, similarPairs } from '../../src/library/similar.js';
import { canRun } from '../helpers/require.js';

const hash = nibble => nibble.repeat(64);
const item = (id, extra = {}) => ({ id, kind: 'image', width: 1920, height: 1080, duration: null, fingerprint: Array(6).fill(hash('0')).join('.'), ...extra });

describe('near duplicates', () => {
  it('pairs items of one kind, orientation and length whose hashes are close, the larger first', () => {
    expect(similarPairs([item(1), item(2, { width: 3840, height: 2160 })]).map(({ larger, smaller, apart }) => [larger.id, smaller.id, apart])).to.deep.equal([[2, 1, 0]]);
    expect(similarPairs([item(1), item(2, { fingerprint: Array(6).fill(hash('1')).join('.') })])).to.deep.equal([]);
    expect(similarPairs([item(1), item(2, { width: 1080, height: 1920 })])).to.deep.equal([]);
    expect(similarPairs([item(1), item(2, { fingerprint: '' }), item(3, { fingerprint: '' })])).to.deep.equal([]);
    const video = (id, duration) => item(id, { kind: 'video', duration });
    expect(similarPairs([video(1, 20), video(2, 20.5), video(3, 30), item(4)]).map(({ larger, smaller }) => [larger.id, smaller.id])).to.deep.equal([[1, 2]]);
  });

  (canRun('ffmpeg', ['ffmpeg', 'nice']) ? it : it.skip)('finds a smaller, re-encoded or cropped copy, of a video too, and no other picture or a plain one', async function () {
    this.timeout(30000);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-similar-'));
    try {
      const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
      // Smooth blobs: a picture with large shapes, as photos have, each seed another
      const source = (seed, size) => ['-f', 'lavfi', '-i', `gradients=size=${size}:nb_colors=8:seed=${seed}:type=spiral:duration=2:rate=10:speed=0.01`];
      const file = name => path.join(dir, name);
      ffmpeg(...source(7, '1600x1000'), '-frames:v', '1', file('whole.png'));
      ffmpeg('-i', file('whole.png'), '-vf', 'crop=iw:iw*9/16,scale=960:540', '-q:v', '8', file('crop.jpg'));
      ffmpeg('-i', file('whole.png'), '-vf', 'scale=800:500', '-q:v', '8', file('small.jpg'));
      ffmpeg(...source(21, '1600x1000'), '-frames:v', '1', file('other.png'));
      ffmpeg('-f', 'lavfi', '-i', 'color=black:size=1600x1000', '-frames:v', '1', file('black.png'));
      ffmpeg(...source(7, '1280x720'), '-pix_fmt', 'yuv420p', file('clip.mp4'));
      ffmpeg('-i', file('clip.mp4'), '-vf', 'scale=640:360', '-crf', '35', file('clip-small.mp4'));
      const items = await Promise.all([
        ['whole.png', 1600, 1000], ['crop.jpg', 960, 540], ['small.jpg', 800, 500], ['other.png', 1600, 1000], ['black.png', 1600, 1000],
        ['clip.mp4', 1280, 720, 2], ['clip-small.mp4', 640, 360, 2]
      ].map(async ([name, width, height, duration = null]) => {
        const media = { id: name, kind: duration ? 'video' : 'image', path: file(name), width, height, duration };
        return { ...media, fingerprint: await fingerprint(media) };
      }));
      expect(items.find(({ id }) => id === 'black.png').fingerprint).to.equal('');
      const found = similarPairs(items).map(({ larger, smaller }) => `${larger.id} ${smaller.id}`).sort();
      expect(found).to.deep.equal(['clip.mp4 clip-small.mp4', 'crop.jpg small.jpg', 'whole.png crop.jpg', 'whole.png small.jpg']);
      expect(await fingerprint({ id: 1, kind: 'image', path: file('gone.png'), width: 10, height: 10 }).catch(() => 'rejected')).to.equal('rejected');
    } finally {
      await fs.remove(dir);
    }
  });
});
