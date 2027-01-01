import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { Argument, Command, Option } from 'commander';
import sinon from 'sinon';
import { CompletionCommand } from '../../src/commands/CompletionCommand.js';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { makeConfig } from '../helpers/fakes.js';
import { canRun } from '../helpers/require.js';

const capture = fileURLToPath(new URL('../helpers/zsh-capture.zsh', import.meta.url));
const hasZsh = canRun('zsh', [], { 'zsh with zsh/zpty': spawnSync('zsh', ['-fc', 'zmodload zsh/zpty'], { encoding: 'utf8' }).status === 0 });
const hasBash = spawnSync('bash', ['-c', 'compgen -W x'], { encoding: 'utf8' }).status === 0;
const hasSqlite = canRun('sqlite', ['sqlite3']);
const hasJq = spawnSync('jq', ['--version'], { encoding: 'utf8' }).status === 0;
// A running daemon's state: its overlays (and other entries) have names too, which are no monitors. The scripts read the
// monitors with jq, else through `backdrop complete-values monitors`, which these tests cannot reach without an install.
const STATE = hasJq
  ? { pid: 1, monitors: [{ name: 'DP-1', overlays: [{ name: 'sleeve-lyrics' }] }, { name: 'HDMI-0', overlays: [] }] }
  : { pid: 1, monitors: [{ name: 'DP-1' }, { name: 'HDMI-0' }] };

function program() {
  const root = new Command('backdrop');
  root.command('mode').description('Switch modes').argument('[mode]', 'mode').option('--where <conditions...>', 'Conditions').option('--tag <tags...>', 'Tags').option('-m, --monitor <name>', 'Monitor');
  root.command('next').description('Play the next item').option('-m, --monitor <name>', 'Target monitor (default: the one under the pointer)')
    .option('--query <queries...>', 'Saved search queries').option('--tag <tags...>', 'Tags');
  root.command('speed').description('Set the playing video\'s speed').argument('<value>', 'speed');
  root.command('list-videos').description('List videos')
    .option('--rated [orientation]', 'Kept items [any]').option('--source <name>', 'Source')
    .option('--keywords <words...>', 'Words').option('--no-local', 'Exclude local').option('--playlist <file>', 'M3U');
  root.command('import').argument('[dirs...]', 'Directories');
  root.command('keep').argument('[rating]', 'Rating').option('-m, --monitor <name>', 'Target monitor').option('-n, --next', 'Then next');
  // Choices commander checks are completed without a spec of their own
  root.command('offload').addArgument(new Argument('[action]', 'What to do').choices(['status', 'accept', 'stop']))
    .argument('[value]', 'on, off or default').option('--host <name>', 'Machine')
    .addOption(new Option('--order <order>', 'Order').choices(['random', 'sequential']));
  root.command('visualizer').argument('<action>', 'Action').argument('[name]', 'Name').argument('[value]', 'Value').option('-m, --monitor <name>', 'Monitor');
  root.command('retry').argument('[MONITOR]', 'Monitor');
  return root;
}

// A library with three searches (one query in two spellings, one with a space) and tagged media
function fillLibrary(file) {
  const db = new DatabaseManager();
  db.initialize(file);
  const search = db.db.prepare('INSERT INTO searches (source, query) VALUES (?, ?)');
  for (const query of ['ocean', 'Ocean', 'night sky', 'forest']) search.run('pexels', query);
  const tag = db.db.prepare("INSERT OR IGNORE INTO media_tags (media_id, tag, origin) VALUES (?, ?, 'test')");
  for (const tags of [['sea', 'blue'], ['sea'], ['sea', 'dark sky']]) {
    const id = db.addMedia({ kind: 'image', source: 'local', source_id: tags.join(), path: `/m/${tags.join()}.png`, width: 1920, height: 1080 });
    db.db.prepare('DELETE FROM media_tags WHERE media_id = ?').run(id);
    for (const name of tags) tag.run(id, name);
  }
  return db;
}

