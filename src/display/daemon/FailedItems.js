const HOUR_MS = 3600_000;

// How long an item whose encode failed waits before it may be tried again: longer each time it fails
export const FAILED_RETRY_MS = [HOUR_MS, 6 * HOUR_MS, 24 * HOUR_MS];

// The items whose copy could not be made (daemon/Bounce.js, daemon/Smooth.js), by id. Many failures pass (a RIFE that
// crashed, a killed ffmpeg), so each is left out for a while only. now: the daemon's monotonic clock in ms.
export class FailedItems {
  constructor(now = () => performance.now()) {
    this.now = now;
    this.items = new Map();
  }

  add(id) {
    const times = (this.items.get(id)?.times ?? 0) + 1;
    this.items.set(id, { times, until: this.now() + FAILED_RETRY_MS[Math.min(times, FAILED_RETRY_MS.length) - 1] });
  }

  has(id) {
    return this.now() < (this.items.get(id)?.until ?? -Infinity);
  }

  // A copy was made, or what it is made from changed: its next failure counts as the first
  delete(id) {
    return this.items.delete(id);
  }
}
