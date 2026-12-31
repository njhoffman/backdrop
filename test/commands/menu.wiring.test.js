import { expect } from 'chai';
import { spawn } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';

const index = fileURLToPath(new URL('../../src/index.js', import.meta.url));

// `backdrop menu` as index.js builds it, against stand-ins for rofi and the daemon. The menu's other tests stub the
// display and the rating it is given, so they pass whatever index.js hands it.

// A rofi whose answers are a script, one line a menu: `key K` presses K (kb-custom-N exits with 9 + N), `row N` picks row N
const ROFI = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args[0] === '-version') { console.log('Version: 1.7.5'); process.exit(0); }
fs.readFileSync(0);
const file = process.env.MENU_SCRIPT;
const [line, ...rest] = fs.readFileSync(file, 'utf8').split('\\n');
fs.writeFileSync(file, rest.join('\\n'));
const [what, value] = line.split(' ');
if (what === 'row') { console.log(value); process.exit(0); }
if (what === 'key') {
  const at = args.findIndex((arg, i) => /^-kb-custom-\\d+$/.test(arg) && args[i + 1] === value);
  if (at === -1) { fs.appendFileSync(process.env.MENU_NOTES, 'no key ' + value + '\\n'); process.exit(1); }
  console.log(0);
  process.exit(9 + Number(args[at].split('-').at(-1)));
}
process.exit(1);
`;

// A daemon that takes every request: keeps it in requests.jsonl and says it is handled
const DAEMON = `
const fs = require('fs');
const path = require('path');
const dir = process.argv[1];
const monitor = name => ({ name, width: 1920, height: 1080, x: 0, y: 0, socket: null });
const state = { pid: process.pid, control: 0, handled: [], wallpaper: false, monitors: [monitor('A'), monitor('B')] };
const write = () => { fs.writeFileSync(dir + '/state.tmp', JSON.stringify(state)); fs.renameSync(dir + '/state.tmp', dir + '/state.json'); };
process.on('SIGUSR1', () => {
  for (const file of fs.readdirSync(dir).filter(name => /^control-.*\\.json$/.test(name))) {
    fs.appendFileSync(dir + '/requests.jsonl', fs.readFileSync(path.join(dir, file), 'utf8').trim() + '\\n');
    fs.unlinkSync(path.join(dir, file));
    state.handled.push(file.slice('control-'.length, -'.json'.length));
  }
  write();
});
write();
setTimeout(() => {}, 60000);
`;

describe('backdrop menu, as the CLI builds it', function () {
  this.timeout(30000);
  let dir, env, daemon, runtime;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-wiring-'));
    runtime = path.join(dir, 'r', 'backdrop');
    await fs.ensureDir(runtime);
    const bin = path.join(dir, 'bin');
    await fs.outputFile(path.join(bin, 'rofi'), ROFI, { mode: 0o755 });
    await fs.outputFile(path.join(bin, 'notify-send'), '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$MENU_NOTES"\n', { mode: 0o755 });
    for (const name of ['i3-msg', 'xdotool']) await fs.outputFile(path.join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, DISPLAY: '', MENU_SCRIPT: path.join(dir, 'script'), MENU_NOTES: path.join(dir, 'notes'),
      XDG_CONFIG_HOME: path.join(dir, 'c'), XDG_DATA_HOME: path.join(dir, 'd'), XDG_CACHE_HOME: path.join(dir, 'k'), XDG_RUNTIME_DIR: path.join(dir, 'r') };
    await fs.outputFile(env.MENU_NOTES, '');
    daemon = spawn(process.execPath, ['-e', DAEMON, runtime], { stdio: 'ignore' });
    for (let tries = 0; tries < 100 && !await fs.pathExists(path.join(runtime, 'state.json')); tries++) await new Promise(resolve => setTimeout(resolve, 50));
  });

  afterEach(async () => {
    daemon.kill('SIGKILL');
    await fs.remove(dir);
  });

  async function menu(...script) {
    await fs.writeFile(env.MENU_SCRIPT, script.join('\n'));
    const child = spawn(process.execPath, [index, 'menu', '--monitor', 'A'], { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
    const code = await new Promise(resolve => child.on('close', resolve));
    return { code, output, notes: await fs.readFile(env.MENU_NOTES, 'utf8') };
  }

  it('turns backdrop off on the monitor highlighted in the monitor picker', async () => {
    const { code, output, notes } = await menu('key Tab', 'key b');
    expect(notes).to.equal('');
    expect(code, output).to.equal(0);
    const requests = (await fs.readFile(path.join(runtime, 'requests.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    expect(requests.map(request => request.monitor_off)).to.deep.equal([{ monitor: 'A', off: true }]);
  });

  it('plays a tag picked in the playlist menu, without an error', async () => {
    const database = new DatabaseManager();
    const file = path.join(dir, 'd', 'backdrop', 'backdrop.db');
    await fs.ensureDir(path.dirname(file));
    database.initialize(file);
    database.addMedia({ kind: 'image', source: 'local', source_id: '1', original_name: 'clouds.jpg', path: '/m/clouds.jpg', width: 3840, height: 2160 });
    database.close();
    const { code, output, notes } = await menu('key t', 'row 1');
    expect(notes).to.equal('');
    expect(code, output).to.equal(0);
    const after = new DatabaseManager();
    after.initialize(file);
    expect(after.getSetting('playlist_filter')).to.deep.include({ tag: ['clouds'] });
    after.close();
  });
});
