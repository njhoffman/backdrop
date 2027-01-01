import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { ConfigManager } from '../../src/config/ConfigManager.js';
import { SavedLooks, savedName } from '../../src/display/daemon/SavedLooks.js';
import { instanceLook, presetInfo, visualizerSettings } from '../../src/visualizer/settings.js';
import { silentLogger } from '../helpers/fakes.js';

describe('SavedLooks', () => {
  let dir, config, daemon, options, files, saved;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'backdrop-saved-'));
    const file = path.join(dir, 'config.yaml');
    await fs.writeFile(file, '# mine\nvisualizer:\n  enabled: true  # on\n  presets:\n    calm:\n      instances:\n        - { name: bars, module: bars, placement: { anchor: bottom } }\n        - { name: milk, engine: projectm, placement: { anchor: fill } }\n');
    config = new ConfigManager(file);
    await config.loadConfig();
    options = { preset: 'calm', live: { bars: { module: 'graph', opacity: 0.5 } } };
    files = { milk: '/p/a [b].milk' };
    daemon = {
      config, logger: silentLogger, configChanges: { reloadSection: () => config.reloadSection('visualizer') },
      infoLabel: { optionsOn: () => options }, visualizers: { projectmFiles: () => files },
      screenOn: () => ({ media: { id: 804, original_name: 'lake: dusk.mp4' } })
    };
    saved = new SavedLooks(daemon, { now: () => new Date(2027, 0, 1, 9, 5) });
  });
  afterEach(() => fs.remove(dir));

  it('names them by the day, numbered from the second on', () => {
    const day = new Date(2027, 0, 1);
    expect(savedName(day, [])).to.equal('saved-010127');
    expect(savedName(day, ['saved-010127', 'saved-010127-2'])).to.equal('saved-010127-3');
  });

  it('saves the preset with its changes and the projectM preset showing, which looks the same when loaded', async () => {
    expect(await saved.save('DP-1')).to.deep.equal({ name: 'saved-010127', known: false });
    const text = await fs.readFile(config.configPath, 'utf8');
    expect(text).to.match(/^# mine\n/).and.include('enabled: true  # on');
    const section = config.get().visualizer;
    const look = name => instanceLook(section, { preset: 'saved-010127', live: {} }, name);
    expect(look('bars')).to.include({ module: 'graph', opacity: 0.5 });
    const { instances } = visualizerSettings(section, { preset: 'saved-010127' });
    expect(instances.find(item => item.name === 'milk').projectm).to.include({ start: '/p/a [b].milk', nextOnSong: false });
    expect(presetInfo(section)['saved-010127']).to.deep.include({ description: 'Saved 2027-01-01 09:05 from calm', details: ['Wallpaper then: #804 lake: dusk.mp4'] });
  });

  it('writes nothing for a look saved already, and another name for the next', async () => {
    await saved.save('DP-1');
    expect(await saved.save('DP-1')).to.deep.equal({ name: 'saved-010127', known: true });
    options = { ...options, live: { bars: { opacity: 0.7 } } };
    expect(await saved.save('DP-1')).to.deep.equal({ name: 'saved-010127-2', known: false });
  });

  it('saves a look that is one visualizer, and one over no preset', async () => {
    options = { preset: null, live: { main: { opacity: 0.4 } } };
    files = {};
    const { name } = await saved.save('DP-1');
    const section = config.get().visualizer;
    expect(instanceLook(section, { preset: name, live: {} }, 'main').opacity).to.equal(0.4);
    expect(presetInfo(section)[name].description).to.equal('Saved 2027-01-01 09:05');
  });
});
