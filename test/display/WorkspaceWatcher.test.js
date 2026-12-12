import { expect } from 'chai';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { ownWorkspace, WorkspaceWatcher, workspaceWindows } from '../../src/display/WorkspaceWatcher.js';

// An i3 tree: outputs holding workspaces, a window in a split and one floating
const workspace = (name, windows = 0, floating = 0) => ({
  type: 'workspace', name,
  nodes: windows ? [{ type: 'con', nodes: Array.from({ length: windows }, (_, index) => ({ type: 'con', window: 100 + index, nodes: [] })) }] : [],
  floating_nodes: Array.from({ length: floating }, (_, index) => ({ type: 'floating_con', nodes: [{ type: 'con', window: 200 + index, nodes: [] }] }))
});
const tree = (...outputs) => ({ type: 'root', nodes: outputs.map(([name, spaces]) => ({ type: 'output', name, nodes: [{ type: 'con', name: 'content', nodes: spaces }] })) });

describe('WorkspaceWatcher', () => {
  it('counts each workspace\'s windows, floating ones too', () => {
    const counts = workspaceWindows(tree(['DP-1', [workspace('1', 2), workspace('2')]], ['HDMI-0', [workspace('3', 0, 1)]]));
    expect(Object.fromEntries(counts)).to.deep.equal({ 1: 2, 2: 0, 3: 1 });
  });

  it('knows backdrop\'s own workspaces, with an output after them', () => {
    expect(ownWorkspace('backdrop', ['backdrop'])).to.equal(true);
    expect(ownWorkspace('backdrop-HDMI-0', ['backdrop'])).to.equal(true);
    expect(ownWorkspace('2', ['backdrop'])).to.equal(false);
  });

  describe('following i3', () => {
    let shown;
    let layout;
    let child;
    let changes;
    const make = () => new WorkspaceWatcher({
      spawn: () => {
        child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill() {} });
        return child;
      },
      exec: async (file, args) => JSON.stringify(args[1] === 'get_workspaces' ? shown : layout),
      onChange: empty => changes.push([...empty].sort()),
      own: () => ['backdrop'],
      recheckDelay: 1
    });

    beforeEach(() => {
      changes = [];
      shown = [{ name: '1', output: 'DP-1', visible: true }, { name: '3', output: 'HDMI-0', visible: true }, { name: '2', output: 'DP-1', visible: false }];
      layout = tree(['DP-1', [workspace('1', 1), workspace('2')]], ['HDMI-0', [workspace('3')]]);
    });

    it('reports the outputs showing a workspace with no windows, again when an event changes them', async () => {
      const watcher = make();
      expect([...await watcher.start()]).to.deep.equal(['HDMI-0']);
      shown[0].visible = false;
      shown[2].visible = true;
      child.stdout.write('{"change":"focus"}\n');
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(changes).to.deep.equal([['HDMI-0'], ['DP-1', 'HDMI-0']]);
      // Nothing changed: nothing reported
      child.stdout.write('{"change":"title"}\n');
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(changes).to.have.length(2);
      watcher.stop();
    });

    it('keeps what an output showed while it shows the menu\'s own empty workspace', async () => {
      const watcher = make();
      await watcher.start();
      // The menu opens on DP-1: its empty workspace is backdrop's own, so DP-1 stays covered
      shown = [{ name: 'backdrop', output: 'DP-1', visible: true }, { name: '3', output: 'HDMI-0', visible: true }];
      layout = tree(['DP-1', [workspace('1', 1), workspace('backdrop')]], ['HDMI-0', [workspace('3')]]);
      await watcher.check();
      expect([...watcher.empty]).to.deep.equal(['HDMI-0']);
      expect(changes).to.have.length(1);
      watcher.stop();
    });

    it('reports nothing without i3', async () => {
      const watcher = new WorkspaceWatcher({ spawn: () => Object.assign(new EventEmitter(), { kill() {} }), exec: async () => { throw new Error('no i3'); }, onChange: () => changes.push(1) });
      expect(await watcher.start()).to.equal(null);
      expect(changes).to.be.empty;
      watcher.stop();
    });
  });
});
