import { expect } from 'chai';
import { ProjectmVisualizer } from '../../src/visualizer/ProjectmVisualizer.js';

describe('ProjectmVisualizer', () => {
  const adapter = (projectm = {}, settings = {}) => new ProjectmVisualizer(settings, { name: 'pm', projectm: { fps: 30, presetDuration: 30, presetPath: null, args: [], command: null, ...projectm } });

  it('asks for the window, override-redirect, recording what plays', () => {
    const { file, args, env } = adapter().command({ name: 'DP-3' }, { x: 10, y: 20, width: 640, height: 360 }, { HOME: '/h' });
    expect(file).to.equal('projectMSDL');
    expect(args).to.include.members(['--left=10', '--top=20', '--width=640', '--height=360', '--fullscreen=0', '--enableSplash=0', '--fps=30']);
    expect(env).to.deep.equal({ HOME: '/h', SDL_X11_FORCE_OVERRIDE_REDIRECT: '1', SDL_VIDEO_ALLOW_SCREENSAVER: '1', SDL_AUDIODRIVER: 'pulseaudio', PULSE_SOURCE: '@DEFAULT_MONITOR@' });
  });

  it('records the section source, the audio relay\'s or a one-speaker remap source, auto being the default output', () => {
    const source = (settings, channelSource) => {
      const visualizer = adapter({}, settings);
      if (channelSource) visualizer.channelSource = channelSource;
      return visualizer.command({ name: 'x' }, { x: 0, y: 0, width: 1, height: 1 }, {}).env.PULSE_SOURCE;
    };
    expect(source({ source: 'auto' })).to.equal('@DEFAULT_MONITOR@');
    expect(source({ source: 'backdrop_relay.monitor' })).to.equal('backdrop_relay.monitor');
    expect(source({ source: 'auto' }, 'backdrop_channel_left')).to.equal('backdrop_channel_left');
  });

  it('asks for the capture latency visualizer.latency_ms gives, over one in the environment', () => {
    const latency = (settings, env = {}) => adapter({}, settings).command({ name: 'x' }, { x: 0, y: 0, width: 1, height: 1 }, env).env.PULSE_LATENCY_MSEC;
    expect(latency({ latencyMs: 30 }, { PULSE_LATENCY_MSEC: '10' })).to.equal('30');
    expect(latency({ latencyMs: null })).to.equal(undefined);
    expect(latency({ latencyMs: null }, { PULSE_LATENCY_MSEC: '10' })).to.equal('10');
  });

  it('passes its settings on', () => {
    const { file, args } = adapter({ fps: 20, presetPath: '/p', args: ['--beatSensitivity=1'], command: '/opt/pm' }).command({ name: 'x' }, { x: 0, y: 0, width: 1, height: 1 }, {});
    expect(file).to.equal('/opt/pm');
    expect(args).to.include.members(['--fps=20', '--presetPath=/p', '--beatSensitivity=1']);
  });

  it('finds its window by process, since the title follows the projectM preset', () => {
    expect(adapter().search({ pid: 42 })).to.deep.equal(['search', '--pid', '42']);
    expect(adapter().moves).to.equal(true);
  });

  describe('with milkglass', () => {
    const make = async ({ projectm = {}, settings = {}, says = 'milkglass 0.1.0 (projectM 4.2.0)\n' } = {}) => {
      const asked = [];
      const visualizer = new ProjectmVisualizer(settings, { name: 'pm', projectm: { fps: 30, presetDuration: 40, presetPath: null, args: [], command: null, ...projectm } }, {
        exec: async (file, args) => {
          asked.push([file, ...args]);
          if (says instanceof Error) throw says;
          return says;
        }
      });
      await visualizer.prepare();
      return { visualizer, asked };
    };
    const at = (visualizer, env = { HOME: '/h' }) => visualizer.command({ name: 'DP-3' }, { x: -10, y: 20, width: 640, height: 360 }, env);

    it('runs it when installed, with a pipe each way, placing its own window', async () => {
      const { visualizer, asked } = await make({ settings: { source: 'relay.monitor', latencyMs: 20 } });
      expect(asked).to.deep.equal([['milkglass', '--version']]);
      expect(visualizer).to.include({ takesCommands: true, followsStatus: true, printsWindow: true, moves: false, liveFramerate: true });
      expect(at(visualizer)).to.deep.equal({
        file: 'milkglass',
        args: ['--geometry=640x360+-10+20', '--fps=30', '--duration=40', '--source=relay.monitor', '--latency=20', '--title=projectM DP-3',
          '--textures=/h/.projectM/textures', '--stdin', '--status-fd=3', '/h/.projectM/presets'],
        env: { HOME: '/h' }
      });
    });

    it('leaves it to projectMSDL when it is missing, or projectMSDL\'s own command or arguments are set', async () => {
      for (const options of [{ says: new Error('ENOENT') }, { says: '' }, { projectm: { command: '/opt/projectMSDL' } }, { projectm: { args: ['--beatSensitivity=1'] } }]) {
        const { visualizer } = await make(options);
        expect(visualizer).to.include({ takesCommands: false, followsStatus: false, printsWindow: false, moves: true });
        expect(visualizer.framerate()).to.equal(null);
        expect(at(visualizer).file).to.match(/projectMSDL$/);
      }
    });

    it('takes a milkglass named as the command, its arguments and a preset folder', async () => {
      const { visualizer } = await make({ projectm: { command: '/opt/milkglass', args: ['--beat=2'], presetPath: '~/milk' } });
      const { file, args } = at(visualizer);
      expect(file).to.equal('/opt/milkglass');
      expect(args.slice(-2)).to.deep.equal(['--beat=2', '/h/milk']);
    });

    it('keeps ratings from milkglass 0.2.0', async () => {
      for (const [version, rates] of [['0.1.9', false], ['0.2.0', true], ['0.10.0', true], ['1.0.0', true]]) {
        const { visualizer } = await make({ says: `milkglass ${version} (projectM 4.2.0)`, projectm: { minRating: 2 } });
        expect(visualizer.rates, version).to.equal(rates);
        expect(at(visualizer).args.includes('--min-rating=2'), version).to.equal(rates);
        expect(visualizer.changeLines({ projectm: { minRating: 2 } }, { projectm: { minRating: 0 } })).to.deep.equal(rates ? ['min-rating 0'] : []);
        expect([visualizer.rateLine(0, '/p/a b.milk'), visualizer.rateLine(null, '/p/c.milk')]).to.deep.equal(['rate 0 /p/a b.milk', 'rate none /p/c.milk']);
      }
    });

    it('draws as asked from milkglass 0.3.0', async () => {
      const projectm = { transparency: 0.4, tint: 0.5, blend: 5, folders: ['Dancer', 'Fractal'], presetDuration: 30 };
      const now = { transparency: 0, tint: 0, blend: 3, folders: [], presetDuration: 30 };
      const lines = (visualizer, before, after) => visualizer.changeLines({ projectm: before }, { projectm: after });
      const { visualizer } = await make({ says: 'milkglass 0.3.0 (projectM 4.2.0)', projectm });
      visualizer.settings = { onlyWhilePlaying: true, silenceGrace: 10 };
      expect(at(visualizer).args).to.include.members(['--transparency=0.4', '--blend=5', '--folders=Dancer|Fractal', '--idle=10']);
      expect(lines(visualizer, now, projectm)).to.deep.equal(['transparency 0.4', 'blend 5', 'folders Dancer|Fractal']);
      expect(lines(visualizer, projectm, now)).to.deep.equal(['transparency 0', 'blend 3', 'folders', 'tint off']);
      // The darker color goes first; nothing until the colors are known
      expect(visualizer.colorLines({ fg: '#ffeecc', fg2: '#102030' })).to.deep.equal(['tint #102030 #ffeecc 0.5\n']);
      expect(visualizer.colorLines({ fg: '', fg2: '' })).to.deep.equal([]);
      expect(visualizer.colorLines({ fg: '#ffeecc' }, { projectm: now })).to.deep.equal([]);
      expect(visualizer.placeLines({}, { x: 1, y: 2, width: 3, height: 4 })).to.deep.equal(['geometry 3x4+1+2']);
      expect([visualizer.idlesInSilence, visualizer.idleLines()]).to.deep.equal([true, ['idle 10']]);
      visualizer.settings = {};
      expect([visualizer.idlesInSilence, visualizer.idleLines()]).to.deep.equal([false, ['idle 0']]);

      const { visualizer: older } = await make({ says: 'milkglass 0.2.2 (projectM 4.2.0)', projectm });
      older.settings = { onlyWhilePlaying: true, silenceGrace: 10 };
      expect(at(older).args.join(' ')).to.not.match(/transparency|blend|folders|idle/);
      expect([lines(older, now, projectm), older.colorLines({ fg: '#ffeecc' }), older.idleLines(), older.idlesInSilence]).to.deep.equal([[], [], [], false]);
    });

    it('draws smaller from milkglass 0.4.0, and under load', async () => {
      const { visualizer } = await make({ says: 'milkglass 0.4.0 (projectM 4.2.0)', projectm: { scale: 0.8 } });
      expect(at(visualizer).args).to.include('--scale=0.8');
      visualizer.lowered = true;
      expect([visualizer.scale(), at(visualizer).args.includes('--scale=0.5')]).to.deep.equal([0.5, true]);
      visualizer.instance.projectm.scale = 0.3;
      expect(visualizer.scale()).to.equal(0.3);
      expect(visualizer.liveKeys).to.include('scale');
      const { visualizer: full } = await make({ says: 'milkglass 0.4.0 (projectM 4.2.0)', projectm: { scale: 1 } });
      const { visualizer: older } = await make({ says: 'milkglass 0.3.2 (projectM 4.2.0)', projectm: { scale: 0.8 } });
      expect(older.scale()).to.equal(null);
      expect(older.liveKeys).to.not.include('scale');
      for (const one of [full, older]) expect(at(one).args.join(' ')).to.not.include('--scale');
    });

    it('deals presets by how they look and ripples from milkglass 0.6.0', async () => {
      const projectm = { traits: ['calm', '-flashing'], matchColors: true, pointer: 'ripple', tint: 0, folders: [] };
      const off = { ...projectm, traits: [], matchColors: false, pointer: 'off' };
      const { visualizer } = await make({ says: 'milkglass 0.6.0 (projectM 4.2.0)', projectm });
      expect(at(visualizer).args).to.include.members(['--traits=calm|-flashing', '--pointer=ripple']);
      expect(visualizer.changeLines({ projectm }, { projectm: off })).to.deep.equal(['traits', 'pointer off', 'colors']);
      expect(visualizer.changeLines({ projectm: off }, { projectm })).to.deep.equal(['traits calm|-flashing', 'pointer ripple']);
      const colors = { fg: '#ffeecc', fg2: '#102030' };
      expect(visualizer.colorLines(colors)).to.deep.equal(['colors #102030 #ffeecc\n']);
      expect(visualizer.colorLines(colors, { projectm: { ...projectm, tint: 0.5 } })).to.deep.equal(['tint #102030 #ffeecc 0.5\n', 'colors #102030 #ffeecc\n']);
      expect(visualizer.colorLines(colors, { projectm: off })).to.deep.equal([]);
      expect(visualizer.liveKeys).to.include.members(['traits', 'matchColors', 'pointer']);
      const { visualizer: older } = await make({ says: 'milkglass 0.5.0 (projectM 4.2.0)', projectm });
      expect(at(older).args.join(' ')).to.not.match(/traits|pointer/);
      expect([older.changeLines({ projectm }, { projectm: off }), older.colorLines(colors)]).to.deep.equal([[], []]);
    });

    it('plays a playlist from milkglass 0.16.0', async () => {
      const [projectm, none] = [{ playlist: 'Dark blues' }, { playlist: null }];
      const { visualizer } = await make({ says: 'milkglass 0.16.0 (projectM 4.2.0)', projectm });
      expect(at(visualizer).args).to.include('--playlist=Dark blues');
      expect(visualizer.changeLines({ projectm: none }, { projectm })).to.deep.equal(['playlist Dark blues']);
      expect(visualizer.changeLines({ projectm }, { projectm: none })).to.deep.equal(['playlist']);
      expect(visualizer.changeLines({ projectm }, { projectm })).to.deep.equal([]);
      expect(visualizer.liveKeys).to.include('playlist');
      const { visualizer: older } = await make({ says: 'milkglass 0.15.0 (projectM 4.2.0)', projectm });
      expect(at(older).args.join(' ')).to.not.include('playlist');
      expect([older.changeLines({ projectm: none }, { projectm }), older.liveKeys.includes('playlist')]).to.deep.equal([[], false]);
    });

    it('slows down under load, and words what changes as it runs', async () => {
      const { visualizer } = await make();
      expect(visualizer.framerateLine()).to.equal('fps 30');
      visualizer.lowered = true;
      expect(visualizer.framerateLine()).to.equal('fps 15');
      visualizer.instance.projectm.fps = 10;
      expect(visualizer.framerateLine()).to.equal('fps 10');
      expect(visualizer.changeLines({ projectm: { presetDuration: 40 } }, { projectm: { presetDuration: 60 } })).to.deep.equal(['duration 60']);
      expect(visualizer.changeLines({ projectm: { presetDuration: 40 } }, { projectm: { presetDuration: 40 } })).to.deep.equal([]);
      expect(['next', 'previous', 'lock', 'unlock', 'toString'].map(name => visualizer.commandLine(name))).to.deep.equal(['next', 'previous', 'lock on', 'lock off', undefined]);
    });
  });
});
