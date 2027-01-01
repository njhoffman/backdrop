import { expect } from 'chai';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import sinon from 'sinon';
import { RelayPipe, outputDelay, recordCommand, relayModules } from '../../src/audio/RelayPipe.js';

const MODULES_WITH_SINK = '12\tmodule-null-sink\tsink_name=backdrop_relay sink_properties=device.description=x\t\n13\tmodule-remap-source\tmaster=x\t\n';

describe('RelayPipe', () => {
  let children, calls, modules, clock, warnings;
  const exec = async (file, args) => {
    calls.push(args.join(' '));
    if (args[0] === 'list') return modules;
    if (args[0] === 'load-module') modules = MODULES_WITH_SINK;
    if (args[0] === 'unload-module') modules = '';
    return '';
  };
  const spawn = (file, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = signal => { child.killed = signal; };
    children.push({ file, args, child });
    return child;
  };
  const pipe = () => new RelayPipe({
    host: 'charon', exec, spawn, firstDelay: 100, maxDelay: 300, now: () => clock.now,
    logger: { info() {}, debug() {}, warn: (message, meta) => warnings.push([message, meta]) }
  });

  beforeEach(() => {
    children = [];
    calls = [];
    modules = '';
    warnings = [];
    clock = sinon.useFakeTimers();
  });

  afterEach(() => clock.restore());

  it('finds its own null sink among the modules', () => {
    expect(relayModules(MODULES_WITH_SINK)).to.deep.equal(['12']);
    expect(relayModules('14\tmodule-null-sink\tsink_name=backdrop_relay_other\t\n')).to.deep.equal([]);
    expect(relayModules('')).to.deep.equal([]);
  });

  it('records the monitor of the server sink with a short latency', () => {
    expect(recordCommand("bluez_output.AC'BF.1")).to.equal(
      "exec parec -d 'bluez_output.AC'\\''BF.1.monitor' --format=s16le --rate=48000 --channels=2 --latency-msec=20"
    );
  });

  it('makes the sink, then pipes ssh parec into pacat on it', async () => {
    const relay = pipe();
    await relay.start('bluez_output.1');
    expect(calls.find(call => call.startsWith('load-module'))).to.match(/^load-module module-null-sink sink_name=backdrop_relay /);
    expect(children.map(child => child.file)).to.deep.equal(['ssh', 'pacat']);
    const ssh = children[0].args;
    expect(ssh).to.include.members(['-T', 'BatchMode=yes', 'charon', '--']);
    expect(ssh.at(-1)).to.equal(recordCommand('bluez_output.1'));
    expect(children[1].args).to.include.members(['--playback', '-d', 'backdrop_relay', '--latency-msec=20']);

    // Bytes from ssh reach pacat
    const received = [];
    children[1].child.stdin.on('data', chunk => received.push(String(chunk)));
    children[0].child.stdout.write('pcm!');
    await clock.tickAsync(1);
    expect(received.join('')).to.equal('pcm!');
  });

  it('reads how late a sink\'s speakers play from PipeWire, as time, samples or blocks', () => {
    const dump = (...latency) => JSON.stringify([{ info: { params: { Latency: latency } } }]);
    const bluetooth = { direction: 'Input', minQuantum: 0, minRate: 0, minNs: 141167799, maxNs: 141167799 };
    expect(outputDelay(dump(bluetooth, { direction: 'Output', minNs: 9e9 }))).to.equal(141);
    expect(outputDelay(dump({ direction: 'Input', minQuantum: 1, minRate: 480, minNs: 0 }))).to.equal(31);
    for (const nothing of ['', '[]', 'not json', dump()]) expect(outputDelay(nothing)).to.equal(null);
  });

  it('aims at the delay of the server\'s speakers and the offset, which moves it at once', async () => {
    let changes = 0;
    const relay = new RelayPipe({
      host: 'charon', spawn, offset: -20, now: () => clock.now, logger: { info() {}, debug() {}, warn() {} }, onChange: () => { changes++; },
      exec: async (file, args) => {
        if (file !== 'ssh') return exec(file, args);
        calls.push(args.at(-1));
        return JSON.stringify([{ info: { params: { Latency: [{ direction: 'Input', minNs: 141e6 }] } } }]);
      }
    });
    expect(relay.health()).to.include({ lagMs: null, targetMs: 0, speakersMs: null });
    await relay.start('bluez_output.1');
    await clock.tickAsync(1);
    expect(calls).to.include("exec pw-dump 'bluez_output.1'");
    expect(relay.health()).to.include({ targetMs: 121, speakersMs: 141 });
    expect(relay.gate.target).to.equal(121);
    const before = changes;
    relay.setOffset(40);
    expect(relay.gate.target).to.equal(181);
    expect(children).to.have.length(2);
    expect(changes).to.equal(before + 1);

    // The lag reaches audio.json when it has moved
    relay.gate.lag = 180;
    await clock.tickAsync(5000);
    relay.gate.lag = 185;
    await clock.tickAsync(5000);
    expect(changes).to.equal(before + 2);
    await relay.stop();
    relay.gate.lag = 400;
    await clock.tickAsync(10_000);
    expect(changes).to.equal(before + 3);
  });

  it('records and plays the rate and channels it is given, the same at both ends', async () => {
    const relay = new RelayPipe({ host: 'charon', exec, spawn, rate: 24000, channels: 1, logger: { info() {}, debug() {}, warn() {} } });
    await relay.start('a');
    expect(children[0].args.at(-1)).to.equal("exec parec -d 'a.monitor' --format=s16le --rate=24000 --channels=1 --latency-msec=20");
    expect(children[1].args.slice(-4)).to.deep.equal(['--format=s16le', '--rate=24000', '--channels=1', '--latency-msec=20']);
    expect(recordCommand('a')).to.include('--rate=48000 --channels=2');
  });

  it('keeps a sink a killed daemon left, and starts again on a new sink only when it moves', async () => {
    modules = MODULES_WITH_SINK;
    const relay = pipe();
    await relay.start('a');
    await relay.start('a');
    expect(calls.filter(call => call.startsWith('load-module'))).to.be.empty;
    expect(children).to.have.length(2);
    await relay.start('b');
    expect(children).to.have.length(4);
    expect(children[0].child.killed).to.equal('SIGTERM');
    expect(children[2].args.at(-1)).to.equal(recordCommand('b'));
  });

  it('starts again after the pipe ends, waiting longer each time', async () => {
    const relay = pipe();
    await relay.start('a');
    children[0].child.emit('exit', 255);
    expect(children[1].child.killed).to.equal('SIGTERM');
    await clock.tickAsync(99);
    expect(children).to.have.length(2);
    await clock.tickAsync(1);
    expect(children).to.have.length(4);
    children[3].child.emit('exit', 1);
    await clock.tickAsync(199);
    expect(children).to.have.length(4);
    await clock.tickAsync(1);
    expect(children).to.have.length(6);
    expect(warnings.map(([message]) => message)).to.deep.equal(['Audio relay ended, starting it again', 'Audio relay ended, starting it again']);
  });

  it('makes the sink again when the sound server here lost it, and says so', async () => {
    let made = 0;
    const relay = new RelayPipe({
      host: 'charon', exec, spawn, firstDelay: 100, maxDelay: 300, now: () => clock.now, onSinkMade: () => { made++; },
      logger: { info() {}, debug() {}, warn: (message, meta) => warnings.push([message, meta]) }
    });
    await relay.start('a');
    expect(made).to.equal(0);
    // pipewire-pulse restarted: the null sink is gone, and pacat with it
    modules = '';
    children[1].child.emit('exit', 1);
    await clock.tickAsync(100);
    expect(children).to.have.length(4);
    expect(calls.filter(call => call.startsWith('load-module'))).to.have.length(2);
    expect(made).to.equal(1);
    // An end with the sink still there makes nothing
    children[3].child.emit('exit', 1);
    await clock.tickAsync(200);
    expect(children).to.have.length(6);
    expect(made).to.equal(1);
  });

  it('reports its health: up, the restarts and the last reason it ended, telling each change', async () => {
    let changes = 0;
    const relay = new RelayPipe({
      host: 'charon', exec, spawn, firstDelay: 100, maxDelay: 300, now: () => clock.now, onChange: () => { changes++; },
      logger: { info() {}, debug() {}, warn() {}, error() {} }
    });
    const quiet = { lagMs: null, targetMs: 0, speakersMs: null, droppedMs: 0 };
    expect(relay.health()).to.deep.equal({ up: false, restarts: 0, lastError: null, since: null, ...quiet });
    await relay.start('a');
    expect(relay.health()).to.deep.equal({ up: true, restarts: 0, lastError: null, since: new Date(0).toISOString(), ...quiet });
    expect(changes).to.equal(1);
    await clock.tickAsync(500);
    children[0].child.emit('exit', 255);
    expect(relay.health()).to.deep.equal({ up: false, restarts: 1, lastError: { at: new Date(500).toISOString(), message: 'ssh ended (255)' }, since: null, ...quiet });
    expect(changes).to.equal(2);
    await clock.tickAsync(100);
    expect(relay.health()).to.include({ up: true, restarts: 1 });
    expect(relay.health().since).to.equal(new Date(600).toISOString());
    expect(changes).to.equal(3);
    await relay.stop();
    expect(relay.health().up).to.equal(false);
    expect(changes).to.equal(4);
    // A new start counts afresh
    await relay.start('a');
    expect(relay.health()).to.include({ up: true, restarts: 0, lastError: null });
    children.at(-1).child.emit('error', Object.assign(new Error('spawn pacat ENOENT'), { code: 'ENOENT' }));
    expect(relay.health()).to.include({ up: false, restarts: 0 });
    expect(relay.health().lastError.message).to.equal('pacat is not installed');
  });

  it('gives up while pacat or ssh is missing, rather than log into the peer every 30 s', async () => {
    const errors = [];
    const relay = new RelayPipe({
      host: 'charon', exec, spawn, firstDelay: 100, maxDelay: 300, now: () => clock.now,
      logger: { info() {}, debug() {}, warn() {}, error: message => errors.push(message) }
    });
    await relay.start('a');
    children[1].child.emit('error', Object.assign(new Error('spawn pacat ENOENT'), { code: 'ENOENT' }));
    expect(children[0].child.killed).to.equal('SIGTERM');
    await clock.tickAsync(1000);
    expect(children).to.have.length(2);
    expect(errors).to.deep.equal(['Audio relay cannot run: a program is missing']);
    // A new sink (the server's player moved) tries again
    await relay.start('b');
    expect(children).to.have.length(4);
  });

  it('starts again quickly after a stop, however long its last wait had grown', async () => {
    const relay = pipe();
    await relay.start('a');
    for (const wait of [100, 200, 300]) {
      children.at(-1).child.emit('exit', 255);
      await clock.tickAsync(wait);
    }
    await relay.stop();
    await relay.start('a');
    const before = children.length;
    children.at(-1).child.emit('exit', 255);
    await clock.tickAsync(100);
    expect(children.length).to.equal(before + 2);
    await relay.stop();
  });

  it('leaves no sink behind when it is stopped while a restart is making one', async () => {
    let made = null;
    const relay = new RelayPipe({ host: 'charon', spawn, firstDelay: 100, now: () => clock.now, logger: { info() {}, debug() {}, warn() {} },
      exec: async (file, args) => {
        if (args[0] === 'load-module' && children.length) await new Promise(resolve => { made = resolve; });
        return exec(file, args);
      } });
    await relay.start('a');
    modules = '';
    children[1].child.emit('exit', 1);
    await clock.tickAsync(100);
    const stopped = relay.stop();
    await clock.tickAsync(1);
    made();
    await stopped;
    expect(modules).to.equal('');
    expect(children).to.have.length(2);
  });

  it('stops the pipe and removes the sink, starting nothing after', async () => {
    const relay = pipe();
    await relay.start('a');
    await relay.stop();
    expect(children.every(child => child.child.killed === 'SIGTERM')).to.be.true;
    expect(calls.at(-1)).to.equal('unload-module 12');
    children[0].child.emit('exit', null);
    await clock.tickAsync(1000);
    expect(children).to.have.length(2);
    expect(warnings).to.be.empty;
  });
});
