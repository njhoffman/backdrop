import { SearchCommand } from '../commands/SearchCommand.js';
import { DownloadCommand } from '../commands/DownloadCommand.js';

// The web interface's Search panel (docs/specs/web.md): a search of a source saved as `backdrop search-images` and
// `search-videos` save it, its results waiting to be downloaded, and downloads of the ones picked, through the same
// commands run quietly. A download runs in the background, one at a time; status() says how far it is. Returns data.

const KINDS = ['image', 'video'];
const ORIENTATIONS = ['landscape', 'portrait', 'square'];
const MAX_PAGES = 5;

// A search result as the panel shows it; preview is this server's address for its picture, null without one
export function resultJson(media) {
  return {
    id: media.id, kind: media.kind, width: media.width, height: media.height, duration: media.duration ?? null,
    author: media.author ?? null, page_url: media.page_url ?? null, status: media.status, downloaded: Boolean(media.path),
    preview: media.preview_url ? `/previews/${media.id}.jpg` : null
  };
}

export class SearchService {
  constructor({ config, database, logger, control, search, download }) {
    this.config = config;
    this.database = database;
    this.logger = logger;
    this.control = control;
    this.makeSearch = search ?? (() => new SearchCommand(config, database, logger, { quiet: true }));
    this.makeDownload = download ?? (() => new DownloadCommand(config, database, logger, { control, quiet: true }));
    this.job = null;
  }

  // { summary, results }: kind image or video, query, orientation landscape, portrait or square, max_pages 1-5 (each
  // page is a request against the source's quota; the default is 1)
  async search({ kind, query, orientation, max_pages: maxPages = 1 } = {}) {
    if (!KINDS.includes(kind)) throw new Error(`kind must be ${KINDS.join(' or ')}`);
    if (typeof query !== 'string' || !query.trim()) throw new Error('Give words to search for');
    if (orientation !== undefined && orientation !== null && !ORIENTATIONS.includes(orientation)) throw new Error(`orientation must be one of ${ORIENTATIONS.join(', ')}`);
    const pages = Number(maxPages);
    if (!Number.isInteger(pages) || pages < 1 || pages > MAX_PAGES) throw new Error(`max_pages must be 1 to ${MAX_PAGES}`);
    const summary = await this.makeSearch().search(kind, query.trim(), { orientation: orientation ?? undefined, maxPages: pages });
    return { summary, results: summary?.searchId ? this.results(summary.searchId) : [] };
  }

  // A saved search's results, in the source's order: every one, downloaded or not, so the panel shows what it got
  results(searchId) {
    return this.database.getSearchResults(Number(searchId)).map(resultJson);
  }

  // Starts downloading the pending items ids (in that order) unless a download runs; { job } as status() gives it
  startDownload(ids) {
    if (!Array.isArray(ids) || !ids.length || !ids.every(id => Number.isSafeInteger(id) && id > 0)) throw new Error('Give ids as a list of item numbers');
    if (this.job?.running) throw Object.assign(new Error('A download is running; wait for it to end'), { status: 409 });
    const job = { running: true, total: ids.length, done: 0, current: null, summary: null, error: null };
    this.job = job;
    const download = this.makeDownload();
    job.controller = new AbortController();
    job.promise = download.download({ ids, total: ids.length, type: 'both', signal: job.controller.signal, onProgress: ({ summary, media, received, size }) => {
      job.done = summary.downloaded.length + summary.duplicates.length + summary.failed + summary.skipped + summary.short;
      job.current = { id: media.id, received, size };
    } }).then(summary => {
      job.summary = summary;
    }, error => {
      job.error = error.message;
      this.logger.error('Web download failed', { error: error.message });
    }).finally(() => {
      job.running = false;
      job.current = null;
      if (job.summary) job.done = job.total;
    });
    return { job: this.status().job };
  }

  // { job: { running, total, done, current: { id, received, size }, summary, error } | null }
  status() {
    if (!this.job) return { job: null };
    const { promise: _, controller: __, ...job } = this.job;
    return { job };
  }

  // Ends a download under way, its transfer included, and waits for it: before the web server closes the database,
  // so nothing goes on fetching files it would only throw away
  async stop() {
    if (!this.job?.running) return;
    this.job.controller.abort();
    await this.job.promise;
  }

  // The address of a search result's picture at the source, for the server to fetch; null without one
  previewUrl(id) {
    return this.database.getMedia(Number(id))?.preview_url ?? null;
  }
}
