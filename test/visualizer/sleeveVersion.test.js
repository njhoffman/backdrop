import { expect } from 'chai';
import { pageSleeveVersion, readInstalledSleeve, readStyleDefaults, sleeveCommand } from '../../src/visualizer/sleeveVersion.js';

describe('sleeveVersion', () => {
  it('takes the configured sleeve command from the section, an instance or a preset, else sleeve', () => {
    expect(sleeveCommand({})).to.equal('sleeve');
    expect(sleeveCommand({ sleeve: { command: '/opt/sleeve/bin/sleeve' } })).to.equal('/opt/sleeve/bin/sleeve');
    expect(sleeveCommand({ instances: [{ name: 'bars' }, { name: 'lyrics', engine: 'sleeve', sleeve: { command: ' ~/src/sleeve ' } }] })).to.equal('~/src/sleeve');
    expect(sleeveCommand({ presets: { lyrics: { instances: [{ engine: 'sleeve', sleeve: { command: 'sleeve-dev' } }] } } })).to.equal('sleeve-dev');
  });

  it('reads that sleeve\'s version, null without one', async () => {
    const asked = [];
    const exec = (file, args, options, done) => { asked.push(file); done(file === 'missing' ? new Error('ENOENT') : null, '0.88.1\n'); };
    expect(await readInstalledSleeve('/opt/sleeve', { exec })).to.equal('0.88.1');
    expect(await readInstalledSleeve('missing', { exec })).to.equal(null);
    expect(asked).to.deep.equal(['/opt/sleeve', 'missing']);
  });

  it('gates on the older of the installed sleeve and the sleeved the daemon follows', async () => {
    const exec = version => (file, args, options, done) => done(version ? null : new Error('ENOENT'), `${version}\n`);
    const state = sleevedVersion => async () => ({ visualizer: { sleevedVersion } });
    expect(await pageSleeveVersion({}, '/run', { exec: exec('0.88.0'), readStateFile: state('0.80.1') })).to.equal('0.80.1');
    expect(await pageSleeveVersion({}, '/run', { exec: exec('0.79.0'), readStateFile: state('0.80.1') })).to.equal('0.79.0');
    expect(await pageSleeveVersion({}, '/run', { exec: exec('0.88.0'), readStateFile: async () => { throw new Error('ENOENT'); } })).to.equal('0.88.0');
    expect(await pageSleeveVersion({}, '/run', { exec: exec(null), readStateFile: state('0.80.1') })).to.equal('0.80.1');
  });

  it('reads sleeve\'s style defaults from 0.102.0, null before it, on a failure or for output not an object', async () => {
    const asked = [];
    const exec = says => (file, args, options, done) => { asked.push([file, ...args]); return says instanceof Error ? done(says) : done(null, says); };
    expect(await readStyleDefaults('sleeve', '0.101.0', { exec: exec('{}') })).to.equal(null);
    expect(asked).to.deep.equal([]);
    expect(await readStyleDefaults('/opt/sleeve', '0.102.0', { exec: exec('{ "--art-opacity": "0.6" }') })).to.deep.equal({ '--art-opacity': '0.6' });
    expect(asked).to.deep.equal([['/opt/sleeve', 'styles', '--json']]);
    expect(await readStyleDefaults('sleeve', '0.103.0', { exec: exec(new Error('no such command')) })).to.equal(null);
    expect(await readStyleDefaults('sleeve', '0.103.0', { exec: exec('[1]') })).to.equal(null);
    expect(await readStyleDefaults('sleeve', '0.103.0', { exec: exec('not json') })).to.equal(null);
  });
});
