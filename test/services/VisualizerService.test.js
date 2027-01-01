import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { ConfigManager } from '../../src/config/ConfigManager.js';
import { VisualizerService } from '../../src/services/VisualizerService.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

describe('VisualizerService', function () {
  // Each goes through every built-in preset several times, which a busy machine takes seconds for
  this.timeout(15_000);

  let dir, state, control, send, sent;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-vis-service-'));
    state = { pid: 1, monitors: [{ name: 'DP-1', visualizers: [{ instance: 'main', colors: { fg: '#112233ff', fg2: '#445566ff' } }] }],
      visualizer: { enabled: true, preset: null, instances: ['main'], live: {} } };
    control = { state: sinon.stub().callsFake(async () => state) };
    sent = [];
    // Answers as the daemon does: a visualizer_set shows up in the state's live changes
    send = sinon.stub().callsFake(async (runtime, current, change) => {
      sent.push(change);
      if (change.visualizer_set) {
        const { instance, changes } = change.visualizer_set;
        state.visualizer.live = { ...state.visualizer.live, [instance]: { ...state.visualizer.live[instance], ...changes } };
      }
      return state;
    });
  });

  afterEach(async () => {
    await fs.remove(dir);
  });

  const make = (config = makeConfig({ 'paths.runtime': dir }), options = {}) => new VisualizerService({ config, logger: silentLogger, control, send, sleeveVersion: async () => '0.81.0', sleeveDefaults: async () => null, glavaVersion: async () => null, ...options });

  it('describes each instance\'s look, the presets and the choices', async () => {
    const view = await make().describe();
    expect(view).to.include({ running: true, enabled: true, preset: null, changed: false, error: null });
    expect(view.instances).to.have.length(1);
    expect(view.instances[0]).to.include({ name: 'main', changed: false });
    expect(view.instances[0].look).to.include({ module: 'bars', opacity: 0.8 });
    expect(view.instances[0].sent).to.deep.equal({ fg: '#112233ff', fg2: '#445566ff' });
    expect(view.presets.find(preset => preset.name === 'ring')).to.deep.equal({
      name: 'ring', kind: 'visualizer', layout: null, source: 'built in', description: 'A ring of bars in the middle', details: [], summary: 'radial (center)', animation: null, screenshot: null
    });
    expect(view.none).to.deep.equal({ summary: 'bars (bottom)' });
    expect(view.choices.modules).to.include('radial');
    expect(view.choices.sleeve.covers).to.deep.equal(['blurred', 'flow', 'swirl', 'sharp', 'slow-swirl', 'sunamu', 'sunamu-tinted', 'soft', 'soft-tinted', 'offset', 'vivid',
      'sharp-tinted', 'collage', 'collage-tinted', 'duotone', 'focus-pull', 'focus-trade', 'sharp-over-soft', 'sharp-in-haze', 'sharp-in-shadow', 'bokeh', 'focus-rim', 'focus-lens', 'focus-sweep', 'develop']);
    expect(view.choices.swatches.ocean).to.deep.equal(['#003a5c', '#33aacc']);
  });

  it('steps and rates a running milkglass\'s presets', async () => {
    const service = make();
    expect((await service.describe()).instances[0].projectm).to.equal(null);
    const error = (...args) => service.projectm(...args).then(() => null, problem => [problem.status, problem.message]);
    expect((await error('main', { command: 'next' }))[0]).to.equal(409);
    const projectm = { preset: 'a', file: '/p/a.milk', locked: false, rating: null, undo: false };
    state.monitors[0].visualizers[0] = { instance: 'main', running: true, projectm };
    expect((await service.describe()).instances[0].projectm).to.deep.equal([{ monitor: 'DP-1', ...projectm }]);
    expect(await error('main', { command: 'retry-slow' })).to.include(409);
    await service.projectm('main', { command: 'next' });
    await service.projectm('main', { command: 'rate', rating: 0, monitor: 'DP-1', file: '/p/a.milk' });
    await service.projectm('main', { command: 'rate', monitor: 'DP-1', file: '/p/a.milk' });
    expect(sent.map(change => change.projectm)).to.deep.equal([
      { instance: 'main', command: 'next' }, { instance: 'main', command: 'rate', rating: 0, file: '/p/a.milk' },
      { instance: 'main', command: 'rate', rating: null, file: '/p/a.milk' }
    ]);
    // Another preset by now, a bad rating, an unknown command
    expect((await error('main', { command: 'rate', rating: 1, monitor: 'DP-1', file: '/p/b.milk' }))[0]).to.equal(409);
    expect((await error('main', { command: 'rate', rating: 9, monitor: 'DP-1', file: '/p/a.milk' }))[1]).to.include('rating');
    expect((await error('main', { command: 'quit' }))[1]).to.include('Unknown');
  });

  it('gives each preset its screenshot, when one was taken', async () => {
    const config = makeConfig({ 'paths.runtime': dir, 'paths.thumbnails': path.join(dir, 'thumbs') });
    await fs.outputFile(path.join(dir, 'thumbs', 'visualizer-ring.jpg'), 'jpeg');
    const details = await make(config).presetDetails();
    expect(details.ring.shot.path).to.equal(path.join(dir, 'thumbs', 'visualizer-ring.jpg'));
    expect(details.ring.shot.mtime).to.be.a('number');
    expect(details.wave.shot).to.equal(null);
    const view = await make(config).describe();
    expect(view.presets.find(preset => preset.name === 'ring').screenshot).to.equal(details.ring.shot.mtime);
  });

  it('gives a GLava instance its module settings as fields, by the glava installed', async () => {
    const config = makeConfig({ 'paths.runtime': dir, 'visualizer.module': 'radial', 'visualizer.radial': { center: 'orb' } });
    let reads = 0;
    const service = make(config, { glavaVersion: async () => { reads++; return '1.46.0'; } });
    const { fields } = (await service.describe()).instances[0];
    expect(fields.find(item => item.id === 'center')).to.include({ group: 'center', current: 'orb' });
    expect(fields.find(item => item.id === 'center').choices.find(choice => choice.name === 'mist').changes).to.deep.equal({ radial: { center: 'mist' } });
    await service.describe();
    expect(reads).to.equal(1);
    expect((await make(config, { glavaVersion: async () => '1.45.0' }).describe()).instances[0].fields.map(item => item.id)).to.not.include('center');
  });

  it('gives a GLava instance GLava\'s color styles as fields', async () => {
    const config = makeConfig({ 'paths.runtime': dir });
    const style = { name: 'mono', title: 'Monochrome', kind: 'static', mode: 'height', colors: ['#909090', '#ffffff'], period: null, extras: {} };
    const versions = [];
    const service = make(config, { glavaVersion: async () => '1.48.0', glavaStyles: async version => { versions.push(version); return [style]; } });
    const { fields } = (await service.describe()).instances[0];
    expect(fields[0]).to.include({ group: 'palette', id: 'style', current: 'none' });
    expect(fields[0].choices.at(-1).changes).to.deep.equal({ palette: { source: 'config', mode: 'height', colors: style.colors } });
    expect(versions).to.deep.equal(['1.48.0']);
  });

  it('gives a sleeve instance its fields, reading sleeve\'s version once a minute and not at all without one', async function () {
    // Four descriptions, about 0.4 s each on an idle machine
    this.timeout(15000);
    let reads = 0;
    let time = 0;
    const sleeveVersion = async () => { reads++; return '0.78.0'; };
    const config = makeConfig({ 'paths.runtime': dir, 'visualizer.instances': [{ name: 'page', engine: 'sleeve' }, { name: 'bars', module: 'bars' }] });
    state.visualizer.instances = ['page', 'bars'];
    const service = make(config, { sleeveVersion, now: () => time });
    const view = await service.describe();
    expect(view.sleeveVersion).to.equal('0.78.0');
    expect(view.choices.sleeve.groups).to.include('song panel');
    const [page, bars] = view.instances;
    expect(bars.fields).to.equal(null);
    expect(page.fields.find(item => item.id === 'opacity_lyrics_opacity').disabled).to.equal(null);
    expect(page.fields.find(item => item.id === 'song_fade').disabled).to.equal('needs sleeve 0.81.0 or later (found 0.78.0)');
    await service.describe();
    expect(reads).to.equal(1);
    time = 61000;
    await service.describe();
    expect(reads).to.equal(2);
    await make(makeConfig({ 'paths.runtime': dir }), { sleeveVersion }).describe();
    expect(reads).to.equal(2);
  });

  it('gives the fields sleeve\'s style defaults, read with its version', async () => {
    const asked = [];
    const config = makeConfig({ 'paths.runtime': dir, 'visualizer.instances': [{ name: 'page', engine: 'sleeve' }] });
    state.visualizer.instances = ['page'];
    const service = make(config, { sleeveVersion: async () => '0.102.0', sleeveDefaults: async version => { asked.push(version); return { '--now-album-opacity': '0.5' }; } });
    const [page] = (await service.describe()).instances;
    expect(asked).to.deep.equal(['0.102.0']);
    expect(page.fields.find(item => item.id === 'opacity_now_album_opacity').current).to.equal('0.5');
  });

  it('describes the config\'s visualizer while the daemon is stopped, and refuses changes then', async () => {
    state = null;
    const view = await make(makeConfig({ 'visualizer.preset': 'ring' })).describe();
    expect(view).to.include({ running: false, enabled: false, preset: 'ring', wallpaper: null });
    let caught;
    try { await make().change('main', { opacity: 0.5 }); } catch (error) { caught = error; }
    expect(caught.message).to.include('The daemon is not running');
  });

  it('checks a change against the section before sending it, and reports one the daemon refused', async () => {
    const service = make();
    await service.change('main', { opacity: 0.5 });
    expect(sent).to.deep.equal([{ visualizer_set: { instance: 'main', changes: { opacity: 0.5 } } }]);
    let caught;
    try { await service.change('main', { opacity: 5 }); } catch (error) { caught = error; }
    expect(caught.message).to.include('opacity');
    expect(sent).to.have.length(1);

    send.callsFake(async () => ({ ...state, visualizer: { ...state.visualizer, live: {} } }));
    try { await service.change('main', { module: 'radial' }); } catch (error) { caught = error; }
    expect(caught.message).to.include('The daemon refused the change');
  });

  it('checks a change to a monitor\'s own preset with the monitors\' presets the daemon has', async () => {
    state.monitors.push({ name: 'HDMI-1' });
    state.visualizer.monitorPresets = { 'HDMI-1': 'ring' };
    const service = make();
    let caught;
    try { await service.change('ring@HDMI-1', { opacity: 5 }); } catch (error) { caught = error; }
    expect(caught.message).to.include('opacity');
    expect(sent).to.deep.equal([]);
    await service.change('ring@HDMI-1', { opacity: 0.4 });
    expect(sent).to.deep.equal([{ visualizer_set: { instance: 'ring@HDMI-1', changes: { opacity: 0.4 } } }]);
  });

  it('turns the visualizer on with a preset picked while it is off, unless the preset only sets the wallpaper', async () => {
    state.monitors.push({ name: 'HDMI-1' });
    state.visualizer.enabled = false;
    const service = make(makeConfig({ 'paths.runtime': dir, 'visualizer.presets': { still: { visible: false, wallpaper: 'stills' } } }));
    await service.setMonitorPreset('HDMI-1', 'ring');
    await service.setMonitorPreset('HDMI-1', 'still');
    await service.setPreset('ring');
    await service.setMonitorPreset('HDMI-1', null);
    expect(sent).to.deep.equal([
      { monitor_preset: { monitor: 'HDMI-1', preset: 'ring', picked: true }, visualizer: true },
      { monitor_preset: { monitor: 'HDMI-1', preset: 'still', picked: true } },
      { preset: 'ring', visualizer: true },
      { monitor_preset: { monitor: 'HDMI-1', preset: null, picked: true } }
    ]);
    state.visualizer.enabled = true;
    await service.setPreset('ring');
    expect(sent.at(-1)).to.deep.equal({ preset: 'ring' });
  });

  it('shows each instance\'s settings and changes as YAML, and applies YAML changes checked like the controls', async () => {
    const service = make(makeConfig({ 'paths.runtime': dir, 'visualizer.placement': { anchor: 'top' } }));
    state.visualizer.live = { main: { opacity: 0.5 } };
    const view = await service.describe();
    // Everything that applies, defaults included; the changes alone apart
    expect(view.instances[0].yaml.live).to.equal('opacity: 0.5\n');
    expect(view.instances[0].yaml.settings).to.include('opacity: 0.5\n').and.include('placement:\n  anchor: top\n');
    for (const text of ['sleeve: { command: /tmp/x }', 'projectm: { args: [--x] }', 'lavfi: { args: [--script=/tmp/x.lua] }', 'lavfi: { xwinwrap: /tmp/x }']) {
      const refused = await service.changeYaml('main', text, { restricted: true }).then(() => null, error => error);
      expect(refused?.status, text).to.equal(403);
    }
    await service.changeYaml('main', 'placement: { size: 0.3 }');
    expect(sent.at(-1)).to.deep.equal({ visualizer_set: { instance: 'main', changes: { placement: { size: 0.3 } } } });
    let caught;
    try { await service.changeYaml('main', 'opacity: [1'); } catch (error) { caught = error; }
    expect(caught.message).to.include('not YAML');
    try { await service.changeYaml('main', '- a list'); } catch (error) { caught = error; }
    expect(caught.message).to.include('Give the changes as a mapping');
    try { await service.changeYaml('main', 'opacity: 3'); } catch (error) { caught = error; }
    expect(caught.message).to.include('opacity');
  });

  it('switches presets, checking the name, and resets or turns the visualizer off', async () => {
    const service = make();
    await service.setPreset('ring');
    let caught;
    try { await service.setPreset('nope'); } catch (error) { caught = error; }
    expect(caught.message).to.include('visualizer.preset must be one of the presets');
    await service.reset();
    await service.setEnabled(false);
    expect(sent).to.deep.equal([{ preset: 'ring' }, { visualizer_reset: true }, { visualizer: false }]);
  });

  it('keeps the screensaver\'s preset for the screensaver: left out of the list and refused while it is off', async () => {
    const service = make();
    expect((await service.describe()).presets.map(preset => preset.name)).to.not.include('screensaver');
    const caught = await service.setPreset('screensaver').catch(error => error);
    expect(caught.message).to.include('shows only in it');
    expect(sent).to.deep.equal([]);

    state.screensaver = { active: true };
    expect((await service.describe()).presets.map(preset => preset.name)).to.include('screensaver');
    await service.setPreset('screensaver');
    expect(sent).to.deep.equal([{ preset: 'screensaver' }]);
  });

  describe('saving presets', () => {
    let file, config;

    beforeEach(async () => {
      file = path.join(dir, 'config.yaml');
      await fs.writeFile(file, '# my settings\nvisualizer:\n  enabled: true  # keep this comment\n');
      config = new ConfigManager(file);
      await config.loadConfig();
      config.config.paths.runtime = dir;
      state.visualizer.live = { main: { opacity: 0.4 } };
    });

    it('writes the look with its changes into the file, keeping comments, and switches to it', async () => {
      const saved = await make(config, { reload: true }).savePreset('calm');
      expect(saved).to.deep.equal({ name: 'calm', look: { opacity: 0.4 } });
      const text = await fs.readFile(file, 'utf8');
      expect(text).to.include('# keep this comment');
      expect(text).to.match(/presets:\n\s+calm:\n\s+opacity: 0.4/);
      expect(config.get().visualizer.presets.calm).to.deep.equal({ opacity: 0.4 });
      expect(sent.at(-1)).to.deep.equal({ reload_config: true, visualizer_reset: true, preset: 'calm' });
    });

    it('changes a preset it just saved, without reload (the menu saving one, then customizing it)', async () => {
      const service = make(config);
      await service.savePreset('testing');
      expect(config.get().visualizer.presets.testing).to.deep.equal({ opacity: 0.4 });
      // The daemon now has the saved preset in force
      state.visualizer.preset = 'testing';
      await service.change('main', { opacity: 0.6 });
      expect(sent.at(-1)).to.deep.equal({ visualizer_set: { instance: 'main', changes: { opacity: 0.6 } } });
    });

    it('saves a monitor\'s own look with its changes alone, and gives the monitor the saved preset', async () => {
      state.monitors = [{ name: 'DP-1', preset: null }, { name: 'HDMI-0', preset: 'wave' }];
      // A change to the look for every monitor, and one to HDMI-0's own preset
      state.visualizer.live = { main: { opacity: 0.4 }, 'wave@HDMI-0': { opacity: 0.7 } };
      const saved = await make(config).savePreset('mine', { replace: true, monitor: 'HDMI-0' });
      expect(saved.look.instances.map(item => [item.name, item.opacity])).to.deep.equal([['wave', 0.7]]);
      expect(config.get().visualizer.presets.mine.instances[0].opacity).to.equal(0.7);
      expect(sent.at(-1)).to.deep.equal({ reload_config: true, visualizer_reset: { monitor: 'HDMI-0' }, monitor_preset: { monitor: 'HDMI-0', preset: 'mine' } });
      const error = await make(config).savePreset('other', { monitor: 'DP-1' }).catch(caught => caught);
      expect(error.message).to.equal('DP-1 has no preset of its own');
    });

    it('refuses bad names, and replaces an existing preset only when asked', async () => {
      const service = make(config, { reload: true });
      let caught;
      try { await service.savePreset('no spaces'); } catch (error) { caught = error; }
      expect(caught.message).to.include('letters, digits');
      try { await service.savePreset('ring'); } catch (error) { caught = error; }
      expect(caught).to.include({ status: 409, message: 'A preset named ring exists' });
      await service.savePreset('ring', { replace: true });
      expect(await fs.readFile(file, 'utf8')).to.include('ring:');
    });

    it('keeps the description when saving over the preset in force, and drops the old screenshot', async () => {
      const service = make(config, { reload: true });
      await fs.appendFile(file, '  presets:\n    dusk:\n      description: Dim bars\n      opacity: 0.3\n');
      await service.refresh();
      const shot = path.join(config.get().paths.thumbnails, 'visualizer-dusk.jpg');
      await fs.outputFile(shot, 'jpeg');
      state.visualizer.preset = 'dusk';
      await service.savePreset('dusk', { replace: true });
      expect(config.get().visualizer.presets.dusk).to.deep.equal({ description: 'Dim bars', opacity: 0.4 });
      expect(await fs.pathExists(shot)).to.equal(false);
      // Under another name the look is new, and has none
      await service.savePreset('night');
      expect(config.get().visualizer.presets.night).to.deep.equal({ opacity: 0.4 });
    });

    it('deletes a saved preset, refusing built-in ones, unknown ones and the one in use', async () => {
      const service = make(config, { reload: true });
      await fs.appendFile(file, '  presets:\n    dusk:\n      opacity: 0.3\n    ring:\n      opacity: 0.5\n    calm:\n      opacity: 0.4\n');
      expect(await service.deletePreset('dusk')).to.deep.equal({ name: 'dusk', restored: false });
      expect(await fs.readFile(file, 'utf8')).to.not.include('dusk');
      expect(sent.at(-1)).to.deep.equal({ reload_config: true });
      // A config preset over a built-in one: the built-in comes back
      expect(await service.deletePreset('ring')).to.deep.equal({ name: 'ring', restored: true });
      let caught;
      try { await service.deletePreset('wave'); } catch (error) { caught = error; }
      expect(caught).to.include({ status: 409, message: 'wave is built in; only presets saved in the config can be deleted' });
      try { await service.deletePreset('nothing'); } catch (error) { caught = error; }
      expect(caught).to.include({ status: 404 });
      state.visualizer.preset = 'calm';
      try { await service.deletePreset('calm'); } catch (error) { caught = error; }
      expect(caught).to.include({ status: 409, message: 'calm is in use; switch to another preset first' });
      expect(await fs.readFile(file, 'utf8')).to.include('calm:');
    });

    it('deletes no preset something else names, saying what does', async () => {
      const service = make(config, { reload: true });
      await fs.appendFile(file, '  presets:\n    dusk:\n      opacity: 0.3\n    calm:\n      opacity: 0.4\n  auto:\n    rules:\n      - when: { music: true }\n        preset: dusk\n  monitor_presets:\n    DP-1: dusk\nscreensaver:\n  preset_without_lyrics: calm\n');
      const before = await fs.readFile(file, 'utf8');
      const refused = async name => service.deletePreset(name).then(() => null, error => ({ status: error.status, message: error.message }));
      expect(await refused('dusk')).to.deep.equal({ status: 409, message: 'dusk is used by visualizer.auto.rules (rule 1), visualizer.monitor_presets.DP-1; change that first' });
      expect(await refused('calm')).to.deep.equal({ status: 409, message: 'calm is used by screensaver.preset_without_lyrics; change that first' });
      expect(await fs.readFile(file, 'utf8')).to.equal(before);
    });

    it('saves a rule for the automatic preset first, replacing one for the same moment', async () => {
      const service = make(config, { reload: true });
      const playing = { view: 'fullscreen', music: true };
      expect(await service.saveAutoRule(playing, 'party')).to.deep.equal({ rule: { when: playing, preset: 'party' }, replaced: null });
      expect(sent.at(-1)).to.deep.equal({ reload_config: true });
      await service.saveAutoRule({ view: 'background' }, 'bars');
      expect(config.get().visualizer.auto.rules.map(rule => rule.preset)).to.deep.equal(['bars', 'party']);
      // The same moment, its conditions in another order: replaced, and moved first
      expect((await service.saveAutoRule({ music: true, view: 'fullscreen' }, 'ring')).replaced).to.equal('party');
      expect(config.get().visualizer.auto.rules).to.deep.equal([
        { when: { music: true, view: 'fullscreen' }, preset: 'ring' }, { when: { view: 'background' }, preset: 'bars' }
      ]);
      const text = await fs.readFile(file, 'utf8');
      expect(text).to.include('# keep this comment').and.include('auto:\n    rules:\n');
      let caught;
      try { await service.saveAutoRule({}, 'ring'); } catch (error) { caught = error; }
      expect(caught.message).to.equal('Not a rule: needs at least one condition');
      try { await service.saveAutoRule({ view: 'fullscreen' }, 'nope'); } catch (error) { caught = error; }
      expect(caught.message).to.equal('Not a rule: preset must be one of the presets, or a list of them, not "nope"');
    });

    it('reads presets saved by hand since it started when reload is on', async () => {
      const service = make(config, { reload: true });
      await fs.appendFile(file, '  presets:\n    dusk:\n      opacity: 0.3\n');
      const view = await service.describe();
      expect(view.presets.find(preset => preset.name === 'dusk')).to.deep.equal({ name: 'dusk', kind: 'visualizer', layout: null, source: 'config', description: null, details: [], summary: 'bars (bottom)', animation: null, screenshot: null });
    });
  });
});
