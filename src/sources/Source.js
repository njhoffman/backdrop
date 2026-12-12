// Sources return database-ready media and {url, width, height, mime} download variants.
// Credentials and API-specific response shapes stay inside the adapter.
export class Source {
  constructor(name) {
    this.name = name;
    this.rateLimit = null;
  }

  async search(params) { throw new Error(`${this.name}: search is not implemented`); }
  async metadata(kind, id) { throw new Error(`${this.name}: metadata is not implemented`); }
  async downloadVariants(media) { return media.variants; }
  // The stored variants a download may pick from, offline (pending lists them); adapters drop ones that
  // are not the whole picture
  usableVariants(media) { return media.variants ?? []; }
}

export class SourceError extends Error {
  constructor(message, { status, retryAfter = null, rateLimit = null } = {}) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
    this.rateLimit = rateLimit;
  }
}

// When a quota resets, for messages: 14:05 today, else with the date
export function resetTime(seconds, now = new Date()) {
  const at = new Date(seconds * 1000);
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return at.toDateString() === now.toDateString() ? time : `${at.toISOString().slice(0, 10)} ${time}`;
}

// The rate limit kept in the database as source_rate_limit:NAME, so every process knows a quota another used up
export function savedRateLimit(database, name) {
  if (!database) return null;
  const key = `source_rate_limit:${name}`;
  return {
    get: () => database.getSetting(key),
    set: limit => database.setSetting(key, limit)
  };
}
