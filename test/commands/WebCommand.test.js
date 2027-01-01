import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { WebCommand, address } from '../../src/commands/WebCommand.js';
import { webHandoffPath, webPath } from '../../src/display/runtimeFiles.js';
import { leaveHandoff, takeHandoff } from '../../src/web/info.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

// Waits until check holds, as run() reaches the point the test looks at in its own time (a fixed 20 ms wait failed
// under load)
async function until(check, ms = 5000) {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the web command');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

describe('WebCommand', () => {
  let dir, db, config, lines, servers, stop;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-webcmd-'));
    config = makeConfig({ 'paths.runtime': path.join(dir, 'run') });
    db = new DatabaseManager();
    db.initialize(':memory:');
    lines = [];
    sinon.stub(console, 'log').callsFake(line => lines.push(line));
    sinon.stub(console, 'error').callsFake(line => lines.push(line));
    servers = [];
  });

  afterEach(async () => {
    sinon.restore();
    db.close();
    await fs.remove(dir);
  });

  // The server stands in with the port it was asked for, or busy's port when that one is taken
  function command({ busy = null, alive = () => false, opened = [], journal = false } = {}) {
    let release;
    stop = () => release();
    return new WebCommand(config, db, silentLogger, {
      alive, journal,
      open: url => opened.push(url),
      until: () => new Promise(resolve => { release = resolve; }),
      createServer: options => {
        const server = { options, closed: false, listen: async port => (port === busy ? 40000 : port), close: async () => { server.closed = true; } };
        servers.push(server);
        return server;
      }
    });
  }

  it('serves on web.port, records itself while it runs and removes the record on stop', async () => {
    const running = command().run();
    await until(() => lines.some(line => String(line).includes('token=')));
    const info = await fs.readJson(webPath(config.get().paths.runtime));
    expect(info).to.include({ pid: process.pid, port: 7737 });
    expect(info.token).to.equal(servers[0].options.token);
    expect((await fs.stat(webPath(config.get().paths.runtime))).mode & 0o777).to.equal(0o600);
    expect(lines.at(-1)).to.equal(address(7737, info.token));
    expect(servers[0].options.rating.control).to.equal(servers[0].options.display.control);

    stop();
    expect(await running).to.equal(7737);
    expect(servers[0].closed).to.equal(true);
    expect(await fs.pathExists(webPath(config.get().paths.runtime))).to.equal(false);
  });

  it('goes on with the token and port of the server a restart ended, once and not for long', async () => {
    const { runtime } = config.get().paths;
    await fs.ensureDir(runtime);
    const token = 't'.repeat(32);
    await leaveHandoff(runtime, { token, port: 7800, pid: 1 });
    expect((await fs.stat(webHandoffPath(runtime))).mode & 0o777).to.equal(0o600);
    const running = command().run();
    await until(() => lines.some(line => String(line).includes('token=')));
    expect(lines.at(-1)).to.equal(address(7800, token));
    expect(servers[0].options.token).to.equal(token);
    stop();
    await running;
    expect(await takeHandoff(runtime), 'taken').to.equal(null);
    await leaveHandoff(runtime, { token, port: 7800 }, Date.now() - 61_000);
    expect(await takeHandoff(runtime), 'too old').to.equal(null);
    for (const wrong of [{ token: 'short', port: 7800 }, { port: 7800 }]) {
      await leaveHandoff(runtime, wrong);
      expect(await takeHandoff(runtime)).to.equal(null);
    }
  });

  it('keeps the token out of what it prints under systemd, whose journal others may read, but opens with it', async () => {
    const opened = [];
    const running = command({ journal: true, opened }).run({ open: true });
    await until(() => lines.some(line => String(line).includes('Serving the web interface')));
    expect(lines.join('\n')).to.not.include('token=');
    expect(lines.join('\n')).to.include('http://127.0.0.1:7737/');
    expect(opened[0]).to.include('token=');
    stop();
    await running;
    await fs.outputJson(webPath(config.get().paths.runtime), { pid: 1, port: 7737, token: 'abc' });
    await command({ alive: pid => pid === 1, journal: true }).run();
    expect(lines.at(-1)).to.include('at http://127.0.0.1:7737/').and.not.include('abc');
  });

  it('says when the port was taken and which one it uses', async () => {
    const running = command({ busy: 8000 }).run({ port: '8000' });
    await until(() => lines.some(line => String(line).includes('token=')));
    expect(lines.join('\n')).to.include('Port 8000 is taken; serving on 40000 instead');
    stop();
    expect(await running).to.equal(40000);
  });

  it('prints the running server\'s address instead of starting another', async () => {
    await fs.outputJson(webPath(config.get().paths.runtime), { pid: 1, port: 7737, token: 'abc' });
    expect(await command({ alive: pid => pid === 1 }).run()).to.equal(null);
    expect(lines.at(-1)).to.include('Already serving (pid 1) at http://127.0.0.1:7737/?token=abc');
    expect(servers).to.deep.equal([]);
  });

  it('opens the page with --open: its own, or the running server\'s', async () => {
    const opened = [];
    const running = command({ opened }).run({ open: true });
    await until(() => opened.length > 0);
    const { token } = await fs.readJson(webPath(config.get().paths.runtime));
    expect(opened).to.deep.equal([address(7737, token)]);
    expect(servers[0].options).to.include.keys('stats', 'doctor', 'settings', 'library', 'visualizer');
    stop();
    await running;

    await fs.outputJson(webPath(config.get().paths.runtime), { pid: 1, port: 8000, token: 'abc' });
    await command({ alive: pid => pid === 1, opened }).run({ open: true });
    expect(opened.at(-1)).to.equal('http://127.0.0.1:8000/?token=abc');
  });

  it('refuses a port out of range', async () => {
    let caught;
    try { await command().run({ port: '70000' }); } catch (error) { caught = error; }
    expect(caught.message).to.include('Invalid port: 70000');
  });
});