// Looks on an item, one of them the user's own
function fillLooks(file) {
  const db = new DatabaseManager();
  db.initialize(file);
  db.setLooks({ sea: { about: 'Blue: and deep', where: ['blue>50%'] } });
  db.setMeasure(1, { brightness: 0.1, contrast: 0.3, dark: 0.1, color: 0.2, detail: 0.05, symmetry: 0.1, shares: { 'blue.1.2': 1 } });
  db.close();
}

describe('CompletionCommand', () => {
  let dir, config, command;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-comp-'));
    config = makeConfig({ 'paths.runtime': path.join(dir, 'run'), 'paths.database': path.join(dir, 'data', 'backdrop.db') });
    command = new CompletionCommand(config, null, null, { sources: { names: () => ['pexels', 'unsplash'] } });
  });
  afterEach(async () => { sinon.restore(); await fs.remove(dir); });

  describe('library values', () => {
    let db;
    beforeEach(async () => {
      await fs.ensureDir(path.join(dir, 'data'));
      db = fillLibrary(config.get().paths.database);
      command.database = db;
    });
    afterEach(() => db.close());

    it('lists saved queries newest first, once per spelling, and tags most used first', () => {
      expect(command.values('queries')).to.deep.equal(['forest', 'night sky', 'Ocean']);
      expect(command.values('tags')).to.deep.equal(['sea', 'blue', 'dark sky']);
      expect(() => command.values('moods')).to.throw('Unknown completion values: moods (available: queries, tags, query-counts, tag-counts, look-counts, monitors, monitor-sizes, presets, preset-details, playlists, conditions, topics)');
    });

    it('lists the running daemon\'s monitors, without its overlays, and none without a daemon', async () => {
      expect(command.values('monitors')).to.deep.equal([]);
      await fs.outputJson(path.join(dir, 'run', 'state.json'), {
        pid: 1, monitors: [{ name: 'DP-1', overlays: [{ name: 'sleeve-lyrics' }] }, { name: 'HDMI-0', overlays: [] }]
      });
      expect(command.values('monitors')).to.deep.equal(['DP-1', 'HDMI-0']);
    });

    it('lists the presets, the config\'s own too, with their descriptions, but not the screensaver\'s', () => {
      config.set('visualizer.presets', { 'a:mine': { description: 'My own:\n  look' } });
      const names = command.values('presets');
      expect(names).to.include.members(['bars', 'ring', 'lyrics-veil', 'a:mine']).and.not.include('screensaver');
      const details = command.values('preset-details');
      expect(details).to.have.length(names.length);
      expect(details).to.include('a\\:mine:My own: look');
      for (const line of details) expect(line).to.match(/[^\\]:\S/);
    });

    it('describes the looks apart from the tags, with how many items have them and what they mean', () => {
      db.close();
      fillLooks(config.get().paths.database);
      db.initialize(config.get().paths.database);
      const looks = command.values('look-counts');
      expect(looks).to.include.members(['look\\:dark:1 item. Dark on the whole', 'look\\:sea:1 item. Blue: and deep']);
      expect(command.values('tag-counts').join()).to.not.include('look');
      // Before the looks' words were kept: the count alone
      db.setSetting('looks', 'as 3.156.0 kept them');
      expect(command.values('look-counts')).to.include('look\\:dark:1 item');
    });

    it('prints one per line for complete-values, and nothing for none', () => {
      const write = sinon.stub(process.stdout, 'write');
      command.printValues('tags');
      db.db.exec('DELETE FROM searches');
      command.printValues('queries');
      write.restore();
      expect(write.args.map(args => args[0])).to.deep.equal(['sea\nblue\ndark sky\n']);
    });
  });

  it('describes every command and builds option and argument specs from the program', () => {
    const script = command.generate('zsh', program(), '9.9.9');
    expect(script).to.match(/^#compdef backdrop\n# zsh completion for backdrop 9\.9\.9/);
    expect(script).to.include("'speed:Set the playing video'\\''s speed'");
    expect(script).to.include("'(-m --monitor)'{-m,--monitor=}'[Target monitor (default\\: the one under the pointer)]:name:_backdrop_monitors'");
    expect(script).to.include("'--rated=[Kept items \\[any\\]]::orientation:((landscape\\:'\\''Kept items wider than tall'\\'' portrait\\:'\\''Kept items taller than wide'\\'' any\\:'\\''Kept items of any shape'\\''))'");
    // A source with no summary (unsplash, made up here) is offered bare
    expect(script).to.include("'--source=[Source]:name:((pexels\\:'\\''Items from Pexels searches'\\'' unsplash local\\:'\\''Items imported from local folders'\\''))'");
    expect(script).to.include("'*--keywords=[Words]:words: '");
    expect(script).to.include("'--no-local[Exclude local]'");
    expect(script).to.include("'::mode:((video\\:'\\''Play videos and GIFs'\\'' image\\:'\\''Play images'\\'' toggle))'");
    expect(script).to.include("':value:((reset\\:'\\''Back to the normal speed'\\'' 0.5\\:'\\''Half speed'\\'' 0.8\\:'\\''Four fifths of the normal speed'\\'' 1\\:'\\''The normal speed'\\'' +0.1\\:'\\''A tenth faster'\\'' -0.1\\:'\\''A tenth slower'\\''))'");
    expect(script).to.include("'*:dirs:_directories'");
    expect(script).to.include("'::action:((status accept stop))'");
    expect(script).to.include("'::value:((on\\:'\\''With accept or send: switch it on'\\'' off\\:'\\''With accept or send: switch it off'\\'' default\\:'\\''With accept or send: back to offload.accept or offload.send'\\''))'");
    expect(script).to.include("'--host=[Machine]:name:_hosts'");
    expect(script).to.include("'--order=[Order]:order:((random sequential))'");
    expect(script).to.include(`local state='${path.join(dir, 'run', 'state.json')}'`);
  });

  it('rejects unsupported shells', () => {
    expect(() => command.generate('fish', program(), '1.0.0')).to.throw('Unsupported shell: fish (available: zsh, bash)');
  });

  (hasZsh ? describe : describe.skip)('in zsh', function () {
    this.timeout(20000);
    let fpath;
    beforeEach(async () => {
      fpath = path.join(dir, 'fpath');
      await fs.outputFile(path.join(fpath, '_backdrop'), command.generate('zsh', program(), '1.0.0'));
      await fs.outputJson(path.join(dir, 'run', 'state.json'), STATE);
    });
    const complete = line => {
      const out = path.join(dir, `out-${Math.random()}`);
      spawnSync('zsh', ['-f', capture, fpath, line, out], { timeout: 10000 });
      return fs.existsSync(out) ? [...new Set(fs.readFileSync(out, 'utf8').split('\n').filter(Boolean))].sort() : [];
    };

    it('passes zsh syntax checking', () => {
      expect(spawnSync('zsh', ['-n', path.join(fpath, '_backdrop')]).status).to.equal(0);
    });

    it('completes commands, argument values and monitors from the daemon state', () => {
      expect(complete('backdrop ')).to.deep.equal(['help', 'import', 'keep', 'list-videos', 'mode', 'next', 'offload', 'retry', 'speed', 'visualizer']);
      expect(complete('backdrop mode ')).to.deep.equal(['image', 'toggle', 'video']);
      expect(complete('backdrop next --monitor ')).to.deep.equal(['DP-1', 'HDMI-0']);
    });

    it('completes the visualizer\'s operands by its action, presets with their names and retry\'s monitors', async () => {
      const bin = path.join(dir, 'bin');
      await fs.outputFile(path.join(bin, 'backdrop'), '#!/bin/sh\n[ "$1 $2" = "complete-values preset-details" ] && printf \'%s\\n\' "ring:A ring of bars" wave\n', { mode: 0o755 });
      const before = process.env.PATH;
      process.env.PATH = `${bin}:${before}`;
      try {
        expect(complete('backdrop visualizer preset ')).to.deep.equal(['ring', 'wave']);
        expect(complete('backdrop visualizer -m DP-1 preset r')).to.deep.equal(['ring']);
      } finally { process.env.PATH = before; }
      expect(complete('backdrop visualizer label ')).to.deep.equal(['always', 'change', 'off']);
      expect(complete('backdrop visualizer random ')).to.deep.equal(['from', 'glava', 'presets', 'styles']);
      expect(complete('backdrop visualizer random presets ')).to.include.members(['now', 'off', 'song']).and.not.include('preset').and.not.include('all');
      expect(complete('backdrop visualizer random styles ')).to.include.members(['now', 'off', 'song']).and.not.include.members(['all', 'preset']);
      expect(complete('backdrop visualizer random from ')).to.deep.equal(['all', 'lyrics', 'shown', 'visualizer']);
      expect(complete('backdrop retry ')).to.deep.equal(['DP-1', 'HDMI-0']);
    });

    it('completes a switch\'s value after = and the topics of help', () => {
      expect(complete('backdrop next --monitor=')).to.deep.equal(['DP-1', 'HDMI-0']);
      expect(complete('backdrop help ')).to.include.members(['keep', 'mode', 'image', 'toggle', 'accept']);
    });

    (hasSqlite ? it : it.skip)('completes saved queries and tags from the database', async () => {
      await fs.ensureDir(path.join(dir, 'data'));
      fillLibrary(config.get().paths.database).close();
      expect(complete('backdrop next --query ')).to.deep.equal(['Ocean', 'forest', 'night sky']);
      expect(complete('backdrop next --tag ')).to.deep.equal(['blue', 'dark sky', 'sea']);
      fillLooks(config.get().paths.database);
      expect(complete('backdrop next --tag look')).to.deep.equal(['look:cool', 'look:dark', 'look:night', 'look:sea']);
    });

    it('completes the start of a condition and whole ones', () => {
      expect(complete('backdrop mode --where bri')).to.include.members(['brightness<', 'brightness>', 'brightness<0.25']);
      expect(complete('backdrop mode --where te')).to.deep.equal(['teal']);
    });
  });

  (hasBash ? describe : describe.skip)('in bash', function () {
    this.timeout(20000);
    let script;
    beforeEach(async () => {
      script = path.join(dir, 'backdrop.bash');
      await fs.outputFile(script, command.generate('bash', program(), '1.0.0'));
      await fs.outputJson(path.join(dir, 'run', 'state.json'), STATE);
      await fs.outputFile(path.join(dir, 'work', 'list.m3u'), '');
      await fs.outputFile(path.join(dir, 'work', 'notes.txt'), '');
      await fs.ensureDir(path.join(dir, 'work', 'walls'));
    });
    // Runs the completion function for a command line the way bash would and returns the candidates
    const complete = line => {
      const words = line.split(' ');
      const result = spawnSync('bash', ['-c', `source "$1"; COMP_WORDS=("\${@:2}"); COMP_CWORD=$((\${#COMP_WORDS[@]} - 1)); _backdrop; printf '%s\\n' "\${COMPREPLY[@]}"`,
        'bash', script, ...words], { cwd: path.join(dir, 'work'), encoding: 'utf8' });
      expect(result.stderr).to.equal('');
      return result.stdout.split('\n').filter(Boolean).sort();
    };

    it('passes bash syntax checking', () => {
      expect(spawnSync('bash', ['-n', script]).status).to.equal(0);
    });

    it('completes commands, options, values by position and monitors from the daemon state', () => {
      expect(complete('backdrop ')).to.include.members(['import', 'keep', 'mode', '--help', '--version']);
      expect(complete('backdrop mo')).to.deep.equal(['mode']);
      expect(complete('backdrop mode ')).to.deep.equal(['image', 'toggle', 'video']);
      expect(complete('backdrop keep ')).to.deep.equal(['1', '2', '3']);
      expect(complete('backdrop keep --monitor ')).to.deep.equal(['DP-1', 'HDMI-0']);
      expect(complete('backdrop keep -m DP-1 ')).to.deep.equal(['1', '2', '3']);
      expect(complete('backdrop keep -n ')).to.deep.equal(['1', '2', '3']);
      expect(complete('backdrop keep 2 ')).to.deep.equal([]);
      expect(complete('backdrop keep --')).to.deep.equal(['--help', '--monitor', '--next']);
      expect(complete('backdrop list-videos --source ')).to.deep.equal(['local', 'pexels', 'unsplash']);
      expect(complete('backdrop list-videos --rated ')).to.deep.equal(['any', 'landscape', 'portrait']);
      expect(complete('backdrop offload ')).to.deep.equal(['accept', 'status', 'stop']);
      expect(complete('backdrop offload accept ')).to.deep.equal(['default', 'off', 'on']);
      expect(complete('backdrop offload --order ')).to.deep.equal(['random', 'sequential']);
      expect(complete('backdrop offload --host local')).to.include('localhost');
    });

    it('completes the visualizer\'s operands by its action, presets and retry\'s monitors', async () => {
      const bin = path.join(dir, 'bin');
      await fs.outputFile(path.join(bin, 'backdrop'), '#!/bin/sh\n[ "$1 $2" = "complete-values presets" ] && printf \'%s\\n\' ring wave\n', { mode: 0o755 });
      const before = process.env.PATH;
      process.env.PATH = `${bin}:${before}`;
      try {
        for (const line of ['backdrop visualizer preset ', 'backdrop visualizer shots ', 'backdrop visualizer -m DP-1 preset ']) expect(complete(line), line).to.deep.equal(['ring', 'wave']);
        expect(complete('backdrop visualizer preset r')).to.deep.equal(['ring']);
      } finally { process.env.PATH = before; }
      expect(complete('backdrop visualizer auto ')).to.deep.equal(['off', 'on', 'toggle']);
      expect(complete('backdrop visualizer prefer ')).to.deep.equal(['cover', 'toggle', 'wallpaper']);
      expect(complete('backdrop visualizer label ')).to.deep.equal(['always', 'change', 'off']);
      expect(complete('backdrop visualizer random ')).to.deep.equal(['from', 'glava', 'presets', 'styles']);
      expect(complete('backdrop visualizer random presets s')).to.deep.equal(['song']);
      expect(complete('backdrop visualizer random styles s')).to.deep.equal(['song']);
      expect(complete('backdrop visualizer random from s')).to.deep.equal(['shown']);
      expect(complete('backdrop visualizer projectm ')).to.include.members(['next', 'retry-slow', '3']);
      expect(complete('backdrop visualizer reload ')).to.deep.equal([]);
      expect(complete('backdrop visualizer auto on ')).to.deep.equal([]);
      expect(complete('backdrop retry ')).to.deep.equal(['DP-1', 'HDMI-0']);
    });

    it('completes after --switch=VALUE, by position past it, and the topics of help', () => {
      expect(complete('backdrop keep --monitor = ')).to.deep.equal(['DP-1', 'HDMI-0']);
      expect(complete('backdrop keep --monitor = D')).to.deep.equal(['DP-1']);
      expect(complete('backdrop keep --monitor = DP-1 ')).to.deep.equal(['1', '2', '3']);
      expect(complete('backdrop ')).to.include('help');
      expect(complete('backdrop help ')).to.include.members(['keep', 'mode', 'image', 'toggle', 'accept']);
      expect(complete('backdrop help mode ')).to.deep.equal([]);
      // A variadic switch's words are its values, not operands: a switch ends them
      expect(complete('backdrop mode --tag x --monitor DP-1 ')).to.deep.equal(['image', 'toggle', 'video']);
    });

    (hasSqlite ? it : it.skip)('completes saved queries and tags, quoting spaces', async () => {
      await fs.ensureDir(path.join(dir, 'data'));
      fillLibrary(config.get().paths.database).close();
      expect(complete('backdrop next --query ')).to.deep.equal(['Ocean', 'forest', 'night\\ sky']);
      expect(complete('backdrop next --query ni')).to.deep.equal(['night\\ sky']);
      // Another query after the first: --query takes every word up to the next switch
      expect(complete('backdrop mode --tag sea b')).to.deep.equal(['blue']);
      expect(complete('backdrop mode --tag sea ')).to.not.include('image');
      expect(complete('backdrop next --tag ')).to.deep.equal(['blue', 'dark\\ sky', 'sea']);
      expect(complete('backdrop next --tag zz')).to.deep.equal([]);
      // bash splits words at a colon and replaces only what comes after it
      fillLooks(config.get().paths.database);
      expect(complete('backdrop next --tag look')).to.deep.equal(['look:cool', 'look:dark', 'look:night', 'look:sea']);
      expect(complete('backdrop next --tag look :')).to.deep.equal(['cool', 'dark', 'night', 'sea']);
      expect(complete('backdrop next --tag look : ni')).to.deep.equal(['night']);
      expect(complete('backdrop next --tag look : night look : d')).to.deep.equal(['dark']);
      expect(complete('backdrop mode --tag look : dark --monitor D')).to.deep.equal(['DP-1']);
      expect(complete('backdrop mode --tag look : dark --monitor DP-1 v')).to.deep.equal(['video']);
    });

    it('offers a query with quotes or a command in it as text, running nothing', async () => {
      const bin = path.join(dir, 'bin');
      const ran = path.join(dir, 'ran');
      await fs.outputFile(path.join(bin, 'values'), `it's late\n$(touch ${ran})\n"half\n`);
      await fs.outputFile(path.join(bin, 'backdrop'), '#!/bin/sh\nwhile IFS= read -r line; do printf "%s\\n" "$line"; done < "${0%/*}/values"\n', { mode: 0o755 });
      const result = spawnSync('/bin/bash', ['-c', `source "$1"; PATH="$2"; COMP_WORDS=(backdrop next --query ''); COMP_CWORD=3; _backdrop; printf '%s\\n' "\${COMPREPLY[@]}"`,
        'bash', script, bin], { encoding: 'utf8' });
      expect(result.stderr).to.equal('');
      expect(result.stdout.split('\n').filter(Boolean)).to.have.members(["it\\'s\\ late", `\\$\\(touch\\ ${ran}\\)`, '\\"half']);
      expect(await fs.pathExists(ran)).to.equal(false);
    });

    it('asks backdrop for the values when sqlite3 is missing', async () => {
      // PATH holds only a stand-in backdrop; compgen and printf are bash builtins
      const bin = path.join(dir, 'bin');
      await fs.outputFile(path.join(bin, 'backdrop'), '#!/bin/sh\n[ "$1 $2" = "complete-values queries" ] && printf \'%s\\n\' "deep sea" coral\n', { mode: 0o755 });
      const result = spawnSync('/bin/bash', ['-c', `source "$1"; PATH="$2"; COMP_WORDS=(backdrop next --query ''); COMP_CWORD=3; _backdrop; printf '%s\\n' "\${COMPREPLY[@]}"`,
        'bash', script, bin], { encoding: 'utf8' });
      expect(result.stdout.split('\n').filter(Boolean).sort()).to.deep.equal(['coral', 'deep\\ sea']);
    });

    it('completes directories for import and m3u files for --playlist', async () => {
      expect(complete('backdrop import ')).to.deep.equal(['walls']);
      expect(complete('backdrop import walls ')).to.deep.equal(['walls']);
      expect(complete('backdrop list-videos --playlist ')).to.deep.equal(['list.m3u', 'walls']);
    });
  });
});
