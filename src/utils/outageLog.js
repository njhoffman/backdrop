// Logs why something that is tried again and again fails: each reason as a warning once until it works again, its
// repeats at debug level, and its return (back) as info. A machine that is off for a day is then a few lines, not one a try.
export class OutageLog {
  constructor(logger, { lost, back = null }) {
    Object.assign(this, { logger, lost, back });
    this.reasons = new Set();
  }

  down(reason, details = {}) {
    const known = this.reasons.has(reason);
    this.reasons.add(reason);
    if (known) this.logger.debug?.(this.lost, details);
    else this.logger.warn(this.lost, details);
  }

  up(details = {}) {
    if (this.reasons.size && this.back) this.logger.info?.(this.back, details);
    this.reasons.clear();
  }

  // Whether it has failed since it last worked
  get lasting() {
    return this.reasons.size > 0;
  }
}
