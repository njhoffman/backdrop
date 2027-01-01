import { expect } from 'chai';
import { RelayGate, playedTime } from '../../src/audio/RelayGate.js';

const FRAME = 4;
const PER_MS = 192;
const TRANSIT = 30;

// A pacat that plays what it was passed in real time and waits when it has nothing, and a network that delivers 10 ms
// of music at a time, late by delay(ms)
function run({ target = 0, seconds = 20, delay = () => 0 }) {
  let now = 0;
  const gate = new RelayGate({ target, now: () => now });
  const arrivals = [];
  let last = 0;
  for (let at = 10; at <= seconds * 1000; at += 10) {
    // In order, as over one connection
    last = Math.max(last, at + TRANSIT + delay(at));
    arrivals.push(last);
  }
  let queue = 0;
  let played = 0;
  const lags = [];
  for (now = 0; now <= seconds * 1000; now++) {
    const moved = Math.min(queue, 1);
    queue -= moved;
    played += moved;
    if (now % 50 === 0) gate.note(played / 1000);
    while (arrivals.length && arrivals[0] <= now) {
      const sent = (seconds * 100 - arrivals.length + 1) * 10;
      arrivals.shift();
      for (const data of gate.push(Buffer.alloc(10 * PER_MS, 1))) {
        // Silence is added ahead of the music
        queue += data.length / PER_MS;
        if (data[0]) lags.push({ now, lag: now - sent + queue - data.length / PER_MS });
      }
    }
  }
  const settled = from => lags.filter(item => item.now >= from).map(item => item.lag);
  return { gate, settled };
}

describe('RelayGate', () => {
  it('reads how far pacat has played from its reports', () => {
    expect(playedTime('\rTime: 1.204 sec; Latency: 19333 usec.  \rTime: 1.254 sec; Latency: 20000 usec.  ')).to.equal(1.254);
    expect(playedTime('Stream successfully created.')).to.equal(null);
  });

  it('comes back to the speakers\' delay after a stall, which without it would stay', () => {
    const stall = at => (at >= 8000 && at < 9000 ? 9000 - at : 0);
    const { gate, settled } = run({ target: 141, delay: stall });
    for (const lag of settled(12_200)) expect(lag).to.be.within(115, 165);
    expect(gate.dropped).to.be.greaterThan(700);
    expect(gate.lag).to.be.within(115, 165);
  });

  it('holds music that comes sooner than the speakers play it back', () => {
    const { gate, settled } = run({ target: 200 });
    for (const lag of settled(5000)) expect(lag).to.be.within(180, 220);
    expect(gate.dropped).to.equal(0);
  });

  it('plays as soon as the way here allows when the speakers are sooner, late arrivals in time too', () => {
    const jitter = at => (at % 100 === 0 ? 40 : 0);
    const { settled } = run({ target: 10, delay: jitter });
    for (const lag of settled(6000)) expect(lag).to.be.within(TRANSIT + 30, TRANSIT + 90);
  });

  it('leaves music near its target alone', () => {
    const { gate } = run({ target: 45 });
    expect(gate.dropped).to.equal(0);
  });

  it('passes on whole frames only, whatever the chunks, and everything until pacat has reported', () => {
    const gate = new RelayGate({ now: () => 0 });
    const sent = Buffer.from(Array.from({ length: 40 }, (_, index) => index));
    const got = [1, 7, 20, 40].map((end, index, ends) => sent.subarray(index ? ends[index - 1] : 0, end)).flatMap(chunk => gate.push(chunk));
    for (const data of got) expect(data.length % FRAME).to.equal(0);
    expect(Buffer.concat(got).equals(sent)).to.equal(true);
  });

  it('gives a pacat that plays nothing no more than some seconds', () => {
    let now = 0;
    const gate = new RelayGate({ target: 9000, now: () => now });
    gate.note(0);
    let passed = 0;
    for (; now < 20_000; now += 10) for (const data of gate.push(Buffer.alloc(10 * PER_MS))) passed += data.length / PER_MS;
    expect(passed).to.be.lessThan(15_000);
  });
});
