import { SourceRegistry } from '../sources/SourceRegistry.js';
import { targetResolution, positiveInteger, selectVariant, tooShort } from '../library/quality.js';
import { out, quietOut, fmt, icon, formatResolution } from '../utils/output.js';
import { ask, input } from '../utils/prompts.js';

// --max-pages: a whole number, 0 for no limit
function pageLimit(value) {
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw new Error('Max pages must be a whole number, 0 for no limit');
  return Number(value);
}

export class SearchCommand {
  // quiet: print nothing and leave the exit code (the web interface's search)
  constructor(config, database, logger, { sources, monitors, input: inputPrompt = input, quiet = false } = {}) {
    this.config = config;
    this.database = database;
    this.logger = logger;
    this.sources = sources ?? new SourceRegistry(config, null, { database });
    this.monitors = monitors;
    this.input = inputPrompt;
    this.quiet = quiet;
    this.out = quiet ? quietOut : out;
  }

  // A search that read no page found nothing and is not kept: it would show in facets, completion and --query
  dropEmptySearch(summary) {
    if (summary.pages) return false;
    this.database.deleteSearch(summary.searchId);
    summary.searchId = null;
    return true;
  }

  async searchImages(query, options = {}) { return this.search('image', query, options); }
  async searchVideos(query, options = {}) { return this.search('video', query, options); }

  async search(kind, query, options = {}) {
    if (!query && !this.quiet && process.stdin.isTTY) {
      query = await ask(this.input, { message: 'Search keywords:' });
      // Ctrl-C at the prompt
      if (query === null) return null;
    }
    query = query?.trim();
    if (!query) throw new Error('Search query cannot be empty');
    const source = this.sources.get(options.source ?? 'pexels');
    const settings = this.config.get().sources[source.name];
    const perPage = positiveInteger(options.perPage ?? settings?.per_page ?? 80, 'Per-page', 80);
    // 0 reads every page; each is one request against the source's quota
    const maxPages = options.maxPages === undefined ? (settings?.max_pages ?? 0) : pageLimit(options.maxPages);
    const orientation = options.portrait ? 'portrait' : options.orientation;
    if (orientation && !['portrait', 'landscape', 'square'].includes(orientation)) throw new Error('Invalid orientation');
    if (options.minSize && !['large', 'medium', 'small'].includes(options.minSize)) throw new Error('Invalid minimum size');
    const target = await targetResolution(this.config, options.resolution, this.monitors);
    const params = { kind, perPage, orientation, minSize: options.minSize, color: options.color, target };
    const searchId = this.database.addSearch(source.name, query, params);
    const summary = { searchId, fetched: 0, added: 0, updated: 0, duplicates: 0, filtered: 0, pages: 0, rateLimited: false, capped: false };
    const filters = [orientation, options.minSize && `min ${options.minSize}`, options.color].filter(Boolean);
    this.out.info(`${icon('query')}Searching ${source.name} ${kind}s for ${fmt.bold(`"${query}"`)}`
      + fmt.dim(`  target ${formatResolution(target.width, target.height)}${filters.length ? `, ${filters.join(', ')}` : ''}`));
    let page = 1;
    while (page !== null) {
      let result;
      try {
        result = await source.search({ ...params, query, page });
      } catch (error) {
        if (error.status !== 429) {
          this.dropEmptySearch(summary);
          throw error;
        }
        summary.rateLimited = true;
        this.out.warn(`${error.message}; ${summary.pages ? 'the pages read are saved and can be downloaded' : 'nothing was read'}`);
        break;
      }
      if (result.rateLimit) this.database.setSetting(`source_rate_limit:${source.name}`, result.rateLimit);
      this.database.transaction(() => {
        for (const [index, media] of result.items.entries()) {
          summary.fetched++;
          const rank = (page - 1) * perPage + index + 1;
          if ((options.portrait && media.height <= media.width) || tooShort(media, this.config) || !selectVariant(media.variants, target, this.config)) {
            summary.filtered++;
            continue;
          }
          const existing = this.database.getMediaBySource(media.source, media.source_id);
          const id = this.database.upsertMedia(media);
          // A known duplicate credits the query to the item it duplicates
          this.database.addSearchResult(searchId, existing?.duplicate_of ?? id, rank);
          if (existing?.duplicate_of) summary.duplicates++;
          else if (existing) summary.updated++;
          else summary.added++;
        }
      });
      summary.pages++;
      this.out.detail(`Page ${page}: ${result.items.length} results, ${summary.added} added, ${summary.updated} updated, ${summary.filtered} filtered so far`);
      if (result.nextPage !== null && result.nextPage !== undefined && (!Number.isInteger(result.nextPage) || result.nextPage <= page)) {
        this.dropEmptySearch(summary);
        throw new Error(`${source.name}: invalid next page`);
      }
      page = result.items.length ? (result.nextPage ?? null) : null;
      if (page !== null && maxPages && summary.pages >= maxPages) {
        summary.capped = true;
        this.out.warn(`${source.name}: stopped after ${maxPages} ${maxPages === 1 ? 'page' : 'pages'} (max pages); more results remain`);
        break;
      }
    }
    if (this.dropEmptySearch(summary)) {
      this.logger.info('Search read no page', summary);
      if (summary.rateLimited && !this.quiet) process.exitCode = 1;
      return summary;
    }
    // A complete run is the search's whole answer now; one cut short (max pages, the rate limit) leaves earlier runs'
    if (!summary.capped && !summary.rateLimited) Object.assign(summary, this.database.replaceSearchResults(searchId));
    const duplicates = summary.duplicates ? `, ${summary.duplicates} known duplicates` : '';
    this.out.success(`Search #${searchId}: ${fmt.bold(summary.added)} added, ${summary.updated} updated${duplicates}, `
      + `${summary.filtered} filtered (${summary.fetched} results, ${summary.pages} pages)`);
    const { pending } = this.database.getStats();
    if (pending) this.out.detail(`${pending} pending; see them with \`backdrop pending\`, fetch with \`backdrop download\``);
    if (source.name === 'pexels') this.out.detail('Photos and videos provided by Pexels: https://www.pexels.com');
    this.logger.info('Search finished', summary);
    return summary;
  }
}
