import { expect } from 'chai';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { SearchService, resultJson } from '../../src/services/SearchService.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

describe('SearchService', () => {
  let db;
  beforeEach(() => { db = new DatabaseManager(); db.initialize(':memory:'); });
  afterEach(() => db.close());

  const add = (id, extra = {}) => db.addMedia({ kind: 'video', source: 'pexels', source_id: `video:${id}`, width: 1920, height: 1080, duration: 12,
    preview_url: `https://images.pexels.com/${id}.jpeg`, ...extra });

  it('searches through the search command and answers with the saved search\'s results', async () => {
    const calls = [];
    const service = new SearchService({ config: makeConfig(), database: db, logger: silentLogger,
      search: () => ({ search: async (kind, query, options) => {
        calls.push([kind, query, options]);
        const searchId = db.addSearch('pexels', query, {});
        db.addSearchResult(searchId, add(1), 1);
        return { searchId, added: 1 };
      } }) });
    const { summary, results } = await service.search({ kind: 'video', query: ' sea ', orientation: 'landscape', max_pages: 2 });
    expect(calls).to.deep.equal([['video', 'sea', { orientation: 'landscape', maxPages: 2 }]]);
    expect(summary.added).to.equal(1);
    expect(results).to.have.length(1);
    expect(results[0]).to.include({ kind: 'video', downloaded: false, status: 'new', preview: `/previews/${results[0].id}.jpg` });
  });

  it('refuses a bad kind, empty words, an unknown orientation or too many pages before any request', async () => {
    const service = new SearchService({ config: makeConfig(), database: db, logger: silentLogger, search: () => { throw new Error('searched'); } });
    for (const [body, message] of [[{ kind: 'gif', query: 'x' }, 'kind'], [{ kind: 'video', query: ' ' }, 'words'],
      [{ kind: 'video', query: 'x', orientation: 'round' }, 'orientation'], [{ kind: 'video', query: 'x', max_pages: 9 }, 'max_pages']]) {
      const error = await service.search(body).catch(caught => caught);
      expect(error.message).to.include(message);
    }
  });

  it('downloads the picked items in the background, one download at a time, with its progress', async () => {
    let finish;
    const asked = [];
    const service = new SearchService({ config: makeConfig(), database: db, logger: silentLogger,
      download: () => ({ download: options => {
        asked.push(options.ids);
        const summary = { downloaded: [], duplicates: [], failed: 0, skipped: 0, short: 0, errors: [] };
        options.onProgress({ summary, media: { id: 4 }, received: 50, size: 100 });
        return new Promise(resolve => { finish = () => { summary.downloaded.push(4); resolve(summary); }; });
      } }) });
    expect(() => service.startDownload([])).to.throw('ids');
    const { job } = service.startDownload([4, 5]);
    expect(job).to.include({ running: true, total: 2 });
    expect(service.status().job.current).to.deep.equal({ id: 4, received: 50, size: 100 });
    expect(() => service.startDownload([6])).to.throw('A download is running');
    finish();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(service.status().job).to.include({ running: false, done: 2, current: null });
    expect(service.status().job.summary.downloaded).to.deep.equal([4]);
    expect(asked).to.deep.equal([[4, 5]]);
  });

  it('ends a download under way on stop, its transfer included, and waits for it', async () => {
    let signal;
    const service = new SearchService({ config: makeConfig(), database: db, logger: silentLogger,
      download: () => ({ download: options => {
        signal = options.signal;
        return new Promise(resolve => signal.addEventListener('abort', () => resolve({ downloaded: [], duplicates: [], failed: 0, skipped: 0, short: 0, errors: [], cancelled: true })));
      } }) });
    service.startDownload([4]);
    await service.stop();
    expect(signal.aborted).to.equal(true);
    expect(service.status().job).to.include({ running: false });
    expect(service.status().job.summary.cancelled).to.equal(true);
    expect(service.status().job).to.not.have.property('controller');
    // Nothing running: nothing to end
    await service.stop();
  });

  it('shows a result as the page needs it, and gives its picture\'s address at the source', () => {
    const id = add(2, { preview_url: null });
    const service = new SearchService({ config: makeConfig(), database: db, logger: silentLogger });
    expect(resultJson(db.getMedia(id)).preview).to.equal(null);
    expect(service.previewUrl(id)).to.equal(null);
    expect(service.previewUrl(add(3))).to.equal('https://images.pexels.com/3.jpeg');
  });
});
