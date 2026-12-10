import { expect } from 'chai';
import { execFileSync } from 'child_process';
import { settlesWithin } from '../../src/utils/wait.js';

describe('settlesWithin', () => {
  it('says whether the promise settled in time', async () => {
    expect(await settlesWithin(Promise.resolve(), 1000)).to.equal(true);
    expect(await settlesWithin(new Promise(() => {}), 5)).to.equal(false);
  });

  it('leaves no timer to keep the process from exiting', function () {
    this.timeout(15000);
    const url = new URL('../../src/utils/wait.js', import.meta.url).href;
    const script = `import { settlesWithin } from '${url}'; await settlesWithin(Promise.resolve(), 60000);`;
    execFileSync(process.execPath, ['--input-type=module', '-e', script], { timeout: 10000 });
  });
});
