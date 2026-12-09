import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { LavfiVisualizer } from '../../src/visualizer/LavfiVisualizer.js';

describe('LavfiVisualizer', () => {
  let dir;
  const monitor = { name: 'DP-3' };
  const geometry = { x: 0, y: 1170, width: 2560, height: 270 };
  const lavfi = { bars: 48, fps: 60, renderScale: 0.5, command: 'mpv', xwinwrap: 'xwinwrap', args: [] };
  const make = (instance = {}, settings = {}, options = {}) =>
    new LavfiVisualizer({ source: 'auto', ...settings }, { name: 'bars', engine: 'lavfi', lavfi, paletteColors: null, ...instance }, { root: path.join(dir, 'root'), ...options });

  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavfi-')); });
  afterEach(() => fs.removeSync(dir));

  it('runs mpv in a transparent xwinwrap window on the monitor, reading the default output\'s monitor', async () => {
    const visualizer = make();
    await visualizer.prepare();
    const { file, args } = visualizer.command(monitor, geometry, {});
    expect(file).to.equal('xwinwrap');
    expect(args.slice(0, 6)).to.deep.equal(['-ov', '-argb', '-ni', '-g', '2560x270+0+1170', '--']);
    expect(args).to.include.members(['-wid', 'WID', '--background=none', '--scale=nearest', '--keepaspect=no', '--untimed']);
    expect(args.at(-1)).to.equal('av://pulse:@DEFAULT_MONITOR@');
    expect(args).to.include(`--input-ipc-server=${path.join(dir, 'root', 'DP-3.sock')}`);
  });

  it('writes the bars\' filter graph to an options file: one column a bar and a gap, at the render scale, in its color', async () => {
    const visualizer = make({ paletteColors: ['#ff8800', '#000000'] });
    await visualizer.prepare();
    const { args } = visualizer.command(monitor, geometry, {});
    const include = args.find(arg => arg.startsWith('--include=')).slice('--include='.length);
    const text = fs.readFileSync(include, 'utf8');
    expect(text).to.match(/^lavfi-complex=\[aid1\]aformat=channel_layouts=mono,showfreqs=s=96x135:rate=60:/);
    expect(text).to.include('colors=0xff8800');
    expect(text).to.include('drawgrid=x=1:w=2:h=0:t=1:c=black@0:replace=1');
    expect(text.trim()).to.match(/\[vo\]$/);
    // Unset: GLava's bars color
    expect(make().filterGraph(100)).to.include('colors=0x33aacc');
  });

  it('reads the section\'s source, or a one-speaker remap source, and sets the capture latency', () => {
    expect(make({}, { source: 'relay.monitor', latencyMs: 40 }).command(monitor, geometry, {}).args.at(-1)).to.equal('av://pulse:relay.monitor');
    expect(make({}, { latencyMs: 40 }).command(monitor, geometry, {}).env.PULSE_LATENCY_MSEC).to.equal('40');
    const left = make();
    left.channelSource = 'backdrop_left';
    expect(left.command(monitor, geometry, {}).args.at(-1)).to.equal('av://pulse:backdrop_left');
  });

  it('finds its window through mpv\'s window-id, or null while mpv does not answer', async () => {
    const closed = [];
    const answering = make({}, {}, { connect: async socketPath => ({ getProperty: async name => (name === 'window-id' && socketPath.endsWith('DP-3.sock') ? 4242 : null), close: () => closed.push(socketPath) }) });
    expect(await answering.windowOf(monitor)).to.equal(4242);
    expect(closed).to.have.length(1);
    const silent = make({}, {}, { connect: async () => { throw new Error('ENOENT'); } });
    expect(await silent.windowOf(monitor)).to.equal(null);
  });
});
