import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { ShotsService } from '../../src/services/ShotsService.js';
import { presetShotPath } from '../../src/visualizer/PresetShots.js';
import { makeConfig } from '../helpers/fakes.js';

describe('ShotsService', () => {
  let dir, config, sent, state, time, fails, service;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-shoot-'));
    config = makeConfig({ 'paths.thumbnails': dir, 'visualizer.presets': { blank: { visible: false } } });
    sent = [];
    fails = {};
    time = 0;
    state = { monitors: [{ name: 'DP-1' }], visualizer: { enabled: true, preset: 'ring', chosen: 'ring', live: {} }, auto: { enabled: true }, random: { presets: 'song' } };
    service = new ShotsService({
      config, control: { state: async () => state }, now: () => time, sleep: async ms => { time += ms; },
      send: async (runtime, current, change) => {
        sent.push(change);
        if (!change.shot) return {};
        const { preset } = change.shot;
        if (fails[preset]) return { visualizer: { shot: { preset, taken: false, reason: fails[preset] } } };
        await fs.writeFile(presetShotPath(dir, preset), 'jpeg');
        return { visualizer: { shot: { preset, taken: true, reason: null } } };
      }
    });
  });
  afterEach(() => fs.remove(dir));

  it('names the presets without a screenshot, every one, or one, but none that shows nothing', async () => {
    await fs.writeFile(presetShotPath(dir, 'ring'), 'jpeg');
    const missing = await service.names();
    expect(missing).to.include('wave').and.to.not.include('ring');
    expect(missing).to.not.include.any.members(['still', 'blank', 'screensaver']);
    expect(await service.names({ all: true })).to.include('ring');
    expect(await service.names({ name: 'ring' })).to.deep.equal(['ring']);
    for (const [name, message] of [['nope', /No preset nope/], ['blank', /shows no visualizer/], ['screensaver', /only in the screensaver/]]) {
      expect((await service.names({ name }).catch(error => error)).message).to.match(message);
    }
  });

  it('shows each, gives it its time, takes it, and puts everything back', async () => {
    const progress = [];
    const results = await service.run(['wave', 'bars'], { settle: 30, onProgress: item => progress.push(item) });
    expect(results).to.deep.equal([{ name: 'wave', taken: true, reason: null }, { name: 'bars', taken: true, reason: null }]);
    expect(sent).to.deep.equal([
      { auto: false }, { random: { what: 'presets', value: 'off' } },
      { preset: 'wave' }, { shot: { preset: 'wave', monitor: null } }, { preset: 'bars' }, { shot: { preset: 'bars', monitor: null } },
      { preset: 'ring' }, { random: { what: 'presets', value: 'song' } }, { auto: true }
    ]);
    expect(time).to.be.at.least(60000);
    expect(progress.filter(item => item.done)).to.have.length(2);
  });

  it('holds the monitors\' own random presets too, and gives them back', async () => {
    state.random = { presets: 'off', monitors: { 'DP-1': 10 } };
    await service.run(['wave'], { settle: 5 });
    expect(sent.filter(change => change.random)).to.deep.equal([
      { random: { what: 'presets', value: 'off', monitor: 'DP-1' } }, { random: { what: 'presets', value: 10, monitor: 'DP-1' } }
    ]);
  });

  it('says why one was not taken and goes on, and puts things back when stopped or failing', async () => {
    fails.wave = 'DP-1 is covered by Firefox';
    const results = await service.run(['wave', 'bars'], { settle: 5 });
    expect(results.map(item => [item.taken, item.reason])).to.deep.equal([[false, 'DP-1 is covered by Firefox'], [true, null]]);
    sent.length = 0;
    const stop = new AbortController();
    expect(await service.run(['wave', 'bars'], { settle: 5, signal: stop.signal, onProgress: () => stop.abort() })).to.deep.equal([{ name: 'wave', taken: false, reason: 'stopped' }]);
    expect(sent.slice(-3)).to.deep.equal([{ preset: 'ring' }, { random: { what: 'presets', value: 'song' } }, { auto: true }]);
  });

  it('refuses while the visualizer is off, the screensaver is on, or the look has unsaved changes', async () => {
    const refused = async extra => {
      state = { ...state, ...extra };
      return (await service.run(['wave']).catch(error => error)).message;
    };
    expect(await refused({ visualizer: { enabled: true, live: { main: { opacity: 0.2 } } } })).to.match(/unsaved changes/);
    expect(await refused({ screensaver: { active: true } })).to.match(/screensaver is on/);
    expect(await refused({ visualizer: { enabled: false } })).to.match(/visualizer is off/);
    expect(sent).to.deep.equal([]);
  });
});
