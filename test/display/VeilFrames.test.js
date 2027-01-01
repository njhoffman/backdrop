import { expect } from 'chai';
import { frameChange, VeilFrames } from '../../src/display/daemon/VeilFrames.js';
import { WallpaperColors } from '../../src/display/daemon/WallpaperColors.js';
import { silentLogger } from '../helpers/fakes.js';

const frame = level => ({ width: 2, height: 2, pixels: Buffer.alloc(12, level), dim: 0 });
const MONITOR = { name: 'DP-1', x: 0, y: 0, width: 200, height: 200 };

describe('VeilFrames', () => {
  let daemon, screen, position, levels, asked, recolored, frames;
  beforeEach(() => {
    position = 3;
    levels = at => (at > 10 ? 250 : 40);
    asked = [];
    recolored = [];
    screen = { monitor: MONITOR, media: { id: 1, kind: 'video', duration: 30 }, client: { getProperty: async () => position } };
    daemon = {
      logger: silentLogger, stopping: false, load: { level: 'normal' }, screens: new Map([['DP-1', screen]]), samples: new Map([['DP-1', { mediaId: 1, sample: frame(40) }]]), sampling: new Map(),
      shownOn: () => ['DP-1'], samplePalette: async (media, monitor, { at }) => { asked.push(at); return frame(levels(at)); },
      visualizers: { wantsVeil: () => true, recolor: async name => { recolored.push(name); } }, every() {}
    };
    daemon.wallpaperColors = new WallpaperColors(daemon);
    frames = new VeilFrames(daemon, { loadavg: () => [1], cpus: 8 });
  });
  const veil = () => daemon.wallpaperColors.veilFor(MONITOR, MONITOR, null, 'auto');

  it('works the veil out again once the video is brighter, and reads each part of a loop once', async () => {
    const before = veil();
    await frames.tick();
    expect([asked, recolored]).to.deep.equal([[5], []]);
    position = 14;
    await frames.tick();
    expect([asked, recolored]).to.deep.equal([[5, 15], ['DP-1']]);
    expect(parseInt(veil().slice(7), 16)).to.be.above(parseInt(before.slice(7), 16) + 40);
    position = 2;
    await frames.tick();
    expect(veil()).to.equal(before);
    expect(asked).to.have.length(2);
    // The reversed half runs back: 58 s is 2 s again
    position = 58;
    await frames.tick();
    expect(asked).to.have.length(2);
    expect(recolored).to.have.length(2);
  });

  it('reads nothing for an image, a short video, no veil, another item\'s sample, or a busy machine', async () => {
    const quiet = async change => {
      const undo = change();
      await frames.tick();
      undo();
      expect(asked).to.deep.equal([]);
    };
    await quiet(() => { screen.media.kind = 'image'; return () => { screen.media.kind = 'video'; }; });
    await quiet(() => { screen.media.duration = 9; return () => { screen.media.duration = 30; }; });
    await quiet(() => { daemon.visualizers.wantsVeil = () => false; return () => { daemon.visualizers.wantsVeil = () => true; }; });
    await quiet(() => { screen.media.id = 2; return () => { screen.media.id = 1; }; });
    await quiet(() => { daemon.load.level = 'image'; return () => { daemon.load.level = 'normal'; }; });
    await quiet(() => { frames.loadavg = () => [9]; return () => { frames.loadavg = () => [1]; }; });
  });

  it('reads the middle of what is left at the end', async () => {
    screen.media.duration = 25;
    position = 24;
    await frames.tick();
    expect(asked).to.deep.equal([22.5]);
  });

  it('goes on after a frame that cannot be read, without asking for it again', async () => {
    daemon.samplePalette = async () => { asked.push('failed'); throw new Error('broken'); };
    await frames.tick();
    await frames.tick();
    expect(asked).to.deep.equal(['failed']);
    expect(recolored).to.deep.equal([]);
  });

  it('measures how far two frames are apart', () => {
    expect(frameChange(frame(0), frame(255))).to.be.closeTo(1, 0.001);
    expect(frameChange(frame(40), frame(40))).to.equal(0);
  });
});
