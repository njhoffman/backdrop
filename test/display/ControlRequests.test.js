import { expect } from 'chai';
import { ControlRequests } from '../../src/display/daemon/ControlRequests.js';

describe('ControlRequests force (backdrop encodes force)', () => {
  let calls, daemon;

  const queue = name => ({
    forced: false,
    setForced(on, count) { calls.push(`${name}.force ${on}${count ? ` ${count}` : ''}`); this.forced = on; },
    kick() { calls.push(`${name}.kick`); return false; }
  });

  beforeEach(() => {
    calls = [];
    daemon = { bounce: queue('bounce'), smoothing: queue('smooth') };
  });

  it('forces the queues named and kicks reversing first', async () => {
    await new ControlRequests(daemon).applyRequest({ force: { bounce: true, smooth: true } });
    expect(calls).to.deep.equal(['bounce.force true', 'smooth.force true', 'bounce.kick', 'smooth.kick']);
  });

  it('passes a count on to each queue forced', async () => {
    await new ControlRequests(daemon).applyRequest({ force: { bounce: true, smooth: true, count: 2 } });
    expect(calls.slice(0, 2)).to.deep.equal(['bounce.force true 2', 'smooth.force true 2']);
  });

  it('kicks a forced smoothing queue first when reversing is not forced', async () => {
    await new ControlRequests(daemon).applyRequest({ force: { smooth: true } });
    expect(calls).to.deep.equal(['smooth.force true', 'smooth.kick', 'bounce.kick']);
  });

  it('turns a force off and leaves a queue it does not name alone', async () => {
    daemon.smoothing.forced = true;
    await new ControlRequests(daemon).applyRequest({ force: { bounce: false } });
    expect(calls.slice(0, 1)).to.deep.equal(['bounce.force false']);
    expect(daemon.smoothing.forced).to.equal(true);
  });
});

describe('ControlRequests reload (backdrop mode under a preset of streams)', () => {
  it('loads the named screens\' playlists again, leaving out one that is gone', async () => {
    const loaded = [];
    const daemon = { screens: new Map([['DP-1', { monitor: { name: 'DP-1' } }], ['HDMI-1', { monitor: { name: 'HDMI-1' } }]]), loadScreenPlaylist: async screen => { loaded.push(screen.monitor.name); } };
    await new ControlRequests(daemon).applyRequest({ reload: ['DP-1', 'DP-9'] });
    expect(loaded).to.deep.equal(['DP-1']);
  });
});
