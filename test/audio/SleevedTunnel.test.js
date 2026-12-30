import { expect } from 'chai';
import { EventEmitter } from 'events';
import fs from 'fs-extra';
import net from 'net';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import { PEER_SOCKET, RUNTIME_COMMAND, SleevedTunnel, freePort, tunnelArgs } from '../../src/audio/SleevedTunnel.js';
import { silentLogger } from '../helpers/fakes.js';

// Waits until check() holds, polling, up to a second: the tunnel's start awaits several steps, slower under load
const until = async check => {
  for (const deadline = Date.now() + 1000; !check() && Date.now() < deadline;) await new Promise(resolve => setTimeout(resolve, 2));
};

describe('SleevedTunnel', () => {
  let runtimeDir, children, execs, ready, up, tunnel, warnings;

  const fakeChild = () => {
    const child = new EventEmitter();
    child.stderr = new PassThrough();
    child.kill = signal => {
      child.killed = signal;
      setImmediate(() => child.emit('exit', null));
    };
    return child;
  };

  const make = (options = {}) => {
    tunnel = new SleevedTunnel({
      host: 'charon', runtimeDir,
      logger: { ...silentLogger, warn: (message, meta) => warnings.push([message, meta]) },
      spawn: (file, args) => {
        const child = fakeChild();
        children.push({ file, args, child });
        return child;
      },
      exec: async (file, args) => {
        execs.push([file, args]);
        return '/run/user/1000\n';
      },
      exists: async () => up,
      findPort: async () => 41000 + children.length,
      onReady: route => ready.push(route),
      firstDelay: 5, maxDelay: 20, pollDelay: 1, readyTimeout: 50,
      ...options
    });
    return tunnel;
  };

  beforeEach(() => {
    runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backdrop-tunnel-'));
    children = [];
    execs = [];
    ready = [];
    warnings = [];
    up = true;
  });

  afterEach(async () => {
    await tunnel?.stop();
    fs.removeSync(runtimeDir);
  });

  it('forwards the server\'s sleeved port and socket in one session, and reports where they are', async () => {
    make().start();
    await until(() => ready.length > 0);
    expect(execs).to.have.length(1);
    expect(execs[0][1].slice(-2)).to.deep.equal(['--', RUNTIME_COMMAND]);
    expect(children).to.have.length(1);
    const socket = path.join(runtimeDir, PEER_SOCKET);
    expect(children[0].args).to.deep.equal(tunnelArgs('charon', { socket, remoteSocket: '/run/user/1000/sleeve/sleeved.sock', port: 41000 }));
    expect(children[0].args).to.include.members(['-N', 'ExitOnForwardFailure=yes', `127.0.0.1:41000:127.0.0.1:6620`]);
    // Never through a shared master, which would take the forwards and let ssh exit at once
    expect(children[0].args).to.include.members(['ControlMaster=no', 'ControlPath=none']);
    expect(ready).to.deep.equal([{ url: 'http://127.0.0.1:41000/', socket }]);
  });

  it('connects again after a drop on the same local port, so the pages keep their address', async () => {
    make().start();
    await until(() => ready.length > 0);
    children[0].child.stderr.write('Connection reset\n');
    children[0].child.emit('exit', 255);
    // Waits for the reconnect rather than a fixed time, which a busy full run outlasted (2026-12-04, load 13)
    await until(() => children.length > 1 && ready.length > 1);
    expect(children).to.have.length(2);
    expect(ready.map(route => route.url)).to.deep.equal(['http://127.0.0.1:41000/', 'http://127.0.0.1:41000/']);
    expect(warnings[0][1]).to.include({ host: 'charon', reason: 'Connection reset' });
  });

  it('reports its health: up once the forwards are, down with the reason it lost them', async () => {
    let changes = 0;
    make({ onChange: () => { changes++; } });
    expect(tunnel.health()).to.deep.equal({ up: false, lastError: null });
    tunnel.start();
    await until(() => ready.length > 0);
    expect(tunnel.health()).to.deep.equal({ up: true, lastError: null });
    expect(changes).to.equal(1);
    up = false;
    children[0].child.stderr.write('Connection reset\n');
    // The line reaches the reader before the exit
    await new Promise(resolve => setImmediate(resolve));
    children[0].child.emit('exit', 255);
    expect(tunnel.health().up).to.equal(false);
    expect(tunnel.health().lastError.message).to.equal('Connection reset');
    expect(changes).to.equal(2);
  });

  it('ends a session whose forwards never come up and tries again on a new port', async () => {
    up = false;
    make().start();
    await new Promise(resolve => setTimeout(resolve, 80));
    expect(children[0].child.killed).to.equal('SIGTERM');
    expect(ready).to.be.empty;
    up = true;
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(ready.at(-1).url).to.not.equal('http://127.0.0.1:41000/');
  });

  it('starts no ssh when stopped while it looked for a port, and one only when started again meanwhile', async () => {
    let answer;
    make({ findPort: () => new Promise(resolve => { answer = resolve; }) });
    tunnel.start();
    await until(() => answer);
    await tunnel.stop();
    answer(41000);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(children).to.have.length(0);

    // Stopped and started again while the first open waits: the second open's ssh, not two
    answer = null;
    tunnel.port = null;
    tunnel.start();
    await until(() => answer);
    const first = answer;
    await tunnel.stop();
    answer = null;
    tunnel.start();
    await until(() => answer);
    first(41001);
    answer(41002);
    await until(() => children.length);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(children).to.have.length(1);
    await tunnel.stop();
  });

  it('retries when the server gives no runtime dir', async () => {
    make({ exec: async () => { execs.push('x'); return ''; } }).start();
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(children).to.be.empty;
    expect(execs.length).to.be.greaterThan(1);
    expect(warnings[0][1].reason).to.match(/runtime directory/);
  });

  it('stops the session and removes the local socket on stop, without connecting again', async () => {
    make().start();
    await until(() => ready.length > 0);
    const socket = path.join(runtimeDir, PEER_SOCKET);
    fs.writeFileSync(socket, '');
    await tunnel.stop();
    expect(children[0].child.killed).to.equal('SIGTERM');
    expect(fs.existsSync(socket)).to.be.false;
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(children).to.have.length(1);
    expect(warnings).to.be.empty;
  });

  it('finds a port free on localhost', async () => {
    const port = await freePort();
    const server = net.createServer();
    await new Promise((resolve, reject) => server.listen(port, '127.0.0.1', resolve).on('error', reject));
    server.close();
    expect(port).to.be.within(1024, 65535);
  });
});
