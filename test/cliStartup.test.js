import { expect } from 'chai';
import { execFileSync } from 'child_process';
import fs from 'fs';
import { fileURLToPath } from 'url';

const index = fileURLToPath(new URL('../src/index.js', import.meta.url));

describe('the CLI\'s startup', () => {
  it('loads no command before one runs', () => {
    const imports = [...fs.readFileSync(index, 'utf8').matchAll(/^import .* from '(\..*)';$/gm)].map(match => match[1]);
    expect(imports.filter(file => /Command\.js$|\/services\/|Daemon\.js$/.test(file))).to.deep.equal([]);
  });

  it('runs commands loaded that way', function () {
    // Three processes, slow to start on a busy machine
    this.timeout(60000);
    const run = (...args) => execFileSync(process.execPath, [index, ...args], { encoding: 'utf8', timeout: 20000, stdio: 'pipe' });
    expect(run('mode')).to.match(/\S/);
    expect(run('completion', 'zsh')).to.contain('backdrop');
    expect(run('man', '1')).to.contain('.TH');
  });
});
