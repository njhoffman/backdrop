import { expect } from 'chai';
import { select } from '@inquirer/prompts';
import { PassThrough } from 'stream';
import { ask } from '../../src/utils/prompts.js';

describe('ask', () => {
  const failure = name => Object.assign(new Error(name), { name });

  it('passes the options to the prompt and returns its answer', async () => {
    expect(await ask(async options => options.message, { message: 'Action:' })).to.equal('Action:');
  });

  it('answers null on Ctrl-C and rethrows every other error', async () => {
    expect(await ask(async () => { throw failure('ExitPromptError'); }, {})).to.equal(null);
    const error = await ask(async () => { throw failure('ValidationError'); }, {}).catch(caught => caught);
    expect(error.name).to.equal('ValidationError');
  });

  // The package itself on a terminal stream: an upgrade that names its Ctrl-C error otherwise would crash every prompt
  describe('with @inquirer/prompts', () => {
    const prompt = keys => {
      const input = new PassThrough();
      const output = new PassThrough();
      output.isTTY = true;
      output.resume();
      const answer = ask(options => select(options, { input, output }), { message: 'Action:', choices: [{ value: 'keep' }, { value: 'skip' }] });
      setTimeout(() => input.write(keys), 50);
      return answer;
    };

    it('answers the entry picked with the arrows', async () => {
      expect(await prompt('\x1b[B\r')).to.equal('skip');
    });

    it('answers null on Ctrl-C', async () => {
      expect(await prompt('\x03')).to.equal(null);
    });
  });
});
