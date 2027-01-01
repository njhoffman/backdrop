import { expect } from 'chai';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { DisplayControl, parseSpeed, parseDim, parseBounce } from '../../src/display/DisplayControl.js';
import { statePath } from '../../src/display/Daemon.js';
import { getMode, getChosenMode, setMode, setModeHold, setWallpaperPreset } from '../../src/display/Playlist.js';
import { FakeMpvClient, makeConfig, writeDaemonState } from '../helpers/fakes.js';

const MONITORS = [
  { name: 'DP-1', width: 2560, height: 1440, x: 0, y: 0, primary: true },
  { name: 'HDMI-1', width: 1080, height: 1920, x: 2560, y: 0, primary: false }
];

describe('DisplayControl', () => {
  describe('parseSpeed', () => {
    it('accepts absolute values', () => {
      expect(parseSpeed('0.8', 1)).to.equal(0.8);
      expect(parseSpeed('2', 1)).to.equal(2);
      expect(parseSpeed('.5', 1)).to.equal(0.5);
    });

    it('applies relative steps to the current speed, rounding float noise', () => {
      expect(parseSpeed('+0.1', 0.7)).to.equal(0.8);
      expect(parseSpeed('-0.25', 1)).to.equal(0.75);
      expect(parseSpeed('-.1', 0.3)).to.equal(0.2);
    });

    it('resets to 1', () => {
      expect(parseSpeed('reset', 0.4)).to.equal(1);
    });

    it('stops a step at mpv\'s range and refuses a value outside it', () => {
      expect(parseSpeed('-1', 0.5)).to.equal(0.01);
      expect(parseSpeed('+50', 80)).to.equal(100);
      for (const bad of ['0', '0.001', '500']) expect(() => parseSpeed(bad, 1), bad).to.throw('Invalid speed: ' + bad + ' (from 0.01 to 100)');
    });

    it('rejects anything else', () => {
      for (const bad of ['fast', '', '1.2.3', '+', '--1']) {
        expect(() => parseSpeed(bad, 1), bad).to.throw('Invalid speed');
      }
    });
  });

  describe('parseBounce', () => {
    it('takes on, off, reset and a toggle of whether it bounces now', () => {
      expect(parseBounce('on', {}, {})).to.equal(true);
      expect(parseBounce('OFF', {}, {})).to.equal(false);
      expect(parseBounce('reset', {}, {})).to.equal(null);
      expect(parseBounce('toggle', { kind: 'video', bounce: null }, { video_loop: 'bounce' })).to.equal(false);
      expect(parseBounce('toggle', { kind: 'video', bounce: null }, { video_loop: 'loop' })).to.equal(true);
      expect(() => parseBounce('yes', {}, {})).to.throw('Invalid bounce');
    });
  });

  describe('parseDim', () => {
    it('accepts absolute amounts, clamped steps and reset', () => {
      expect(parseDim('30', 0)).to.equal(30);
      expect(parseDim('+10', 30)).to.equal(40);
      expect(parseDim('-10', 30)).to.equal(20);
      expect(parseDim('+50', 80)).to.equal(100);
      expect(parseDim('-50', 20)).to.equal(0);
      expect(parseDim('reset', 60)).to.equal(0);
    });

    it('rejects values outside 0-100 and anything else', () => {
      for (const bad of ['101', '-', '1.5', 'dark', '', '+']) {
        expect(() => parseDim(bad, 0), bad).to.throw('Invalid dim');
      }
    });
  });

  describe('with a running daemon', () => {
    let tempDir;
    let db;
    let control;
    let clients;
    let pointer;

    beforeEach(async () => {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-control-'));
      db = new DatabaseManager();
      db.initialize(':memory:');
      clients = new Map();
      pointer = 'X=10\nY=10\n';

      const monitors = MONITORS.map(m => ({ ...m, socket: path.join(tempDir, `${m.name}.sock`) }));
      await writeDaemonState(tempDir, { pid: process.pid, monitors });

      control = new DisplayControl({
        config: makeConfig({ 'paths.runtime': tempDir }),
        database: db,
        exec: async () => pointer,
        connect: async socketPath => {
          if (!clients.has(socketPath)) {
            clients.set(socketPath, new FakeMpvClient());
          }
          return clients.get(socketPath);
        }
      });
    });

    afterEach(async () => {
      db.close();
      await fs.remove(tempDir);
    });

    const clientFor = name => {
      const socketPath = path.join(tempDir, `${name}.sock`);
      if (!clients.has(socketPath)) {
        clients.set(socketPath, new FakeMpvClient());
      }
      return clients.get(socketPath);
    };

    describe('a wallpaper stopped after the state was read', () => {
      const refused = socketPath => Object.assign(new Error(`Cannot connect to mpv at ${socketPath}: connect ECONNREFUSED`), {});
      const offState = () => writeDaemonState(tempDir, { pid: process.pid, monitors: MONITORS.map(m => ({ ...m, socket: null })) });

      it('answers that the wallpaper is off when the state now says so, a moment later at most', async () => {
        control.offWait = 100;
        let attempts = 0;
        control.connect = async socketPath => {
          attempts++;
          // The daemon stopped mpv; its state lands just after the first look
          setTimeout(offState, 1);
          throw refused(socketPath);
        };
        const error = await control.current('DP-1').catch(caught => caught);
        expect(attempts).to.equal(1);
        expect(error.wallpaperOff).to.equal(true);
        expect(error.message).to.equal('The wallpaper is off while the preset hides it');
      });

      it('keeps the connection error when the state still names the socket', async () => {
        control.offWait = 1;
        control.connect = async socketPath => { throw refused(socketPath); };
        const error = await control.current('DP-1').catch(caught => caught);
        expect(error.wallpaperOff).to.equal(undefined);
        expect(error.message).to.match(/ECONNREFUSED/);
      });

      it('marks the error of a socket already gone, too', async () => {
        await offState();
        const error = await control.current('DP-1').catch(caught => caught);
        expect(error).to.include({ wallpaperOff: true, message: 'The wallpaper is off while the preset hides it' });
      });
    });

    describe('targetMonitor', () => {
      it('uses the monitor under the pointer', async () => {
        pointer = 'X=3000\nY=500\n';
        expect((await control.targetMonitor()).name).to.equal('HDMI-1');
      });

      it('falls back to the primary monitor when the pointer is outside all monitors', async () => {
        pointer = 'X=2000\nY=1600\n';
        expect((await control.targetMonitor()).name).to.equal('DP-1');
      });

      it('uses a named monitor and rejects unknown names', async () => {
        expect((await control.targetMonitor('HDMI-1')).name).to.equal('HDMI-1');
        try {
          await control.targetMonitor('DP-9');
          expect.fail('should have thrown');
        } catch (error) {
          expect(error.message).to.include('Monitor DP-9 is not managed');
        }
      });
    });

    it('reports the current item with its latest rating', async () => {
      const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/v.mp4' });
      db.addRating(id, 3);
      clientFor('DP-1').properties.path = '/m/v.mp4';

      const current = await control.current();

      expect(current.monitor.name).to.equal('DP-1');
      expect(current.media.id).to.equal(id);
      expect(current.rating.rating).to.equal(3);
      expect(clientFor('DP-1').closed).to.be.true;
    });

    it('reports nothing playing when mpv is idle', async () => {
      const current = await control.current('HDMI-1');
      expect(current.path).to.be.null;
      expect(current.media).to.be.null;
    });

    it('moves forward and back in the playlist, fading to black first (display.fade_ms) where mpv plays', async () => {
      control.fadeStep = 100;
      clients.set(path.join(tempDir, 'DP-1.sock'), new FakeMpvClient({ brightness: 0, 'idle-active': false }));
      await control.next();
      await control.prev('HDMI-1');

      // Half the 600 ms fade, in 100 ms steps, then the switch
      const sets = clientFor('DP-1').commands.filter(call => call[0] === 'set_property').map(call => call[2]);
      expect(sets).to.deep.equal([-33, -67, -100]);
      const switches = client => client.commands.filter(call => call[0].startsWith('playlist-'));
      expect(switches(clientFor('DP-1'))).to.deep.equal([['playlist-next', 'force']]);
      expect(clientFor('DP-1').commands.at(-2)).to.deep.equal(['playlist-next', 'force']);
      // No brightness to read: the switch cuts
      expect(switches(clientFor('HDMI-1'))).to.deep.equal([['playlist-prev', 'force']]);
      expect(clientFor('HDMI-1').commands.some(call => call[0] === 'set_property')).to.be.false;

      // fade_ms 0 cuts
      control.config.set('display.fade_ms', 0);
      clientFor('DP-1').commands = [];
      await control.next();
      expect(clientFor('DP-1').commands[0]).to.deep.equal(['playlist-next', 'force']);
    });

    it('reports the entry mpv switched to before it loads, with its rating', async () => {
      const id = db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/b.png' });
      db.addRating(id, 2);
      clientFor('DP-1').properties.path = '/m/a.png';
      clientFor('DP-1').properties.playlist = [{ filename: '/m/a.png' }, { filename: '/m/b.png', current: true }];

      const playing = await control.next();

      expect(playing).to.include({ path: '/m/b.png', result: undefined });
      expect(playing.monitor.name).to.equal('DP-1');
      expect(playing.media.id).to.equal(id);
      expect(playing.rating.rating).to.equal(2);
      expect(clientFor('DP-1').closed).to.be.true;
    });

    it('reports nothing playing when the change empties the playlist, and passes the change result on', async () => {
      const playing = await control.switchTo('HDMI-1', async (client, monitor) => monitor.name);
      expect(playing).to.include({ path: null, media: null, result: 'HDMI-1' });
    });

    it('advances through the shuffled playlist, random or not, without moving entries', async () => {
      clientFor('DP-1').properties.playlist = [
        { filename: '/m/a.png' }, { filename: '/m/b.png', current: true }, { filename: '/m/c.png' }, { filename: '/m/d.png' }
      ];

      await control.next(null, { random: true });
      await control.next(null, { random: false });

      const commands = clientFor('DP-1').commands.filter(cmd => !cmd[0].startsWith('get_'));
      expect(commands).to.deep.equal([['playlist-next', 'force'], ['playlist-next', 'force']]);
    });

    describe('next with matches', () => {
      const add = (n, kind = 'video') => db.getMedia(db.addMedia({ kind, source: 'local', source_id: n, path: `/m/${n}` }));
      beforeEach(() => {
        clientFor('DP-1').properties.path = '/m/2';
        clientFor('DP-1').properties.playlist = [
          { filename: '/m/1' }, { filename: '/m/2', current: true }, { filename: '/m/3' }, { filename: '/m/4' }
        ];
      });
      const moves = () => clientFor('DP-1').commands.filter(cmd => !cmd[0].startsWith('get_'));
      const rejection = async promise => { try { await promise; } catch (error) { return error.message; } return null; };

      it('moves the next matching entry up before advancing', async () => {
        await control.next(null, { matches: [add(1), add(4)] });
        expect(moves()).to.deep.equal([['playlist-move', 3, 2], ['playlist-next', 'force']]);
      });

      it('advances as without matches when fallback is set and none is queued', async () => {
        await control.next(null, { matches: [add(2)], fallback: true });
        expect(moves()).to.deep.equal([['playlist-next', 'force']]);
      });

      it('reports the selected playlist entry without changing anything', async () => {
        const media = add(2);
        const selected = await control.selected();
        expect(selected).to.include({ path: '/m/2' }).and.not.have.property('result');
        expect(selected.media.id).to.equal(media.id);
        expect(moves()).to.deep.equal([]);
      });

      it('leaves the playlist alone and says why when no other entry matches', async () => {
        expect(await rejection(control.next(null, { matches: [] }))).to.equal('No downloaded media matches the filters');
        expect(await rejection(control.next(null, { matches: [add(5, 'image'), add(6, 'image')] })))
          .to.equal('No matching videos; 2 matching images (switch with `backdrop mode image`)');
        expect(await rejection(control.next(null, { matches: [add(2)] }))).to.equal('Only the item playing on DP-1 matches');
        expect(await rejection(control.next(null, { matches: [add(7), add(8)], random: true })))
          .to.include('None of the 2 matching videos is in the DP-1 playlist');
        expect(moves()).to.deep.equal([]);
      });
    });

    describe('speed', () => {
      it('changes the playing video now and stores it', async () => {
        const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/v.mp4', speed: 0.7 });
        clientFor('DP-1').properties.path = '/m/v.mp4';

        const { speed } = await control.speed('+0.1');

        expect(speed).to.equal(0.8);
        expect(db.getMedia(id).speed).to.equal(0.8);
        expect(clientFor('DP-1').properties.speed).to.equal(0.8);
      });

      it('changes nothing when the item asked for no longer plays, for speed, dim and bounce alike', async () => {
        const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/v.mp4', speed: 0.7 });
        clientFor('DP-1').properties.path = '/m/v.mp4';
        for (const change of [() => control.speed('2', undefined, { expect: id + 1 }), () => control.dim('30', undefined, { expect: id + 1 }), () => control.bounce('on', undefined, { expect: id + 1 })]) {
          let error = null;
          await change().catch(caught => { error = caught; });
          expect(error?.code).to.equal('MOVED_ON');
        }
        expect(db.getMedia(id)).to.include({ speed: 0.7, dim: 0 });
        expect((await control.speed('2', undefined, { expect: id })).speed).to.equal(2);
      });

      it('refuses images, idle monitors and out-of-range values', async () => {
        db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png' });
        db.addMedia({ kind: 'gif', source: 'local', source_id: 2, path: '/m/g.gif' });
        clientFor('DP-1').properties.path = '/m/i.png';
        clientFor('HDMI-1').properties.path = '/m/g.gif';

        const failure = async (...args) => {
          try {
            await control.speed(...args);
            return null;
          } catch (error) {
            return error.message;
          }
        };

        expect(await failure('0.5')).to.equal('Speed only applies to videos and GIFs');
        expect(await failure('200', 'HDMI-1')).to.include('Invalid speed: 200 (from 0.01 to 100)');
        expect(clientFor('HDMI-1').properties).to.not.have.property('speed');
        delete clientFor('DP-1').properties.path;
        expect(await failure('0.5')).to.include('Nothing from the library is playing');
      });

      it('accepts speed changes on GIFs', async () => {
        db.addMedia({ kind: 'gif', source: 'local', source_id: 1, path: '/m/g.gif' });
        clientFor('DP-1').properties.path = '/m/g.gif';
        expect((await control.speed('2')).speed).to.equal(2);
      });
    });

    describe('dim', () => {
      it('dims the playing image or video now as negative contrast and stores it', async () => {
        const image = db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png' });
        clientFor('DP-1').properties.path = '/m/i.png';

        expect((await control.dim('30')).dim).to.equal(30);
        expect(db.getMedia(image).dim).to.equal(30);
        expect(clientFor('DP-1').properties.contrast).to.equal(-30);

        await control.dim('reset');
        expect(clientFor('DP-1').properties.contrast).to.equal(0);
        expect(db.getMedia(image).dim).to.equal(0);
      });

      it('keeps the music dim while it is stronger, storing the item\'s own', async () => {
        const image = db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png' });
        clientFor('DP-1').properties.path = '/m/i.png';
        const state = await fs.readJson(statePath(tempDir));
        await writeDaemonState(tempDir, { ...state, visualizer: { musicDim: 30 } });

        expect(await control.dim('10')).to.include({ dim: 10, shown: 30 });
        expect(db.getMedia(image).dim).to.equal(10);
        expect(clientFor('DP-1').properties.contrast).to.equal(-30);
        // The night dim too, in the daemon's floor
        await writeDaemonState(tempDir, { ...state, dim_floor: 40, visualizer: { musicDim: 30 } });
        expect(await control.dim('10')).to.include({ dim: 10, shown: 40 });
        expect(await control.dim('45')).to.include({ dim: 45, shown: 45 });
        expect(clientFor('DP-1').properties.contrast).to.equal(-45);
      });

      it('refuses idle monitors', async () => {
        let message;
        try { await control.dim('10'); } catch (error) { message = error.message; }
        expect(message).to.include('Nothing from the library is playing');
      });
    });

    describe('bounce', () => {
      it('stores the playing video\'s bounce and asks the daemon to swap its entries', async () => {
        const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/v.mp4' });
        const sent = [];
        control.send = async (runtimeDir, state, change) => { sent.push(change); return state; };
        clientFor('DP-1').properties.path = 'edl://%8%/m/v.mp4;%9%/c/1.mp4';

        expect(await control.bounce('on')).to.include({ bounce: true, bouncing: true });
        expect(db.getMedia(id).bounce).to.equal(true);
        expect(await control.bounce('toggle')).to.include({ bounce: false, bouncing: false });
        expect(await control.bounce('reset')).to.include({ bounce: null, bouncing: false });
        expect(db.getMedia(id).bounce).to.equal(null);
        expect(sent).to.deep.equal([{ bounce: id }, { bounce: id }, { bounce: id }]);
      });

      it('refuses images', async () => {
        db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png' });
        clientFor('DP-1').properties.path = '/m/i.png';
        let message;
        try { await control.bounce('on'); } catch (error) { message = error.message; }
        expect(message).to.include('only applies to videos');
      });
    });

    describe('playlist', () => {
      it('stores the filter and loads each monitor\'s playlist again, resuming what it showed', async () => {
        db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/o.mp4', width: 4000, height: 4000, original_name: 'ocean.mp4' });
        db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/f.mp4', width: 4000, height: 4000, original_name: 'forest.mp4' });
        clientFor('DP-1').properties.path = '/m/o.mp4';
        const result = await control.playlist({ tag: ['ocean'] });
        expect(result).to.deep.equal({ filter: { tag: ['ocean'] }, running: true, monitors: { 'DP-1': { count: 1, fallback: false }, 'HDMI-1': { count: 1, fallback: false } } });
        expect(clientFor('DP-1').commands.filter(cmd => cmd[0] === 'loadfile').map(cmd => cmd[1])).to.deep.equal(['/m/o.mp4']);
        // Cleared: everything again
        expect((await control.playlist(null)).monitors['DP-1'].count).to.equal(2);
        expect(db.getSetting('playlist_filter')).to.equal(null);
      });

      it('reports a monitor the filter leaves empty, which plays everything', async () => {
        db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/f.mp4', width: 4000, height: 4000, original_name: 'forest.mp4' });
        db.addMedia({ kind: 'image', source: 'local', source_id: 2, path: '/m/o.jpg', width: 4000, height: 4000, original_name: 'ocean.jpg' });
        expect((await control.playlist({ tag: ['ocean'] })).monitors['DP-1']).to.deep.equal({ count: 1, fallback: true });
      });
    });

    describe('while one wallpaper spans the monitors', () => {
      beforeEach(async () => {
        const socket = path.join(tempDir, 'span.sock');
        await writeDaemonState(tempDir, {
          pid: process.pid,
          monitors: MONITORS.map(m => ({ ...m, socket })),
          span: { x: 0, y: 0, width: 3640, height: 1920, monitors: ['DP-1', 'HDMI-1'], minWidth: 2560, socket }
        });
      });

      it('loads the span\'s playlist once, with only items wide enough to span, for a mode change, a filter and an append', async () => {
        const wide = db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/wide.png', width: 7680, height: 4000, original_name: 'ocean.png' });
        db.addMedia({ kind: 'image', source: 'local', source_id: 2, path: '/m/tall.png', width: 4000, height: 6000, original_name: 'ocean2.png' });
        const span = clientFor('span');
        expect((await control.mode('image')).counts).to.deep.equal({ span: 1 });
        expect(span.commands.filter(cmd => cmd[0] === 'loadfile').map(cmd => cmd[1])).to.deep.equal(['/m/wide.png']);
        span.commands = [];
        expect((await control.playlist({ tag: ['ocean'] })).monitors).to.deep.equal({ span: { count: 1, fallback: false } });
        expect(span.commands.filter(cmd => cmd[0] === 'loadfile').map(cmd => cmd[1])).to.deep.equal(['/m/wide.png']);
        span.commands = [];
        span.properties.playlist = [];
        expect(await control.appendMedia([wide])).to.deep.equal({ span: 1 });
      });
    });

    describe('appendMedia', () => {
      it('appends to every monitor in the current mode', async () => {
        const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/v.mp4', width: 4000, height: 4000 });

        expect(await control.appendMedia([id])).to.deep.equal({ 'DP-1': 1, 'HDMI-1': 1 });
        expect(clientFor('DP-1').commands).to.deep.equal([['get_property', 'playlist'], ['loadfile', '/m/v.mp4', 'append-play']]);
      });

      it('keeps a preset\'s image duration, monitor by monitor, when a rating, the mode or the playlist loads again', async () => {
        const id = db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png', width: 4000, height: 4000 });
        setWallpaperPreset(db, { mode: 'image', filter: null, image_duration: 900 }, process.pid, { 'HDMI-1': { mode: 'image', filter: null, image_duration: null } });
        const shown = () => ['DP-1', 'HDMI-1'].map(name => clientFor(name).properties['image-display-duration']);
        const expected = [900, control.config.get().display.image_duration];
        await control.mode('image');
        expect(shown()).to.deep.equal(expected);
        for (const name of ['DP-1', 'HDMI-1']) {
          Object.assign(clientFor(name).properties, { 'image-display-duration': null, playlist: [{ filename: '/m/i.png', current: true }], path: '/m/i.png' });
        }
        await control.refreshMedia({ id, path: '/m/i.png' });
        expect(shown()).to.deep.equal(expected);
        for (const name of ['DP-1', 'HDMI-1']) clientFor(name).properties['image-display-duration'] = null;
        await control.playlist(null);
        expect(shown()).to.deep.equal(expected);
      });

      it('counts a monitor as the library\'s while none of its preset\'s streams plays', () => {
        setWallpaperPreset(db, { mode: 'video', streams: [{ url: 'https://a.example/live' }], filter: null });
        const monitor = { name: 'DP-1', width: 1920, height: 1080 };
        expect(control.playsStreams(monitor)).to.equal(true);
        expect(control.playsStreams({ ...monitor, streams_away: true })).to.equal(false);
      });

      it('leaves a monitor that a preset of streams holds: neither an append, a mode change nor a filter replaces them', async () => {
        const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/v.mp4', width: 4000, height: 4000 });
        db.addMedia({ kind: 'image', source: 'local', source_id: 2, path: '/m/i.png', width: 4000, height: 4000 });
        setWallpaperPreset(db, { mode: 'video', streams: [{ url: 'https://a.example/live' }], filter: null });
        expect(await control.appendMedia([id])).to.deep.equal({});
        expect((await control.mode('image')).counts).to.deep.equal({});
        expect((await control.playlist({ tag: ['forest'] })).monitors).to.deep.equal({});
        expect(clients.size).to.equal(0);
      });

      it('skips connecting when there is nothing to add', async () => {
        expect(await control.appendMedia([])).to.deep.equal({});
        expect(clients.size).to.equal(0);
      });
    });

    describe('removeMedia', () => {
      it('removes every occurrence from every monitor', async () => {
        clientFor('DP-1').properties.playlist = [
          { filename: '/m/a.mp4', current: true },
          { filename: '/m/b.mp4' },
          { filename: '/m/a.mp4' }
        ];
        clientFor('HDMI-1').properties.playlist = [{ filename: '/m/a.mp4', current: true }];

        await control.removeMedia({ path: '/m/a.mp4' });

        expect(clientFor('DP-1').commands.filter(cmd => cmd[0] === 'playlist-remove'))
          .to.deep.equal([['playlist-remove', 2], ['playlist-remove', 0]]);
        expect(clientFor('DP-1').properties.playlist.map(entry => entry.filename)).to.deep.equal(['/m/b.mp4']);
        expect(clientFor('HDMI-1').commands.filter(cmd => cmd[0] === 'playlist-remove'))
          .to.deep.equal([['playlist-remove', 0]]);
        expect(clientFor('DP-1').closed).to.be.true;
        expect(clientFor('HDMI-1').closed).to.be.true;
      });

      it('leaves unrelated playlist entries alone', async () => {
        for (const name of ['DP-1', 'HDMI-1']) {
          clientFor(name).properties.playlist = [{ filename: '/m/other.mp4' }];
        }
        await control.removeMedia({ path: '/m/a.mp4' });
        for (const name of ['DP-1', 'HDMI-1']) {
          expect(clientFor(name).commands.some(cmd => cmd[0] === 'playlist-remove')).to.be.false;
        }
      });
    });

    describe('mode', () => {
      it('records the choice during a load hold without reloading a monitor it does not change', async () => {
        db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png', width: 4000, height: 4000 });
        setMode(db, 'image');
        setModeHold(db, 'image');

        const result = await control.mode('video');

        expect(result).to.deep.equal({ mode: 'video', held: 'image', running: true, counts: {} });
        expect(getChosenMode(db)).to.equal('video');
        expect(getMode(db)).to.equal('image');
      });

      it('toggles the chosen mode, not the held one', async () => {
        db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png', width: 4000, height: 4000 });
        setMode(db, 'video');
        setModeHold(db, 'image');

        expect(await control.mode()).to.deep.include({ mode: 'image' });
        expect(getChosenMode(db)).to.equal('image');
      });

      it('toggles and reloads every monitor', async () => {
        db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png', width: 4000, height: 4000 });

        const result = await control.mode();

        expect(result).to.deep.equal({ mode: 'image', running: true, counts: { 'DP-1': 1, 'HDMI-1': 1 } });
        expect(getMode(db)).to.equal('image');
        for (const name of ['DP-1', 'HDMI-1']) {
          expect(clientFor(name).commands.some(cmd => cmd[0] === 'loadfile' && cmd[2] === 'replace')).to.be.true;
        }
      });

      describe('under a look whose wallpaper preset has a kind', () => {
        const stills = { name: 'stills', mode: 'image', filter: null, image_duration: 1800, video_duration: null };

        beforeEach(() => {
          db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/i.png', width: 4000, height: 4000 });
          db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/v.mp4', width: 4000, height: 4000 });
          setMode(db, 'video');
          setWallpaperPreset(db, null, process.pid, { 'DP-1': stills });
        });

        it('toggles from what the monitor shows, and back', async () => {
          expect(getMode(db, 'DP-1')).to.equal('image');
          expect((await control.mode('toggle', { monitor: 'DP-1' })).mode).to.equal('video');
          expect(getMode(db, 'DP-1')).to.equal('video');
          expect(clientFor('DP-1').commands.findLast(cmd => cmd[0] === 'loadfile' && cmd[2] === 'replace')[1]).to.equal('/m/v.mp4');
          expect((await control.mode('toggle', { monitor: 'DP-1' })).mode).to.equal('image');
        });

        it('keeps the choice while the look stays, and gives the preset its kind again once it was left', async () => {
          await control.mode('video');
          setWallpaperPreset(db, null, process.pid, { 'DP-1': stills, 'HDMI-1': null });
          expect(getMode(db, 'DP-1')).to.equal('video');
          setWallpaperPreset(db, null, process.pid, {});
          setWallpaperPreset(db, null, process.pid, { 'DP-1': stills });
          expect(getMode(db, 'DP-1')).to.equal('image');
        });

        it('leaves a preset\'s streams to the daemon', async () => {
          setWallpaperPreset(db, null, process.pid, { 'DP-1': { ...stills, mode: 'video', streams: ['https://example.com/live'] } });
          expect((await control.mode('image')).counts).to.have.property('DP-1');
          const result = await control.mode('video');
          expect(result.streams).to.deep.equal(['DP-1']);
          expect(result.counts).to.not.have.property('DP-1');
        });
      });

      it('sets an explicit mode', async () => {
        setMode(db, 'image');
        expect((await control.mode('image')).mode).to.equal('image');
        expect((await control.mode('video')).mode).to.equal('video');
      });

      it('rejects unknown modes without changing the stored one', async () => {
        try {
          await control.mode('slideshow');
          expect.fail('should have thrown');
        } catch (error) {
          expect(error.message).to.include('Unknown mode: slideshow');
        }
        expect(getMode(db)).to.equal('video');
      });
    });
  });

  describe('without a running daemon', () => {
    let tempDir;
    let db;
    let control;

    beforeEach(async () => {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-control-'));
      db = new DatabaseManager();
      db.initialize(':memory:');
      control = new DisplayControl({ config: makeConfig({ 'paths.runtime': tempDir }), database: db });
    });

    afterEach(async () => {
      db.close();
      await fs.remove(tempDir);
    });

    it('has nothing to append to', async () => {
      expect(await control.appendMedia([1])).to.deep.equal({});
    });

    it('can remove library media without a running daemon', async () => {
      await control.removeMedia({ path: '/m/a.mp4' });
      await control.removeMedia({ path: null });
    });

    it('still stores the mode', async () => {
      expect(await control.mode()).to.deep.equal({ mode: 'image', running: false, counts: {} });
      expect(getMode(db)).to.equal('image');
    });

    it('explains that the daemon must be started for playback commands', async () => {
      try {
        await control.next();
        expect.fail('should have thrown');
      } catch (error) {
        expect(error.message).to.include('backdrop daemon is not running');
      }
    });
  });
});
