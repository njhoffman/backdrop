import { execFileSync } from 'child_process';
import os from 'os';
import path from 'path';
import { expect } from 'chai';
import fs from 'fs-extra';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { Measuring } from '../../src/display/daemon/Measuring.js';
import { HEIGHT, LOOKS, WIDTH, looksOf, measure, measureFrames, storeMeasure } from '../../src/library/measure.js';
import { silentLogger } from '../helpers/fakes.js';
import { hasCommand } from '../helpers/require.js';

const frame = color => Buffer.from(Array.from({ length: WIDTH * HEIGHT }, (_, index) => (typeof color === 'function' ? color(index % WIDTH, Math.floor(index / WIDTH)) : color)).flat());
const NUMBERS = { brightness: 0.4, contrast: 0.3, dark: 0.1, color: 0.2, detail: 0.05, symmetry: 0.2, motion: 0.004, jerk: 0.1, colors: ['#336699'], shares: { 'blue.3.2': 1 } };

describe('how an item looks', () => {
  it('is told in numbers: light, color, detail and the main colors', () => {
    const blue = measureFrames([frame([0, 0, 255])]);
    expect(blue).to.deep.include({ contrast: 0, dark: 0, detail: 0, motion: null, jerk: null, colors: ['#0000ff'] });
    expect(blue.shares).to.deep.equal({ 'blue.1.4': 1 });
    expect(blue.brightness).to.be.closeTo(0.114, 0.001);
    expect(measureFrames([frame([128, 128, 128])])).to.deep.include({ color: 0, brightness: 0.502, colors: ['#808080'] });
    expect(measureFrames([frame([5, 5, 5])])).to.deep.include({ dark: 1, colors: [] });
    const halves = measureFrames([frame(x => (x < WIDTH / 2 ? [255, 0, 0] : [0, 255, 0]))]);
    expect(halves.colors).to.have.members(['#ff0000', '#00ff00']);
    expect(halves.color).to.be.above(0.9);
    expect(Object.values(halves.shares)).to.deep.equal([0.5, 0.5]);
    expect(Object.keys(halves.shares).map(cell => cell.split('.')[0])).to.have.members(['red', 'green']);
    expect(measureFrames([frame((x, y) => ((x + y) % 2 ? [255, 255, 255] : [0, 0, 0]))]).detail).to.be.above(1);
    const symmetry = color => measureFrames([frame(color)]).symmetry;
    const white = on => (on ? [255, 255, 255] : [0, 0, 0]);
    expect(symmetry((x, y) => white(Math.abs(x - (WIDTH - 1) / 2) < 10 + y / 4)), 'the same on both sides').to.equal(1);
    expect(symmetry(x => white(x < WIDTH / 4)), 'all on one').to.equal(0);
    expect(symmetry([90, 90, 90]), 'even, with nothing to be alike').to.equal(0);
    expect(() => measureFrames([Buffer.alloc(0)])).to.throw('no frame');
  });

  it('is told of a video by how far and how evenly its frames are apart, as at 30 a second', () => {
    const gray = value => frame([value, value, value]);
    const steady = Buffer.concat([100, 110, 120, 130].map(gray));
    expect(measureFrames([steady], { fps: 30, moving: true })).to.deep.include({ motion: 0.0392, jerk: 0 });
    expect(measureFrames([steady], { fps: 60, moving: true }).motion).to.equal(0.0784);
    expect(measureFrames([Buffer.concat([100, 100, 120, 120].map(gray))], { fps: 30, moving: true }).jerk).to.equal(3);
    expect(measureFrames([Buffer.concat([100, 100].map(gray))], { fps: 30, moving: true })).to.deep.include({ motion: 0, jerk: 0 });
  });

  it('comes to looks, each with its words', () => {
    expect(looksOf(NUMBERS)).to.deep.equal([]);
    expect(looksOf({ ...NUMBERS, brightness: 0.1, color: 0.01, detail: 0.01, motion: 0.0001 })).to.deep.equal(['dark', 'gray', 'plain', 'calm']);
    expect(looksOf({ ...NUMBERS, brightness: 0.7, color: 0.5, detail: 0.2, motion: 0.05, jerk: 0.9 })).to.deep.equal(['bright', 'colorful', 'busy', 'lively', 'jerky']);
    expect(looksOf({ ...NUMBERS, motion: null, jerk: null })).to.deep.equal([]);
    for (const { about } of Object.values(LOOKS)) expect(about).to.match(/^[A-Z].{5,60}[^.]$/);
  });

  it('reads an image once and a video at three points, from the keyframe before each', async () => {
    const exec = sinon.stub().callsFake(async () => frame([1, 2, 3]));
    await measure({ kind: 'image', path: '/a.jpg' }, { exec });
    expect(exec.args[0][1]).to.include.members(['/a.jpg', '1']).and.not.include('-ss');
    exec.resetHistory();
    await measure({ kind: 'video', path: '/a.mp4', duration: 100, fps: 30 }, { exec });
    expect(exec.args.map(([, args]) => args[args.indexOf('-ss') + 1])).to.deep.equal(['20', '50', '80']);
    expect(exec.args[0][1]).to.include.members(['-noaccurate_seek', 'passthrough', '8']);
    exec.resetHistory();
    await measure({ kind: 'gif', path: '/a.gif', duration: 1 }, { exec });
    expect(exec.callCount).to.equal(1);
  });

  it('measures real files', async function () {
      this.timeout(20_000);
    if (!hasCommand('ffmpeg')) this.skip();
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-measure-'));
    try {
      const file = path.join(dir, 'a.mp4');
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=3', '-pix_fmt', 'yuv420p', file]);
      const found = await measure({ kind: 'video', path: file, duration: 3, fps: 30 });
      expect(found.brightness).to.be.within(0.3, 0.7);
      expect(found.motion).to.be.above(0);
      expect(found.colors).to.not.deep.equal([]);
    } finally {
      await fs.remove(dir);
    }
  });

  describe('in the library', () => {
    let db, media;
    beforeEach(() => {
      db = new DatabaseManager();
      db.initialize(':memory:');
      media = db.getMedia(db.addMedia({ kind: 'video', source: 'local', source_id: '1', path: import.meta.filename, original_name: 'Dark Sea.mp4', width: 1, height: 1, sha256: 'a' }));
    });
    afterEach(() => db.close());

    it('is kept with its tags, which the filters take, the words do not, and a new name leaves', async () => {
      expect(db.withoutMeasure().map(item => item.id)).to.deep.equal([media.id]);
      expect(await storeMeasure(db, media, { make: async () => ({ ...NUMBERS, brightness: 0.1 }) })).to.equal(true);
      expect(db.withoutMeasure()).to.deep.equal([]);
      expect(db.getTags(media.id)).to.deep.equal(['dark', 'sea', 'look:dark']);
      db.updateMedia(media.id, { original_name: 'Night.mp4' });
      expect(db.getTags(media.id)).to.deep.equal(['night', 'look:dark']);
      expect(db.findMedia({ tags: ['look:dark'] })).to.have.length(1);
      expect([db.findMedia({ keywords: ['dark'] }), db.findMedia({ tags: ['look:bright'] })]).to.deep.equal([[], []]);
      expect(db.getTagCounts(10, { prefix: 'look:' })).to.deep.equal([{ tag: 'look:dark', count: 1 }]);
      expect(db.getTagCounts(10, { looks: false }).map(item => item.tag)).to.deep.equal(['night']);
      await storeMeasure(db, media, { make: async () => ({ ...NUMBERS, brightness: 0.9 }) });
      expect(db.getTags(media.id)).to.deep.equal(['night', 'look:bright']);
      expect(await storeMeasure(db, media, { make: async () => { throw new Error('no'); }, logger: silentLogger })).to.equal(false);
      // Another file under the same item is measured again
      db.updateMedia(media.id, { sha256: 'b' });
      expect(db.withoutMeasure()).to.have.length(1);
    });

    it('is measured again when it was before symmetry or the shares were', async () => {
      db.setMeasure(media.id, NUMBERS, media.sha256);
      db.db.exec('UPDATE measures SET symmetry = NULL');
      expect(db.getMeasure(media.id)).to.deep.equal({ ...NUMBERS, symmetry: null });
      expect(db.withoutMeasure().map(item => item.id)).to.deep.equal([media.id]);
      await storeMeasure(db, media, { make: async () => NUMBERS });
      expect(db.withoutMeasure()).to.deep.equal([]);
      db.db.exec('UPDATE measures SET shares = NULL');
      expect(db.getMeasure(media.id)).to.deep.equal({ ...NUMBERS, shares: null });
      expect(db.withoutMeasure()).to.have.length(1);
    });

    it('is found by its numbers and colors, and not before it is measured', () => {
      const found = (...where) => db.countMedia({ where });
      expect(found('brightness>=0')).to.equal(0);
      db.setMeasure(media.id, { ...NUMBERS, motion: null, shares: { 'blue.1.2': 0.3, 'green.1.1': 0.15, 'none.3.0': 0.55 } }, media.sha256);
      expect(['brightness<0.5', 'brightness<0.4', 'brightness<=0.4', 'brightness=0.3..0.4', 'contrast>30%', 'contrast>=30%'].map(text => found(text))).to.deep.equal([1, 0, 1, 1, 0, 1]);
      expect(['dark blue>30%', 'dark blue>=30%', 'dark blue + dark green>40%', 'dark blue + blue>40%', 'blue', 'green', 'gray=50%..60%'].map(text => found(text))).to.deep.equal([0, 1, 1, 0, 1, 0, 1]);
      expect([found('motion<1'), found('motion>=0')], 'an image does not move').to.deep.equal([0, 0]);
      expect([found('blue', 'brightness<0.5'), found('blue', 'brightness>0.5')]).to.deep.equal([1, 0]);
      expect(db.measureSpread(['brightness', 'motion'])).to.deep.equal({ brightness: Array(21).fill(0.4) });
      db.db.exec('UPDATE measures SET shares = NULL');
      expect(found('pink<50%')).to.equal(0);
    });

    it('is measured by the daemon while the machine has room, a failure once', async () => {
      let load = 20;
      const make = sinon.stub().rejects(new Error('no'));
      const daemon = { database: db, logger: silentLogger, load: { level: 'normal' }, every: sinon.stub() };
      const measuring = new Measuring(daemon, { measure: make, loadavg: () => [load], cpus: 4 });
      expect(await measuring.tick()).to.equal(false);
      load = 1;
      daemon.load.level = 'images';
      expect(await measuring.tick()).to.equal(false);
      daemon.load.level = 'normal';
      expect(await measuring.tick()).to.equal(true);
      expect(await measuring.tick()).to.equal(false);
      expect(make.callCount).to.equal(1);
      const again = new Measuring(daemon, { measure: async () => NUMBERS, loadavg: () => [load], cpus: 4 });
      expect(await again.tick()).to.equal(true);
      expect(db.getMeasure(media.id)).to.deep.equal(NUMBERS);
      expect(await again.tick()).to.equal(false);
    });
  });
});
