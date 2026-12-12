import { PexelsSource } from './PexelsSource.js';
import { savedRateLimit } from './Source.js';

export class SourceRegistry {
  // database: where each source keeps its rate limit between processes
  constructor(config, sources = null, { database = null } = {}) {
    sources ??= [new PexelsSource(config, { store: savedRateLimit(database, 'pexels') })];
    this.sources = new Map(sources.map(source => [source.name, source]));
  }

  names() {
    return [...this.sources.keys()];
  }

  get(name) {
    const source = this.sources.get(name);
    if (!source) throw new Error(`Unknown source: ${name} (available: ${[...this.sources.keys()].join(', ')})`);
    return source;
  }
}
