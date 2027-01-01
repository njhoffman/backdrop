import { expect } from 'chai';
import sinon from 'sinon';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { Bounce, UNAVAILABLE } from '../../src/display/daemon/Bounce.js';
import { bounceUrl, playUrl } from '../../src/display/bounce.js';
import { FakeMpvClient, fakeSha, makeConfig, silentLogger } from '../helpers/fakes.js';
import { Power } from '../../src/display/daemon/Power.js';
import { DiskFullError } from '../../src/library/reverse.js';

// A copy folder's entries but the record of checked copies (CHECKED_FILE)
const listed = async folder => (await fs.readdir(folder)).filter(name => name !== '.checked.json');

const tick = () => new Promise(resolve => setImmediate(resolve));

const OLD = new Date('2020-01-01');

describe('Bounce (daemon)', () => {
  let dir, db, config, daemon, encodes, bounce;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-bounceq-'));
    db = new DatabaseManager();
    db.initialize(':memory:');
    config = makeConfig({ 'paths.bounce': path.join(dir, 'bounce'), 'display.video_loop': 'bounce' });
    encodes = [];
    // Each encode waits for the test: finish(true) writes the copy, finish(false) fails it
    daemon = {
      config, database: db, logger: silentLogger, stopping: false, screens: new Map(), load: { level: 'normal' },
      now: () => Date.now(), monotonic: () => daemon.now(), videoDuration: () => 600,
      enqueue: task => task(),
      // Every cached copy plays unless a test says otherwise
      probeCopy: async () => ({ codec: 'h264', pixFmt: 'yuv420p', frames: 10 }),
      reverse: (media, { signal }) => new Promise(resolve => {
        encodes.push({
          media, signal,
          finish: async ok => {
            if (ok) await fs.outputFile(path.join(dir, 'bounce', `${media.sha256}.mp4`), 'reversed');
            resolve(ok ? path.join(dir, 'bounce', `${media.sha256}.mp4`) : null);
          }
        });
        signal.addEventListener('abort', () => resolve(null));
      })
    };
    // As the daemon does with no offload host
    daemon.reverseAnywhere = (media, target, options) => daemon.reverse(media, options);
    bounce = new Bounce(daemon);
  });

  afterEach(async () => {
    await bounce.stop();
    db.close();
    await fs.remove(dir);
  });

  async function video(id) {
    const file = path.join(dir, 'media', `${id}.mp4`);
    await fs.outputFile(file, 'video');
    await fs.utimes(file, OLD, OLD);
    return db.getMedia(db.addMedia({ kind: 'video', source: 'local', source_id: id, sha256: fakeSha(id), duration: 10, path: file }));
  }

  // Videos 1 to count, made one after another so their ids follow
  async function videos(count) {
    const made = [];
    for (let id = 1; id <= count; id++) made.push(await video(id));
    return made;
  }

  // Waits for the background encodes to reach count; the swap and prune before the next encode do real file
  // work, so this waits on time rather than a number of ticks
  async function encodesReach(count) {
    const deadline = Date.now() + 2000;
    while (encodes.length < count && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
  }

  function screen(playlist) {
    const value = { monitor: { name: 'DP-3' }, client: new FakeMpvClient({ playlist }) };
    daemon.screens.set('DP-3', value);
    return value;
  }

  it('starts nothing while encodes are paused, and goes on when they resume', async () => {
    const [first] = await videos(1);
    daemon.encodesPaused = true;
    bounce.want(first);
    await tick();
    expect(encodes).to.have.length(0);
    expect(bounce.summary().waiting).to.equal(1);
    daemon.encodesPaused = false;
    bounce.kick();
    await encodesReach(1);
    expect(encodes.map(encode => encode.media.id)).to.deep.equal([first.id]);
  });

  it('reverses the loaded item, then the next entry, one at a time', async () => {
    const playing = await video(1);
    const next = await video(2);
    const shown = screen([{ id: 1, filename: playing.path, current: true }, { id: 2, filename: next.path }]);

    await bounce.onLoaded(shown, playing);
    expect(encodes.map(encode => encode.media.id)).to.deep.equal([1]);
    await encodes[0].finish(true);
    await encodesReach(2);
    expect(encodes.map(encode => encode.media.id)).to.deep.equal([1, 2]);
    // The playing entry waits for its next play
    expect([...bounce.pending]).to.deep.equal([1]);
  });

  it('waits while a smoothing job runs, and hands the slot to smoothing when nothing more is reversed', async () => {
    const smoothing = { running: Promise.resolve(), kick: sinon.spy() };
    daemon.smoothing = smoothing;
    const media = await video(1);
    bounce.want(media);
    expect(encodes).to.deep.equal([]);
    expect(bounce.canStart()).to.equal(true);
    smoothing.running = null;
    expect(bounce.kick()).to.equal(true);
    expect(encodes).to.have.length(1);
    await encodes[0].finish(true);
    await bounce.running;
    await tick();
    expect(smoothing.kick.calledOnce).to.equal(true);
  });

  it('does not queue an item again while it is being reversed', async () => {
    const media = await video(1);
    bounce.want(media);
    bounce.want(media);
    await encodes[0].finish(true);
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(encodes).to.have.length(1);
  });

  it('swaps the next entry for its bounce URL when its copy is ready', async () => {
    const playing = await video(1);
    const next = await video(2);
    const shown = screen([{ id: 1, filename: playing.path, current: true }, { id: 2, filename: next.path }]);
    bounce.want(next);
    await encodes[0].finish(true);
    await tick();
    expect(shown.client.commands).to.deep.include(['loadfile', playUrl(next, config.get()), 'insert-at', 1]);
    expect(bounce.pending.size).to.equal(0);
  });

  it('waits while the load is up and starts again from the item it stopped', async () => {
    const media = await video(1);
    bounce.want(media);
    daemon.load.level = 'images';
    bounce.pause();
    await tick();
    await tick();
    expect(encodes[0].signal.aborted).to.equal(true);
    expect([...bounce.queue.keys()]).to.deep.equal([1]);

    daemon.load.level = 'normal';
    bounce.kick();
    expect(encodes).to.have.length(2);
  });

  it('leaves items that failed, or need nothing, out of the queue', async () => {
    const media = await video(1);
    bounce.want(media);
    await encodes[0].finish(false);
    await tick();
    bounce.want(media);
    expect(encodes).to.have.length(1);

    // Turned on again by hand: tried once more
    db.setBounce(media.id, true);
    await bounce.changed(media.id);
    expect(encodes).to.have.length(2);

    const image = db.getMedia(db.addMedia({ kind: 'image', source: 'local', source_id: 9, path: '/m/i.png' }));
    bounce.want(image);
    expect(encodes).to.have.length(2);
  });

  it('reverses again from the new path when a rating moved the file during the encode', async () => {
    const media = await video(1);
    bounce.want(media);
    const moved = path.join(dir, 'library', '1.mp4');
    await fs.move(media.path, moved);
    db.updateMedia(media.id, { path: moved });
    await encodes[0].finish(false);
    await encodesReach(2);
    expect(encodes.map(encode => encode.media.path)).to.deep.equal([media.path, moved]);
    expect(bounce.failed.has(media.id)).to.equal(false);
  });

  it('tries a failed item again after a while, longer each time', async () => {
    let time = 0;
    daemon.monotonic = () => time;
    const media = await video(1);
    bounce.want(media);
    await encodes[0].finish(false);
    await bounce.running;
    bounce.want(media);
    expect(encodes, 'at once').to.have.length(1);
    time = 3600_000;
    bounce.want(media);
    expect(encodes, 'an hour later').to.have.length(2);
    await encodes[1].finish(false);
    await bounce.running;
    time += 3600_000;
    bounce.want(media);
    expect(encodes, 'the second failure waits longer').to.have.length(2);
    time += 5 * 3600_000;
    bounce.want(media);
    expect(encodes).to.have.length(3);
  });

  it('keeps what waits and holds every encode when the disk is full', async () => {
    const media = await video(1);
    const held = [];
    daemon.holdEncodes = error => { held.push(error.code); daemon.encodesHeld = true; };
    daemon.reverse = async () => { throw new DiskFullError('No space left on device'); };
    bounce.want(media);
    await bounce.running;
    expect(held).to.deep.equal(['ENOSPC']);
    expect([...bounce.queue.keys()]).to.deep.equal([media.id]);
    expect(bounce.failed.has(media.id)).to.equal(false);
    expect(bounce.canStart()).to.equal(false);
    daemon.encodesHeld = false;
    expect(bounce.canStart()).to.equal(true);
  });

  it('encodes nothing here on battery, unless forced', async () => {
    daemon.power = new Power(daemon, { read: () => true });
    daemon.syncHolds = async () => {};
    config.set('power.enabled', true);
    config.set('display.notify', 'off');
    daemon.bounce = bounce;
    const media = await video(1);
    bounce.want(media);
    expect(encodes).to.have.length(1);
    await daemon.power.check();
    await bounce.running;
    expect(encodes[0].signal.aborted).to.equal(true);
    expect([...bounce.queue.keys()]).to.deep.equal([media.id]);
    bounce.forced = true;
    expect(bounce.canStart()).to.equal(true);
    bounce.forced = false;
    daemon.power.read = () => false;
    await daemon.power.check();
    expect(encodes).to.have.length(2);
  });

  it('looks ahead only when something can bounce', async () => {
    config.set('display.video_loop', 'loop');
    const media = await video(1);
    const shown = screen([{ id: 1, filename: media.path, current: true }]);
    await bounce.onLoaded(shown, media);
    expect(shown.client.commands).to.deep.equal([]);
    expect(encodes).to.have.length(0);

    db.setBounce(media.id, true);
    await bounce.onLoaded(shown, db.getMedia(media.id));
    expect(encodes).to.have.length(1);
  });

  describe('cache limit', () => {
    const MB = 1024 ** 2;

    // A finished copy of size bytes, last played age seconds ago
    async function copy(media, size, age) {
      const file = path.join(dir, 'bounce', `${media.sha256}.mp4`);
      await fs.outputFile(file, Buffer.alloc(size));
      const when = new Date(Date.now() - age * 1000);
      await fs.utimes(file, when, when);
      return file;
    }
    // The copies left, by item number
    const left = async () => (await listed(path.join(dir, 'bounce'))).map(name => `${parseInt(name, 16)}.mp4`).sort();

    it('deletes the lowest-rated copies first, newest first among equals, never the one playing or just made', async () => {
      config.set('display.bounce_cache_gb', 4 / 1024);
      const [old, newer, playing, newest, rated, made] = await videos(6);
      await copy(old, MB, 900);
      await copy(newer, MB, 300);
      await copy(playing, MB, 100);
      await copy(newest, MB, 50);
      await copy(rated, MB, 10);
      await copy(made, MB, 1);
      db.addRating(rated.id, 3);
      daemon.screens.set('DP-3', { monitor: { name: 'DP-3' }, media: playing, client: null });

      // Six copies with room for four: the newest unrated go first; the oldest unrated, the rated one, the one
      // playing and the one just made stay
      expect(await bounce.prune(new Set([made.id]))).to.deep.equal([newest.id, newer.id]);
      expect(await left()).to.deep.equal(['1.mp4', '3.mp4', '5.mp4', '6.mp4']);
      // 0 is no limit
      config.set('display.bounce_cache_gb', 0);
      expect(await bounce.prune()).to.deep.equal([]);
    });

    it('deletes copies of items gone, skipped or no longer bouncing, and swaps their entries back', async () => {
      const [off, skipped, kept] = await videos(3);
      await copy(off, MB, 10);
      await copy(skipped, MB, 10);
      await copy(kept, MB, 10);
      await fs.outputFile(path.join(dir, 'bounce', `${fakeSha(99)}.mp4`), 'no such item');
      const url = bounceUrl(off.path, path.join(dir, 'bounce', `${off.sha256}.mp4`));
      const shown = screen([{ id: 1, filename: '/m/other', current: true }, { id: 2, filename: url }]);
      db.setBounce(off.id, false);
      db.addRating(skipped.id, 0);

      // The copy of content no item has is deleted too, but has no id to return
      expect((await bounce.prune()).sort()).to.deep.equal([1, 2]);
      expect(await left()).to.deep.equal(['3.mp4']);
      expect(shown.client.commands).to.deep.include(['loadfile', off.path, 'insert-at', 1]);
    });

    it('deletes the copy of a replaced file (download --upgrade, a new sha256), checks every entry, and reverses it again when told', async () => {
      const media = await video(1);
      await copy(media, MB, 10);
      const shown = screen([{ id: 1, filename: '/m/other', current: true }, { id: 2, filename: bounceUrl(media.path, path.join(dir, 'bounce', `${media.sha256}.mp4`)) }]);
      expect(encodes).to.have.length(0);
      db.updateMedia(media.id, { sha256: fakeSha(50) });
      expect(await bounce.prune()).to.deep.equal([]);
      expect(await left()).to.deep.equal([]);
      expect(shown.client.commands).to.deep.include(['loadfile', media.path, 'insert-at', 1]);
      await bounce.changed(media.id);
      expect(encodes).to.have.length(1);
    });

    it('on a copies sync, deletes unwanted copies and reverses again only the items still bouncing', async () => {
      const [rated, off] = await videos(2);
      await copy(rated, MB, 10);
      await copy(off, MB, 10);
      db.addRating(rated.id, 0);
      db.addRating(rated.id, 2);
      db.setBounce(off.id, false);
      expect((await bounce.resync()).sort()).to.deep.equal([off.id]);
      expect(await left()).to.deep.equal(['1.mp4']);
      expect(encodes).to.have.length(0);
    });

    it('counts each encode for doctor', async () => {
      const media = await video(1);
      bounce.want(media);
      await encodes[0].finish(true);
      await encodesReach(1);
      for (let i = 0; i < 50 && !db.getSetting('bounce_encodes'); i++) await tick();
      const days = db.getSetting('bounce_encodes');
      expect(Object.values(days)[0].count).to.equal(1);
    });
  });

  describe('switching at the end of a pass', () => {
    let clock, shown, media, url;

    beforeEach(async () => {
      clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['setTimeout', 'clearTimeout'] });
      media = await video(1);
      await fs.outputFile(path.join(dir, 'bounce', `${media.sha256}.mp4`), 'reversed');
      url = playUrl(media, config.get());
      shown = screen([{ id: 1, filename: media.path, current: true, playing: true }, { id: 2, filename: '/m/next.mp4' }]);
      shown.media = media;
      shown.loadedAt = Date.now() - 4000;
      shown.client.properties['time-pos'] = 4;
    });

    afterEach(() => clock.restore());

    it('swaps the playing entry for its bounce where it would loop, carrying its play time', async () => {
      await bounce.swap(new Set([1]));
      expect(bounce.switches.get(shown).mediaId).to.equal(1);
      // 6 s left of a 10 s video at speed 1
      shown.client.properties['time-pos'] = 9.95;
      await clock.tickAsync(5900);
      expect(shown.client.commands.filter(command => command[0] !== 'get_property').slice(-3)).to.deep.equal([
        ['loadfile', url, 'insert-next'], ['playlist-next', 'force'], ['playlist-remove', 0]
      ]);
      expect(bounce.carried(shown, media)).to.equal(shown.loadedAt);
      expect(bounce.carried(shown, media)).to.equal(null);
    });

    it('waits for the next play when the video duration leaves no room for a whole bounce', async () => {
      daemon.videoDuration = () => 20;
      await bounce.swap(new Set([1]));
      expect(bounce.switches.size).to.equal(0);
      expect([...bounce.pending]).to.deep.equal([1]);
    });

    it('goes by the video duration of its own monitor', async () => {
      const asked = [];
      daemon.videoDuration = name => { asked.push(name); return 600; };
      await bounce.swap(new Set([1]));
      expect(asked).to.deep.equal([shown.monitor.name]);
    });

    it('plans again when the end moved, and drops the plan when another item loads', async () => {
      await bounce.swap(new Set([1]));
      // Slowed down: still 3 s from the end when the timer fires
      shown.client.properties['time-pos'] = 7;
      await clock.tickAsync(5900);
      expect(shown.client.commands.some(command => command[0] === 'loadfile')).to.equal(false);
      expect(bounce.switches.get(shown).mediaId).to.equal(1);
      // next: the other entry plays
      shown.client.properties.playlist = [{ id: 1, filename: media.path }, { id: 2, filename: '/m/next.mp4', current: true, playing: true }];
      shown.media = null;
      await bounce.onLoaded(shown, null);
      expect(bounce.switches.size).to.equal(0);
    });
  });

  it('keeps a stopped job\'s chunks while its item still bounces, and deletes those of items gone, skipped or no longer bouncing', async () => {
    const [kept, off, skipped] = await videos(3);
    db.setBounce(off.id, false);
    db.addRating(skipped.id, 0);
    for (const key of [kept.id, off.id, skipped.id, 99]) await fs.outputFile(path.join(dir, 'bounce', `${fakeSha(key)}.reverse.work`, 'c00000.mp4'), 'chunk');
    await bounce.prune();
    expect(await listed(path.join(dir, 'bounce'))).to.deep.equal([`${kept.sha256}.reverse.work`]);
  });

  describe('on another machine (offload.hosts)', () => {
    it('reverses there whatever the load here, and a load rise does not stop it', async () => {
      daemon.load.level = 'shed';
      const media = await video(1);
      bounce.want(media);
      expect(encodes).to.have.length(0);
      const targets = [];
      daemon.offload = { available: true, host: { name: 'minerva' } };
      daemon.reverseAnywhere = (item, target, options) => {
        targets.push({ target, local: options.local });
        return daemon.reverse(item, options);
      };
      expect(bounce.kick()).to.equal(true);
      expect(targets).to.deep.equal([{ target: path.join(dir, 'bounce', `${media.sha256}.mp4`), local: false }]);
      expect(bounce.summary().host).to.equal('minerva');
      bounce.pause();
      expect(encodes[0].signal.aborted).to.equal(false);
      await encodes[0].finish(true);
      await bounce.running;
      expect(bounce.remote).to.equal(false);
    });

    it('queues the job again when the machine went away, for this one\'s gates to start', async () => {
      daemon.load.level = 'shed';
      const media = await video(1);
      daemon.offload = { available: true, host: { name: 'minerva' } };
      daemon.reverseAnywhere = async () => {
        daemon.offload.available = false;
        return UNAVAILABLE;
      };
      bounce.want(media);
      await bounce.running;
      expect([...bounce.queue.keys()]).to.deep.equal([media.id]);
      expect(encodes).to.have.length(0);
    });
  });

  it('renames copies named for the id on start, before pruning them', async () => {
    const media = await video(1);
    db.setBounce(media.id, true);
    await fs.outputFile(path.join(dir, 'bounce', '1.mp4'), 'reversed');
    await fs.outputFile(path.join(dir, 'bounce', '2.mp4'), 'no such item');
    await bounce.begin();
    expect(await listed(path.join(dir, 'bounce'))).to.deep.equal([`${media.sha256}.mp4`]);
  });

  it('removes copies that cannot be played on start, so they are made again', async () => {
    const good = await video(1);
    const broken = await video(2);
    for (const media of [good, broken]) {
      db.setBounce(media.id, true);
      await fs.outputFile(path.join(dir, 'bounce', `${media.sha256}.mp4`), 'reversed');
    }
    daemon.probeCopy = async file => (file.includes(broken.sha256) ? { codec: 'h264', pixFmt: null, frames: 724 } : { codec: 'h264', pixFmt: 'yuv420p', frames: 10 });
    await bounce.begin();
    expect(await listed(path.join(dir, 'bounce'))).to.deep.equal([`${good.sha256}.mp4`]);
  });

  it('removes work an earlier daemon left on start', async () => {
    await fs.outputFile(path.join(dir, 'bounce', '3.99.tmp', 'c00000.mp4'), 'chunk');
    await bounce.begin();
    expect(await listed(path.join(dir, 'bounce'))).to.deep.equal([]);
  });

  describe('idle gate (display.bounce_idle_load)', () => {
    let load, clock;

    beforeEach(() => {
      load = [8, 8, 8];
      clock = 0;
      config.set('display.bounce_idle_load', 0.25);
      config.set('display.bounce_idle_minutes', 120);
      config.set('display.bounce_stop_load', 0.75);
      daemon.now = () => clock;
      daemon.writeState = sinon.stub().resolves();
      bounce = new Bounce(daemon, { loadavg: () => load, cpus: 8 });
    });

    it('reverses nothing, not even what plays now, until the load has stayed low for bounce_idle_minutes', async () => {
      await bounce.begin();
      const playing = await video(1);
      await bounce.onLoaded(screen([{ id: 1, filename: playing.path, current: true }]), playing);
      expect(encodes).to.deep.equal([]);
      expect(bounce.summary()).to.deep.include({ waiting: 1, encoding: null });
      load = [1, 1.5, 3];
      await bounce.tick();
      clock = 119 * 60_000;
      await bounce.tick();
      expect(encodes).to.deep.equal([]);
      expect(bounce.summary().gate).to.include({ open: false, low_since: 0, idle_minutes: 120 });
      // A rise starts the wait again
      load = [3, 2.5, 3];
      await bounce.tick();
      expect(bounce.gate.lowSince).to.equal(null);
      load = [1, 1.5, 1];
      await bounce.tick();
      clock += 120 * 60_000;
      await bounce.tick();
      expect(encodes.map(encode => encode.media.id)).to.deep.equal([1]);
      expect(daemon.writeState.called).to.equal(true);
    });

    it('stops a running encode when the load rises, queues it again first, and resumes when the gate opens again', async () => {
      load = [0.5, 0.5, 0.5];
      config.set('display.bounce_idle_minutes', 0);
      await bounce.begin();
      const [first, second] = await videos(2);
      bounce.want(first);
      bounce.want(second);
      expect(encodes.map(encode => encode.media.id)).to.deep.equal([1]);
      // The encode's own load: over the idle threshold, under the stop one
      load = [4, 3, 1];
      await bounce.tick();
      expect(encodes[0].signal.aborted).to.equal(false);
      load = [7, 4, 2];
      await bounce.tick();
      expect(encodes[0].signal.aborted).to.equal(true);
      await bounce.running;
      expect([...bounce.queue.keys()]).to.deep.equal([first.id, second.id]);
      expect(encodes).to.have.length(1);
      load = [0.5, 0.5, 0.5];
      await bounce.tick();
      expect(encodes.map(encode => encode.media.id)).to.deep.equal([1, 1]);
    });

    it('leaves reversing to the load level alone with bounce_idle_load null', async () => {
      config.set('display.bounce_idle_load', null);
      load = [64, 64, 64];
      bounce.want(await video(1));
      expect(encodes).to.have.length(1);
    });

    it('starts as soon as bounce_idle_load is set to null while items wait', async () => {
      await bounce.begin();
      bounce.want(await video(1));
      expect(encodes).to.deep.equal([]);
      config.set('display.bounce_idle_load', null);
      await bounce.tick();
      expect(encodes.map(encode => encode.media.id)).to.deep.equal([1]);
    });

    describe('forced (backdrop encodes force bounce)', () => {
      it('reverses whatever the gate and the load level say, without stopping for a rise', async () => {
        daemon.load.level = 'image';
        await bounce.begin();
        const [first, second] = await videos(2);
        bounce.want(first);
        bounce.want(second);
        expect(encodes).to.deep.equal([]);
        bounce.setForced(true);
        bounce.kick();
        expect(encodes.map(encode => encode.media.id)).to.deep.equal([1]);
        expect(bounce.summary()).to.include({ forced: true, waiting: 1 });
        load = [64, 64, 64];
        await bounce.tick();
        bounce.pause();
        expect(encodes[0].signal.aborted).to.equal(false);
      });

      it('ends its force once the queue is empty, and the gate holds what comes after', async () => {
        await bounce.begin();
        const [first, second] = await videos(2);
        bounce.want(first);
        bounce.setForced(true);
        bounce.kick();
        await encodes[0].finish(true);
        await bounce.running;
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(bounce.forced).to.equal(false);
        expect(daemon.writeState.called).to.equal(true);
        bounce.want(second);
        expect(encodes).to.have.length(1);
      });

      it('ends its force after --count jobs, not counting one stopped and queued again', async () => {
        await bounce.begin();
        const items = await videos(3);
        items.forEach(item => bounce.want(item));
        bounce.setForced(true, 2);
        bounce.kick();
        expect(bounce.summary()).to.include({ forced: true, force_left: 2 });
        // Stopped by a pause and queued again: not a job done
        daemon.encodesPaused = true;
        bounce.controller.abort();
        await bounce.running;
        expect(bounce.forceLeft).to.equal(2);
        daemon.encodesPaused = false;
        bounce.kick();
        await encodes[1].finish(true);
        await encodesReach(3);
        expect(bounce.summary()).to.include({ forced: true, force_left: 1 });
        await encodes[2].finish(true);
        await bounce.running;
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(bounce.summary()).to.include({ forced: false, force_left: null, waiting: 1 });
        expect(encodes).to.have.length(3);
      });

      it('ends at once when nothing waits', async () => {
        await bounce.begin();
        bounce.setForced(true);
        bounce.kick();
        expect(bounce.forced).to.equal(false);
      });

      it('stops the running encode when the force is turned off with the gate closed, queuing it again first', async () => {
        await bounce.begin();
        const [first] = await videos(1);
        bounce.want(first);
        bounce.setForced(true);
        bounce.kick();
        bounce.setForced(false);
        expect(encodes[0].signal.aborted).to.equal(true);
        await bounce.running;
        expect([...bounce.queue.keys()]).to.deep.equal([first.id]);
      });

      it('still waits while encodes are paused', async () => {
        daemon.encodesPaused = true;
        await bounce.begin();
        bounce.want(await video(1));
        bounce.setForced(true);
        bounce.kick();
        expect(encodes).to.deep.equal([]);
        expect(bounce.forced).to.equal(true);
      });

      it('leaves the slot to a forced smoothing queue unless it is forced too', async () => {
        daemon.smoothing = { forced: true, canStart: () => true };
        bounce = new Bounce(daemon, { loadavg: () => [0, 0, 0], cpus: 8 });
        config.set('display.bounce_idle_load', null);
        bounce.want(await video(1));
        expect(encodes).to.deep.equal([]);
        bounce.setForced(true);
        bounce.kick();
        expect(encodes).to.have.length(1);
      });
    });
  });
});
