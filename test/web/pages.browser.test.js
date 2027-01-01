import { expect } from 'chai';
import { execSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { moduleFields } from '../../src/visualizer/moduleSettings.js';
import { styleFields } from '../../src/visualizer/styleFields.js';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { WebServer } from '../../src/web/server.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';
import { canRun } from '../helpers/require.js';

// The real pages and their scripts in headless Chrome, against a server with stand-in services, so a script error, a
// blocked request (the content security policy) or a page that draws nothing fails here. Skipped when no Chrome or
// Chromium is installed or playwright-core is missing (it is a devDependency and downloads no browser).
const BROWSERS = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const executablePath = BROWSERS.find(file => fs.existsSync(file));
let chromium = null;
try {
  ({ chromium } = await import('playwright-core'));
} catch {
  chromium = null;
}

// Each step's own deadline, well inside the test's, so a stuck one fails naming itself; Playwright's waits take it as
// their timeout, and the calls without one (opening and closing pages) go through within
const STEP_MS = 15000;

// What each Chrome process is doing (state and kernel wait channel), for the failure message: a stall has shown
// about once in three full runs and never alone, so the message has to carry the evidence
function chromeProcesses() {
  try {
    return execSync("ps -eo pid=,ppid=,stat=,wchan:24=,pcpu=,args= | grep '[c]hrome' | cut -c1-160", { encoding: 'utf8' });
  } catch {
    return '(ps failed)';
  }
}

function within(step, promise, ms = STEP_MS) {
  let timer;
  const deadline = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Chrome took over ${ms / 1000} s ${step}; its processes:\n${chromeProcesses()}`)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

// Waits on a page carry what it was doing when they time out: its requests with their status and time (or pending), what
// the document says, the event streams open and the load, since a stall has not come back when the test runs alone
function withEvidence(page, streams) {
  const requests = new Map();
  const started = Date.now();
  page.on('request', request => requests.set(request, { at: Date.now() - started, state: 'pending' }));
  const ended = (request, state) => {
    const entry = requests.get(request);
    if (entry) Object.assign(entry, { state, took: Date.now() - started - entry.at });
  };
  page.on('response', response => { if (requests.has(response.request())) requests.get(response.request()).state = `${response.status()}, body pending`; });
  page.on('requestfinished', async request => ended(request, (await request.response().catch(() => null))?.status() ?? 'finished'));
  page.on('requestfailed', request => ended(request, request.failure()?.errorText ?? 'failed'));
  const evidence = async () => {
    const lines = [...requests].map(([request, { at, state, took }]) => (
      `  ${at} ms ${request.method()} ${new URL(request.url()).pathname}: ${state}${took === undefined ? '' : ` in ${took} ms`}`));
    const document = await Promise.race([
      page.evaluate(() => `${document.readyState}, ${document.querySelectorAll('.tile, .card').length} tiles, toast: ${document.querySelector('.toast')?.textContent || 'none'}`),
      new Promise(resolve => setTimeout(resolve, 1000, 'no answer in 1 s'))
    ]).catch(error => error.message);
    return `page after ${Date.now() - started} ms: ${document}; ${streams()} event streams; load ${os.loadavg()[0].toFixed(1)}\n${lines.join('\n')}`;
  };
  for (const name of ['waitForSelector', 'waitForFunction']) {
    const wait = page[name].bind(page);
    page[name] = (...args) => wait(...args).catch(async error => { throw new Error(`${error.message}\n${await evidence()}`, { cause: error }); });
  }
}

// Starting Chrome may take longer on a loaded machine, but must leave the hook (60 s) time to say so
const LAUNCH_MS = 45000;

// Chrome processes started by this test process (its descendants), killed when Chrome cannot be closed: a launch
// still running when its hook timed out, or a Chrome too stuck to answer close, would otherwise keep mocha from
// exiting. Only descendants, so a desktop Chrome is never touched.
function killOwnChrome() {
  let rows;
  try {
    rows = execSync('ps -eo pid=,ppid=,comm=', { encoding: 'utf8' }).trim().split('\n').map(line => line.trim().split(/\s+/));
  } catch {
    return 0;
  }
  const children = new Map();
  for (const [pid, ppid] of rows) children.set(ppid, [...(children.get(ppid) ?? []), pid]);
  const names = new Map(rows.map(([pid, , comm]) => [pid, comm ?? '']));
  const own = [];
  const walk = pid => {
    for (const child of children.get(pid) ?? []) {
      own.push(child);
      walk(child);
    }
  };
  walk(String(process.pid));
  let killed = 0;
  for (const pid of own.filter(pid => /chrom/i.test(names.get(pid)))) {
    try {
      process.kill(Number(pid), 'SIGKILL');
      killed++;
    } catch {
      // Gone already
    }
  }
  return killed;
}

// Chrome talks to the session and system buses even headless, and waits on a call there (25 s each) before it opens a
// page, so a desktop bus slow to answer failed both tests on their 60 s timeout. A missing socket is refused at once.
const NO_BUS = 'unix:path=/nonexistent/backdrop-test-bus';

// Nor the display: even headless, Chrome connects to $DISPLAY before it opens a page, and an X server that answers
// nothing (a program holding it, as a screenshot's `import` waiting for a click does) stalled newPage() for good
const { DISPLAY: _display, WAYLAND_DISPLAY: _wayland, XAUTHORITY: _authority, ...withoutDisplay } = process.env;

const SLEEVE_LOOK = { engine: 'sleeve', sleeve: { now: 'full', now_position: 'top-left', lyrics_align: 'left', lyrics_background: '#000000a0', style: {} } };

(canRun('browser', [], { 'Chrome or Chromium': executablePath, 'playwright-core': chromium }) ? describe : describe.skip)('web pages in a browser', function () {
  this.timeout(60000);
  const token = 'browser-test-token-0123456789';
  const monitor = { name: 'DP-1', width: 1920, height: 1080 };
  let dir, db, config, server, browser, launching, base, display, visualizer, library, search, settings, state, id, errors;

  before(async () => {
    launching = chromium.launch({
      // No GPU: these checks draw nothing that needs one, and a GPU kept busy (the daemon's RIFE smoothing) was the
      // next suspect for the page that took over 15 s to open
      args: ['--disable-gpu'],
      executablePath, headless: true, env: { ...withoutDisplay, DBUS_SESSION_BUS_ADDRESS: NO_BUS, DBUS_SYSTEM_BUS_ADDRESS: NO_BUS }
    });
    browser = await within('starting', launching, LAUNCH_MS);
  });

  after(async () => {
    try {
      if (!browser) throw new Error('not started');
      await within('closing', browser.close());
    } catch {
      // A launch that lands after this is closed then; whatever runs now is ended, so mocha can exit
      launching?.then(late => late.close()).catch(() => {});
      killOwnChrome();
    }
  });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-browser-'));
    config = makeConfig({ 'paths.runtime': dir, 'paths.thumbnails': path.join(dir, 'thumbs') });
    // A 16x9 JPEG as the ring preset's screenshot, which the Visualizer page's gallery loads
    await fs.outputFile(path.join(dir, 'thumbs', 'visualizer-ring.jpg'), Buffer.from('/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYxLjE5LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABMAAEBAAAAAAAAAAAAAAAAAAAABgEBAQAAAAAAAAAAAAAAAAAABQYQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAJABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCbAUQF/9k=', 'base64'));
    db = new DatabaseManager();
    db.initialize(':memory:');
    id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, original_name: 'ocean.mp4', path: '/m/ocean.mp4', width: 1920, height: 1080, duration: 12 });
    const item = { id, kind: 'video', file: 'ocean.mp4', width: 1920, height: 1080, duration: 12, fps: 30, speed: 1, dim: 0, bounce: null,
      status: 'new', rating: null, tags: ['ocean'], queries: [], playback: null, author: null, page_url: null, source: 'local' };
    const status = {
      mode: 'video', chosen_mode: 'video', playlist: { tag: ['ocean', 'night'] },
      daemon: { running: true, pid: 4242, wallpaper: true, visualizer: false, compositor: null, load: null, wallpaper_hidden: false },
      monitors: [{ ...monitor, eligible: 1, playlist_fallback: true, cpu_percent: 4.2, decoder: 'vaapi', gpu_memory_bytes: null, visualizer: null, visualizers: [], overlays: [], playing: item }],
      screensaver: { active: false }, web: null, config_warnings: []
    };
    state = status;
    display = {
      status: sinon.stub().resolves(status),
      durations: sinon.stub().resolves({ image: { seconds: 300, set: false }, video: { seconds: 600, set: false } }),
      next: sinon.stub().resolves({ playing: { monitor, path: '/m/ocean.mp4', media: db.getMedia(id), rating: null } }),
      playlist: sinon.stub().resolves({ filter: null, monitors: { 'DP-1': { count: 1, fallback: false } } }),
      playlists: { list: sinon.stub().returns([{ name: 'sea', kind: 'video', stars: 2, where: ['blue>30%'], saved: true, active: false, count: 1 }]), save: sinon.stub().resolves() }
    };
    library = {
      list: sinon.stub().returns({ total: 1, page: 1, pages: 1, per_page: 48, items: [item] }),
      looks: { save: sinon.stub().resolves('deep-sea'), list: sinon.stub().returns([{ name: 'deep-sea', tag: 'look:deep-sea', about: 'x', where: ['blue>30%'], own: true, count: 4 }]), remove: sinon.stub().resolves() },
      facets: sinon.stub().returns({ tags: [{ tag: 'ocean', count: 1 }], queries: [],
        looks: [{ name: 'quiet', tag: 'look:quiet', about: 'Dark', where: ['brightness<0.35'], own: false, count: 7 }, { name: 'neon', tag: 'look:neon', about: 'Glows', where: ['neon'], own: false, count: 0 }],
        measures: [{ name: 'brightness', about: 'Light', spread: Array.from({ length: 21 }, (_, step) => step / 20) }],
        colors: [{ name: 'dark', group: 'tone', about: 'Dark', swatch: null }, { name: 'blue', group: 'hue', about: 'Blues', swatch: '#3478d8' }, { name: 'green', group: 'hue', about: 'Greens', swatch: '#35a852' }] }),
      item: sinon.stub().returns({ ...item, measured: { colors: ['#203040'] },
        analysis: { bars: [{ name: 'brightness', about: 'Light', value: 0.41234, fill: 0.41 }], looks: ['dark'], shares: [{ name: 'blue', share: 0.63, swatch: '#3478d8' }] } }),
      history: sinon.stub().returns({ plays: [{ id: 7, monitor: 'DP-1', started_at: new Date().toISOString(), seconds: 75, item }] }),
      rate: sinon.stub().resolves({ item: { ...item, status: 'kept', rating: { value: 2 } }, warnings: [] })
    };
    visualizer = {
      describe: sinon.stub().resolves({
        running: true, enabled: true, error: null, wallpaper: true, preset: null, changed: false,
        presets: [{ name: 'ring', layout: 'visualizer', source: 'built in', description: 'A ring', summary: 'radial center', screenshot: 1 },
          { name: 'wave', layout: 'song below', source: 'built in', description: null, summary: 'wave fill', screenshot: null }],
        none: { summary: 'bars bottom' }, background: { picked: 'cover-flow', names: [{ name: 'wallpaper', about: 'It' }, { name: 'cover-flow', about: 'The cover' }] },
        instances: [{ name: 'main', changed: false, sent: null, yaml: { settings: 'opacity: 0.8\n', live: '' },
          fields: moduleFields({ module: 'bars', settings: { bass_swell: 0.4 }, bloom: 0 }, '1.46.0'),
          look: { module: 'bars', opacity: 0.8, anchor: 'bottom', palette: { source: 'config', pick: 'vivid' }, amplify: 200, colors: ['#000000', '#33aacc'], colorOption: 'colors' } },
        { name: 'milk', changed: false, sent: null, yaml: { settings: '', live: '' },
          projectm: [{ monitor: 'DP-1', preset: 'Swirl', file: '/p/Swirl.milk', locked: false, rating: 2, undo: true, looks: true, scales: true, deals: true }],
          look: { engine: 'projectm', module: 'projectm', opacity: 1, anchor: 'bottom', palette: { source: 'config', pick: 'vivid' }, colors: [], colorOption: null,
            projectm: { fps: 30, preset_duration: 30, transparency: 0, tint: 0.5, blend: 3, scale: 0.5, traits: ['calm', 'dark'], match_colors: false, pointer: 'ripple' } } },
        // A sleeve page with its fields, on a sleeve before the song fade
        { name: 'page', changed: false, sent: null, yaml: { settings: '', live: '' }, fields: styleFields(SLEEVE_LOOK, '0.80.0'),
          look: { ...SLEEVE_LOOK, opacity: 1, anchor: 'bottom', palette: { source: 'config', pick: 'vivid' }, colors: ['#ffffff'], colorOption: 'colors' } }],
        choices: { modules: ['bars', 'radial'], anchors: ['bottom', 'top'], picks: ['vivid'], swatches: { ocean: ['#003a5c', '#33aacc'] }, traits: ['calm', 'flashing'], sleeve: { now: ['full', 'lyrics'], positions: ['top-left'], aligns: ['left'], covers: [], groups: ['lyrics', 'words', 'backing', 'opacity', 'now panel'] } }
      }),
      setPreset: sinon.stub().resolves(),
      change: sinon.stub().resolves(),
      projectm: sinon.stub().resolves()
    };
    settings = {
      describe: sinon.stub().resolves({ path: '/home/me/.config/backdrop/config.yaml', errors: [], warnings: [], fields: [
        { key: 'display.order', kind: 'choice', choices: ['shuffle', 'random'], help: 'How next picks', value: 'random', default: 'random', inFile: false, applies: 'live' },
        { key: 'library.trash_days', kind: 'integer', help: 'Days in the trash', value: 30, default: 30, inFile: true, applies: 'live' },
        { key: 'library.watch_imports', kind: 'boolean', help: 'Import by itself', value: false, default: false, inFile: true, applies: 'live' },
        { key: 'sources.pexels.api_key', kind: 'secret', help: 'API key', set: true, fromEnvironment: false, inFile: true, applies: 'command' }
      ] })
    };
    const stats = { collect: sinon.stub().resolves({
      library: { kinds: [{ kind: 'video', total: 1, new: 1, kept: 0, skipped: 0, pending: 0, duration: 12 }], total: { kind: 'total', total: 1, new: 1, kept: 0, skipped: 0, pending: 0, duration: 12 } },
      ratings: { byRating: [0, 0, 0, 0], rated: 0, orientations: { landscape: 0, portrait: 0 }, changes: 0, last: null },
      resolutions: [{ bucket: '1080p', count: 1 }], sources: [], queries: [],
      recent: { days: 7, added: 1, ratings: 0, searches: 0, searches_all_time: 0, duplicates: 0 },
      storage: { dirs: [{ name: 'media', path: '/m', files: 1, bytes: 1024 }], bytes: 1024, trashDays: 30 },
      monitors: null, playback: { groups: [], expensive: [], software: 0 }, quota: null
    }) };
    const doctor = { check: sinon.stub().resolves({ ok: true, failed: 0, warned: 0, checks: [{ group: 'tools', name: 'mpv', status: 'ok', detail: 'plays the wallpaper' }] }) };
    server = new WebServer({
      config, database: db, logger: silentLogger, display, library, visualizer, settings, stats, doctor, token, version: '9.9.9',
      thumbnail: async () => null,
      search: search = {
        search: sinon.stub().resolves({ summary: { searchId: 1, added: 1, updated: 0, filtered: 0, fetched: 1, pages: 1 },
          results: [{ id: 9, kind: 'video', width: 1920, height: 1080, duration: 12, author: 'A', status: 'new', downloaded: false, preview: null }] }),
        results: sinon.stub().returns([]),
        startDownload: sinon.stub().returns({ job: { running: true, total: 1, done: 0 } }),
        status: sinon.stub().returns({ job: null }),
        previewUrl: () => null
      }
    });
    base = `http://127.0.0.1:${await server.listen(0)}`;
  });

  afterEach(async () => {
    await server.close();
    db.close();
    await fs.remove(dir);
  });

  // A page signed in through the token address, recording console errors and failed requests
  async function open(pathname) {
    const page = await within('opening a page', browser.newPage());
    page.setDefaultTimeout(STEP_MS);
    withEvidence(page, () => server.hub.streams.size);
    errors = [];
    // Failed requests by URL; the stand-in has no thumbnails, so those 404s are expected
    page.on('response', response => {
      if (response.status() >= 400 && !/\/thumbs\/\d+\.jpg(\?|$)/.test(response.url())) errors.push(`${response.status()} ${response.url()}`);
    });
    page.on('console', message => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text());
    });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/?token=${token}`);
    if (pathname !== '/') await page.goto(`${base}${pathname}`);
    return page;
  }

  it('says what a page was doing when a wait on it times out', async () => {
    const page = await open('/library');
    const failure = await page.waitForSelector('.never', { timeout: 300 }).then(() => null, error => error.message);
    expect(failure).to.match(/Timeout 300ms exceeded/);
    expect(failure).to.match(/page after \d+ ms: complete, 1 tiles, toast: none; \d event streams; load /);
    expect(failure).to.match(/GET \/api\/media: 200 in \d+ ms/);
    await within('closing a page', page.close());
  });

  it('has the token on a page opened while the first one still waits for the server to take it', async () => {
    const answer = display.status;
    display.status = async (...args) => { await new Promise(resolve => setTimeout(resolve, 700)); return answer(...args); };
    const page = await open('/library');
    await page.waitForSelector('.tile');
    await within('closing a page', page.close());
  });

  it('draws Now playing from the event stream and sends next', async () => {
    const page = await open('/');
    await page.waitForSelector('.card .item-title');
    expect(await page.textContent('.card .monitor-name')).to.equal('DP-1');
    expect(await page.textContent('.card .item-title')).to.include('ocean.mp4');
    expect(await page.textContent('#daemon')).to.equal('running, pid 4242');
    // The playlist filter, and the monitor it leaves empty
    expect(await page.isVisible('#playlist-field')).to.equal(true);
    expect(await page.textContent('#playlist')).to.equal('tags ocean, night (nothing matches on DP-1, which play everything)');
    await page.click('#clear-playlist');
    await page.waitForFunction(() => document.querySelector('.toast')?.textContent.includes('Playlist cleared'));
    expect(display.playlist.lastCall.args[0]).to.deep.equal({ clear: true });
    // The address bar lost the token
    expect(new URL(page.url()).search).to.equal('');
    await page.click('button[data-action="next"]');
    await page.waitForFunction(() => !document.querySelector('.card.busy'));
    expect(display.next.firstCall.args[0]).to.deep.equal({ monitor: 'DP-1' });
    expect(errors).to.deep.equal([]);
    await within('closing a page', page.close());
  });

  it('takes the menu\'s keys on Now playing for the card shown, but not while typing in a field', async () => {
    const page = await open('/');
    await page.waitForSelector('.card .item-title');
    const kept = [];
    await page.route('**/api/monitors/DP-1/keep', async route => {
      kept.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ changed: true, item: null, warnings: [] }) });
    });
    await page.keyboard.press('n');
    await page.waitForFunction(() => !document.querySelector('.card.busy'));
    expect(display.next.callCount).to.equal(1);
    // The rating carries the item shown, which the server checks against what plays
    await page.keyboard.press('2');
    await page.waitForFunction(() => !document.querySelector('.card.busy'));
    expect(kept).to.deep.equal([{ rating: 2, item: id }]);
    // Typed into the durations: text, not a next
    await page.click('#durations input[name="image"]');
    await page.keyboard.press('n');
    expect(display.next.callCount).to.equal(1);
    expect(errors).to.deep.equal([]);
    await within('closing a page', page.close());
  });

  it('keeps the token a page was given only once the server takes it', async () => {
    const page = await open('/');
    await page.waitForFunction(() => document.querySelector('#daemon')?.textContent.startsWith('running'));
    // Another site opening the page with a token of its own: refused, and the kept one stays
    await page.goto(`${base}/?token=junk`);
    await page.waitForFunction(() => document.querySelector('.toast')?.textContent.includes('no token'));
    expect(await page.evaluate(() => localStorage.getItem('backdrop-token'))).to.equal(token);
    await page.goto(`${base}/`);
    await page.waitForFunction(() => document.querySelector('#daemon')?.textContent.startsWith('running'));
    await within('closing a page', page.close());
  });

  it('goes on in an open tab once another has the token of a restarted backdrop web', async () => {
    const context = await within('opening a context', browser.newContext());
    const [old, fresh] = [await context.newPage(), await context.newPage()];
    for (const page of [old, fresh]) page.setDefaultTimeout(STEP_MS);
    const running = page => page.waitForFunction(() => document.querySelector('#daemon')?.textContent.startsWith('running'));
    await old.goto(`${base}/?token=${token}`);
    await running(old);
    // Restarted on the same port: another token, and the old tab's stream gone
    server.token = 'another-run-token-0123456789';
    for (const response of server.hub.streams) response.destroy();
    await old.waitForFunction(() => document.querySelector('.toast.error')?.textContent.includes('no token'));
    await fresh.goto(`${base}/?token=${server.token}`);
    await running(fresh);
    await running(old);
    await old.click('button[data-action="next"]');
    await old.waitForFunction(() => !document.querySelector('.card.busy'));
    expect(display.next.callCount).to.equal(1);
    await within('closing a context', context.close());
  });

  it('closes its event stream while the tab is hidden, and opens it again when shown', async () => {
    const page = await open('/');
    await page.waitForFunction(() => document.querySelector('#daemon')?.textContent.startsWith('running'));
    const streams = () => server.hub.streams.size;
    expect(streams()).to.equal(1);
    const visibility = hidden => page.evaluate(value => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await visibility(true);
    for (let tries = 0; streams() && tries < 50; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    expect(streams()).to.equal(0);
    await visibility(false);
    for (let tries = 0; !streams() && tries < 50; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    expect(streams()).to.equal(1);
    expect(errors).to.deep.equal([]);
    await within('closing a page', page.close());
  });

  it('steps the Library dialog past a skipped item and onto the next page, and rates History tiles by key', async () => {
    const base = library.item();
    const each = n => ({ ...base, id: id + n, file: `clip-${n}.mp4` });
    const pages = { 1: [each(0), each(1), each(2)], 2: [each(3)] };
    let skipped = null;
    library.list = sinon.stub().callsFake(filters => {
      const number = Number(filters.page ?? 1);
      return { total: 4, page: number, pages: 2, per_page: 3, items: pages[number].filter(item => item.id !== skipped) };
    });
    library.item = sinon.stub().callsFake(itemId => each(Number(itemId) - id));
    library.rate = sinon.stub().callsFake(async (itemId, rating) => {
      if (rating === 0) skipped = Number(itemId);
      return { item: { ...each(Number(itemId) - id), status: rating ? 'kept' : 'skipped', rating: rating ? { value: rating } : null }, warnings: [] };
    });
    const page = await open('/library');
    await page.waitForSelector('.tile');
    const title = () => page.textContent('#details-title');
    await page.click('.tile:nth-child(2)');
    await page.waitForSelector('#details[open]');
    await page.waitForFunction(() => !document.querySelector('#details.busy'));
    expect(await title()).to.include('clip-1.mp4');
    // Skipped, the item leaves the list: n opens the one after it, not the first
    await page.keyboard.press('s');
    await page.waitForFunction(() => document.querySelector('.toast')?.textContent.endsWith('skipped'));
    await page.waitForFunction(() => document.querySelectorAll('.tile').length === 2 && !document.querySelector('#details.busy'));
    await page.keyboard.press('n');
    await page.waitForFunction(() => document.querySelector('#details-title')?.textContent.includes('clip-2.mp4'));
    // The last on the page: n goes on to the next page's first
    await page.waitForFunction(() => !document.querySelector('#details.busy'));
    await page.keyboard.press('n');
    await page.waitForFunction(() => document.querySelector('#details-title')?.textContent.includes('clip-3.mp4'));
    expect(await page.textContent('#page')).to.equal('page 2 of 2');
    await within('closing a page', page.close());

    // History: the keys rate the tile under the pointer
    library.history = sinon.stub().returns({ plays: [7, 8].map(n => ({ id: n, monitor: 'DP-1', started_at: new Date().toISOString(), seconds: 60, item: each(n - 7) })) });
    const history = await open('/history');
    await history.waitForSelector('.tile.play');
    await history.waitForSelector('.tile.play.current');
    await history.hover('.tile.play:nth-child(2)');
    await history.waitForSelector('.tile.play:nth-child(2).current');
    await history.keyboard.press('3');
    await history.waitForFunction(() => document.querySelector('.toast')?.textContent.endsWith('kept 3/3'));
    expect(library.rate.lastCall.args).to.deep.equal([String(id + 1), 3]);
    await within('closing a page', history.close());
  });

  it('draws a control back when its change is refused, over a dialog too, and stays on the page whose next failed', async () => {
    const refuse = async route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'refused here' }) });
    const refused = page => page.waitForFunction(() => document.querySelector('.toast.error')?.textContent === 'refused here' && !document.querySelector('.busy'));
    let page = await open('/');
    await page.waitForSelector('.card .item-title');
    await page.route('**/api/parts', refuse);
    await page.route('**/api/monitors/DP-1/*', refuse);
    await page.click('#visualizer');
    await refused(page);
    expect(await page.isChecked('#visualizer')).to.equal(false);
    await page.selectOption('[data-adjust="speed"]', '0.5');
    await page.waitForFunction(() => document.querySelector('[data-adjust="speed"]').value === '1');
    // The slider has the focus, and is drawn back all the same
    await page.focus('[data-adjust="dim"]');
    await page.keyboard.press('End');
    await page.waitForFunction(() => document.querySelector('[data-adjust="dim"]').value === '0' && document.querySelector('.dim-value').textContent === '0');
    await within('closing a page', page.close());

    page = await open('/visualizer');
    await page.waitForSelector('[data-instance="main"] [data-setting="module"]');
    await page.route('**/api/visualizer/live', refuse);
    await page.focus('[data-instance="main"] [data-setting="module"]');
    await page.selectOption('[data-instance="main"] [data-setting="module"]', 'radial');
    await refused(page);
    expect(await page.inputValue('[data-instance="main"] [data-setting="module"]')).to.equal('bars');
    await within('closing a page', page.close());

    library.list = sinon.stub().callsFake(filters => ({ total: 3, page: Number(filters.page ?? 1), pages: 3, per_page: 1, items: [library.item()] }));
    page = await open('/library');
    await page.waitForSelector('.tile');
    await page.route('**/api/media?*page=2', refuse);
    await page.click('#next-page');
    await refused(page);
    expect(new URL(page.url()).search).to.equal('');
    expect(await page.textContent('#page')).to.equal('page 1 of 3');
    await page.unroute('**/api/media?*page=2');
    await page.click('#next-page');
    await page.waitForFunction(() => document.querySelector('#page').textContent === 'page 2 of 3');
    expect(new URL(page.url()).search).to.equal('?page=2');
    await page.click('.tile');
    await page.waitForSelector('#details[open]');
    await page.route(`**/api/media/${id}`, route => (route.request().method() === 'PATCH' ? refuse(route) : route.continue()));
    await page.selectOption('#details [data-adjust="speed"]', '0.5');
    await refused(page);
    expect(await page.inputValue('#details [data-adjust="speed"]')).to.equal('1');
    // The toast lies over the dialog's backdrop, in the corner it has on every page
    expect(await page.$eval('.toast', toast => {
      const { right, bottom } = toast.getBoundingClientRect();
      return [toast.matches(':popover-open'), Math.round(document.documentElement.clientWidth - right), Math.round(window.innerHeight - bottom)];
    })).to.deep.equal([true, 16, 16]);
    await within('closing a page', page.close());
  });

  it('keeps the focus on what had it when a page draws again', async () => {
    let page = await open('/visualizer');
    await page.waitForSelector('.preset-card');
    // Marks what is there, makes the page draw again, and tells what has the focus once the marks are gone
    const redrawn = async (selector, change) => {
      await page.focus(selector);
      await page.evaluate(() => { document.activeElement.marked = true; });
      await change();
      await page.waitForFunction(wanted => document.querySelector(wanted) && !document.querySelector(wanted).marked, selector);
      return page.evaluate(wanted => document.activeElement === document.querySelector(wanted), selector);
    };
    const snapshot = async () => server.hub.changed();
    expect(await redrawn('.preset-card[data-preset="wave"]', snapshot)).to.equal(true);
    expect(await redrawn('[data-instance="main"] [data-swatch="ocean"]', snapshot)).to.equal(true);
    expect(await redrawn('[data-instance="milk"] .projectm-presets [aria-label="Rate 3"]', snapshot)).to.equal(true);
    await page.$eval('[data-instance="main"] details[data-group="module settings"]', details => { details.open = true; });
    const field = '[data-instance="main"] [data-field="bass_swell"]';
    expect(await redrawn(field, () => page.selectOption(field, '1'))).to.equal(true);
    await within('closing a page', page.close());

    page = await open('/history');
    await page.waitForSelector('.tile.play .play-again:not(:disabled)');
    expect(await redrawn('.tile.play[data-play="7"] [data-rating="2"]', async () => {
      // The wallpaper moved on: another play comes first
      const [play] = library.history().plays;
      library.history.returns({ plays: [{ ...play, id: 8 }, play] });
      state.monitors[0].playing = { ...state.monitors[0].playing, id: id + 1 };
      await snapshot();
    })).to.equal(true);
    expect(await page.$$eval('.tile.play', tiles => tiles.length)).to.equal(2);
    expect(errors).to.deep.equal([]);
    await within('closing a page', page.close());
  });

  it('downloads the search results picked, keeps the next picks, and drops a slower earlier search', async () => {
    const result = (id, more = {}) => ({ id, kind: 'video', width: 1920, height: 1080, duration: 12, author: 'A', status: 'new', downloaded: false, preview: null, ...more });
    const answer = (searchId, ...results) => ({ summary: { searchId, added: results.length, updated: 0, filtered: 0, fetched: results.length, pages: 1 }, results });
    let answerSlow;
    search.search = sinon.stub().callsFake(({ query }) => (query === 'slow' ? new Promise(resolve => { answerSlow = () => resolve(answer(1, result(1))); }) : Promise.resolve(answer(2, result(7), result(8), result(9)))));
    const page = await open('/search');
    const names = () => page.$$eval('#results .result-name', tiles => tiles.map(tile => tile.textContent));
    const find = async query => {
      await page.fill('[name="query"]', query);
      await page.click('#search button[type="submit"]');
    };
    await find('slow');
    await page.waitForFunction(() => document.querySelector('#results').classList.contains('busy'));
    await find('fast');
    await page.waitForSelector('#results .pick');
    const answered = page.waitForResponse(response => response.url().endsWith('/api/search'));
    answerSlow();
    await (await answered).finished();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(await names()).to.deep.equal(['#7', '#8', '#9']);

    // One result picked by hand is enough
    expect(await page.isDisabled('#download')).to.equal(true);
    await page.check('#results .pick[value="8"]');
    expect(await page.isDisabled('#download')).to.equal(false);
    expect(await page.isDisabled('#select-all')).to.equal(false);
    search.status.returns({ job: { running: true, total: 1, done: 0 } });
    search.results.returns([result(7), result(8, { downloaded: true }), result(9)]);
    await page.click('#download');
    await page.waitForFunction(() => !document.querySelector('#results .pick[value="8"]').checked);
    expect(search.startDownload.lastCall.args).to.deep.equal([[8]]);
    // Picked for the next batch while it runs: still picked once it ends
    await page.check('#results .pick[value="9"]');
    expect(await page.isDisabled('#download')).to.equal(true);
    search.status.returns({ job: { running: false, total: 1, done: 1, summary: { downloaded: [8], duplicates: [], errors: [] } } });
    await page.waitForFunction(() => document.querySelector('#results .pick[value="8"]').disabled);
    expect(await page.$$eval('#results .pick:checked', boxes => boxes.map(box => box.value))).to.deep.equal(['9']);
    expect(await page.isDisabled('#download')).to.equal(false);
    expect(errors).to.deep.equal([]);
    await within('closing a page', page.close());
  });

  it('draws the Library, Visualizer, Config and Status pages', async () => {
    let page = await open('/library');
    await page.waitForSelector('.tile');
    expect(await page.textContent('#count')).to.equal('1-1 of 1 items');
    // The tag filter as the playlist
    await page.fill('input[name="tag"]', 'ocean night');
    await page.click('#play-these');
    await page.waitForFunction(() => document.querySelector('.toast')?.textContent.startsWith('Playlist set'));
    expect(display.playlist.lastCall.args[0]).to.deep.equal({ tag: ['ocean', 'night'] });
    // Conditions: put together from colors, with a slider and typed, each a chip and in the address
    // A named look is one press, and another takes it away; one no item has is not offered
    expect(await page.$$eval('#named-looks button', buttons => buttons.map(button => button.textContent))).to.deep.equal(['quiet 7']);
    await page.click('#named-looks button');
    await page.waitForFunction(() => new URLSearchParams(location.search).get('tag') === 'ocean night look:quiet');
    expect(library.list.lastCall.args[0].tag).to.deep.equal(['ocean', 'night', 'look:quiet']);
    await page.click('#named-looks button');
    await page.click('#looks summary');
    for (const word of ['dark', 'blue', 'green']) await page.click(`#color-picker [data-word="${word}"]`);
    await page.click('#add-color');
    await page.focus('.measure .most');
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => document.querySelectorAll('#conditions button').length === 2);
    const conditions = ['dark blue + dark green>=30%', 'brightness<=0.95'];
    await page.waitForFunction(() => new URLSearchParams(location.search).getAll('where').length === 2);
    expect(new URL(page.url()).searchParams.getAll('where')).to.deep.equal(conditions);
    expect(library.list.lastCall.args[0].where).to.deep.equal(conditions);
    expect(await page.textContent('.measure output')).to.equal('to 0.95');
    await page.fill('#playlists input[name="name"]', 'mine');
    await page.press('#playlists input[name="name"]', 'Enter');
    await page.waitForFunction(() => document.querySelector('.toast')?.textContent.startsWith('Saved "mine"'));
    expect(display.playlists.save.lastCall.args).to.deep.equal(['mine', { tag: ['ocean', 'night'], where: conditions }, { replace: false }]);
    // The conditions as a look of one's own, which takes their place as a tag
    await page.fill('#save-look input', 'Deep Sea');
    await page.press('#save-look input', 'Enter');
    await page.waitForSelector('#named-looks [data-look="deep-sea"][aria-pressed="true"]');
    expect(library.looks.save.lastCall.args).to.deep.equal(['deep-sea', conditions, { replace: false }]);
    expect(await page.inputValue('input[name="tag"]')).to.equal('ocean night look:deep-sea');
    expect(await page.isHidden('#conditions')).to.equal(true);
    await page.click('#named-looks [data-look="deep-sea"]');
    expect(await page.inputValue('input[name="tag"]')).to.equal('ocean night');
    // A saved one picked puts its filters in the form
    await page.selectOption('#playlists select', 'sea');
    await page.waitForFunction(() => document.querySelectorAll('#conditions button').length === 1);
    expect(await page.inputValue('select[name="min_rating"]')).to.equal('2');
    await page.click('#play-saved');
    await page.waitForFunction(() => document.querySelector('.toast')?.textContent === 'Playing "sea"');
    expect(display.playlist.lastCall.args[0]).to.deep.equal({ name: 'sea' });
    await page.click('#conditions button');
    await page.waitForFunction(() => document.querySelector('#conditions').hidden);
    // The details dialog shows the analysis and takes the rating keys
    await page.click('.tile');
    await page.waitForSelector('#details[open]');
    await page.waitForSelector('.analysis-bars meter');
    expect(await page.textContent('.analysis-bars')).to.equal('brightness0.412');
    expect(await page.textContent('.shares')).to.equal('blue 63%mainlooks dark');
    await page.waitForFunction(() => !document.querySelector('#details.busy'));
    await page.keyboard.press('2');
    await page.waitForFunction(() => document.querySelector('.toast')?.textContent.endsWith('kept 2/3'));
    expect(library.rate.lastCall.args).to.deep.equal([String(id), 2]);
    await within('closing a page', page.close());

    // History: each play with when and for how long, rated from its buttons
    page = await open('/history');
    await page.waitForSelector('.tile.play');
    expect(await page.textContent('.play-when')).to.match(/^\d\d:\d\d on DP-1 for 1:15$/);
    await page.waitForFunction(() => document.querySelector('.play-again')?.textContent === 'Play again on DP-1');
    await page.click('.tile.play [data-rating="2"]');
    await page.waitForFunction(() => document.querySelector('.toast')?.textContent.endsWith('kept 2/3'));
    expect(library.rate.lastCall.args.slice(1)).to.deep.equal([2]);
    expect(library.history.lastCall.args[0]).to.deep.equal({ monitor: null, limit: '60' });
    await within('closing a page', page.close());

    page = await open('/visualizer');
    await page.waitForSelector('.instance .instance-name');
    expect(await page.textContent('.instance-name')).to.equal('main');
    expect(await page.$$eval('.instance:first-child .swatch .dot', dots => dots.map(dot => dot.style.background))).to.have.length(2);
    // A GLava's module settings, for the glava installed
    expect(await page.$eval('[data-instance="main"] [data-field="bass_swell"]', select => select.value)).to.equal('0.4');
    await page.$eval('[data-instance="main"] details[data-group="module settings"]', details => { details.open = true; });
    await page.selectOption('[data-instance="main"] [data-field="bass_swell"]', '1');
    await page.waitForFunction(() => !document.querySelector('.instance.busy'));
    expect(visualizer.change.lastCall.args).to.deep.equal(['main', { bars: { bass_swell: 1 } }, { restricted: true }]);
    // The card follows its own change though the select has the focus, and another's state once the focus is gone
    const described = await visualizer.describe();
    const radial = structuredClone(described);
    Object.assign(radial.instances[0].look, { module: 'radial', palette: { source: 'wallpaper', pick: 'vivid' } });
    visualizer.describe.resolves(radial);
    await page.focus('[data-instance="main"] [data-setting="module"]');
    await page.selectOption('[data-instance="main"] [data-setting="module"]', 'radial');
    await page.waitForFunction(() => document.querySelector('[data-instance="main"] .instance-engine').textContent === 'radial');
    visualizer.describe.resolves(described);
    await page.selectOption('[data-instance="main"] [data-setting="module"]', 'bars');
    await page.waitForFunction(() => document.querySelector('[data-instance="main"] .instance-engine').textContent === 'bars');
    // The sleeve page's fields in their groups: one the installed sleeve lacks is disabled, saying why; a pick sends
    // the changes the service gave for it
    expect(await page.$$eval('.instance[data-instance="page"] .style-fields summary', items => items.map(item => item.textContent)))
      .to.deep.equal(['Lyrics', 'Words', 'Backing', 'Opacity', 'Now panel']);
    expect(await page.$eval('[data-instance="page"] [data-field="song_fade"]', select => [select.disabled, select.parentElement.querySelector('.small').textContent]))
      .to.deep.equal([true, 'needs sleeve 0.81.0 or later (found 0.80.0)']);
    await page.$eval('[data-instance="page"] details[data-group="opacity"]', details => { details.open = true; });
    await page.selectOption('[data-instance="page"] [data-field="opacity_lyrics_past_opacity"]', '0.5');
    await page.waitForFunction(() => !document.querySelector('.instance.busy'));
    expect(visualizer.change.lastCall.args).to.deep.equal(['page', { sleeve: { style: { '--lyrics-past-opacity': '0.5' } } }, { restricted: true }]);
    // A milkglass's presets: its rating pressed, and a button sends what it says for the preset that shows
    const milk = '[data-instance="milk"]';
    expect(await page.$$eval(`${milk} .projectm-presets button[aria-pressed="true"]`, buttons => buttons.map(button => button.textContent))).to.deep.equal(['\u2605\u2605']);
    expect(await page.$eval(`${milk} [name="scale"]`, input => [input.value, input.closest('label').hidden])).to.deep.equal(['0.5', false]);
    expect(await page.$eval(`${milk} [name="tint"]`, input => [input.value, input.closest('label').hidden])).to.deep.equal(['0.5', false]);
    expect(await page.$eval(`${milk} [name="traits"]`, select => [select.value, [...select.options].map(option => option.value)]))
      .to.deep.equal(['calm, dark', ['any', 'calm', '-calm', 'flashing', '-flashing', 'calm, dark']]);
    for (const [name, value, changes] of [['traits', '-flashing', { traits: ['-flashing'] }], ['match_colors', 'matching', { match_colors: true }], ['pointer', 'off', { pointer: 'off' }]]) {
      await page.selectOption(`${milk} [name="${name}"]`, value);
      await page.waitForFunction(() => !document.querySelector('.instance.busy'));
      expect(visualizer.change.lastCall.args).to.deep.equal(['milk', { projectm: changes }, { restricted: true }]);
    }
    await page.click(`${milk} [aria-label="Rate 3"]`);
    await page.waitForFunction(() => !document.querySelector('.instance.busy'));
    expect(visualizer.projectm.lastCall.args).to.deep.equal(['milk', { command: 'rate', rating: 3, monitor: 'DP-1', file: '/p/Swirl.milk' }]);
    expect(await page.$eval('#background', select => [select.value, select.options.length])).to.deep.equal(['cover-flow', 3]);
    // Under a heading for each layout
    expect(await page.$$eval('#gallery > *', items => items.map(item => (item.tagName === 'H3' ? item : item.querySelector('strong')).textContent)))
      .to.deep.equal(['none', 'Visualizer (1)', 'ring', 'Song below (1)', 'wave']);
    expect(await page.$$eval('#preset optgroup', groups => groups.map(group => [group.label, group.children.length]))).to.deep.equal([['Visualizer', 1], ['Song below', 1]]);
    // The presets with their screenshots and descriptions, the one in force pressed
    await page.waitForFunction(() => document.querySelector('.preset-shot img')?.complete);
    expect(await page.$$eval('.preset-card', cards => cards.map(card => [card.querySelector('strong').textContent, card.querySelector('.small').textContent, card.getAttribute('aria-pressed')])))
      .to.deep.equal([['none', 'No preset: the visualizer section as the config file sets it', 'true'], ['ring', 'A ring', 'false'], ['wave', 'wave fill', 'false']]);
    expect(await page.$eval('.preset-shot img', image => image.naturalWidth)).to.equal(16);
    await page.click('.preset-card[data-preset="wave"]');
    await page.waitForFunction(() => !document.querySelector('.preset-card.busy'));
    expect(visualizer.setPreset.firstCall.args).to.deep.equal(['wave']);
    await within('closing a page', page.close());

    page = await open('/config');
    await page.waitForSelector('[data-key="display.order"]');
    expect(await page.getAttribute('[data-key="sources.pexels.api_key"]', 'placeholder')).to.equal('set (type to replace)');
    await within('closing a page', page.close());

    // A reset keeps the edits of the other settings, and drops its own
    page = await open('/config');
    await page.waitForSelector('[data-key="library.trash_days"]');
    await page.fill('[data-key="library.trash_days"]', '5');
    await page.check('[data-key="library.watch_imports"]');
    settings.reset = sinon.stub().callsFake(() => settings.describe());
    await page.click('.config-row:has([data-key="library.watch_imports"]) button');
    await page.waitForFunction(() => document.querySelector('.toast')?.textContent.includes('back to its default'));
    expect(await page.inputValue('[data-key="library.trash_days"]')).to.equal('5');
    expect(await page.isChecked('[data-key="library.watch_imports"]')).to.equal(false);
    expect(await page.textContent('#pending')).to.equal('1 change: library.trash_days');
    await within('closing a page', page.close());

    page = await open('/search');
    await page.fill('[name="query"]', 'sea');
    await page.click('#search button[type="submit"]');
    await page.waitForSelector('#results .pick');
    await page.check('#results .pick');
    expect(await page.textContent('#download')).to.equal('Download 1');
    await within('closing a page', page.close());

    page = await open('/status');
    await page.waitForSelector('#library tbody tr');
    await page.click('#run-checks');
    await page.waitForSelector('#checks tbody tr');
    expect(await page.textContent('#checks-summary')).to.equal('All passed');
    expect(errors).to.deep.equal([]);
    await within('closing a page', page.close());
  });
});
