import { expect } from 'chai';
import { execFile } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { stripVTControlCharacters } from 'node:util';
import { Command, Option } from 'commander';
import { asksForHelp, formatHelp, helpColors, helpWidth, switchTerm, switchText } from '../../src/utils/help.js';
import { COMMAND_HELP, PROGRAM_HELP } from '../../src/utils/helpText.js';

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, '../..');
const cli = path.join(root, 'src/index.js');
const SECTIONS = ['Usage', 'Description', 'Commands', 'Arguments', 'Filters', 'Switches', 'Examples', 'See also'];

// A child run of backdrop with the plain layout at 80 columns, as a pipe shows it
async function backdrop(args, env = {}) {
  const started = performance.now();
  const { stdout, stderr } = await run(process.execPath, [cli, ...args], {
    env: { ...process.env, NO_COLOR: '', CLICOLOR_FORCE: '', FZF_PREVIEW_COLUMNS: '', COLUMNS: '80', ...env }, encoding: 'utf8'
  });
  return { stdout, stderr, ms: performance.now() - started };
}

function headings(text) {
  return text.split('\n').filter(line => /^[A-Z][a-z ]+:$/.test(line)).map(line => line.slice(0, -1));
}

describe('help', () => {
  describe('width, color and asking', () => {
    it('wraps to an fzf preview, then COLUMNS, then the terminal, at most 100, else 80', () => {
      expect(helpWidth({ FZF_PREVIEW_COLUMNS: '60', COLUMNS: '120' }, { columns: 90 })).to.equal(60);
      expect(helpWidth({ COLUMNS: '72' }, { columns: 90 })).to.equal(72);
      expect(helpWidth({}, { columns: 90 })).to.equal(90);
      expect(helpWidth({ COLUMNS: '180' }, {})).to.equal(100);
      expect(helpWidth({ COLUMNS: 'wide' }, {})).to.equal(80);
      expect(helpWidth({}, {})).to.equal(80);
    });

    it('colors on a terminal or with CLICOLOR_FORCE, never with NO_COLOR', () => {
      expect(helpColors({}, { isTTY: true })).to.equal(true);
      expect(helpColors({}, { isTTY: false })).to.equal(false);
      expect(helpColors({ CLICOLOR_FORCE: '1' }, {})).to.equal(true);
      expect(helpColors({ CLICOLOR_FORCE: '0' }, {})).to.equal(false);
      expect(helpColors({ NO_COLOR: '1', CLICOLOR_FORCE: '1' }, { isTTY: true })).to.equal(false);
    });

    it('knows a run that only asks for help', () => {
      expect(asksForHelp(['next', '--help'])).to.equal(true);
      expect(asksForHelp(['keep', '-h'])).to.equal(true);
      expect(asksForHelp(['help', 'keep'])).to.equal(true);
      expect(asksForHelp(['next', '--tag', 'clouds'])).to.equal(false);
      expect(asksForHelp(['next', '--', '--help'])).to.equal(false);
      expect(asksForHelp([])).to.equal(false);
    });
  });

  describe('switches', () => {
    it('writes a value as --long=VALUE, after the short form', () => {
      expect(switchTerm(new Option('-m, --monitor <name>'))).to.equal('-m, --monitor=NAME');
      expect(switchTerm(new Option('--query <QUERY...>'))).to.equal('--query=QUERY...');
      expect(switchTerm(new Option('--rated [orientation]'))).to.equal('--rated[=ORIENTATION]');
      expect(switchTerm(new Option('--resolution <WIDTHxHEIGHT>'))).to.equal('--resolution=WIDTHxHEIGHT');
      expect(switchTerm(new Option('-n, --dry-run'))).to.equal('-n, --dry-run');
    });

    it('puts the allowed values and the default last, in parentheses, unless the text gives them', () => {
      expect(switchText(new Option('--type <TYPE>', 'Which kinds').default('both'))).to.equal('Which kinds (default: both)');
      expect(switchText(new Option('--kind <KIND>', 'Which kind').choices(['video', 'image']).default('video'))).to.equal('Which kind (video, image; default: video)');
      expect(switchText(new Option('--limit <N>', 'How many (default: 50)').default('50'))).to.equal('How many (default: 50)');
      expect(switchText(new Option('--all', 'Everything'))).to.equal('Everything');
    });
  });

  describe('layout', () => {
    function program() {
      const root = new Command('backdrop');
      root._backdropHelp = { examples: [['backdrop keep 3', 'Rate it']] };
      root.summary('Wallpapers').description('Long words about wallpapers.');
      const keep = root.command('keep').summary('Keep the current item').description('A new item moves into the library.');
      keep.argument('[rating]', 'From 1 to 3').option('-m, --monitor <name>', 'Target monitor (default: the one under the pointer)');
      keep._backdropHelp = { examples: [['backdrop keep 3', 'Rate the item 3']], seeAlso: ['backdrop skip', 'backdrop undo'] };
      root.command('secret', { hidden: true }).summary('Not listed');
      return { root, keep };
    }

    it('lays a command out in help-format v1', () => {
      expect(formatHelp(program().keep)).to.equal([
        'backdrop keep - Keep the current item',
        '',
        'Usage:',
        '  backdrop keep [RATING] [switches]',
        '',
        'Description:',
        '  A new item moves into the library.',
        '',
        'Arguments:',
        '  RATING              From 1 to 3',
        '',
        'Switches:',
        '  -m, --monitor=NAME  Target monitor (default: the one under the pointer)',
        '  Global switches: backdrop --help',
        '',
        'Examples:',
        '  backdrop keep 3',
        '      Rate the item 3',
        '',
        'See also:',
        '  backdrop skip, backdrop undo',
        ''
      ].join('\n'));
    });

    it('lists the visible commands at the top, with the version and help switches and the pointer to more', () => {
      const text = formatHelp(program().root);
      expect(text.split('\n')[0]).to.equal('backdrop - Wallpapers');
      expect(text).to.include('Commands:\n  keep        Keep the current item\n');
      expect(text).to.not.include('secret');
      expect(text).to.include('  -h, --help');
      expect(text.trimEnd().split('\n').at(-1)).to.equal('Run backdrop COMMAND --help for details.');
    });

    it('continues a wrapped description in its column, and the colors never move one', () => {
      const { keep } = program();
      keep.option('--long-switch <value>', 'words '.repeat(30).trim());
      const plain = formatHelp(keep, { width: 60 });
      const lines = plain.split('\n').filter(line => line.includes('words'));
      expect(lines.length).to.be.greaterThan(2);
      for (const line of lines.slice(1)) expect(line.indexOf('words')).to.equal(lines[0].indexOf('words'));
      for (const line of plain.split('\n')) expect(line.length, line).to.be.at.most(60);
      const colored = formatHelp(keep, { width: 60, color: true });
      expect(colored).to.include('\x1b[1mUsage:\x1b[22m');
      expect(colored).to.include('\x1b[36m--monitor\x1b[39m=\x1b[4mNAME\x1b[24m');
      expect(stripVTControlCharacters(colored)).to.equal(plain);
    });
  });

  describe('the help text', () => {
    const entries = [['backdrop', PROGRAM_HELP], ...Object.entries(COMMAND_HELP)];

    it('gives every command a one-sentence summary of at most 70 characters, with no final period', () => {
      for (const [name, spec] of entries) {
        expect(spec.summary, name).to.be.a('string');
        expect(spec.summary.length, `${name}: ${spec.summary}`).to.be.at.most(70);
        expect(spec.summary, name).to.not.match(/[.;]$|\.\s/);
      }
    });

    it('gives every command 1 to 5 examples, each run as backdrop with an explanation', () => {
      for (const [name, spec] of entries) {
        expect(spec.examples?.length, name).to.be.within(1, 5);
        for (const [example, explanation] of spec.examples) {
          expect(example, name).to.match(/^(backdrop\b|source <\(backdrop )/);
          expect(explanation, example).to.be.a('string').and.not.equal('');
        }
      }
    });

    it('points see also only at commands that exist', () => {
      for (const [name, spec] of Object.entries(COMMAND_HELP)) {
        for (const entry of spec.seeAlso ?? []) expect(COMMAND_HELP, `${name}: ${entry}`).to.have.property(entry.split(' ')[1]);
      }
    });
  });

  describe('backdrop itself', function () {
    this.timeout(60000);
    let commands;

    before(async () => {
      const { stdout } = await backdrop(['--help']);
      commands = stdout.split('Commands:\n')[1].split('\n\n')[0].split('\n').filter(line => /^ {2}\S/.test(line)).map(line => line.trim().split(/\s+/)[0]);
    });

    it('lists every command the help text describes, and describes every command listed', () => {
      expect(commands).to.have.members(Object.keys(COMMAND_HELP));
    });

    it('prints the same help for SUB --help, SUB -h and help SUB', async () => {
      for (const name of ['keep', 'visualizer', 'encodes']) {
        const [long, short, word] = await Promise.all([backdrop([name, '--help']), backdrop([name, '-h']), backdrop(['help', name])]);
        expect(short.stdout, name).to.equal(long.stdout);
        expect(word.stdout, name).to.equal(long.stdout);
      }
    });

    it('prints every command\'s help in help-format v1, quickly, on stdout alone', async function () {
      // A help over 300 ms is marked slow by mocha (the warning); over 2 s fails
      this.slow(300 * 45);
      const slow = [];
      for (const name of commands) {
        const { stdout, stderr, ms } = await backdrop([name, '--help']);
        if (ms > 300) slow.push(`${name} ${Math.round(ms)} ms`);
        expect(ms, `${name} --help`).to.be.below(2000);
        expect(stderr, name).to.equal('');
        expect(stdout.split('\n')[0], name).to.equal(`backdrop ${name} - ${COMMAND_HELP[name].summary}`);
        const found = headings(stdout);
        expect(found[0], name).to.equal('Usage');
        expect(found, name).to.deep.equal(SECTIONS.filter(section => found.includes(section)));
        expect(stdout, name).to.include('Examples:');
        for (const line of stdout.split('\n').slice(1)) expect(line.length, `${name}: ${line}`).to.be.at.most(80);
      }
      if (slow.length > commands.length / 2) this.test.title += ` (slow: ${slow.join(', ')})`;
    });

    it('needs no config to print help and writes nothing', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-help-'));
      await fs.outputFile(path.join(dir, 'config/backdrop/config.yaml'), 'display: [not: a mapping\n');
      const env = { XDG_CONFIG_HOME: path.join(dir, 'config'), XDG_DATA_HOME: path.join(dir, 'data'), XDG_CACHE_HOME: path.join(dir, 'cache') };
      const { stdout } = await backdrop(['--help'], env);
      expect(stdout).to.match(/^backdrop - /);
      expect(await fs.pathExists(path.join(dir, 'data'))).to.equal(false);
      await fs.remove(dir);
    });

    it('refuses an unknown command on stderr with a failing status', async () => {
      const error = await backdrop(['no-such-command']).then(() => null, failure => failure);
      expect(error?.code).to.not.equal(0);
      expect(error.stderr).to.include('unknown command');
      expect(error.stdout).to.equal('');
    });
  });
});
