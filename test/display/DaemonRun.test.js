import { expect } from 'chai';
import { Daemon } from '../../src/display/Daemon.js';

// Daemon.run's signal handling, on a stand-in daemon whose start the test holds open
describe('Daemon.run', () => {
  let daemon, finishStart, failStart, endRun, calls;

  beforeEach(() => {
    calls = [];
    const stopped = new Promise(resolve => { endRun = resolve; });
    daemon = {
      start: () => new Promise((resolve, reject) => { finishStart = resolve; failStart = reject; }),
      enqueue: fn => { calls.push('enqueue'); return fn(); },
      applyControl: async () => calls.push('control'),
      reloadVisualizer: async () => calls.push('reload'),
      stop: async () => endRun(),
      crash: () => {},
      stopped
    };
  });

  afterEach(() => {
    process.removeAllListeners('SIGINT');
    process.removeAllListeners('SIGTERM');
  });

  const settle = () => new Promise(resolve => setImmediate(resolve));

  it('takes SIGUSR1 while it starts, so Node never opens its debugger, and applies the request once started', async () => {
    const before = process.listenerCount('SIGUSR1');
    const running = Daemon.prototype.run.call(daemon, {});
    await settle();
    // The CLI signals as soon as state.json appears, before start returns
    expect(process.listenerCount('SIGUSR1')).to.equal(before + 1);
    process.emit('SIGUSR1');
    process.emit('SIGUSR1');
    process.emit('SIGHUP');
    expect(calls).to.deep.equal([]);

    finishStart();
    await settle();
    // Once each, however many arrived while starting
    expect(calls.filter(call => call !== 'enqueue')).to.have.members(['reload', 'control']);

    calls.length = 0;
    process.emit('SIGUSR1');
    await settle();
    expect(calls).to.deep.equal(['enqueue', 'control']);

    endRun();
    await running;
    expect(process.listenerCount('SIGUSR1')).to.equal(before);
  });

  it('stops once started when SIGTERM comes while it starts (backdrop stop on daemon.lock)', async () => {
    daemon.stop = async () => { calls.push('stop'); endRun(); };
    const running = Daemon.prototype.run.call(daemon, {});
    await settle();
    process.emit('SIGTERM');
    await settle();
    expect(calls).to.deep.equal([]);
    finishStart();
    await running;
    expect(calls).to.include('stop');
  });

  it('lets go of the signals when the start fails', async () => {
    const before = process.listenerCount('SIGUSR1');
    const running = Daemon.prototype.run.call(daemon, {});
    await settle();
    failStart(new Error('no monitors'));
    const error = await running.catch(caught => caught);
    expect(error.message).to.equal('no monitors');
    expect(process.listenerCount('SIGUSR1')).to.equal(before);
    expect(process.listenerCount('SIGHUP')).to.equal(0);
  });
});
