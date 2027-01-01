import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import YAML from 'yaml';
import { ConfigManager } from '../../src/config/ConfigManager.js';
import { ConfigService, appliesWhen } from '../../src/services/ConfigService.js';
import { silentLogger } from '../helpers/fakes.js';

describe('ConfigService', () => {
  let dir, file, config, service, savedKey;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-config-service-'));
    file = path.join(dir, 'config.yaml');
    await fs.writeFile(file, [
      '# my config',
      'display:',
      '  image_duration: 5m   # five minutes',
      '  order: shuffle',
      'sources:',
      '  pexels:',
      '    api_key: secret-key',
      ''
    ].join('\n'));
    savedKey = process.env.PEXELS_API;
    delete process.env.PEXELS_API;
    config = new ConfigManager(file);
    await config.loadConfig();
    service = new ConfigService({ config, logger: silentLogger });
  });

  afterEach(async () => {
    if (savedKey === undefined) delete process.env.PEXELS_API;
    else process.env.PEXELS_API = savedKey;
    await fs.remove(dir);
  });

  const field = (view, key) => view.fields.find(item => item.key === key);

  describe('with a section for this machine', () => {
    beforeEach(async () => {
      await fs.appendFile(file, 'hosts:\n  minerva:\n    display:\n      order: random\n  charon:\n    display:\n      image_duration: 1m\n');
      config = new ConfigManager(file);
      config.hostname = () => 'minerva';
      await config.loadConfig();
      service = new ConfigService({ config, logger: silentLogger });
    });

    it('shows this machine\'s values, naming it where its section sets one', async () => {
      const view = await service.describe();
      expect(view.host).to.equal('minerva');
      expect(field(view, 'display.order')).to.include({ value: 'random', inFile: true, host: 'minerva' });
      // charon's section changes nothing here
      expect(field(view, 'display.image_duration')).to.include({ value: '5m', inFile: true, host: null });
    });

    it('writes a change to a value this machine sets in its own section', async () => {
      await service.update({ 'display.order': 'shuffle', 'display.image_duration': '10m' });
      const written = YAML.parse(await fs.readFile(file, 'utf8'));
      expect(written.hosts.minerva.display.order).to.equal('shuffle');
      expect(written.display.order).to.equal('shuffle');
      expect(written.display.image_duration).to.equal('10m');
      expect(written.hosts.charon.display.image_duration).to.equal('1m');
    });
  });

  it('lists every setting with its value in the file\'s form, its default and when it applies', async () => {
    const view = await service.describe();
    expect(view.path).to.equal(file);
    expect(view.errors).to.deep.equal([]);
    expect(field(view, 'display.image_duration')).to.include({ kind: 'duration', value: '5m', default: 300, inFile: true, applies: 'live' });
    expect(field(view, 'display.order')).to.include({ value: 'shuffle', default: 'random', inFile: true });
    expect(field(view, 'display.order').choices).to.deep.equal(['shuffle', 'random']);
    expect(field(view, 'library.min_width')).to.include({ kind: 'integer', min: 0, value: 1024, inFile: false, applies: 'live' });
    expect(field(view, 'display.mpv_args')).to.include({ applies: 'daemon' });
    expect(field(view, 'menu.style').applies).to.equal('command');
    expect(field(view, 'web.port').applies).to.equal('web');
    expect(view.fields.some(item => item.key.startsWith('visualizer.'))).to.equal(false);
  });

  it('never gives a secret\'s value, only whether it is set and where from', async () => {
    const key = field(await service.describe(), 'sources.pexels.api_key');
    expect(key).to.include({ kind: 'secret', set: true, fromEnvironment: false });
    expect(key).to.not.have.property('value');
    expect(JSON.stringify(await service.describe())).to.not.include('secret-key');
  });

  it('writes changes as given, keeping the file\'s comments, and refreshes its own copy', async () => {
    const view = await service.update({ 'display.image_duration': '90s', 'library.trash_days': 7, 'display.order': 'random' });
    const text = await fs.readFile(file, 'utf8');
    expect(text).to.include('# my config');
    expect(text).to.include('image_duration: 90s');
    expect(text).to.match(/library:\n {2}trash_days: 7/);
    expect(field(view, 'display.image_duration').value).to.equal('90s');
    expect(config.get().display.image_duration).to.equal(90);
    expect(config.get().library.trash_days).to.equal(7);
  });

  it('writes several changes in one write, so a failure leaves the file as it was', async () => {
    let writes = 0;
    const writeFile = config.writeFile.bind(config);
    config.writeFile = async text => { writes++; return writeFile(text); };
    await service.update({ 'display.image_duration': '2m', 'library.trash_days': 9 });
    expect(writes).to.equal(1);
    const before = await fs.readFile(file, 'utf8');
    config.writeFile = async () => { throw new Error('disk full'); };
    const failed = await service.update({ 'display.image_duration': '3m', 'library.trash_days': 4 }).catch(error => error);
    expect(failed.message).to.equal('disk full');
    expect(await fs.readFile(file, 'utf8')).to.equal(before);
  });

  it('refuses to change or reset a key that runs commands, marking it read-only', async () => {
    const before = await fs.readFile(file, 'utf8');
    for (const key of ['display.mpv_args', 'display.xwinwrap_args', 'menu.rofi_args', 'offload.worker_command', 'audio_relay.watch_command',
      'screensaver.on_enter', 'screensaver.on_leave', 'display.smooth_rife']) {
      expect(field(await service.describe(), key).readOnly).to.equal(true);
      const changed = await service.update({ [key]: key.endsWith('command') ? 'touch /tmp/owned' : ['--script=/tmp/x.lua'] }).then(() => null, error => error);
      expect(changed.status).to.equal(403);
      expect(changed.message).to.include('change it in the config file');
      expect((await service.reset(key).then(() => null, error => error)).status).to.equal(403);
    }
    expect(await fs.readFile(file, 'utf8')).to.equal(before);
  });

  it('writes nothing when a change fails its check or a rule between settings', async () => {
    const before = await fs.readFile(file, 'utf8');
    let caught;
    try { await service.update({ 'display.order': 'sorted', 'library.trash_days': 3 }); } catch (error) { caught = error; }
    expect(caught.message).to.equal('display.order must be shuffle or random, not "sorted"');
    try { await service.update({ 'load.image_above': 30, 'load.off_above': 20 }); } catch (error) { caught = error; }
    expect(caught.message).to.include('load.off_above must be above load.image_above');
    try { await service.update({ 'visualizer.enabled': true }); } catch (error) { caught = error; }
    expect(caught).to.include({ status: 404, message: 'Unknown setting: visualizer.enabled' });
    try { await service.update({}); } catch (error) { caught = error; }
    expect(caught.message).to.include('Give the changes');
    expect(await fs.readFile(file, 'utf8')).to.equal(before);
  });

  it('takes values given as YAML, and shows mappings and lists of them as YAML', async () => {
    const text = 'rain:\n  streams:\n    - url: https://example.com/rain\n      title: rain\n';
    const view = await service.update({}, { 'display.wallpapers': text });
    expect(config.get().display.wallpapers).to.deep.equal({ rain: { streams: [{ url: 'https://example.com/rain', title: 'rain' }] } });
    expect(field(view, 'display.wallpapers')).to.include({ kind: 'list', yaml: text });
    let caught;
    try { await service.update({}, { 'display.wallpapers': '- [unclosed' }); } catch (error) { caught = error; }
    expect(caught.message).to.include('display.wallpapers is not YAML');
    caught = null;
    try { await service.update({}, { 'display.wallpapers': 'rain: { streams: [not a link] }' }); } catch (error) { caught = error; }
    expect(caught.message).to.match(/streams\[0\] needs a url/);
  });

  it('takes an emptied YAML setting, or null, as none where it may be, else as an empty list or mapping', async () => {
    const empty = { 'display.night_dim': null, 'display.rating_weights': null, 'display.wallpapers': {}, 'display.schedule': [] };
    const keys = Object.keys(empty);
    for (const text of ['', 'null']) {
      await service.update({}, { 'display.night_dim': '{ time: 22:00-06:00, dim: 30 }', 'display.rating_weights': '{ 1: 1, 3: 3 }',
        'display.wallpapers': 'rain: { kind: video }', 'display.schedule': "- { time: 21:00-06:00, filter: 'tag:dark' }" });
      const view = await service.update({}, Object.fromEntries(keys.map(key => [key, text])));
      expect(view.errors).to.deep.equal([]);
      expect(Object.fromEntries(keys.map(key => [key, field(view, key).value]))).to.deep.equal(empty);
      // In the file, so it overrides a shared value rather than leaving it
      const written = YAML.parse(await fs.readFile(file, 'utf8'));
      expect(written.display).to.deep.include({ night_dim: null, wallpapers: {} });
    }
  });

  it('resets a setting by removing it from the file', async () => {
    const view = await service.reset('display.order');
    expect(await fs.readFile(file, 'utf8')).to.not.include('order: shuffle');
    expect(field(view, 'display.order')).to.include({ value: 'random', inFile: false });
    expect(config.get().display.order).to.equal('random');
  });

  it('shows the file\'s mistakes rather than failing', async () => {
    await fs.appendFile(file, 'library:\n  trash_days: -1\n');
    const view = await service.describe();
    expect(view.errors).to.deep.equal(['library.trash_days must be a whole number from 0, not -1']);
  });

  it('knows when each kind of setting takes effect', () => {
    expect(appliesWhen('display.video_loop')).to.equal('live');
    expect(appliesWhen('load.sustain')).to.equal('live');
    expect(appliesWhen('audio_relay.peer')).to.equal('live');
    expect(appliesWhen('offload.hosts')).to.equal('live');
    expect(appliesWhen('display.xwinwrap_args')).to.equal('daemon');
    expect(appliesWhen('sources.pexels.per_page')).to.equal('command');
    expect(appliesWhen('web.port')).to.equal('web');
  });
});
