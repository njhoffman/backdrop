import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { WebServer, fetchPreview } from '../../src/web/server.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';

// A real server on a free port with stand-ins for the services and the event hub, so the run stays offline
describe('WebServer', () => {
  const token = 'test-token-0123456789';
  let dir, db, config, server, base, display, rating, library, visualizer, settings, stats, doctor, hub, thumbs, id;

  const monitor = { name: 'DP-1', width: 1920, height: 1080 };
  const signed = { 'x-backdrop-token': token };
  const get = (url, headers = {}) => fetch(`${base}${url}`, { headers: { ...signed, ...headers }, redirect: 'manual' });
  const post = (url, body, headers = {}) => fetch(`${base}${url}`, {
    method: 'POST', redirect: 'manual',
    headers: { ...signed, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-web-'));
    await fs.outputFile(path.join(dir, 'static', 'index.html'), '<meta content="{{token}}">');
    await fs.outputFile(path.join(dir, 'static', 'library.html'), '<p>library {{token}}</p>');
    await fs.outputFile(path.join(dir, 'static', 'history.html'), '<p>history {{token}}</p>');
    await fs.outputFile(path.join(dir, 'static', 'visualizer.html'), '<p>visualizer</p>');
    await fs.outputFile(path.join(dir, 'static', 'config.html'), '<p>config</p>');
    await fs.outputFile(path.join(dir, 'static', 'status.html'), '<p>status</p>');
    await fs.outputFile(path.join(dir, 'static', 'app.js'), 'export {};');
    await fs.outputFile(path.join(dir, 'thumb.jpg'), 'jpeg');
    config = makeConfig({ 'paths.runtime': dir, 'display.video_loop': 'bounce' });
    db = new DatabaseManager();
    db.initialize(':memory:');
    id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/1.mp4', width: 1920, height: 1080, duration: 12 });
    const playing = { monitor, path: '/m/1.mp4', media: db.getMedia(id), rating: null };
    display = {
      status: sinon.stub().resolves({ mode: 'video', daemon: { running: true }, monitors: [] }),
      durations: sinon.stub().resolves({ image: { seconds: 300, set: false }, video: { seconds: 600, set: false } }),
      next: sinon.stub().resolves({ playing }), prev: sinon.stub().resolves({ playing }),
      speed: sinon.stub().resolves({ monitor, speed: 0.5 }),
      dim: sinon.stub().resolves({ monitor, dim: 20, shown: 30 }),
      bounce: sinon.stub().rejects(new Error('Invalid bounce: maybe')),
      mode: sinon.stub().resolves({ mode: 'image', held: null }),
      playlist: sinon.stub().callsFake(async options => ({ filter: options.clear ? null : options, monitors: { 'DP-1': { count: 2, fallback: false } } })),
      start: sinon.stub().resolves({ action: 'changed' }), stop: sinon.stub().resolves({ action: 'changed' }),
      setDurations: sinon.stub().resolves({ image: { seconds: 90, set: true }, video: { seconds: 600, set: false } })
    };
    rating = {
      keep: sinon.stub().resolves({ rated: db.getMedia(id), warnings: ['playlist update failed'], playing: null }),
      skip: sinon.stub().resolves({ rated: db.getMedia(id), warnings: [], playing }),
      undo: sinon.stub().resolves({ action: 'none', media: null, warnings: [] })
    };
    library = {
      list: sinon.stub().returns({ total: 0, page: 1, pages: 1, per_page: 48, items: [] }),
      facets: sinon.stub().returns({ tags: [], queries: [] }),
      history: sinon.stub().returns({ plays: [] }),
      item: sinon.stub().throws(Object.assign(new Error('No library item #5'), { status: 404 })),
      rate: sinon.stub().resolves({ item: { id: 5 }, warnings: [] }),
      adjust: sinon.stub().resolves({ id: 5, dim: 10 }),
      play: sinon.stub().resolves(playing)
    };
    visualizer = {
      describe: sinon.stub().resolves({ running: true, preset: null }),
      setEnabled: sinon.stub().resolves(), change: sinon.stub().resolves(), projectm: sinon.stub().resolves(), changeYaml: sinon.stub().resolves(), reset: sinon.stub().resolves(),
      setPreset: sinon.stub().resolves(), deletePreset: sinon.stub().resolves({ name: 'calm' }),
      savePreset: sinon.stub().callsFake(async (name, { replace }) => {
        if (!replace) throw Object.assign(new Error(`A preset named ${name} exists`), { status: 409 });
        return { name };
      })
    };
    settings = {
      describe: sinon.stub().resolves({ fields: [] }),
      update: sinon.stub().callsFake(async changes => {
        if (changes?.['display.order'] === 'sorted') throw new Error('display.order must be shuffle or random, not "sorted"');
        return { fields: [{ key: 'display.order' }] };
      }),
      reset: sinon.stub().callsFake(async key => {
        if (key === 'nope.key') throw Object.assign(new Error('Unknown setting: nope.key'), { status: 404 });
        return { fields: [] };
      })
    };
    stats = { collect: sinon.stub().resolves({ library: { total: { total: 3 } }, raw: { stats: 'internal' } }) };
    doctor = { check: sinon.stub().resolves({ ok: true, failed: 0, warned: 0, checks: [] }) };
    hub = { start: sinon.stub().resolves(), stop: sinon.stub().resolves(), changed: sinon.spy(), add: sinon.stub().callsFake(async response => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end('event: state\ndata: {}\n\n');
    }) };
    thumbs = [];
    server = new WebServer({
      config, database: db, logger: silentLogger, display, rating, library, visualizer, settings, stats, doctor, token, version: '9.9.9', hub,
      staticDir: path.join(dir, 'static'),
      thumbnail: async media => { thumbs.push(media.id); return path.join(dir, 'thumb.jpg'); }
    });
    const port = await server.listen(0);
    base = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await server.close();
    db.close();
    await fs.remove(dir);
  });

  it('sends the page to anyone, with no token in it and no cookie', async () => {
    const page = await fetch(`${base}/?token=${token}`, { redirect: 'manual' });
    expect(page.status).to.equal(200);
    expect(page.headers.get('set-cookie')).to.equal(null);
    expect(await page.text()).to.equal('<meta content="{{token}}">');
    expect((await fetch(`${base}/`)).status).to.equal(200);
    expect(page.headers.get('content-security-policy')).to.include("script-src 'self'");
    expect(page.headers.get('referrer-policy')).to.equal('no-referrer');
  });

  it('refuses requests without the token, takes it in the address of a picture, but not of a change', async () => {
    expect((await fetch(`${base}/api/state`)).status).to.equal(401);
    expect((await fetch(`${base}/api/state`, { headers: { cookie: `backdrop_token=${token}` } })).status).to.equal(401);
    expect((await fetch(`${base}/api/state?token=${token}`)).status).to.equal(200);
    expect((await post('/api/undo', {}, { 'x-backdrop-token': 'wrong' })).status).to.equal(401);
    expect((await fetch(`${base}/api/undo?token=${token}`, { method: 'POST', body: '{}' })).status).to.equal(401);
    expect(rating.undo.called).to.equal(false);
  });

  it('answers the state with the status, durations, the settings items fall back to and the version', async () => {
    const body = await (await get('/api/state')).json();
    expect(body).to.deep.equal({
      status: { mode: 'video', daemon: { running: true }, monitors: [] },
      durations: { image: { seconds: 300, set: false }, video: { seconds: 600, set: false } },
      settings: { video_loop: 'bounce' },
      version: '9.9.9'
    });
  });

  it('plays next on the monitor named in the path and tells the pages', async () => {
    const response = await post('/api/monitors/DP-1/next');
    const body = await response.json();
    expect(display.next.firstCall.args[0]).to.deep.equal({ monitor: 'DP-1' });
    expect(body.monitor).to.deep.equal({ name: 'DP-1', width: 1920, height: 1080 });
    expect(body.item).to.include({ id, kind: 'video' });
    expect(hub.changed.calledOnce).to.equal(true);
  });

  it('keeps and skips the playing item, passing on playlist warnings', async () => {
    const kept = await (await post('/api/monitors/DP-1/keep', { rating: 2 })).json();
    expect(rating.keep.firstCall.args).to.deep.equal([2, { monitor: 'DP-1', next: false, expect: undefined }]);
    expect(kept.warnings).to.deep.equal(['playlist update failed']);
    expect(kept.item.id).to.equal(id);
    const skipped = await (await post('/api/monitors/DP-1/skip')).json();
    expect(skipped.playing.item.id).to.equal(id);
  });

  it('passes the item a page showed, and answers 409 when another plays there now', async () => {
    await post('/api/monitors/DP-1/skip', { item: id });
    expect(rating.skip.firstCall.args[0]).to.deep.equal({ monitor: 'DP-1', expect: id });
    await post('/api/monitors/DP-1/dim', { value: '20', item: id });
    expect(display.dim.firstCall.args[1]).to.deep.equal({ monitor: 'DP-1', expect: id });
    rating.keep.rejects(Object.assign(new Error('Another item plays on DP-1 now: nothing was changed'), { code: 'MOVED_ON' }));
    const refused = await post('/api/monitors/DP-1/keep', { rating: 2, item: id + 1 });
    expect(refused.status).to.equal(409);
    expect(await refused.json()).to.deep.equal({ error: 'Another item plays on DP-1 now: nothing was changed' });
    expect((await post('/api/monitors/DP-1/skip', { item: 'x' })).status).to.equal(400);
  });

  it('applies speed and dim, and returns a service\'s error as a 400', async () => {
    expect(await (await post('/api/monitors/DP-1/speed', { value: 0.5 })).json()).to.deep.equal({ speed: 0.5 });
    expect(display.speed.firstCall.args).to.deep.equal(['0.5', { monitor: 'DP-1', expect: undefined }]);
    expect(await (await post('/api/monitors/DP-1/dim', { value: '20' })).json()).to.deep.equal({ dim: 20, shown: 30 });
    const refused = await post('/api/monitors/DP-1/bounce', { value: 'maybe' });
    expect(refused.status).to.equal(400);
    expect(await refused.json()).to.deep.equal({ error: 'Invalid bounce: maybe' });
    expect(hub.changed.callCount).to.equal(2);
  });

  it('checks bodies: JSON objects only, values present', async () => {
    expect((await post('/api/mode', 'not json')).status).to.equal(400);
    expect((await post('/api/mode', [1])).status).to.equal(400);
    expect(await (await post('/api/mode', {})).json()).to.deep.equal({ error: 'Missing mode' });
    expect(await (await post('/api/mode', { mode: 'image', monitor: 'DP-1' })).json()).to.deep.equal({ mode: 'image', held: null });
    expect(display.mode.firstCall.args).to.deep.equal(['image', { monitor: 'DP-1' }]);
    // The playlist filter: lists of strings, or clear
    expect(await (await post('/api/playlist', { tag: ['ocean', ' night '] })).json()).to.deep.equal({ filter: { tag: ['ocean', 'night'] }, monitors: { 'DP-1': { count: 2, fallback: false } } });
    expect(await (await post('/api/playlist', { clear: true })).json()).to.deep.include({ filter: null });
    expect(display.playlist.args.map(([options]) => options)).to.deep.equal([{ tag: ['ocean', 'night'] }, { clear: true }]);
    expect(await (await post('/api/playlist', {})).json()).to.deep.equal({ error: 'Give filters, the name of a saved playlist, or clear' });
    expect((await post('/api/playlist', { tag: 'ocean' })).status).to.equal(400);
    await post('/api/playlist', { where: ['blue>30%'], min_rating: 2, kind: 'video' });
    expect(display.playlist.lastCall.args).to.deep.equal([{ where: ['blue>30%'], stars: 2, kind: 'video' }]);
    await post('/api/playlist', { name: 'deep forest' });
    expect(display.playlist.lastCall.args).to.deep.equal([{ name: 'deep forest' }]);
    expect((await post('/api/playlist', { kind: 'gif' })).status).to.equal(400);
    display.playlists = { list: () => [{ name: 'deep forest' }], save: sinon.stub().resolves(), remove: sinon.stub().rejects(Object.assign(new Error('built in'), { status: 409 })) };
    expect(await (await post('/api/playlists/deep%20forest', { where: ['green'], replace: true })).json()).to.deep.equal({ playlists: [{ name: 'deep forest' }] });
    expect(display.playlists.save.args).to.deep.equal([['deep forest', { where: ['green'] }, { replace: true }]]);
    expect((await fetch(`${base}/api/playlists/all%20videos`, { method: 'DELETE', headers: signed })).status).to.equal(409);
  });

  it('turns parts on and off, starting the daemon for parts turned on', async () => {
    await post('/api/parts', { wallpaper: true, visualizer: false });
    expect(display.start.firstCall.args[0]).to.deep.equal({ wallpaper: true });
    expect(display.stop.firstCall.args[0]).to.deep.equal({ visualizer: true });
    expect((await post('/api/parts', {})).status).to.equal(400);
    await post('/api/daemon', { running: true });
    expect(display.start.secondCall.args[0]).to.deep.equal({});
    expect((await post('/api/daemon', { running: 'yes' })).status).to.equal(400);
  });

  it('sets the durations as next does, or drops them with clear', async () => {
    const body = await (await post('/api/durations', { image: '90s' })).json();
    expect(display.setDurations.firstCall.args[0]).to.deep.equal({ clear: false, clearDurations: false, imageDuration: '90s' });
    expect(body.durations.image).to.deep.equal({ seconds: 90, set: true });
    await post('/api/durations', { clear: true });
    expect(display.setDurations.secondCall.args[0]).to.deep.equal({ clear: true, clearDurations: false });
    await post('/api/durations', { reset: true });
    expect(display.setDurations.thirdCall.args[0]).to.deep.equal({ clear: false, clearDurations: true });
  });

  it('undoes the last rating', async () => {
    expect(await (await post('/api/undo')).json()).to.deep.equal({ action: 'none', item: null, warnings: [] });
  });

  it('serves thumbnails of library items and the static files, and nothing else', async () => {
    const thumb = await get(`/thumbs/${id}.jpg`);
    expect(thumb.headers.get('content-type')).to.equal('image/jpeg');
    expect(await thumb.text()).to.equal('jpeg');
    expect(thumbs).to.deep.equal([id]);
    expect((await get('/thumbs/999.jpg')).status).to.equal(404);
    expect((await get('/static/app.js')).headers.get('content-type')).to.include('text/javascript');
    expect((await get('/static/missing.js')).status).to.equal(404);
    expect((await get('/static/index.html')).status).to.equal(404);
    expect((await get('/static/..%2Fthumb.jpg')).status).to.equal(404);
    expect((await get('/nowhere')).status).to.equal(404);
    expect((await get('/api/undo')).status).to.equal(405);
  });

  it('answers 404 for a thumbnail removed after it was made, and goes on serving', async () => {
    await fs.remove(path.join(dir, 'thumb.jpg'));
    expect((await get(`/thumbs/${id}.jpg`)).status).to.equal(404);
    expect((await get('/static/app.js')).status).to.equal(200);
  });

  describe('library', () => {
    it('serves the library page and lists items, passing the filters as the service takes them', async () => {
      expect(await (await get('/library')).text()).to.equal('<p>library {{token}}</p>');
      await get('/api/media?kind=video&tag=ocean&tag=night&keywords=waves%20%20blue&query=storm&page=2&ignored=1');
      expect(library.list.firstCall.args[0]).to.deep.equal({
        kind: 'video', page: '2', tag: ['ocean', 'night'], keywords: ['waves', 'blue'], query: ['storm']
      });
      expect(await (await get('/api/media/facets')).json()).to.deep.equal({ tags: [], queries: [] });
    });

    it('serves the history page and the plays, for one monitor or all', async () => {
      expect((await get('/history')).status).to.equal(200);
      expect(await (await get('/api/history?monitor=DP-0&limit=5')).json()).to.deep.equal({ plays: [] });
      await get('/api/history');
      expect(library.history.args).to.deep.equal([[{ monitor: 'DP-0', limit: '5' }], [{ monitor: null, limit: undefined }]]);
    });

    it('answers an unknown item with the service\'s 404', async () => {
      const response = await get('/api/media/5');
      expect(response.status).to.equal(404);
      expect(await response.json()).to.deep.equal({ error: 'No library item #5' });
    });

    it('rates, adjusts and plays an item, and changing one needs the page token', async () => {
      expect(await (await post('/api/media/5/rating', { rating: 0 })).json()).to.deep.equal({ item: { id: 5 }, warnings: [] });
      expect(library.rate.firstCall.args).to.deep.equal(['5', 0]);
      const patch = body => fetch(`${base}/api/media/5`, { method: 'PATCH', headers: signed, body: JSON.stringify(body) });
      expect(await (await patch({ dim: '+10' })).json()).to.deep.equal({ item: { id: 5, dim: 10 } });
      expect(library.adjust.firstCall.args).to.deep.equal(['5', { dim: '+10' }]);
      const unsigned = await fetch(`${base}/api/media/5`, { method: 'PATCH', body: '{}' });
      expect(unsigned.status).to.equal(401);
      const played = await (await post('/api/media/5/play', { monitor: 'DP-1' })).json();
      expect(library.play.firstCall.args).to.deep.equal(['5', 'DP-1']);
      expect(played.item.id).to.equal(id);
      expect((await post('/api/media/5/play', {})).status).to.equal(400);
      expect(hub.changed.callCount).to.equal(3);
    });

    it('passes next the library\'s filters, checking they are lists of strings', async () => {
      await post('/api/monitors/DP-1/next', { tag: ['ocean', ' '], keywords: ['waves'], random: 1 });
      expect(display.next.firstCall.args[0]).to.deep.equal({ monitor: 'DP-1', tag: ['ocean'], keywords: ['waves'], random: true });
      const refused = await post('/api/monitors/DP-1/next', { tag: 'ocean' });
      expect(await refused.json()).to.deep.equal({ error: 'tag must be a list of strings' });
    });

    it('serves a made thumbnail without the queue, makes one item\'s once, and skips one nobody waits for', async () => {
      const thumbsDir = path.join(dir, 'made');
      config.set('paths.thumbnails', thumbsDir);
      const file = id => path.join(dir, `item-${id}.jpg`);
      const item = n => {
        fs.outputFileSync(file(n), 'jpeg');
        return db.addMedia({ kind: 'image', source: 'local', source_id: `c${n}`, path: file(n) });
      };
      const [cached, shared, abandoned] = [item(1), item(2), item(3)];
      fs.outputFileSync(path.join(thumbsDir, `${cached}.jpg`), 'made');
      const made = [];
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const quick = new WebServer({
        config, database: db, logger: silentLogger, display, rating, library, token, hub, staticDir: path.join(dir, 'static'),
        thumbnail: async media => { made.push(media.id); await gate; return path.join(dir, 'thumb.jpg'); }
      });
      const port = await quick.listen(0);
      const url = id => `http://127.0.0.1:${port}/thumbs/${id}.jpg`;
      try {
        // Two slots taken by the shared item's two requests (one job) and a blocker
        const blocker = item(4);
        const waiting = [fetch(url(shared), { headers: signed }), fetch(url(shared), { headers: signed }), fetch(url(blocker), { headers: signed })];
        const gone = new AbortController();
        const left = fetch(url(abandoned), { headers: signed, signal: gone.signal }).catch(() => null);
        await new Promise(resolve => setTimeout(resolve, 50));
        // Served while both slots are busy
        expect(await (await fetch(url(cached), { headers: signed })).text()).to.equal('made');
        gone.abort();
        await new Promise(resolve => setTimeout(resolve, 50));
        release();
        await Promise.all([...waiting.map(response => response.then(r => r.text())), left]);
        expect(made.sort()).to.deep.equal([shared, blocker].sort());
      } finally {
        await quick.close();
      }
    });

    it('takes in config changes made elsewhere before each API request, not for pages', async () => {
      const refreshConfig = sinon.stub().resolves();
      const fresh = new WebServer({ config, database: db, logger: silentLogger, display, rating, library, visualizer, token, hub, staticDir: path.join(dir, 'static'), refreshConfig });
      const port = await fresh.listen(0);
      try {
        await (await fetch(`http://127.0.0.1:${port}/visualizer`)).text();
        expect(refreshConfig.callCount).to.equal(0);
        await (await fetch(`http://127.0.0.1:${port}/api/visualizer`, { headers: signed })).text();
        expect(refreshConfig.callCount).to.equal(1);
      } finally {
        await fresh.close();
      }
    });

    it('takes them in before each snapshot of the event stream, which an open page may be all that asks', async () => {
      const refreshConfig = sinon.stub().callsFake(async () => { config.set('display.video_loop', 'bounce'); });
      const fresh = new WebServer({ config, database: db, logger: silentLogger, display, rating, library, visualizer, token, staticDir: path.join(dir, 'static'), refreshConfig });
      expect((await fresh.hub.snapshot()).settings.video_loop).to.equal('bounce');
      expect(refreshConfig.callCount).to.equal(1);
    });

    it('makes at most two thumbnails at once', async () => {
      let running = 0;
      let most = 0;
      const ids = [1, 2, 3, 4, 5].map(n => db.addMedia({ kind: 'image', source: 'local', source_id: `t${n}`, path: `/m/t${n}.jpg` }));
      const limitedServer = new WebServer({
        config, database: db, logger: silentLogger, display, rating, library, token, hub, staticDir: path.join(dir, 'static'),
        thumbnail: async () => {
          running++;
          most = Math.max(most, running);
          await new Promise(resolve => setTimeout(resolve, 20));
          running--;
          return path.join(dir, 'thumb.jpg');
        }
      });
      const port = await limitedServer.listen(0);
      try {
        await Promise.all(ids.map(item => fetch(`http://127.0.0.1:${port}/thumbs/${item}.jpg`, { headers: signed }).then(response => response.text())));
      } finally {
        await limitedServer.close();
      }
      expect(most).to.equal(2);
    });
  });

  describe('visualizer', () => {
    it('serves the page and the view', async () => {
      expect(await (await get('/visualizer')).text()).to.equal('<p>visualizer</p>');
      expect(await (await get('/api/visualizer')).json()).to.deep.equal({ running: true, preset: null });
    });

    it('serves the presets\' screenshots from the thumbnail folder, and 404 for one not taken yet', async () => {
      config.set('paths.thumbnails', path.join(dir, 'thumbs'));
      await fs.outputFile(path.join(dir, 'thumbs', 'visualizer-ring.jpg'), 'ring jpeg');
      const shot = await get('/visualizer-shots/ring.jpg?v=12');
      expect(shot.headers.get('content-type')).to.equal('image/jpeg');
      expect(await shot.text()).to.equal('ring jpeg');
      expect((await get('/visualizer-shots/wave.jpg')).status).to.equal(404);
      expect((await get('/visualizer-shots/..%2Fthumb.jpg')).status).to.equal(404);
    });

    it('turns it on and off, changes an instance live, resets, and answers with the view', async () => {
      expect(await (await post('/api/visualizer/enabled', { on: false })).json()).to.deep.equal({ visualizer: { running: true, preset: null } });
      expect(visualizer.setEnabled.firstCall.args).to.deep.equal([false]);
      expect((await post('/api/visualizer/enabled', { on: 'no' })).status).to.equal(400);
      await post('/api/visualizer/live', { instance: 'main', changes: { opacity: 0.5 } });
      expect(visualizer.change.firstCall.args).to.deep.equal(['main', { opacity: 0.5 }, { restricted: true }]);
      expect((await post('/api/visualizer/live', { instance: 'main', changes: {} })).status).to.equal(400);
      await post('/api/visualizer/live', { instance: 'main', yaml: 'opacity: 0.4' });
      expect(visualizer.changeYaml.firstCall.args).to.deep.equal(['main', 'opacity: 0.4', { restricted: true }]);
      expect((await post('/api/visualizer/live', { changes: { opacity: 1 } })).status).to.equal(400);
      const reset = await fetch(`${base}/api/visualizer/live`, { method: 'DELETE', headers: signed });
      expect(reset.status).to.equal(200);
      expect(visualizer.reset.calledOnce).to.equal(true);
      expect(hub.changed.callCount).to.equal(4);
    });

    it('passes on what is asked of projectM\'s presets', async () => {
      await post('/api/visualizer/projectm', { instance: 'main', command: 'rate', rating: 2, monitor: 'DP-1', file: '/p/a.milk' });
      expect(visualizer.projectm.firstCall.args).to.deep.equal(['main', { command: 'rate', rating: 2, monitor: 'DP-1', file: '/p/a.milk' }]);
      expect((await post('/api/visualizer/projectm', { instance: 'main' })).status).to.equal(400);
    });

    it('picks what is behind every preset', async () => {
      visualizer.setBackground = sinon.stub().resolves(null);
      expect((await post('/api/visualizer/background', { name: 'cover-swirl' })).status).to.equal(200);
      await post('/api/visualizer/background', { name: '' });
      expect(visualizer.setBackground.args).to.deep.equal([['cover-swirl'], [null]]);
      expect((await post('/api/visualizer/background', { name: ['x'] })).status).to.equal(400);
    });

    it('picks styles of the lyric text', async () => {
      visualizer.setStyles = sinon.stub().resolves({});
      expect((await post('/api/visualizer/styles', { colors: 'gold', words: null })).status).to.equal(200);
      expect(visualizer.setStyles.args).to.deep.equal([[{ colors: 'gold', words: null }]]);
    });

    it('switches presets, none included, and saves one, answering 409 for an existing name', async () => {
      await post('/api/visualizer/preset', { name: 'ring' });
      await post('/api/visualizer/preset', { name: null });
      expect(visualizer.setPreset.args).to.deep.equal([['ring'], [null]]);
      const taken = await post('/api/visualizer/presets/calm', {});
      expect(taken.status).to.equal(409);
      expect(await taken.json()).to.deep.equal({ error: 'A preset named calm exists' });
      expect((await post('/api/visualizer/presets/calm', { replace: true })).status).to.equal(200);
      expect((await post('/api/visualizer/presets/bad%20name', {})).status).to.equal(404);
      const deleted = await fetch(`${base}/api/visualizer/presets/calm`, { method: 'DELETE', headers: signed });
      expect(deleted.status).to.equal(200);
      expect(visualizer.deletePreset.firstCall.args).to.deep.equal(['calm']);
    });
  });

  describe('remove, search and download', () => {
    const send = (method, url, body) => fetch(`${base}${url}`, {
      method, headers: { ...signed, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body)
    });
    let searchServer;
    let search;
    let fetched;

    beforeEach(async () => {
      await server.close();
      library.remove = sinon.stub().resolves({ removed: 5 });
      fetched = [];
      search = {
        search: sinon.stub().resolves({ summary: { searchId: 3, added: 1 }, results: [{ id: 7, preview: '/previews/7.jpg' }] }),
        results: sinon.stub().returns([{ id: 7 }]),
        startDownload: sinon.stub().callsFake(ids => {
          if (ids?.length === 2) throw Object.assign(new Error('A download is running; wait for it to end'), { status: 409 });
          return { job: { running: true, total: ids.length, done: 0 } };
        }),
        status: sinon.stub().returns({ job: null }),
        previewUrl: id => (id === 7 ? 'https://images.pexels.com/x.jpeg' : null)
      };
      searchServer = new WebServer({
        config, database: db, logger: silentLogger, display, rating, library, visualizer, settings, stats, doctor, search, token, hub,
        staticDir: path.join(dir, 'static'),
        fetchImage: async url => { fetched.push(url); return Buffer.from('jpeg'); }
      });
      server = searchServer;
      base = `http://127.0.0.1:${await server.listen(0)}`;
    });

    it('removes an item with DELETE, which needs the page token', async () => {
      const removed = await send('DELETE', '/api/media/5');
      expect(await removed.json()).to.include({ removed: 5 });
      expect(library.remove.calledOnceWith('5')).to.equal(true);
      const forged = await fetch(`${base}/api/media/5`, { method: 'DELETE' });
      expect(forged.status).to.equal(401);
    });

    it('searches, gives a saved search\'s results, and starts one download at a time', async () => {
      const found = await (await send('POST', '/api/search', { kind: 'video', query: 'sea' })).json();
      expect(found.summary.searchId).to.equal(3);
      expect(search.search.args[0][0]).to.deep.equal({ kind: 'video', query: 'sea' });
      expect(await (await get('/api/search/3')).json()).to.deep.equal({ results: [{ id: 7 }] });
      expect(await (await send('POST', '/api/downloads', { ids: [7] })).json()).to.deep.equal({ job: { running: true, total: 1, done: 0 } });
      expect((await send('POST', '/api/downloads', { ids: [7, 8] })).status).to.equal(409);
      expect(await (await get('/api/downloads')).json()).to.deep.equal({ job: null });
    });

    it('relays a result\'s picture once, keeping it with the thumbnails', async () => {
      const first = await get('/previews/7.jpg');
      expect(first.status).to.equal(200);
      expect(await first.text()).to.equal('jpeg');
      await get('/previews/7.jpg');
      expect(fetched).to.deep.equal(['https://images.pexels.com/x.jpeg']);
      expect((await get('/previews/8.jpg')).status).to.equal(404);
    });

    it('fetches a picture asked for twice at once only once, and leaves no piece behind', async () => {
      await fs.remove(path.join(config.get().paths.thumbnails, 'previews'));
      const responses = await Promise.all([get('/previews/7.jpg'), get('/previews/7.jpg')]);
      expect(responses.map(response => response.status)).to.deep.equal([200, 200]);
      expect(fetched).to.have.length(1);
      expect(await fs.readdir(path.join(config.get().paths.thumbnails, 'previews'))).to.deep.equal(['7.jpg']);
    });

    it('fetches pictures only over https from the source\'s picture host', async () => {
      for (const url of ['http://images.pexels.com/a.jpg', 'https://example.com/a.jpg', 'https://127.0.0.1/a.jpg']) {
        const error = await fetchPreview(url).catch(caught => caught);
        expect(error.message).to.match(/not a picture host/);
      }
    });
  });

  describe('config', () => {
    const send = (method, url, body) => fetch(`${base}${url}`, {
      method, headers: signed, body: body === undefined ? undefined : JSON.stringify(body)
    });

    it('serves the page and the settings', async () => {
      expect(await (await get('/config')).text()).to.equal('<p>config</p>');
      expect(await (await get('/api/config')).json()).to.deep.equal({ fields: [] });
    });

    it('writes changes and resets a key, answering a refused change or an unknown key with its error', async () => {
      const written = await send('PATCH', '/api/config', { changes: { 'display.order': 'shuffle' } });
      expect(await written.json()).to.deep.equal({ config: { fields: [{ key: 'display.order' }] } });
      expect(settings.update.firstCall.args[0]).to.deep.equal({ 'display.order': 'shuffle' });
      await send('PATCH', '/api/config', { changes: {}, yaml: { 'display.wallpapers': 'a: {}' } });
      expect(settings.update.secondCall.args).to.deep.equal([{}, { 'display.wallpapers': 'a: {}' }]);
      const refused = await send('PATCH', '/api/config', { changes: { 'display.order': 'sorted' } });
      expect(refused.status).to.equal(400);
      expect(await refused.json()).to.deep.equal({ error: 'display.order must be shuffle or random, not "sorted"' });
      expect((await send('DELETE', '/api/config/display.order')).status).to.equal(200);
      expect(settings.reset.firstCall.args[0]).to.equal('display.order');
      expect((await send('DELETE', '/api/config/nope.key')).status).to.equal(404);
      // Changing the config needs the page token too
      const unsigned = await fetch(`${base}/api/config`, { method: 'PATCH', body: '{}' });
      expect(unsigned.status).to.equal(401);
    });
  });

  it('serves the status page, the stats without the raw rows, and doctor\'s checks', async () => {
    expect(await (await get('/status')).text()).to.equal('<p>status</p>');
    expect(await (await get('/api/stats')).json()).to.deep.equal({ library: { total: { total: 3 } } });
    expect(await (await get('/api/doctor')).json()).to.deep.equal({ ok: true, failed: 0, warned: 0, checks: [] });
  });

  it('hands the event stream to the hub', async () => {
    const response = await get('/api/events');
    expect(response.headers.get('content-type')).to.equal('text/event-stream');
    expect(await response.text()).to.include('event: state');
  });

  it('takes a free port when the one asked for is in use', async () => {
    const other = new WebServer({ config, database: db, logger: silentLogger, display, rating, token, hub });
    const port = await other.listen(Number(new URL(base).port));
    try {
      expect(port).to.not.equal(Number(new URL(base).port));
    } finally {
      await other.close();
    }
  });
});
