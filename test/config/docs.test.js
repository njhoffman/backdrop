import { expect } from 'chai';
import fs from 'fs';
import path from 'path';
import YAML from 'yaml';
import { ConfigManager } from '../../src/config/ConfigManager.js';

const root = path.resolve(import.meta.dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// The leaves of a config as { 'display.order': 'random' }; empty objects are leaves
function leaves(value, keys = []) {
  return Object.entries(value).flatMap(([key, each]) => (each && typeof each === 'object' && !Array.isArray(each) && Object.keys(each).length
    ? leaves(each, [...keys, key])
    : [[[...keys, key], each]]));
}

// The reference documents follow the code: a new setting, path or --json needs its line there
describe('the reference documents', () => {
  it('give every setting with its default in docs/specs/config.md', () => {
    const documented = YAML.parse(/```yaml\n(sources:[\s\S]*?)```/.exec(read('docs/specs/config.md'))[1]);
    for (const [keys, value] of leaves(new ConfigManager().getUserDefaults())) {
      const name = keys.join('.');
      const parent = keys.slice(0, -1).reduce((each, key) => each?.[key], documented);
      expect(parent, name).to.be.an('object').that.has.property(keys.at(-1));
      expect(parent[keys.at(-1)], name).to.deep.equal(value);
    }
  });

  it('give every path with its default in config.md and the man page', () => {
    const spec = read('docs/specs/config.md');
    const man = read('share/man/man5/backdrop-config.5');
    const paths = new ConfigManager().getDefaultPaths();
    const bases = [[process.env.XDG_DATA_HOME, '$XDG_DATA_HOME'], [process.env.XDG_CACHE_HOME, '$XDG_CACHE_HOME'], [process.env.XDG_RUNTIME_DIR, '$XDG_RUNTIME_DIR']];
    for (const [key, file] of Object.entries(paths)) {
      const base = bases.find(([dir]) => file.startsWith(`${dir}/`));
      expect(base, file).to.be.an('array');
      const written = file.replace(base[0], base[1]);
      expect(spec, key).to.include(`| \`${key}\` | \`${written}\``);
      expect(man, key).to.include(`paths.${key}`).and.include(written);
    }
  });

  it('describe the --json of every command that has it in docs/specs/json.md', () => {
    const rows = read('docs/specs/json.md').split('## Commands')[1].split('\n').filter(line => line.startsWith('| `')).map(line => line.split(' | ')[0]);
    // The man page, generated from the command tree, starts each command's part with its bold name
    const page = read('share/man/man1/backdrop.1').split('.SH COMMANDS')[1].split('\n.SH ')[0];
    const commands = page.split(/^\\fBbackdrop\\fR \\fB/m).slice(1).filter(part => part.includes('\n\\fB\\-\\-json\\fR'))
      .map(part => part.split('\\fR')[0].replace(/\\/g, ''));
    expect(commands).to.include.members(['copies', 'audio', 'status']);
    for (const command of commands) expect(rows.some(row => new RegExp(`\`${command}[ \`]`).test(row)), command).to.equal(true);
  });
});
