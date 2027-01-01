import { OutageLog } from '../utils/outageLog.js';
import { RELAY_SINK } from './streams.js';

// The client's end of the relay: the server's music over SSH into a null sink here, whose monitor the visualizer
// reads. `parec` on the server records the monitor of the sink its player plays on; `pacat` here plays it into
// RELAY_SINK, which has no speakers, so nothing sounds twice. Both ask for a 20 ms latency: without it parec hands
// over 2-second fragments. A pipe that ends (the server's sound server restarting, the network dropping) starts
// again after a delay that doubles up to maxDelay, and back at the first once one has run for a minute.
// audio_relay.rate and channels make the stream lighter for a slow link: 48 kHz stereo s16le is about 1.5 Mbit/s,
// 24 kHz mono a quarter of it, which a visualizer's bars hardly show.

export const RATES = [48000, 44100, 32000, 24000, 16000];
export const CHANNELS = [2, 1];

// What parec and pacat both take for the stream
export function streamFormat({ rate = 48000, channels = 2 } = {}) {
  return ['--format=s16le', `--rate=${rate}`, `--channels=${channels}`, '--latency-msec=20'];
}

export const FORMAT = streamFormat();
const FIRST_DELAY_MS = 2000;
const MAX_DELAY_MS = 30_000;
const STEADY_MS = 60_000;

export const SSH_OPTIONS = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '-o', 'Compression=no', '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=3'];

