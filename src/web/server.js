import fs from 'fs-extra';
import http from 'http';
import { pipeline } from 'stream/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { cachedThumbnail, thumbnailFor } from '../library/thumbnail.js';
import { presetShot } from '../visualizer/PresetShots.js';
import { FILTER_FIELDS } from '../library/filterText.js';
import { mediaJson, playingJson } from '../utils/mediaView.js';
import { refusal } from './auth.js';
import { EventHub } from './events.js';

// The HTTP side of `backdrop web` (docs/specs/web.md): node:http with a small router, JSON in and out, the pages'
// static files, thumbnails and the event stream. Everything a request changes goes through DisplayService and
// RatingService, as the CLI's commands do, and is followed by a snapshot to every page.

export const STATIC_DIR = fileURLToPath(new URL('../../share/web/', import.meta.url));
const MAX_BODY = 64 * 1024;
// Thumbnails made at once: a library page asks for dozens, each an ffmpeg
const THUMBNAIL_CONCURRENCY = 2;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
// Only this server's own files, styles and scripts; nothing inline, nothing from elsewhere
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  // The first visit's URL, and a picture's, carry the token; it must not leave in a Referer
  'referrer-policy': 'no-referrer'
};

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class WebServer {
  constructor({
    config, database, logger, display, rating, library, visualizer, settings, stats, doctor, search = null, token, version = null,
    thumbnail = media => thumbnailFor(media, config.get().paths.thumbnails, { logger, nice: true }),
    // Fetches a search result's picture from its source (fetchPreview), swapped in tests
    fetchImage = fetchPreview,
    // Takes in config changes made elsewhere (see the default below), swapped in tests
    refreshConfig = null,
    staticDir = STATIC_DIR, hub
  }) {
    this.config = config;
    this.database = database;
    this.logger = logger;
    this.display = display;
    this.rating = rating;
    this.library = library;
    this.visualizer = visualizer;
    // ConfigService: the Config page's view and changes of the config file
    this.settings = settings;
    // StatsService and DoctorCommand (its check()), for the Status page
    this.stats = stats;
    this.doctor = doctor;
    // SearchService: the Search panel's searches, downloads and previews
    this.search = search;
    this.fetchImage = fetchImage;
    this.token = token;
    this.version = version;
    // Waiting its turn, a thumbnail whose every request has gone (a page scrolled on, closed) is not made
    // Settings saved elsewhere since the start (a hand edit, the CLI) taken in before each API request, so the pages,
    // next and play agree with the daemon; the web section (the port) stays as started
    this.refreshConfig = refreshConfig ?? (async () => {
      if (typeof config.reloadIfChanged !== 'function') return;
      const { changed, refused, error } = await config.reloadIfChanged({ keep: ['web'] });
      if (changed.length) logger.info('Config changed, taken in', { sections: changed });
      if (refused.length || error) logger.warn('Config changed with invalid values, kept the running ones', { sections: refused, error });
    });
    this.thumbnail = limited((media, wanted) => (wanted() ? thumbnail(media) : null), THUMBNAIL_CONCURRENCY);
    // id: { responses, made }, so one item's thumbnail is made once however many ask at a time
    this.makingThumbnails = new Map();
    this.staticDir = staticDir;
    this.port = null;
    this.hub = hub ?? new EventHub({ runtimeDir: config.get().paths.runtime, snapshot: () => this.freshSnapshot(), logger });
    this.server = http.createServer((request, response) => {
      this.handle(request, response).catch(error => {
        this.logger.error('Web request failed', { url: request.url, error: error.message });
        if (!response.headersSent) this.json(response, 500, { error: error.message });
        else response.end();
      });
    });
    this.routes = this.buildRoutes();
  }

  // Listens on 127.0.0.1; a taken port falls back to a free one. Resolves to the port in use.
  async listen(port) {
    const attempt = wanted => new Promise((resolve, reject) => {
      const failed = error => reject(error);
      this.server.once('error', failed);
      this.server.listen(wanted, '127.0.0.1', () => {
        this.server.off('error', failed);
        resolve(this.server.address().port);
      });
    });
    try {
      this.port = await attempt(port);
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      this.port = await attempt(0);
    }
    await this.hub.start();
    return this.port;
  }

  async close() {
    await this.hub.stop();
    this.server.closeAllConnections?.();
    await new Promise(resolve => this.server.close(() => resolve()));
  }

  // The snapshot for the event stream, with config changes made elsewhere taken in as an API request does: an open Now
  // page makes none
  async freshSnapshot() {
    await this.refreshConfig();
    return this.snapshot();
  }

  // What a page shows: the status (DisplayService.status, as status --json), the durations in force, the settings an
  // item's own values fall back to, and the version
  async snapshot() {
    const { display } = this.config.get();
    return {
      status: await this.display.status(),
      durations: await this.display.durations(),
      settings: { video_loop: display.video_loop ?? 'loop' },
      version: this.version
    };
  }

  buildRoutes() {
    // A change for the item a page showed carries its id (item): refused with 409 when another plays there now, so a
    // double click or a click as the timer moves on never rates or slows an item nobody saw
    const monitorAction = (name, run) => ['POST', new RegExp(`^/api/monitors/([^/]+)/${name}$`), async (request, match) => {
      const monitor = decodeURIComponent(match[1]);
      const body = await this.body(request);
      if (body.item !== undefined && body.item !== null && !Number.isInteger(body.item)) throw new HttpError(400, 'item must be an item id');
      try {
        return await run(monitor, body, body.item ?? undefined);
      } catch (error) {
        if (error.code === 'MOVED_ON') throw new HttpError(409, error.message);
        throw error;
      }
    }];
    const changed = { changed: true };
    return [
      ['GET', /^\/$/, (request, match, response) => this.page(response, 'index.html')],
      ['GET', /^\/library$/, (request, match, response) => this.page(response, 'library.html')],
      ['GET', /^\/history$/, (request, match, response) => this.page(response, 'history.html')],
      ['GET', /^\/visualizer$/, (request, match, response) => this.page(response, 'visualizer.html')],
      ['GET', /^\/config$/, (request, match, response) => this.page(response, 'config.html')],
      ['GET', /^\/status$/, (request, match, response) => this.page(response, 'status.html')],
      ['GET', /^\/search$/, (request, match, response) => this.page(response, 'search.html')],
      ['GET', /^\/api\/stats$/, async () => {
        const { raw, ...shown } = await this.stats.collect();
        return shown;
      }],
      // doctor's checks; slow with a large library (every file is looked for), so the page asks on request
      ['GET', /^\/api\/doctor$/, () => this.doctor.check()],
      ['GET', /^\/api\/config$/, () => this.settings.describe()],
      // { changes: { 'display.order': 'shuffle', ... } }, written together or not at all
      // yaml: { key: text } for values written as YAML, such as display.wallpapers
      ['PATCH', /^\/api\/config$/, async request => {
        const { changes, yaml } = await this.body(request);
        return { ...changed, config: await this.settings.update(changes, yaml) };
      }],
      ['DELETE', /^\/api\/config\/([\w.]+)$/, async (request, match) => ({ ...changed, config: await this.settings.reset(match[1]) })],
      ['GET', /^\/api\/visualizer$/, () => this.visualizer.describe()],
      ['POST', /^\/api\/visualizer\/enabled$/, async request => {
        const { on } = await this.body(request);
        if (typeof on !== 'boolean') throw new HttpError(400, 'Give on as true or false');
        await this.visualizer.setEnabled(on);
        return this.visualizerChanged();
      }],
      // One instance's change until the daemon restarts: { instance, changes } with changes as visualizer settings
      ['POST', /^\/api\/visualizer\/live$/, async request => {
        const { instance, changes, yaml } = await this.body(request);
        // The Advanced box sends YAML text, which the service parses
        if (yaml !== undefined) {
          await this.visualizer.changeYaml(this.text(instance, 'instance'), yaml, { restricted: true });
          return this.visualizerChanged();
        }
        if (changes === null || typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length) {
          throw new HttpError(400, 'Give changes as a mapping of visualizer settings');
        }
        await this.visualizer.change(this.text(instance, 'instance'), changes, { restricted: true });
        return this.visualizerChanged();
      }],
      ['DELETE', /^\/api\/visualizer\/live$/, async () => {
        await this.visualizer.reset();
        return this.visualizerChanged();
      }],
      // projectM's presets: { instance, command: next, previous, lock, unlock, undo or rate (with monitor, file, rating) }
      ['POST', /^\/api\/visualizer\/projectm$/, async request => {
        const { instance, command, rating, monitor, file } = await this.body(request);
        await this.visualizer.projectm(this.text(instance, 'instance'), { command: this.text(command, 'command'), rating, monitor, file });
        return this.visualizerChanged();
      }],
      // Styles of the lyric text for every preset: { colors, lettering, words }, each a name or null for the preset's own
      ['POST', /^\/api\/visualizer\/styles$/, async request => {
        await this.visualizer.setStyles(await this.body(request));
        return this.visualizerChanged();
      }],
      // What is behind every preset: { name }, null or empty for each preset's own
      ['POST', /^\/api\/visualizer\/background$/, async request => {
        const { name } = await this.body(request);
        await this.visualizer.setBackground(name === null || name === '' ? null : this.text(name, 'name'));
        return this.visualizerChanged();
      }],
      ['POST', /^\/api\/visualizer\/preset$/, async request => {
        const { name } = await this.body(request);
        await this.visualizer.setPreset(name === null || name === '' ? null : this.text(name, 'name'));
        return this.visualizerChanged();
      }],
      ['DELETE', /^\/api\/visualizer\/presets\/([\w-]+)$/, async (request, match) => {
        await this.visualizer.deletePreset(match[1]);
        return this.visualizerChanged();
      }],
      ['POST', /^\/api\/visualizer\/presets\/([\w-]+)$/, async (request, match) => {
        const { replace = false } = await this.body(request);
        await this.visualizer.savePreset(match[1], { replace: Boolean(replace) });
        return this.visualizerChanged();
      }],
      ['GET', /^\/static\/([\w.-]+)$/, (request, match, response) => this.staticFile(response, match[1])],
      ['GET', /^\/thumbs\/(\d+)\.jpg$/, (request, match, response) => this.thumbnailFile(response, Number(match[1]))],
      ['GET', /^\/visualizer-shots\/([\w-]+)\.jpg$/, (request, match, response) => this.presetShotFile(response, match[1])],
      ['GET', /^\/api\/state$/, () => this.snapshot()],
      ['GET', /^\/api\/events$/, async (request, match, response) => {
        await this.hub.add(response);
        return { streamed: true };
      }],
      // With the library's filters: { query, tag, keywords, where } (lists of strings) and random, kept for later nexts as
      // `next --tag ...` keeps them
      monitorAction('next', async (monitor, body) => {
        const filters = this.filters(body);
        if (body.random !== undefined) filters.random = Boolean(body.random);
        return { ...changed, ...this.playing((await this.display.next({ monitor, ...filters })).playing) };
      }),
      monitorAction('prev', async monitor => ({ ...changed, ...this.playing((await this.display.prev({ monitor })).playing) })),
      monitorAction('keep', async (monitor, { rating, next = false }, expect) => {
        const result = await this.rating.keep(rating, { monitor, next: Boolean(next), expect });
        return { ...changed, item: mediaJson(this.database, result.rated, undefined, { config: this.config.get() }), warnings: result.warnings, ...(result.playing ? { playing: this.playing(result.playing) } : {}) };
      }),
      monitorAction('skip', async (monitor, body, expect) => {
        const result = await this.rating.skip({ monitor, expect });
        return { ...changed, item: mediaJson(this.database, result.rated, undefined, { config: this.config.get() }), warnings: result.warnings, playing: this.playing(result.playing) };
      }),
      monitorAction('speed', async (monitor, { value }, expect) => ({ ...changed, speed: (await this.display.speed(this.text(value, 'value'), { monitor, expect })).speed })),
      monitorAction('dim', async (monitor, { value }, expect) => {
        const { dim, shown = dim } = await this.display.dim(this.text(value, 'value'), { monitor, expect });
        return { ...changed, dim, shown };
      }),
      monitorAction('bounce', async (monitor, { value }, expect) => {
        const { bounce, bouncing } = await this.display.bounce(this.text(value, 'value'), { monitor, expect });
        return { ...changed, bounce, bouncing };
      }),
      ['GET', /^\/api\/media$/, (request, match, response, url) => this.library.list(listOptions(url.searchParams))],
      ['GET', /^\/api\/media\/facets$/, () => this.library.facets()],
      // What the monitors showed, newest first: ?monitor=NAME&limit=N
      ['GET', /^\/api\/history$/, (request, match, response, url) => this.library.history({
        monitor: url.searchParams.get('monitor'), limit: url.searchParams.get('limit') ?? undefined
      })],
      ['GET', /^\/api\/media\/(\d+)$/, (request, match) => this.library.item(match[1])],
      // Deletes the item's file, as `backdrop remove`; the page asks first
      ['DELETE', /^\/api\/media\/(\d+)$/, async (request, match) => ({ ...changed, ...await this.library.remove(match[1]) })],
      // The Search panel: { kind, query, orientation, max_pages } searches and saves; a saved search's results again;
      // { ids } downloads those, one download at a time, whose progress GET /api/downloads gives
      ['POST', /^\/api\/search$/, async request => ({ ...changed, ...await this.searching().search(await this.body(request)) })],
      ['GET', /^\/api\/search\/(\d+)$/, (request, match) => ({ results: this.searching().results(match[1]) })],
      ['POST', /^\/api\/downloads$/, async request => this.searching().startDownload((await this.body(request)).ids)],
      ['GET', /^\/api\/downloads$/, () => this.searching().status()],
      ['GET', /^\/previews\/(\d+)\.jpg$/, (request, match, response) => this.previewFile(response, Number(match[1]))],
      ['POST', /^\/api\/media\/(\d+)\/rating$/, async (request, match) => ({ ...changed, ...await this.library.rate(match[1], (await this.body(request)).rating) })],
      ['PATCH', /^\/api\/media\/(\d+)$/, async (request, match) => ({ ...changed, item: await this.library.adjust(match[1], await this.body(request)) })],
      ['POST', /^\/api\/media\/(\d+)\/play$/, async (request, match) => {
        const { monitor } = await this.body(request);
        return { ...changed, ...this.playing(await this.library.play(match[1], this.text(monitor, 'monitor'))) };
      }],
      ['POST', /^\/api\/undo$/, async () => {
        const { action, media, warnings } = await this.rating.undo();
        return { ...changed, action, item: media ? mediaJson(this.database, media, undefined, { config: this.config.get() }) : null, warnings };
      }],
      ['POST', /^\/api\/mode$/, async request => {
        const { mode, monitor } = await this.body(request);
        const result = await this.display.mode(this.text(mode, 'mode'), { monitor });
        return { ...changed, mode: result.mode, held: result.held ?? null };
      }],
      // The playlist filter (`backdrop playlist`): { tag, query, keywords, where } (lists of strings), min_rating and kind set it,
      // { name } plays a saved one, { clear: true } drops it; answers { filter, monitors: { name: { count, fallback } } }
      ['POST', /^\/api\/playlist$/, async request => {
        const body = await this.body(request);
        const options = body.clear === true ? { clear: true } : body.name !== undefined ? { name: this.text(body.name, 'name') } : this.lookFilters(body);
        if (!Object.values(options).some(value => (Array.isArray(value) ? value.length : value))) throw new HttpError(400, 'Give filters, the name of a saved playlist, or clear');
        const { filter, monitors } = await this.display.playlist(options);
        return { ...changed, filter, monitors };
      }],
      // The saved playlists (PlaylistService): every one; POST keeps filters, as above, under name ({ replace } over one
      // there is); DELETE drops one. Both answer with the list.
      ['GET', /^\/api\/playlists$/, () => ({ playlists: this.display.playlists.list() })],
      ['POST', /^\/api\/playlists\/([^/]+)$/, async (request, match) => {
        const body = await this.body(request);
        await this.display.playlists.save(decodeURIComponent(match[1]), this.lookFilters(body), { replace: body.replace === true });
        return { ...changed, playlists: this.display.playlists.list() };
      }],
      ['DELETE', /^\/api\/playlists\/([^/]+)$/, async (request, match) => {
        await this.display.playlists.remove(decodeURIComponent(match[1]));
        return { ...changed, playlists: this.display.playlists.list() };
      }],
      // The named looks (LooksService): POST keeps { where } (conditions) under name ({ replace } over one there is), DELETE drops one of
      // the user's. Both answer with the list, which the facets have too
      ['POST', /^\/api\/looks\/([^/]+)$/, async (request, match) => {
        const body = await this.body(request);
        const name = await this.library.looks.save(decodeURIComponent(match[1]), this.lookFilters({ where: body.where }).where, { replace: body.replace === true });
        return { ...changed, name, looks: this.library.looks.list() };
      }],
      ['DELETE', /^\/api\/looks\/([^/]+)$/, async (request, match) => {
        await this.library.looks.remove(decodeURIComponent(match[1]));
        return { ...changed, looks: this.library.looks.list() };
      }],
      ['POST', /^\/api\/daemon$/, async request => {
        const { running } = await this.body(request);
        if (typeof running !== 'boolean') throw new HttpError(400, 'Give running as true or false');
        const result = running ? await this.display.start({}) : await this.display.stop({});
        return { ...changed, action: result.action };
      }],
      ['POST', /^\/api\/parts$/, async request => ({ ...changed, ...await this.setParts(await this.body(request)) })],
      ['POST', /^\/api\/durations$/, async request => {
        // reset drops the durations only; clear also drops next's filters, as `next --clear`
        const { image, video, clear = false, reset = false } = await this.body(request);
        const options = { clear: Boolean(clear), clearDurations: Boolean(reset) };
        if (image !== undefined) options.imageDuration = this.text(image, 'image');
        if (video !== undefined) options.videoDuration = this.text(video, 'video');
        return { ...changed, durations: await this.display.setDurations(options) };
      }]
    ];
  }

  async handle(request, response) {
    const url = new URL(request.url, 'http://localhost');
    const refused = refusal(request, url, { token: this.token, port: this.port });
    if (refused) return this.json(response, refused.status, { error: refused.error });
    const route = this.routes.find(([method, pattern]) => method === request.method && pattern.test(url.pathname));
    if (!route) {
      const known = this.routes.some(([, pattern]) => pattern.test(url.pathname));
      return this.json(response, known ? 405 : 404, { error: known ? 'Method not allowed' : 'Not found' });
    }
    const [method, pattern, run] = route;
    if (url.pathname.startsWith('/api/')) await this.refreshConfig();
    let result;
    try {
      result = await run(request, pattern.exec(url.pathname), response, url);
    } catch (error) {
      const status = error.status ?? 400;
      this.logger.warn('Web request refused', { method, path: url.pathname, error: error.message });
      return this.json(response, status, { error: error.message });
    }
    if (result?.streamed || response.headersSent) return;
    if (result?.changed) {
      delete result.changed;
      this.hub.changed({ state: true });
    }
    this.json(response, 200, result ?? {});
  }

  // A visualizer change's answer: the page's view of the visualizer now, and a snapshot to every page
  async visualizerChanged() {
    return { changed: true, visualizer: await this.visualizer.describe() };
  }

  playing(playing) {
    return playingJson(this.database, playing, { config: this.config.get() });
  }

  // Parts on and off from the page: { wallpaper, visualizer }, each true, false or left out. Parts turned on start the
  // daemon when it is stopped. Returns the status afterwards.
  async setParts(change) {
    const on = Object.entries(change).filter(([, value]) => value === true).map(([part]) => part);
    const off = Object.entries(change).filter(([, value]) => value === false).map(([part]) => part);
    if (!on.length && !off.length) throw new HttpError(400, 'Give wallpaper or visualizer as true or false');
    if (on.length) await this.display.start(Object.fromEntries(on.map(part => [part, true])));
    if (off.length) await this.display.stop(Object.fromEntries(off.map(part => [part, true])));
    return { status: await this.display.status() };
  }

  // The filter's lists in a body, those it has
  filters(body) {
    return Object.fromEntries(FILTER_FIELDS.filter(key => body[key] !== undefined).map(key => [key, this.strings(body[key], key)]));
  }

  // Those with a playlist's least rating and kind
  lookFilters(body) {
    const filters = this.filters(body);
    if (body.min_rating) {
      if (![1, 2, 3].includes(Number(body.min_rating))) throw new HttpError(400, 'min_rating must be 1, 2 or 3');
      filters.stars = Number(body.min_rating);
    }
    if (body.kind) {
      if (!['video', 'image'].includes(body.kind)) throw new HttpError(400, 'kind must be video or image');
      filters.kind = body.kind;
    }
    return filters;
  }

  strings(value, name) {
    if (Array.isArray(value) && value.every(item => typeof item === 'string')) return value.map(item => item.trim()).filter(Boolean);
    throw new HttpError(400, `${name} must be a list of strings`);
  }

  text(value, name) {
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string' && value.trim()) return value.trim();
    throw new HttpError(400, `Missing ${name}`);
  }

  async body(request) {
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BODY) throw new HttpError(413, 'Request too large');
      chunks.push(chunk);
    }
    if (!size) return {};
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      return parsed;
    } catch {
      throw new HttpError(400, 'The body must be a JSON object');
    }
  }

  json(response, status, body) {
    response.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    response.end(JSON.stringify(body));
  }

  // A page: no secret in it, so anyone may load it; its script takes the token from the first URL (common.js)
  async page(response, name) {
    const html = await fs.readFile(path.join(this.staticDir, name), 'utf8');
    response.writeHead(200, { ...SECURITY_HEADERS, 'content-type': TYPES['.html'], 'cache-control': 'no-store' });
    response.end(html);
    return { streamed: true };
  }

  async staticFile(response, name) {
    const type = TYPES[path.extname(name)];
    if (!type || type === TYPES['.html']) throw new HttpError(404, 'Not found');
    const file = path.join(this.staticDir, name);
    const content = await fs.readFile(file).catch(() => null);
    if (!content) throw new HttpError(404, 'Not found');
    response.writeHead(200, { ...SECURITY_HEADERS, 'content-type': type, 'cache-control': 'no-cache' });
    response.end(content);
    return { streamed: true };
  }

  // A visualizer preset's screenshot (PresetShots.js); the page asks with ?v=<when it was taken>, so it can be kept
  async presetShotFile(response, name) {
    const shot = await presetShot(this.config.get().paths.thumbnails, name);
    if (!shot) throw new HttpError(404, 'No screenshot of this preset yet');
    return this.sendFile(response, shot.path, 'private, max-age=86400', 'No screenshot of this preset yet');
  }

  // A JPEG streamed from the disk. Opened before the headers, so one removed since it was found (a purge, a new
  // screenshot) is a 404; a read failing later ends this response only, where an unhandled stream error ended the server.
  async sendFile(response, file, cache, missing) {
    const handle = await fs.promises.open(file, 'r').catch(() => null);
    if (!handle) throw new HttpError(404, missing);
    response.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'image/jpeg', 'cache-control': cache });
    pipeline(handle.createReadStream(), response).catch(error => {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') this.logger.warn('Failed to send a file', { file, error: error.message });
    });
    return { streamed: true };
  }

  searching() {
    if (!this.search) throw new HttpError(404, 'Searching is not available here');
    return this.search;
  }

  // A search result's picture, fetched from its source once and kept with the thumbnails
  async previewFile(response, id) {
    const url = this.searching().previewUrl(id);
    if (!url) throw new HttpError(404, 'No picture for this result');
    const file = path.join(this.config.get().paths.thumbnails, 'previews', `${id}.jpg`);
    if (!await fs.pathExists(file)) {
      // One fetch per picture at a time: the page asks for each once per view, and two at once wrote the same file
      this.fetchingPreviews ??= new Map();
      let fetching = this.fetchingPreviews.get(id);
      if (!fetching) {
        fetching = (async () => {
          const bytes = await this.fetchImage(url).catch(error => {
            throw new HttpError(502, `Cannot fetch the picture: ${error.message}`);
          });
          // Written whole and renamed: a crash mid-write left a cut picture served from then on
          const partial = `${file}.${process.pid}.part`;
          await fs.outputFile(partial, bytes);
          await fs.rename(partial, file);
        })().finally(() => this.fetchingPreviews.delete(id));
        this.fetchingPreviews.set(id, fetching);
      }
      await fetching;
    }
    return this.sendFile(response, file, 'private, max-age=3600', 'No picture for this result');
  }

  // A library item's thumbnail, made when it has none (once per item at a time, at the lowest CPU priority); one made
  // already is served at once, never queued behind ones being made
  async thumbnailFile(response, id) {
    const media = this.database.getMedia(id);
    if (!media?.path) throw new HttpError(404, 'No such item');
    const cached = await cachedThumbnail(media, this.config.get().paths.thumbnails);
    if (cached) return this.sendFile(response, cached, 'private, max-age=300', 'No thumbnail for this item');
    let job = this.makingThumbnails.get(id);
    if (!job) {
      const responses = new Set();
      job = { responses, made: this.thumbnail(media, () => [...responses].some(waiting => !waiting.destroyed)).finally(() => this.makingThumbnails.delete(id)) };
      this.makingThumbnails.set(id, job);
    }
    job.responses.add(response);
    const file = await job.made;
    if (response.destroyed) return undefined;
    if (!file) throw new HttpError(404, 'No thumbnail for this item');
    return this.sendFile(response, file, 'private, max-age=300', 'No thumbnail for this item');
  }
}

