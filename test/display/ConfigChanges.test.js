import { expect } from 'chai';
import { ConfigChanges } from '../../src/display/daemon/ConfigChanges.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

describe('ConfigChanges.applySettings', () => {
  let config, daemon, calls;

  beforeEach(() => {
    config = makeConfig();
    calls = [];
    daemon = {
      config, logger: silentLogger,
      writeState: async () => { calls.push('writeState'); },
      audioRelay: { reconfigure: async () => { calls.push('audioRelay'); } },
      load: { reconfigure: async () => { calls.push('load'); } }
    };
  });

  const saved = change => {
    const next = structuredClone(config.get());
    change(next);
    return new ConfigChanges(daemon).applySettings(next);
  };

  it('takes a saved offload change in, for the next job and host check, with no restart', async () => {
    const { applied, restart } = await saved(next => {
      next.offload.hosts = ['minerva'];
      next.offload.memory_max = '2G';
    });
    expect(config.get().offload).to.include({ memory_max: '2G' });
    expect(config.get().offload.hosts).to.deep.equal(['minerva']);
    expect(restart).to.deep.equal([]);
    expect(applied).to.deep.equal([]);
  });

  it('takes a saved sync change in, and syncs at the next tick whatever came of the last', async () => {
    daemon.sync = { reconfigure: () => calls.push('sync') };
    await saved(next => { next.sync.peer = 'minerva'; });
    expect(config.get().sync.peer).to.equal('minerva');
    expect(calls).to.include('sync');
    await saved(() => {});
    expect(calls.filter(call => call === 'sync')).to.have.length(1);
  });

  it('starts the audio relay again on a change to its section, and only then', async () => {
    await saved(next => { next.offload.hosts = ['minerva']; });
    expect(calls).to.not.include('audioRelay');
    await saved(next => {
      next.audio_relay.enabled = true;
      next.audio_relay.peer = 'charon';
    });
    expect(calls).to.include('audioRelay');
    expect(config.get().audio_relay).to.include({ enabled: true, peer: 'charon' });
    // The offset alone moves the music without starting the relay again
    const moved = [];
    daemon.audioRelay = { reconfigure: () => moved.push('again'), setOffset: () => moved.push('offset') };
    await saved(next => { next.audio_relay.offset_ms = -30; });
    await saved(next => { next.audio_relay.offset_ms = 0; next.audio_relay.rate = 24000; });
    expect(moved).to.deep.equal(['offset', 'again']);
  });
});

describe('ConfigChanges and the audio relay', () => {
  it('does not wait in the queue for a relay that needs the queue', async () => {
    const config = makeConfig();
    let queue = Promise.resolve();
    const enqueue = task => (queue = queue.then(task));
    let moved = false;
    const daemon = {
      config, logger: silentLogger,
      audioRelay: { reconfigure: () => enqueue(async () => { moved = true; }) }
    };
    const next = structuredClone(config.get());
    next.audio_relay.peer = 'charon';
    await enqueue(() => new ConfigChanges(daemon).applySettings(next));
    await queue;
    expect(moved).to.equal(true);
  });
});

describe('ConfigChanges.apply', () => {
  it('has the automatic preset pick again when its rules change, without restarting for the rest', async () => {
    const config = makeConfig();
    const calls = [];
    let fresh = makeConfig();
    const daemon = {
      config, logger: silentLogger, stopping: false,
      readConfig: async () => fresh,
      writeState: async () => { calls.push('writeState'); },
      visualizers: { error: null, refresh: async () => { calls.push('refresh'); }, summary: () => ({}) },
      autoPreset: { decide: async () => { calls.push('decide'); } },
      audioRelay: { reconfigure: async () => {} },
      load: { reconfigure: async () => {} }
    };
    fresh.set('visualizer.auto', { rules: [{ when: { music: true }, preset: 'party' }] });
    await new ConfigChanges(daemon).apply();
    expect(calls).to.deep.equal(['refresh', 'writeState', 'decide']);
    expect(config.get().visualizer.auto.rules[0].preset).to.equal('party');

    // Another visualizer change leaves the pick alone
    calls.length = 0;
    fresh = makeConfig();
    fresh.set('visualizer', { ...structuredClone(config.get().visualizer), opacity: 0.5 });
    await new ConfigChanges(daemon).apply();
    expect(calls).to.deep.equal(['refresh', 'writeState']);
  });
});
