import { expect } from 'chai';
import { execFile } from 'child_process';
import path from 'path';
import { promisify } from 'util';
import { SourceRegistry } from '../../src/sources/SourceRegistry.js';
import { SOURCE_NAMES, valueSpecs } from '../../src/utils/helpTopics.js';
import { VISUALIZER_ACTIONS } from '../../src/commands/actions.js';
import { LABEL_MODES } from '../../src/config/schema.js';
import { RANDOM_FROM, RANDOM_GALLERIES, randomValue } from '../../src/visualizer/random.js';
import { makeConfig } from '../helpers/fakes.js';

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, '../..');
const cli = path.join(root, 'src/index.js');

async function backdrop(args) {
  const started = performance.now();
  const { stdout, stderr } = await run(process.execPath, [cli, ...args], {
    env: { ...process.env, NO_COLOR: '', CLICOLOR_FORCE: '', FZF_PREVIEW_COLUMNS: '', COLUMNS: '80' }, encoding: 'utf8'
  });
  return { stdout, stderr, ms: performance.now() - started };
}

// Completion data (help-format v1): every fixed value the completions offer has a one-line summary, shown in the
// completion list, and a page of its own, backdrop help VALUE
describe('help topics', function () {
  this.timeout(60000);
  let topics;
  let commands;

  before(async () => {
    const { stdout } = await backdrop(['complete-values', 'topics']);
    topics = stdout.trim().split('\n').map(line => line.split('\t'));
    commands = (await backdrop(['--help'])).stdout.split('Commands:\n')[1].split('\n\n')[0]
      .split('\n').map(line => line.trim().split(/\s+/)[0]);
  });

  it('offers the words the visualizer command takes after random and label', () => {
    const { by } = valueSpecs()['visualizer:name'];
    expect(by.random.words).to.have.members([...RANDOM_GALLERIES, 'from']);
    expect(by.label.words).to.have.members(LABEL_MODES);
    const values = valueSpecs()['visualizer:value'].by;
    for (const word of values.random.words) expect(word === 'now' || randomValue(word) !== null, word).to.equal(true);
    for (const word of values['random styles'].words) expect(word === 'now' || randomValue(word, 'styles') !== null, word).to.equal(true);
    expect(values['random from'].words).to.have.members(RANDOM_FROM);
    expect(VISUALIZER_ACTIONS).to.include.members(Object.keys(by));
  });

  it('gives every value the completions offer a summary of at most 70 characters, with no final period', () => {
    expect(topics.length).to.be.above(40);
    for (const [word, summary] of topics) {
      expect(summary, `${word} has no summary (helpText.js VALUE_HELP, a row of its command, or TOPIC_HELP)`).to.not.equal('');
      expect(summary.length, word).to.be.at.most(70);
      expect(summary, word).to.not.match(/\.$/);
    }
  });

  it('prints each value\'s page in help-format v1, quickly; a command\'s name gives the command\'s help', async () => {
    const pages = topics.filter(([word]) => !commands.includes(word));
    const results = [];
    // A few at a time: each is a Node start
    for (let index = 0; index < pages.length; index += 8) {
      results.push(...await Promise.all(pages.slice(index, index + 8).map(async ([word, summary]) => ({ word, summary, ...await backdrop(['help', word]) }))));
    }
    for (const { word, summary, stdout, stderr, ms } of results) {
      expect(ms, word).to.be.below(2000);
      expect(stderr, word).to.equal('');
      const lines = stdout.split('\n');
      expect(lines[0], word).to.equal(`backdrop ${word} - ${summary}`);
      const headings = lines.filter(line => /^[A-Z][a-z ]+:$/.test(line));
      expect(headings, word).to.deep.equal(['Usage:', 'Description:', 'Examples:']);
      const examples = stdout.split('Examples:\n')[1].split('\n').filter(line => /^ {2}\S/.test(line));
      expect(examples.length, word).to.be.within(1, 5);
      for (const example of examples) expect(example, word).to.match(/^ {2}backdrop \S/);
      expect(stdout, word).to.not.include('(no summary)');
      for (const line of lines.slice(1)) expect(line.length, `${word}: ${line}`).to.be.at.most(80);
    }
  });

  it('refuses an unknown topic on stderr with a failing status', async () => {
    const error = await backdrop(['help', 'no-such-value']).then(() => null, failure => failure);
    expect(error?.code).to.equal(1);
    expect(error.stderr).to.include('Unknown help topic: no-such-value');
    expect(error.stdout).to.equal('');
  });

  it('describes every source the registry has', () => {
    expect(new SourceRegistry(makeConfig()).names()).to.deep.equal(SOURCE_NAMES);
  });
});
