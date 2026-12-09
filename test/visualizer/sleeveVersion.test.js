import { expect } from 'chai';
import { pageSleeveVersion, readInstalledSleeve, sleeveCommand } from '../../src/visualizer/sleeveVersion.js';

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
});