// Hosts a search result's picture may come from: the server fetches only these
const PREVIEW_HOSTS = new Set(['images.pexels.com']);
const PREVIEW_BYTES = 4 * 1024 * 1024;

// A search result's picture as bytes: https from a known host, an image, at most PREVIEW_BYTES, within 15 s
export async function fetchPreview(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !PREVIEW_HOSTS.has(parsed.hostname)) throw new Error(`not a picture host backdrop fetches from (${parsed.hostname})`);
  const response = await fetch(parsed, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (!/^image\//.test(response.headers.get('content-type') ?? '')) throw new Error('not an image');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > PREVIEW_BYTES) throw new Error('too large');
  return bytes;
}

// GET /api/media's query string as LibraryService.list takes it: query, tag and where repeat; keywords is space-separated
function listOptions(params) {
  const options = {};
  for (const key of ['kind', 'status', 'min_rating', 'sort', 'page', 'per_page']) {
    if (params.get(key)) options[key] = params.get(key);
  }
  const query = params.getAll('query').filter(Boolean);
  const tag = params.getAll('tag').filter(Boolean);
  const where = params.getAll('where').filter(Boolean);
  const keywords = (params.get('keywords') ?? '').split(/\s+/).filter(Boolean);
  if (query.length) options.query = query;
  if (tag.length) options.tag = tag;
  if (keywords.length) options.keywords = keywords;
  if (where.length) options.where = where;
  return options;
}

// fn limited to concurrency calls at once, the rest waiting their turn
function limited(fn, concurrency) {
  let running = 0;
  const waiting = [];
  const next = () => {
    if (running >= concurrency || !waiting.length) return;
    running++;
    const { args, resolve, reject } = waiting.shift();
    Promise.resolve().then(() => fn(...args)).then(resolve, reject).finally(() => {
      running--;
      next();
    });
  };
  return (...args) => new Promise((resolve, reject) => {
    waiting.push({ args, resolve, reject });
    next();
  });
}
