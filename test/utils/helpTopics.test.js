import { expect } from 'chai';
import { execFile } from 'child_process';
import path from 'path';
import { promisify } from 'util';
import { SourceRegistry } from '../../src/sources/SourceRegistry.js';
import { SOURCE_NAMES, valueSpecs } from '../../src/utils/helpTopics.js';
import { VISUALIZER_ACTIONS } from '../../src/commands/actions.js';
import { LABEL_MODES } from '../../src/config/schema.js';
import { RANDOM_FROM, RANDOM_GALLERIES, randomValue } from '../../src/visualizer/random.js';
import { LOOKS } from '../../src/library/looks.js';
import { MEASURES, parseWhere } from '../../src/library/where.js';
import { FILTER_EXAMPLES, MEASURE_EXAMPLES, conditionExamples, conditionStarts, filterPage, filterWords } from '../../src/library/filterHelp.js';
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

  it('has a page for every look, measure and color, whose conditions all check out', () => {
    expect(topics.map(([word]) => word)).to.include.members([...Object.keys(LOOKS).map(name => `look:${name}`), 'brightness', 'teal', 'dark']);
    expect(MEASURE_EXAMPLES).to.have.all.keys(Object.keys(MEASURES));
    for (const [condition, text] of conditionExamples()) {
      expect(() => parseWhere(condition), condition).to.not.throw();
      expect(text, condition).to.match(/^[A-Z].*[^.]$/);
    }
    const commands = [...FILTER_EXAMPLES, ...filterWords().flatMap(word => filterPage(word).examples)].map(([example]) => example).filter(example => example.includes('--where'));
    for (const example of commands) {
      const given = [...example.split('--save')[0].matchAll(/"([^"]+)"|--where ([^" ]+)/g)].map(match => match[1] ?? match[2]);
      expect(given, example).to.not.be.empty;
      for (const condition of given) expect(() => parseWhere(condition), example).to.not.throw();
    }
    // What the completions offer for --where has the page of its first word
    for (const [text] of [...conditionStarts(), ...conditionExamples()]) expect(filterPage(text), text).to.include.keys('summary', 'usage');
    expect([filterPage('dark blue>30%').name, filterPage('motion<0.005').name]).to.deep.equal(['dark', 'motion']);
    // dark alone is the measure, never shown as the color
    expect(filterPage('dark').examples.map(([example]) => example)).to.deep.equal(['backdrop next --where dark>50%', 'backdrop next --where "dark blue>20%"'].map(text => text.replace('dark>50%', '"dark>50%"')));
    for (const text of ['look:nope', 'look:', 'nope', 'nope<3', '']) expect(filterPage(text), text).to.equal(null);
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
