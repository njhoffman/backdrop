// Keeps the relayed music a steady time behind the server's, between ssh and pacat (RelayPipe.js). Music that arrives
// late plays late: pacat plays silence while it waits, then everything that came meanwhile, at normal speed, so each
// stall of the network would add to the lag for good (39 ms grew to 791 ms in half a minute, 2027-01-01). The gate knows
// how much is queued, from what it passed on and how far pacat says it has played (`pacat -v`), and drops what puts
// the music past its target, or adds silence to hold it back.

// How old the music is as it arrives: parec's 20 ms fragment and the network, measured from charon to minerva
const TRANSIT_MS = 30;
// The queue left when the music comes latest: less, and the next small delay is a gap
const MARGIN_MS = 15;
// Closer to the target than this is left alone: a correction is a skip in the bars
const TOLERANCE_MS = 20;
// What a decision looks back over
const WINDOW_MS = 1000;
// pacat reports 20 times a second; past this it stalled, and has not played on
const REPORT_MS = 250;
// A pacat that plays nothing (its sink stuck) is given no more than this
const MOST_QUEUED_MS = 5000;

// How far pacat has played, in seconds, from a piece of its -v output: the last "Time: 1.234 sec", or null
export function playedTime(text) {
  const last = [...String(text).matchAll(/Time: (\d+\.\d+) sec/g)].at(-1);
  return last ? Number(last[1]) : null;
}

export class RelayGate {
  // target: how long after the server's sink takes it the music should play here, in ms (setTarget)
  constructor({ rate = 48000, channels = 2, target = 0, now = () => performance.now() } = {}) {
    Object.assign(this, { target, now });
    this.frame = channels * 2;
    this.perMs = rate * this.frame / 1000;
    this.written = 0;
    this.played = null;
    this.partial = null;
    this.skip = 0;
    // How old the music is as it plays, over the last window; null before one went by
    this.lag = null;
    this.dropped = 0;
    this.open();
  }

  open() {
    this.since = null;
    this.low = Infinity;
    this.high = 0;
  }

  setTarget(target) {
    this.target = target;
    this.open();
  }

  // pacat says it has played this many seconds
  note(seconds) {
    this.played = { ms: seconds * 1000, at: this.now() };
  }

  // Milliseconds of music passed on and not played yet, or null before pacat has said anything
  get queued() {
    if (!this.played) return null;
    return Math.max(0, this.written / this.perMs - this.played.ms - Math.min(this.now() - this.played.at, REPORT_MS));
  }

  bytes(ms) {
    return Math.max(0, Math.round(ms * this.perMs / this.frame)) * this.frame;
  }

  // What to pass on for a chunk that arrived: a list of buffers, whole frames only
  push(chunk) {
    let data = this.partial ? Buffer.concat([this.partial, chunk]) : chunk;
    const whole = data.length - data.length % this.frame;
    this.partial = whole < data.length ? data.subarray(whole) : null;
    data = data.subarray(0, whole);
    const queued = this.queued;
    if (queued !== null && queued > MOST_QUEUED_MS) return [];
    const silence = this.skip || queued === null ? 0 : this.decide(queued);
    if (this.skip) {
      const cut = Math.min(this.skip, data.length);
      this.skip -= cut;
      this.dropped += cut / this.perMs;
      data = data.subarray(cut);
    }
    const out = [...(silence ? [Buffer.alloc(silence)] : []), ...(data.length ? [data] : [])];
    for (const item of out) this.written += item.length;
    return out;
  }

  // At the end of a window, sets skip to the bytes to drop or returns the bytes of silence to add. What comes soonest
  // waits longest, and has only the transit behind it: its wait gives the lag. What comes latest has the least queue
  // left, which bounds how far the lag can go down.
  decide(queued) {
    const now = this.now();
    this.since ??= now;
    this.low = Math.min(this.low, queued);
    this.high = Math.max(this.high, queued);
    if (now - this.since < WINDOW_MS) return 0;
    const lag = TRANSIT_MS + this.high;
    const change = Math.max(this.target, lag - this.low + MARGIN_MS) - lag;
    this.open();
    const apply = Math.abs(change) > TOLERANCE_MS;
    this.lag = Math.round(apply ? lag + change : lag);
    if (!apply) return 0;
    if (change > 0) return this.bytes(change);
    this.skip = this.bytes(-change);
    return 0;
  }
}
