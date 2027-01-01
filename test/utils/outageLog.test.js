import { expect } from 'chai';
import { OutageLog } from '../../src/utils/outageLog.js';

describe('OutageLog', () => {
  it('warns of each reason once until it works again, and says when it does', () => {
    const lines = [];
    const logger = Object.fromEntries(['debug', 'info', 'warn'].map(level => [level, (message, details) => lines.push([level, message, details.why])]));
    const log = new OutageLog(logger, { lost: 'lost', back: 'back' });
    log.up({});
    expect(log.lasting).to.equal(false);
    for (const why of ['off', 'off', 'refused', 'off']) log.down(why, { why });
    expect(log.lasting).to.equal(true);
    log.up({});
    log.up({});
    log.down('off', { why: 'off' });
    expect(lines).to.deep.equal([
      ['warn', 'lost', 'off'], ['debug', 'lost', 'off'], ['warn', 'lost', 'refused'], ['debug', 'lost', 'off'], ['info', 'back', undefined], ['warn', 'lost', 'off']
    ]);
  });
});
