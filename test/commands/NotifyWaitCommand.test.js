import { expect } from 'chai';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { NotifyWaitCommand } from '../../src/commands/NotifyWaitCommand.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';
import { notifications } from '../helpers/setup.js';

describe('NotifyWaitCommand', () => {
  // A notify-send that prints its id, then the action picked (or nothing when closed), and exits
  const fakeSpawn = (lines, code = 0) => (file, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.kill = () => {};
    child.args = args;
    setImmediate(() => {
      child.stdout.write(lines.join(''));
      setImmediate(() => child.emit('exit', code));
    });
    return child;
  };

  const make = (lines, service, code) => {
    const written = [];
    const command = new NotifyWaitCommand(makeConfig(), null, silentLogger, { spawn: fakeSpawn(lines, code), service, write: text => written.push(text) });
    return { command, written };
  };

  it('passes the id on and keeps or skips the item on its monitor, only while it still plays', async () => {
    const calls = [];
    const service = { keep: async (rating, options) => calls.push(['keep', rating, options]), skip: async options => calls.push(['skip', options]) };
    const kept = make(['17\n', 'keep\n'], service);
    expect(await kept.command.run(['--', 'a', 'b'], { monitor: 'DP-1', media: '5' })).to.equal('keep');
    expect(kept.written).to.deep.equal(['17\n']);
    expect(await make(['18\n', 'skip\n'], service).command.run([], { monitor: 'HDMI-1', media: '6' })).to.equal('skip');
    expect(calls).to.deep.equal([['keep', 1, { monitor: 'DP-1', expect: 5 }], ['skip', { monitor: 'HDMI-1', expect: 6 }]]);
  });

  it('does nothing when the notification closes unanswered, and notifies when the rating fails', async () => {
    const service = { keep: async () => { throw new Error('#5 no longer plays on DP-1'); } };
    expect(await make(['19\n'], service).command.run([], { monitor: 'DP-1', media: '5' })).to.equal(null);
    notifications.length = 0;
    await make(['20\n', 'keep\n'], service).command.run([], { monitor: 'DP-1', media: '5' });
    expect(notifications.at(-1).at(-1)).to.include('Keep from the notification: #5 no longer plays on DP-1');
  });
});
