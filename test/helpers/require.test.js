import { expect } from 'chai';
import { canRun, requiredGroups } from './require.js';

describe('BACKDROP_REQUIRE', () => {
  const added = [];
  const run = (group, required, conditions = {}) => {
    added.length = 0;
    return canRun(group, ['mpv', 'rofi'], conditions, { required, test: (name, fn) => added.push({ name, fn }), has: name => name === 'mpv' });
  };

  it('leaves a group that cannot run to skip itself, unless it is required: then one test fails naming what is missing', () => {
    expect(run('rofi', [])).to.equal(false);
    expect(added).to.deep.equal([]);
    expect(run('rofi', ['rofi'], { 'a display': false })).to.equal(false);
    expect(added).to.have.length(1);
    expect(added[0].fn).to.throw('missing: rofi, a display');
  });

  it('reads the names, refusing one that is no group', () => {
    expect(requiredGroups(' mpv, rofi,')).to.deep.equal(['mpv', 'rofi']);
    expect(requiredGroups('')).to.deep.equal([]);
    expect(() => requiredGroups('mpv,rofl')).to.throw('names no group of tests: rofl');
  });
});
