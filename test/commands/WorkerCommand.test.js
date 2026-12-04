import { expect } from 'chai';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { WorkerCommand } from '../../src/commands/WorkerCommand.js';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { setJsonOutput } from '../../src/utils/output.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

describe('WorkerCommand', () => {
  let db;

  beforeEach(() => {
    db = new DatabaseManager();
    db.initialize(':memory:');
  });

  afterEach(() => {
    db.close();
    setJsonOutput(false);
    process.exitCode = undefined;
  });

  it('runs the job with the accept switch and the SSH client, and stops it on SIGTERM', async () => {
    db.setSetting('offload_accept', false);
    const signals = new EventEmitter();
    let given;
    const run = options => new Promise(resolve => {
      given = options;
      options.stop.addEventListener('abort', () => resolve(1));
      signals.emit('SIGTERM');
    });
    const command = new WorkerCommand(makeConfig(), db, silentLogger, {
      run, signals, input: new PassThrough(), output: new PassThrough(),
      env: { SSH_CONNECTION: '192.168.1.223 1 192.168.1.187 22' }, resolve: async address => (address === '192.168.1.223' ? 'charon' : address)
    });
    expect(await command.run()).to.equal(1);
    expect(given.accepting).to.equal(false);
    expect(given.client).to.deep.equal({ name: 'charon', address: '192.168.1.223' });
    expect(given.stop.aborted).to.equal(true);
    expect(signals.listenerCount('SIGTERM')).to.equal(0);
  });

  it('answers hello with the accept switch', async () => {
    const output = new PassThrough();
    let text = '';
    output.on('data', chunk => { text += chunk; });
    await new WorkerCommand(makeConfig(), db, silentLogger, { version: '3.17.0', output }).run({ hello: true });
    expect(JSON.parse(text)).to.include({ event: 'hello', version: '3.17.0', accepting: true });
  });
});
