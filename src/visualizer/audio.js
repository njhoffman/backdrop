import readline from 'readline';

const RECHECK_DELAY_MS = 100;
const RESTART_DELAY_MS = 2000;
// pactl subscribe has connected by then
const SETTLE_DELAY_MS = 1000;

// Whether the visualizer's audio source is playing, for visualizer.only_while_playing. Follows the sound
// server through `pactl subscribe` (PulseAudio, or PipeWire's pulse server) and checks the output's state on
// every sink, source or server change: RUNNING means sound. Sound is reported at once; silence only after
// grace milliseconds of it, so a pause between tracks does not stop the visualizer. When the state cannot be
// read, sound is assumed, so a missing pactl leaves the visualizer running rather than gone.
// With source auto, onSink(name) is called when the default output changes after the first check.
export class AudioWatcher {
  constructor({
    source = 'auto', grace = 10_000, spawn, exec, logger, onChange, onSink = () => {},
    restartDelay = RESTART_DELAY_MS, recheckDelay = RECHECK_DELAY_MS, settleDelay = SETTLE_DELAY_MS
  }) {
    Object.assign(this, { source, grace, spawn, exec, logger, onChange, onSink, restartDelay, recheckDelay, settleDelay });
    this.sink = null;
    this.playing = null;
    this.child = null;
    this.stopped = false;
    this.silenceTimer = null;
    this.recheckTimer = null;
    this.warned = false;
  }

  // Resolves to whether the source plays now, then keeps watching
  async start() {
    this.playing = await this.check();
    this.listen();
    return this.playing;
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.silenceTimer);
    clearTimeout(this.recheckTimer);
    clearTimeout(this.listenTimer);
    clearTimeout(this.settleTimer);
    this.child?.kill('SIGTERM');
  }

  // again: after pactl ended (the sound server restarted), when what changed meanwhile was not heard, so the state is
  // read once more
  listen({ again = false } = {}) {
    if (this.stopped) return;
    const child = this.spawn('pactl', ['subscribe'], { stdio: ['ignore', 'pipe', 'ignore'] });
    this.child = child;
    child.on('error', error => this.warn('Cannot watch audio with pactl', error));
    if (child.stdout) {
      readline.createInterface({ input: child.stdout }).on('line', line => {
        if (/\b(sink|source|server)\b/.test(line)) this.recheck();
      });
    }
    // The sound server restarted or pactl failed: watch again shortly
    child.on('exit', () => {
      if (!this.stopped) this.listenTimer = setTimeout(() => this.listen({ again: true }), this.restartDelay);
    });
    if (again) this.recheck();
    // What changes between a check and pactl being connected makes no event: looked at once more when it surely is
    clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => this.recheck(), this.settleDelay);
  }

  // Events come in bursts, so the state is read once they settle
  recheck() {
    clearTimeout(this.recheckTimer);
    // Numbered as MusicWatcher's: an older check finishing last is dropped
    this.recheckTimer = setTimeout(async () => {
      if (this.stopped) return;
      const check = this.checks = (this.checks ?? 0) + 1;
      const playing = await this.check();
      if (check === this.checks) this.update(playing);
    }, this.recheckDelay);
  }

  update(playing) {
    if (this.stopped) return;
    if (playing) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
      if (this.playing !== true) {
        this.playing = true;
        this.onChange(true);
      }
      return;
    }
    if (this.playing === false || this.silenceTimer) return;
    this.silenceTimer = setTimeout(() => {
      this.silenceTimer = null;
      if (this.stopped) return;
      this.playing = false;
      this.onChange(false);
    }, this.grace);
  }

  // RUNNING state of the source: the default output for auto, else the named sink (a sink's .monitor source
  // names the sink) or source
  async check() {
    try {
      const name = this.source === 'auto'
        ? this.noteSink((await this.exec('pactl', ['get-default-sink'])).trim())
        : this.source.replace(/\.monitor$/, '');
      for (const kind of ['sinks', 'sources']) {
        const row = (await this.exec('pactl', ['list', 'short', kind])).split('\n')
          .map(line => line.split('\t'))
          .find(fields => fields[1] === name || fields[1] === this.source);
        if (row) return row.at(-1).trim() === 'RUNNING';
      }
      this.warn('Audio source not found, assuming it plays', new Error(`no sink or source named ${name}`));
      return true;
    } catch (error) {
      this.warn('Cannot read the audio state, assuming it plays', error);
      return true;
    }
  }

  // Records the default output, telling onSink when it differs from the one seen before
  noteSink(name) {
    const previous = this.sink;
    this.sink = name;
    if (previous !== null && name && previous !== name && !this.stopped) this.onSink(name);
    return name;
  }

  warn(message, error) {
    if (this.warned) return;
    this.warned = true;
    this.logger?.warn(message, { source: this.source, error: error.message });
  }
}
