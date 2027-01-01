import { expect } from 'chai';
import sinon from 'sinon';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import YAML from 'yaml';
import { FileLock } from '../../src/utils/fileLock.js';
import { ConfigManager, hostKey, legacyInboxPath, removeYaml, spliceYaml } from '../../src/config/ConfigManager.js';

const ENV_KEYS = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR', 'PEXELS_API'];

describe('ConfigManager', () => {
  let configManager;
  let tempDir;
  let configPath;
  let savedEnv;

  beforeEach(async () => {
    savedEnv = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'backdrop-config-test-'));
    process.env.XDG_DATA_HOME = path.join(tempDir, 'data');
    process.env.XDG_CACHE_HOME = path.join(tempDir, 'cache');
    process.env.XDG_RUNTIME_DIR = path.join(tempDir, 'run');
    delete process.env.PEXELS_API;

    configPath = path.join(tempDir, 'config', 'config.yaml');
    configManager = new ConfigManager(configPath);
  });

  afterEach(async () => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    await fs.remove(tempDir);
  });

  async function writeConfig(content) {
    await fs.ensureDir(path.dirname(configPath));
    await fs.writeFile(configPath, YAML.stringify(content));
  }

  describe('default location', () => {
    it('uses $XDG_CONFIG_HOME/backdrop/config.yaml', () => {
      process.env.XDG_CONFIG_HOME = path.join(tempDir, 'xdg-config');
      expect(new ConfigManager().configPath).to.equal(path.join(tempDir, 'xdg-config', 'backdrop', 'config.yaml'));
    });

    it('falls back to ~/.config/backdrop/config.yaml', () => {
      delete process.env.XDG_CONFIG_HOME;
      expect(new ConfigManager().configPath).to.equal(path.join(os.homedir(), '.config', 'backdrop', 'config.yaml'));
    });
  });

  describe('initialization', () => {
    it('creates a default config file when none exists', async () => {
      await configManager.initialize();

      expect(await fs.pathExists(configPath)).to.be.true;
      const config = configManager.get();
      expect(config.sources.pexels.per_page).to.equal(80);
      expect(config.library.default_import_rating).to.equal(2);
      expect(config.library.trash_days).to.equal(30);
      expect(config.display.allow_upscale).to.be.false;
      expect(config.display.xwinwrap_args).to.include.members(['-ni', '-ov', '-b']);
      expect(config.display.mpv_args).to.deep.equal([]);
      expect(config.screensaver.idle_minutes).to.equal(10);
      expect(configManager.created).to.be.true;
    });

    it('creates the file silently and leaves the notice to the CLI', async () => {
      const log = sinon.stub(console, 'log');
      try {
        await configManager.initialize();
      } finally {
        log.restore();
      }
      expect(log.called).to.be.false;
    });

    it('does not write paths into a new config file', async () => {
      await configManager.initialize();

      const written = YAML.parse(await fs.readFile(configPath, 'utf8'));
      expect(written).to.not.have.property('paths');
      expect(written).to.have.property('sources');
    });

    it('treats an empty config file as all defaults', async () => {
      await fs.ensureDir(path.dirname(configPath));
      await fs.writeFile(configPath, '');
      await configManager.initialize();

      expect(configManager.get().sources.pexels.per_page).to.equal(80);
    });

    it('throws a descriptive error on invalid YAML', async () => {
      await fs.ensureDir(path.dirname(configPath));
      await fs.writeFile(configPath, 'sources: [unclosed');

      try {
        await configManager.initialize();
        expect.fail('should have thrown');
      } catch (error) {
        expect(error.message).to.include('Failed to load config');
      }
    });
  });

  describe('loads from before 3.0.0', () => {
    it('divides an absolute load threshold by the CPU count, writing it back and keeping the file\'s comments', async () => {
      await fs.outputFile(configPath, '# mine\nload:\n  enabled: true  # on\n  image_above: 12\n  off_above: 24\nscreensaver:\n  max_load: 1.5\n');
      const manager = new ConfigManager(configPath);
      manager.cpus = () => 8;
      await manager.loadConfig({ writeConversions: true });
      expect(manager.get().load).to.include({ image_above: 1.5, off_above: 3 });
      // 1.5 is a load per CPU already and stays as written
      expect(manager.get().screensaver.max_load).to.equal(1.5);
      expect(manager.warnings).to.deep.equal([
        'load.image_above was the load 12; it is now a load per CPU, 1.5 on these 8 CPUs (written to the config file)',
        'load.off_above was the load 24; it is now a load per CPU, 3 on these 8 CPUs (written to the config file)'
      ]);
      const text = await fs.readFile(configPath, 'utf8');
      expect(text).to.include('# mine').and.include('enabled: true  # on').and.include('image_above: 1.5').and.include('off_above: 3');
      // Converted once: the next load has nothing to say
      const again = new ConfigManager(configPath);
      again.cpus = () => 8;
      await again.loadConfig();
      expect(again.warnings).to.deep.equal([]);
    });

    it('only converts in memory when reading (doctor, the web Config page, a command), never writing the file', async () => {
      const original = 'load:\n  image_above: 12\n';
      await fs.outputFile(configPath, original);
      const manager = new ConfigManager(configPath);
      manager.cpus = () => 8;
      await manager.loadConfig({ tolerant: true });
      expect(manager.get().load.image_above).to.equal(1.5);
      expect(manager.warnings).to.deep.equal(['load.image_above was the load 12; it is now a load per CPU, 1.5 on these 8 CPUs']);
      expect(await fs.readFile(configPath, 'utf8')).to.equal(original);
    });

    it('writes a value shared with other machines only into this machine\'s own section, never the shared one', async () => {
      const original = 'load:\n  image_above: 12\nhosts:\n  charon:\n    load:\n      off_above: 16\n';
      await fs.outputFile(configPath, original);
      const manager = new ConfigManager(configPath);
      manager.cpus = () => 8;
      manager.hostname = () => 'charon';
      await manager.loadConfig({ writeConversions: true });
      expect(manager.get().load).to.include({ image_above: 1.5, off_above: 2 });
      const text = await fs.readFile(configPath, 'utf8');
      // Its own value converted in its section; the shared one left for the other machine, which has its own CPU count
      expect(text).to.include('  image_above: 12\n').and.include('      off_above: 2\n');
      expect(manager.warnings[0]).to.include('not written: other machines share it');
    });

    it('still refuses a value that stays over the limit after the division', async () => {
      await fs.outputFile(configPath, 'load:\n  image_above: 12\n  off_above: 100\n');
      const manager = new ConfigManager(configPath);
      manager.cpus = () => 4;
      let caught;
      try { await manager.loadConfig(); } catch (error) { caught = error; }
      expect(caught.message).to.include('load.off_above must be a load per CPU').and.include('not 25');
    });
  });

  describe('paths', () => {
    it('derives defaults from XDG directories', async () => {
      await configManager.initialize();

      const { paths } = configManager.get();
      expect(paths.database).to.equal(path.join(tempDir, 'data', 'backdrop', 'backdrop.db'));
      expect(paths.media).to.equal(path.join(tempDir, 'data', 'backdrop', 'media'));
      expect(paths.trash).to.equal(path.join(tempDir, 'data', 'backdrop', 'trash'));
      // Data, not cache: a cache cleaner must not take unrated downloads; the old place is still known for the move
      expect(paths.inbox).to.equal(path.join(tempDir, 'data', 'backdrop', 'inbox'));
      expect(legacyInboxPath()).to.equal(path.join(tempDir, 'cache', 'backdrop', 'inbox'));
      expect(paths.runtime).to.equal(path.join(tempDir, 'run', 'backdrop'));
    });

    it('falls back to a per-user temp dir for runtime without XDG_RUNTIME_DIR', async () => {
      delete process.env.XDG_RUNTIME_DIR;
      await configManager.initialize();

      expect(configManager.getPath('runtime')).to.equal(path.join(os.tmpdir(), `backdrop-${os.userInfo().uid}`));
    });

    it('lets the config file override individual paths and expands them', async () => {
      await writeConfig({ paths: { media: '~/wallpapers', trash: '$HOME/.trash' } });
      await configManager.initialize();

      const { paths } = configManager.get();
      expect(paths.media).to.equal(path.join(os.homedir(), 'wallpapers'));
      expect(paths.trash).to.equal(path.join(os.homedir(), '.trash'));
      expect(paths.database).to.equal(path.join(tempDir, 'data', 'backdrop', 'backdrop.db'));
    });

    it('expands import directories', async () => {
      await writeConfig({ library: { import_dirs: ['~/Pictures/walls', '${HOME}/Videos'] } });
      await configManager.initialize();

      expect(configManager.get().library.import_dirs).to.deep.equal([
        path.join(os.homedir(), 'Pictures/walls'),
        path.join(os.homedir(), 'Videos')
      ]);
    });

    it('resolves relative paths against the config file\'s folder, not the working directory', async () => {
      await writeConfig({ paths: { media: 'media' }, library: { import_dirs: ['walls', '../shared'] } });
      await configManager.initialize();
      const folder = path.dirname(configPath);
      expect(configManager.get().paths.media).to.equal(path.join(folder, 'media'));
      expect(configManager.get().library.import_dirs).to.deep.equal([path.join(folder, 'walls'), path.resolve(folder, '../shared')]);
    });
  });

  describe('merging', () => {
    it('deep merges nested sections with defaults', async () => {
      await writeConfig({ sources: { pexels: { api_key: 'abc' } }, display: { image_duration: 60 } });
      await configManager.initialize();

      const config = configManager.get();
      expect(config.sources.pexels.api_key).to.equal('abc');
      expect(config.sources.pexels.per_page).to.equal(80);
      expect(config.display.image_duration).to.equal(60);
      expect(config.display.monitors).to.equal('auto');
    });

    it('reloads one section from the file, leaving the others as they were', async () => {
      await writeConfig({ display: { image_duration: 60 }, visualizer: { enabled: true } });
      await configManager.initialize();
      await writeConfig({ display: { image_duration: 90 }, visualizer: { module: 'radial' } });
      await configManager.reloadSection('visualizer');
      const config = configManager.get();
      expect(config.display.image_duration).to.equal(60);
      expect(config.visualizer).to.include({ enabled: false, module: 'radial', engine: 'glava' });
      expect(configManager.userConfig.visualizer).to.deep.equal({ module: 'radial' });
    });

    it('reloads a section whatever another one holds, and fails only on its own invalid values', async () => {
      await writeConfig({ display: { image_duration: 60 }, visualizer: { enabled: true } });
      await configManager.initialize();
      await writeConfig({ display: { fade_ms: -1 }, visualizer: { module: 'radial' } });
      await configManager.reloadSection('visualizer');
      expect(configManager.get().visualizer.module).to.equal('radial');
      expect(configManager.get().display.image_duration).to.equal(60);
      const error = await configManager.reloadSection('display').then(() => null, caught => caught);
      expect(error?.message).to.match(/^Failed to load config: invalid values in .*\n {2}display\.fade_ms/);
      expect(configManager.get().display.image_duration).to.equal(60);
    });

    it('takes in the sections a change of the file touched, keeping paths, the kept sections and invalid ones', async () => {
      await writeConfig({ display: { image_duration: 60, video_loop: 'loop' }, web: { port: 7737 } });
      await configManager.initialize();
      const paths = configManager.get().paths;
      expect(await configManager.reloadIfChanged({ keep: ['web'] })).to.deep.equal({ changed: [], refused: [] });
      await writeConfig({ display: { image_duration: 60, video_loop: 'bounce' }, web: { port: 8000 }, library: { trash_days: -4 } });
      expect(await configManager.reloadIfChanged({ keep: ['web'] })).to.deep.equal({ changed: ['display'], refused: ['library'] });
      expect(configManager.get().display.video_loop).to.equal('bounce');
      expect(configManager.get().web.port).to.equal(7737);
      expect(configManager.get().library.trash_days).to.not.equal(-4);
      expect(configManager.get().paths).to.deep.equal(paths);
      // Read once per change
      expect(await configManager.reloadIfChanged({ keep: ['web'] })).to.deep.equal({ changed: [], refused: [] });
    });

    it('warns of a screensaver preset that names no preset', async () => {
      await writeConfig({ screensaver: { preset: 'lyrics-vail', preset_without_lyrics: 'bars' } });
      await configManager.initialize();
      expect(configManager.warnings).to.include('screensaver.preset names no preset: lyrics-vail (backdrop visualizer preset lists them)');
      expect(configManager.warnings.join('\n')).to.not.include('preset_without_lyrics');
      await writeConfig({ screensaver: { preset: 'lyrics-veil', preset_without_lyrics: null } });
      await configManager.initialize();
      expect(configManager.warnings.join('\n')).to.not.include('names no preset');
    });

    it('replaces arrays instead of merging them', async () => {
      await writeConfig({ screensaver: { on_enter: ['true'] } });
      await configManager.initialize();

      expect(configManager.get().screensaver.on_enter).to.deep.equal(['true']);
    });

    it('keeps the defaults of a section left empty, for every section', async () => {
      const defaults = new ConfigManager(configPath).getDefaultConfig();
      await fs.ensureDir(path.dirname(configPath));
      await fs.writeFile(configPath, `${Object.keys(defaults).filter(key => key !== 'sources').map(key => `${key}:`).join('\n')}\nsources:\n  pexels:\n`);
      await configManager.initialize();
      expect(configManager.get()).to.deep.equal(defaults);
      expect(configManager.warnings).to.deep.equal([]);
    });

    it('reads a list left empty as an empty list, and a nested mapping left empty as its defaults', async () => {
      await fs.ensureDir(path.dirname(configPath));
      await fs.writeFile(configPath, [
        'library:', '  import_dirs:', '  #  - ~/Pictures',
        'display:', '  mpv_args:',
        'visualizer:', '  placement:', '  preset:'
      ].join('\n'));
      await configManager.initialize();
      const config = configManager.get();
      expect(config.library.import_dirs).to.deep.equal([]);
      expect(config.library.trash_days).to.equal(30);
      expect(config.display.mpv_args).to.deep.equal([]);
      expect(config.visualizer.placement).to.deep.equal(configManager.getUserDefaults().visualizer.placement);
      // A null over a value stays null: an unset preset is meaningful
      expect(config.visualizer.preset).to.equal(null);
    });

    it('keeps sources the defaults do not know about', async () => {
      await writeConfig({ sources: { unsplash: { access_key: 'xyz' } } });
      await configManager.initialize();

      expect(configManager.getSource('unsplash')).to.deep.equal({ access_key: 'xyz' });
      expect(configManager.getSource('pexels').per_page).to.equal(80);
    });
  });

  describe('editing the file in place', () => {
    const file = [
      '# backdrop config',
      'display:',
      '  image_duration: 300           # aligned comment',
      'visualizer:',
      '  enabled: true',
      '  bars: { colors: [\'#000000\', \'#33aacc\'], amplify: 300 }',
      '  glava:',
      '    args: []                    # last entry',
      '',
      '# ----- reference -----',
      '# visualizer:',
      '#   presets: {}',
      ''
    ].join('\n');

    it('writes into a section with every key commented out, or in flow style, as a block', () => {
      const commented = 'display:\n  # order: random\nlibrary:\n  watch_imports: true\n';
      expect(spliceYaml(commented, ['display', 'image_duration'], 20))
        .to.equal('display:\n  image_duration: 20\n  # order: random\nlibrary:\n  watch_imports: true\n');
      expect(spliceYaml('display: {order: random, dim: 3}\n', ['display', 'image_duration'], 20))
        .to.equal('display:\n  order: random\n  dim: 3\n  image_duration: 20\n');
      expect(spliceYaml('visualizer:\n', ['visualizer', 'presets', 'calm'], { opacity: 0.4 }))
        .to.equal('visualizer:\n  presets:\n    calm:\n      opacity: 0.4\n');
      expect(spliceYaml('display: ~  # later\n', ['display', 'order'], 'random')).to.equal('display:  # later\n  order: random\n');
    });

    it('keeps the comment on the line of an entry it changes', () => {
      expect(spliceYaml('display:\n  order: random   # why\n', ['display', 'order'], 'name')).to.equal('display:\n  order: name   # why\n');
      expect(spliceYaml('display:\n  order: "a # b" # why\n', ['display', 'order'], 'c # d')).to.equal('display:\n  order: "c # d" # why\n');
      const listed = 'display:\n  monitors: # both\n    - DP-1 # left\n    - DP-2\nlibrary: {}\n';
      expect(spliceYaml(listed, ['display', 'monitors'], ['DP-3'])).to.equal('display:\n  monitors: # both\n    - DP-3\nlibrary: {}\n');
      expect(spliceYaml(listed, ['display', 'monitors'], [])).to.equal('display:\n  monitors: [] # both\nlibrary: {}\n');
    });

    it('inserts a new entry after the mapping\'s last one, every other byte unchanged', () => {
      const edited = spliceYaml(file, ['visualizer', 'presets', 'calm'], { opacity: 0.4, bars: { colors: ['#112233', '#445566'] } });
      const added = ['  presets:', '    calm:', '      opacity: 0.4', '      bars:', '        colors:', '          - "#112233"', '          - "#445566"'].join('\n');
      expect(edited).to.equal(file.replace('# last entry\n', `# last entry\n${added}\n`));
    });

    it('replaces an existing entry in place, keeping the lines after it', () => {
      const once = spliceYaml(file, ['visualizer', 'presets', 'calm'], { opacity: 0.4 });
      const twice = spliceYaml(once, ['visualizer', 'presets', 'calm'], { opacity: 0.9 });
      expect(twice).to.equal(once.replace('opacity: 0.4', 'opacity: 0.9'));
      const other = spliceYaml(twice, ['visualizer', 'presets', 'wave'], { module: 'wave' });
      expect(other).to.include('    calm:\n      opacity: 0.9\n    wave:\n      module: wave\n\n# ----- reference');
      expect(spliceYaml(file, ['display', 'image_duration'], 60)).to.equal(file.replace('image_duration: 300', 'image_duration: 60'));
    });

    it('adds a missing section at the end, and fills an empty file', () => {
      expect(spliceYaml('library:\n  trash_days: 3\n', ['visualizer', 'presets', 'a'], { opacity: 1 }))
        .to.equal('library:\n  trash_days: 3\nvisualizer:\n  presets:\n    a:\n      opacity: 1\n');
      expect(spliceYaml('', ['visualizer', 'presets', 'a'], { opacity: 1 })).to.equal('visualizer:\n  presets:\n    a:\n      opacity: 1\n');
    });

    it('refuses a layout it cannot edit by lines, and a file that does not parse', () => {
      expect(() => spliceYaml('visualizer: [1]\n', ['visualizer', 'presets', 'a'], {})).to.throw('visualizer is not a block mapping');
      expect(() => spliceYaml('a: [\n', ['a'], 1)).to.throw('Failed to edit config');
    });

    it('writes an object the value holds twice out in full, with no anchors, and edits a file that has some', () => {
      const shared = { colors: ['#112233', '#445566'] };
      const value = { instances: { left: { radial: shared }, right: { radial: shared } } };
      const edited = spliceYaml('visualizer:\n  presets:\n    a:\n      opacity: 1\n', ['visualizer', 'presets', 'radials'], value);
      expect(edited).to.not.match(/[&*]a\d/);
      expect(YAML.parse(edited).visualizer.presets.radials).to.deep.equal(value);
      // An alias elsewhere in the file resolves when the edit is checked
      const aliased = 'base: &look\n  opacity: 0.5\nvisualizer:\n  presets:\n    a: *look\n';
      expect(YAML.parse(spliceYaml(aliased, ['visualizer', 'presets', 'b'], { opacity: 1 })).visualizer.presets).to.deep.equal({ a: { opacity: 0.5 }, b: { opacity: 1 } });
    });

    it('removes an entry\'s own lines, its comment too, and a mapping it leaves empty', () => {
      const withPreset = spliceYaml(file, ['visualizer', 'presets', 'calm'], { opacity: 0.4 });
      expect(removeYaml(withPreset, ['visualizer', 'presets', 'calm'])).to.equal(file);
      // display had only image_duration: both go, the comment line before visualizer stays
      expect(removeYaml(file, ['display', 'image_duration'])).to.equal(file.replace('display:\n  image_duration: 300           # aligned comment\n', ''));
      expect(removeYaml(file, ['visualizer', 'glava', 'args'])).to.equal(file.replace('  glava:\n    args: []                    # last entry\n', ''));
      expect(removeYaml(file, ['library', 'trash_days'])).to.equal(file);
      expect(removeYaml('a: 1\n', ['a'])).to.equal('');
      // A node another key still merges is refused, rather than leaving a file the next load rejects
      const anchored = 'visualizer:\n  presets:\n    calm: &calm\n      opacity: 0.4\n    calm2:\n      <<: *calm\n';
      expect(() => removeYaml(anchored, ['visualizer', 'presets', 'calm'])).to.throw('visualizer.presets.calm is used elsewhere');
      expect(YAML.parse(removeYaml(anchored, ['visualizer', 'presets', 'calm2'])).visualizer.presets).to.deep.equal({ calm: { opacity: 0.4 } });
      // Its only key: the whole line goes; with others beside it, the flow mapping is written out as a block
      expect(removeYaml('visualizer: {enabled: true}\n', ['visualizer', 'enabled'])).to.equal('');
      expect(removeYaml('visualizer: {enabled: true, module: bars} # mine\na: 1\n', ['visualizer', 'enabled'])).to.equal('visualizer: # mine\n  module: bars\na: 1\n');
      expect(removeYaml('visualizer: {glava: {args: [], framerate: 30}}\n', ['visualizer', 'glava', 'args'])).to.equal('visualizer:\n  glava:\n    framerate: 30\n');
    });

    it('drops keys from the file so the defaults apply again', async () => {
      await fs.ensureDir(path.dirname(configPath));
      await fs.writeFile(configPath, file);
      await configManager.removeInFile(['display', 'image_duration']);
      expect(await configManager.fileHas(['display', 'image_duration'])).to.equal(false);
      await configManager.initialize();
      expect(configManager.get().display.image_duration).to.equal(300);
      await configManager.removeInFile(['display', 'image_duration']);
    });

    it('writes through a temporary file and reports what the file sets', async () => {
      await fs.ensureDir(path.dirname(configPath));
      await fs.writeFile(configPath, file);
      expect(await configManager.fileHas(['visualizer', 'presets', 'calm'])).to.equal(false);
      await configManager.setInFile(['visualizer', 'presets', 'calm'], { opacity: 0.4 });
      expect(await configManager.fileHas(['visualizer', 'presets', 'calm'])).to.equal(true);
      expect(await fs.readdir(path.dirname(configPath))).to.deep.equal(['config.yaml']);
      await configManager.initialize();
      expect(configManager.get().visualizer.presets).to.deep.equal({ calm: { opacity: 0.4 } });
    });

    it('waits for another process\'s edit of the file, by the lock beside it, and leaves no lock behind', async () => {
      await fs.outputFile(configPath, file);
      // Held by another live process: this one's parent
      const other = new FileLock(`${configPath}.lock`, { pid: process.ppid });
      expect(other.tryAcquire()).to.equal(true);
      let done = false;
      const editing = configManager.setInFile(['display', 'video_duration'], 45).then(() => { done = true; });
      await new Promise(resolve => setTimeout(resolve, 150));
      expect(done).to.equal(false);
      other.release();
      await editing;
      expect(YAML.parse(await fs.readFile(configPath, 'utf8')).display.video_duration).to.equal(45);
      expect(await fs.pathExists(`${configPath}.lock`)).to.equal(false);
    });

    it('keeps the file\'s mode and a symlink to it, and takes two edits at once one after the other', async () => {
      const dir = path.dirname(configPath);
      await fs.ensureDir(dir);
      const real = path.join(dir, 'dotfiles-config.yaml');
      await fs.writeFile(real, file, { mode: 0o600 });
      await fs.chmod(real, 0o600);
      await fs.symlink(real, configPath);
      try {
        await Promise.all([
          configManager.setInFile(['visualizer', 'presets', 'calm'], { opacity: 0.4 }),
          configManager.setInFile(['display', 'video_duration'], 45)
        ]);
        expect((await fs.lstat(configPath)).isSymbolicLink()).to.equal(true);
        expect((await fs.stat(real)).mode & 0o777).to.equal(0o600);
        const written = YAML.parse(await fs.readFile(real, 'utf8'));
        expect(written.visualizer.presets.calm).to.deep.equal({ opacity: 0.4 });
        expect(written.display.video_duration).to.equal(45);
        expect((await fs.readdir(dir)).sort()).to.deep.equal(['config.yaml', 'dotfiles-config.yaml']);
      } finally {
        await fs.remove(configPath);
        await fs.remove(real);
      }
    });
  });

  describe('invalid values', () => {
    it('fails the load listing every invalid value, and converts durations', async () => {
      await writeConfig({ display: { image_duration: '5m', notify: 'loud' }, library: { trash_days: -1 } });
      const error = await configManager.initialize().catch(caught => caught);
      expect(error.message).to.include(`invalid values in ${configPath}:`)
        .and.include('display.notify must be commands, all or off, not "loud"')
        .and.include('library.trash_days must be a whole number from 0, not -1');
      await writeConfig({ display: { image_duration: '5m' } });
      await configManager.initialize();
      expect(configManager.get().display.image_duration).to.equal(300);
      expect(configManager.errors).to.deep.equal([]);
    });

    it('keeps going when tolerant, and leaves a bad visualizer section as a warning', async () => {
      await writeConfig({ display: { notify: 'loud' }, visualizer: { module: 'spiral' } });
      await configManager.initialize({ tolerant: true });
      expect(configManager.errors).to.deep.equal(['display.notify must be commands, all or off, not "loud"']);
      expect(configManager.visualizerError).to.include('visualizer.module must be');
      await writeConfig({ visualizer: { module: 'spiral' } });
      await configManager.initialize();
      expect(configManager.visualizerError).to.include('visualizer.module must be');
    });
  });

  describe('unknown keys', () => {
    it('has no warnings for a config that only uses known keys', async () => {
      await writeConfig({ ...configManager.getUserDefaults(), paths: { media: '~/walls' } });
      await configManager.initialize();
      expect(configManager.warnings).to.deep.equal([]);
    });

    it('warns on an unknown section, naming the closest one, and still loads', async () => {
      await writeConfig({ visualization: { enabled: true }, display: { image_duration: 60 } });
      await configManager.initialize();
      expect(configManager.warnings).to.deep.equal(['Unknown config key "visualization"; closest: "visualizer"']);
      expect(configManager.get().display.image_duration).to.equal(60);
    });

    it('warns on unknown keys inside sections and nested mappings, with their full key', async () => {
      await writeConfig({
        display: { image_durtion: 60 },
        sources: { pexels: { apikey: 'abc' }, unsplash: { access_key: 'xyz' } },
        paths: { medai: '/tmp/media' },
        menu: { zzzzzzzz: 1 }
      });
      await configManager.initialize();
      expect(configManager.warnings).to.deep.equal([
        'Unknown config key "display.image_durtion"; closest: "display.image_duration"',
        'Unknown config key "sources.pexels.apikey"; closest: "sources.pexels.api_key"',
        'Unknown config key "sources.unsplash"',
        'Unknown config key "paths.medai"; closest: "paths.media"',
        'Unknown config key "menu.zzzzzzzz"'
      ]);
    });

    it('says what replaced a key no longer read, here and under a host', async () => {
      await writeConfig({ screensaver: { sources: ['rated_videos'] }, hosts: { [configManager.hostname]: { screensaver: { streams: [] } } } });
      await configManager.initialize({ tolerant: true });
      expect(configManager.warnings).to.have.length(2);
      expect(configManager.warnings[0]).to.match(/^Config key "screensaver.sources" is no longer read; use a wallpaper preset/);
      expect(configManager.warnings[1]).to.match(/^Config key "hosts\..+\.screensaver.streams" is no longer read; use a wallpaper preset of streams/);
    });

    it('leaves the visualizer section, lists and values to their own checks', async () => {
      await writeConfig({
        visualizer: { colour: 'red', glava: { shaders: 'x' } },
        display: { monitors: ['DP-1'], mpv_args: [{ odd: true }] },
        screensaver: { on_enter: [{ odd: true }] },
        menu: 'minimal'
      });
      // Loaded tolerantly: the values themselves are the schema's to report
      await configManager.initialize({ tolerant: true });
      expect(configManager.warnings).to.deep.equal([]);
      expect(configManager.errors).to.deep.equal([
        'display.mpv_args must be a list of strings, not [{"odd":true}]',
        'menu must be a mapping of settings, not "minimal"',
        'screensaver.on_enter must be a list of strings, not [{"odd":true}]'
      ]);
      expect(configManager.visualizerError).to.include('visualizer.colour must be one of the visualizer settings');
    });

    it('updates the warnings from the whole file when one section is reloaded', async () => {
      await writeConfig({ display: { image_duration: 60 } });
      await configManager.initialize();
      await writeConfig({ displya: { image_duration: 60 }, visualizer: { module: 'radial' } });
      await configManager.reloadSection('visualizer');
      expect(configManager.warnings).to.deep.equal(['Unknown config key "displya"; closest: "display"']);
    });
  });

  describe('per-machine settings', () => {
    // One tracked file for two machines: the desktop smooths on its GPU, the laptop offloads to the desktop
    const file = [
      'display:',
      '  image_duration: 300',
      '  smooth_gpu: -1',
      'hosts:',
      '  minerva:',
      '    display:',
      '      smooth_gpu: 0',
      '  charon:',
      '    offload:',
      '      hosts: [minerva]',
      ''
    ].join('\n');
    const on = async (hostname, text = file) => {
      await fs.ensureDir(path.dirname(configPath));
      await fs.writeFile(configPath, text);
      const manager = new ConfigManager(configPath);
      manager.hostname = () => hostname;
      await manager.loadConfig();
      return manager;
    };

    it('lays the section named for this machine over the shared settings, and no other', async () => {
      const minerva = await on('minerva');
      expect(minerva.host).to.equal('minerva');
      expect(minerva.get().display.smooth_gpu).to.equal(0);
      expect(minerva.get().display.image_duration).to.equal(300);
      expect(minerva.get().offload.hosts).to.deep.equal([]);
      expect(minerva.get()).to.not.have.property('hosts');
      const charon = await on('charon');
      expect(charon.get().display.smooth_gpu).to.equal(-1);
      expect(charon.get().offload.hosts).to.deep.equal(['minerva']);
      const other = await on('vesta');
      expect(other.host).to.equal(null);
      expect(other.get().display.smooth_gpu).to.equal(-1);
      expect(other.warnings).to.deep.equal([]);
    });

    it('leaves a machine\'s visualizer keys to the visualizer\'s own check, as at the top', async () => {
      const text = `${file}  vesta:\n    visualizer:\n      monitor_presets: { DP-0: ring }\n`;
      expect((await on('minerva', text)).warnings).to.deep.equal([]);
    });

    it('matches a machine by its short name too', () => {
      expect(hostKey({ minerva: {} }, 'minerva.lan')).to.equal('minerva');
      expect(hostKey({ 'minerva.lan': {}, minerva: {} }, 'minerva.lan')).to.equal('minerva.lan');
      expect(hostKey({ charon: {} }, 'minerva')).to.equal(null);
    });

    it('warns of unknown keys in any machine\'s section, and of its bad values when it is another machine\'s', async () => {
      const text = `${file}  vesta:\n    display:\n      smooth_gpux: 1\n      image_duration: -5\n`;
      const minerva = await on('minerva', text);
      expect(minerva.warnings.some(warning => warning.startsWith('Unknown config key "hosts.vesta.display.smooth_gpux"'))).to.equal(true);
      expect(minerva.warnings.some(warning => warning.startsWith('On vesta (hosts.vesta): display.image_duration'))).to.equal(true);
      expect(minerva.errors).to.deep.equal([]);
      // On that machine the bad value fails the load, as any other would
      let failed;
      await on('vesta', text).catch(error => { failed = error; });
      expect(failed.message).to.include('display.image_duration');
    });

    it('refuses a hosts section that is not a mapping of machines to settings', async () => {
      let failed;
      await on('minerva', 'hosts: [minerva]\n').catch(error => { failed = error; });
      expect(failed.message).to.include('hosts must be a mapping of hostnames to settings');
      failed = null;
      await on('minerva', 'hosts:\n  minerva: 3\n').catch(error => { failed = error; });
      expect(failed.message).to.include('hosts.minerva must be a mapping of settings');
    });

    it('writes a change to a key this machine sets in its section there, and any other to the shared settings', async () => {
      const minerva = await on('minerva');
      await minerva.setInFile(['display', 'smooth_gpu'], 1);
      await minerva.setInFile(['display', 'image_duration'], 60);
      const written = YAML.parse(await fs.readFile(configPath, 'utf8'));
      expect(written.hosts.minerva.display.smooth_gpu).to.equal(1);
      expect(written.display.smooth_gpu).to.equal(-1);
      expect(written.display.image_duration).to.equal(60);
      expect(written.hosts.minerva.display).to.not.have.property('image_duration');
      // On charon the same change goes to the shared settings
      const charon = await on('charon');
      await charon.setInFile(['display', 'smooth_gpu'], 2);
      expect(YAML.parse(await fs.readFile(configPath, 'utf8')).display.smooth_gpu).to.equal(2);
    });

    // A value there replaces the shared mapping on this machine, so a change in the shared settings would do nothing
    // here: the write goes to the section, which refuses it as it would any value in the way, and changes nothing
    it('refuses a change under a value the section sets above the key, rather than write one that would not apply', async () => {
      const text = 'menu:\n  style: panel\nhosts:\n  minerva:\n    menu: null\n';
      const minerva = await on('minerva', text);
      let failed;
      await minerva.setInFile(['menu', 'style'], 'minimal').catch(error => { failed = error; });
      expect(failed.message).to.equal('Failed to edit config: hosts.minerva.menu is not a block mapping');
      expect(await fs.readFile(configPath, 'utf8')).to.equal(text);
    });

    it('resets a key from the shared settings and this machine\'s section, and tells it is set from either', async () => {
      const minerva = await on('minerva');
      expect(await minerva.fileHas(['display', 'smooth_gpu'])).to.equal(true);
      expect(await minerva.fileHas(['offload', 'hosts'])).to.equal(false);
      await minerva.removeInFile(['display', 'smooth_gpu']);
      const written = YAML.parse(await fs.readFile(configPath, 'utf8'));
      expect(written.display).to.deep.equal({ image_duration: 300 });
      expect(written.hosts.minerva ?? {}).to.not.have.nested.property('display.smooth_gpu');
      expect(written.hosts.charon.offload.hosts).to.deep.equal(['minerva']);
      const charon = await on('charon');
      expect(await charon.fileHas(['offload', 'hosts'])).to.equal(true);
    });
  });

  describe('environment credentials', () => {
    it('uses PEXELS_API when the config has no key', async () => {
      process.env.PEXELS_API = 'env-key';
      await configManager.initialize();

      expect(configManager.getSource('pexels').api_key).to.equal('env-key');
    });

    it('prefers the config file key over PEXELS_API', async () => {
      process.env.PEXELS_API = 'env-key';
      await writeConfig({ sources: { pexels: { api_key: 'file-key' } } });
      await configManager.initialize();

      expect(configManager.getSource('pexels').api_key).to.equal('file-key');
    });
  });

  describe('set', () => {
    beforeEach(async () => {
      await configManager.initialize();
    });

    it('sets nested values', () => {
      configManager.set('display.image_duration', 120);
      expect(configManager.get().display.image_duration).to.equal(120);
    });

    it('creates missing intermediate objects', () => {
      configManager.set('sources.unsplash.access_key', 'k');
      expect(configManager.getSource('unsplash').access_key).to.equal('k');
    });
  });

  describe('expandPath', () => {
    it('expands a leading ~', () => {
      expect(configManager.expandPath('~/x')).to.equal(path.join(os.homedir(), 'x'));
      expect(configManager.expandPath('~')).to.equal(os.homedir());
    });

    it('does not expand ~ in the middle of a path or ~user', () => {
      expect(configManager.expandPath('/a/~/b')).to.equal('/a/~/b');
      expect(configManager.expandPath('~other/x')).to.equal('~other/x');
    });

    it('expands $VAR and ${VAR}, leaving unknown variables as-is', () => {
      process.env.XDG_CONFIG_HOME = '/cfg';
      expect(configManager.expandPath('$XDG_CONFIG_HOME/a')).to.equal('/cfg/a');
      expect(configManager.expandPath('${XDG_CONFIG_HOME}/a')).to.equal('/cfg/a');
      expect(configManager.expandPath('$BACKDROP_UNSET_VAR/a')).to.equal('$BACKDROP_UNSET_VAR/a');
    });

    it('leaves absolute paths unchanged', () => {
      expect(configManager.expandPath('/absolute/path')).to.equal('/absolute/path');
    });
  });

  describe('before initialization', () => {
    it('throws on get', () => {
      expect(() => new ConfigManager(configPath).get()).to.throw('Config not initialized');
    });

    it('throws on set', () => {
      expect(() => new ConfigManager(configPath).set('a', 1)).to.throw('Config not initialized');
    });
  });
});