// A word for a POSIX shell, quoted
export function shellQuote(word) {
  return `'${String(word).replace(/'/g, `'\\''`)}'`;
}

// What ssh runs on the server for a sink
export function recordCommand(sink, format = FORMAT) {
  return `exec parec -d ${shellQuote(`${sink}.monitor`)} ${format.join(' ')}`;
}

// The module ids of RELAY_SINK in `pactl list short modules`
export function relayModules(listing) {
  return String(listing).split('\n').map(line => line.split('\t'))
    .filter(([, name, args = '']) => name === 'module-null-sink' && new RegExp(`(^|\\s)sink_name=${RELAY_SINK}(\\s|$)`).test(args))
    .map(([id]) => id);
}

export class RelayPipe {
  // onSinkMade: RELAY_SINK was gone when the pipe started again (the sound server here restarted) and was made anew, so
  // what records its monitor has to open it again. onChange: health() changed (the pipe opened, ended or stopped).
  constructor({
    host, spawn, exec, logger, ssh = 'ssh', firstDelay = FIRST_DELAY_MS, maxDelay = MAX_DELAY_MS, now = Date.now, onSinkMade = null, onChange = null,
    rate = 48000, channels = 2
  }) {
    Object.assign(this, { host, spawn, exec, logger, ssh, firstDelay, maxDelay, now, onSinkMade, onChange });
    this.format = streamFormat({ rate, channels });
    this.sink = null;
    this.children = [];
    this.running = false;
    this.timer = null;
    // The restart under way (reopen), which stop waits for
    this.reopening = null;
    this.delay = firstDelay;
    this.startedAt = null;
    this.restarts = 0;
    this.lastError = null;
    this.outage = new OutageLog(logger, { lost: 'Audio relay ended, starting it again' });
  }

  // For audio.json: whether the pipe runs, how often it ended and started again since the relay began, the last
  // reason it ended ({ at, message }, ISO time) and since when it runs (ISO time), or null
  health() {
    const up = this.running && this.children.length > 0;
    return { up, restarts: this.restarts, lastError: this.lastError, since: up && this.startedAt !== null ? new Date(this.startedAt).toISOString() : null };
  }

  changed() {
    try {
      this.onChange?.();
    } catch (error) {
      this.logger.warn('Failed to report the relay', { error: error.message });
    }
  }

  // Relays from the server's sink, starting the pipe or moving it to a new sink
  async start(sink) {
    if (this.running && sink === this.sink) return;
    this.sink = sink;
    if (!this.running) {
      this.running = true;
      this.restarts = 0;
      this.lastError = null;
      // A relay that flapped before it was stopped starts again quickly
      this.delay = this.firstDelay;
      await this.makeSink();
    }
    this.end();
    this.open();
  }

  async stop() {
    if (!this.running) return;
    this.running = false;
    this.end();
    this.changed();
    // A restart may be making the sink right now: removed only once it is there, or it would stay behind
    await this.reopening;
    if (this.running) return;
    await this.release();
  }

  // Makes RELAY_SINK unless it is there already (left by a daemon that was killed). Resolves to whether it made it.
  async makeSink() {
    try {
      if (relayModules(await this.exec('pactl', ['list', 'short', 'modules'])).length) return false;
      await this.exec('pactl', ['load-module', 'module-null-sink', `sink_name=${RELAY_SINK}`, `sink_properties=device.description=${shellQuote(`relay from ${this.host}`)}`]);
      return true;
    } catch (error) {
      this.logger.warn('Failed to make the relay sink', { error: error.message });
      return false;
    }
  }

  // A restart of the pipe: the sink made again first, since a restart of the sound server here, which ends pacat,
  // takes the null sink with it
  async reopen() {
    const made = await this.makeSink();
    if (!this.running || this.children.length) return;
    this.open();
    if (made) {
      this.logger.info('Made the relay sink again', { host: this.host });
      await Promise.resolve(this.onSinkMade?.()).catch(error => this.logger.warn('Failed to follow the new relay sink', { error: error.message }));
    }
  }

  // Removes RELAY_SINK, also one a killed daemon left; quiet when there is no pactl or sound server
  async release() {
    try {
      for (const id of relayModules(await this.exec('pactl', ['list', 'short', 'modules']))) await this.exec('pactl', ['unload-module', id]);
    } catch (error) {
      this.logger.debug?.('Failed to remove the relay sink', { error: error.message });
    }
  }

  open() {
    const sink = this.sink;
    const record = this.spawn(this.ssh, [...SSH_OPTIONS, this.host, '--', recordCommand(sink, this.format)], { stdio: ['ignore', 'pipe', 'ignore'] });
    const play = this.spawn('pacat', ['--playback', '-d', RELAY_SINK, '--client-name=backdrop-relay', ...this.format], { stdio: ['pipe', 'ignore', 'ignore'] });
    const pair = [record, play];
    this.children = pair;
    this.startedAt = this.now();
    record.stdout?.pipe(play.stdin);
    // A broken pipe on either side ends the pair; its exit restarts it
    play.stdin?.on('error', () => {});
    record.stdout?.on('error', () => {});
    let ended = false;
    const finish = (which, code, missing = false) => {
      if (ended) return;
      ended = true;
      for (const child of pair) child.kill?.('SIGTERM');
      if (!this.running || this.children !== pair) return;
      this.children = [];
      this.lastError = { at: new Date(this.now()).toISOString(), message: missing ? `${which === 'ssh' ? this.ssh : 'pacat'} is not installed` : `${which} ended (${code})` };
      // A program not installed fails the same way every time: no SSH login to the peer every 30 s for it, until the
      // relay starts again (a reconfigure or a new role)
      if (missing) {
        this.logger.error('Audio relay cannot run: a program is missing', { host: this.host, program: which === 'ssh' ? this.ssh : 'pacat' });
        this.changed();
        return;
      }
      this.restarts++;
      this.changed();
      // One that played a while worked: what ended it is news again
      if (this.now() - this.startedAt >= STEADY_MS) {
        this.delay = this.firstDelay;
        this.outage.up();
      }
      this.outage.down(`${which} ${code}`, { host: this.host, which, code, delay: this.delay });
      this.timer = setTimeout(() => {
        this.timer = null;
        if (!this.running || this.children.length) return;
        this.reopening = this.reopen().finally(() => { this.reopening = null; });
      }, this.delay);
      this.delay = Math.min(this.delay * 2, this.maxDelay);
    };
    record.on('error', error => finish('ssh', error.message, error.code === 'ENOENT'));
    play.on('error', error => finish('pacat', error.message, error.code === 'ENOENT'));
    record.on('exit', code => finish('ssh', code));
    play.on('exit', code => finish('pacat', code));
    // Each try of one that keeps ending is said no more often than its end is
    if (this.outage.lasting) this.logger.debug?.('Audio relay started again', { host: this.host, sink });
    else this.logger.info('Audio relay started', { host: this.host, sink });
    this.changed();
  }

  end() {
    clearTimeout(this.timer);
    this.timer = null;
    const children = this.children;
    this.children = [];
    for (const child of children) child.kill?.('SIGTERM');
  }
}
