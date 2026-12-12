import { expect } from 'chai';
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import { fileURLToPath } from 'url';

const index = fileURLToPath(new URL('../src/index.js', import.meta.url));

describe('the CLI\'s startup', () => {
  it('loads no command before one runs', () => {
    const imports = [...fs.readFileSync(index, 'utf8').matchAll(/^import .* from '(\..*)';$/gm)].map(match => match[1]);
    expect(imports.filter(file => /Command\.js$|\/services\/|Daemon\.js$/.test(file))).to.deep.equal([]);
  });

  it('reaches no daemon code from what every control command loads (DisplayControl and its imports)', () => {
    const seen = new Set();
    const walk = file => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const [, spec] of fs.readFileSync(file, 'utf8').matchAll(/^import [^;]*? from '(\.[^']+)';$/gms)) {
        walk(fileURLToPath(new URL(spec, `file://${file}`)));
      }
    };
    walk(fileURLToPath(new URL('../src/display/DisplayControl.js', import.meta.url)));
    expect([...seen].filter(file => file.endsWith('/display/Daemon.js'))).to.deep.equal([]);
  });

  it('runs commands loaded that way', function () {
    // Three processes, slow to start on a busy machine
    this.timeout(60000);
    const run = (...args) => execFileSync(process.execPath, [index, ...args], { encoding: 'utf8', timeout: 20000, stdio: 'pipe' });
    expect(run('mode')).to.match(/\S/);
    expect(run('completion', 'zsh')).to.contain('backdrop');
    expect(run('man', '1')).to.contain('.TH');
  });

  it('refuses --json with --line as a usage error, before the command runs', function () {
    this.timeout(30000);
    const result = spawnSync(process.execPath, [index, 'current', '--json', '--line'], { encoding: 'utf8', timeout: 20000 });
    expect(result.status).to.equal(1);
    expect(result.stderr).to.contain('error: --json cannot be combined with --line or --header');
    expect(result.stderr).to.not.contain('Application error');
    expect(result.stderr).to.not.match(/\n\s+at /);
  });
});
