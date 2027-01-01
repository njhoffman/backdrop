import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { DoctorCommand } from '../../src/commands/DoctorCommand.js';
import { makeBackup } from '../../src/database/backup.js';
import { ANIMATED_WEBP } from '../../src/library/probe.js';
import { fakeSha, makeConfig, silentLogger } from '../helpers/fakes.js';

describe('DoctorCommand', () => {
  let db, config, lines, errors, installed, files, savedDisplay, modes;
  const doctor = (overrides = {}) => new DoctorCommand(config, db, silentLogger, {
    version: '2.32.0',
    which: async name => installed.has(name),
    x11: async fn => fn({ hasCompositor: async () => true }),
    readStateFile: async () => null,
    orphans: () => null,
    pathExists: async file => files.has(file),
    exec: async (file, args) => {
      if (file === 'i3-msg' && args.includes('get_binding_modes')) return JSON.stringify(modes);
      throw new Error(`unexpected ${file} ${args.join(' ')}`);
    },
    ...overrides
  });
  const byName = (checks, name) => checks.find(check => check.name === name);

  beforeEach(() => {
    db = new DatabaseManager();
    db.initialize(':memory:');
    config = makeConfig({ 'visualizer.enabled': true, 'sources.pexels.api_key': 'key' });
    installed = new Set(['mpv', 'xwinwrap', 'ffmpeg', 'ffprobe', 'xrandr', 'xdotool', 'rofi', 'glava', 'notify-send', 'pactl', 'i3-msg', 'polybar-msg', 'xprintidle']);
    modes = ['default', 'screensaver'];
    files = new Set();
    lines = []; errors = [];
    sinon.stub(console, 'log').callsFake(line => lines.push(line));
    sinon.stub(console, 'error').callsFake(line => errors.push(line));
    savedDisplay = process.env.DISPLAY;
    process.env.DISPLAY = ':9';
    process.exitCode = undefined;
  });
  afterEach(() => {
    sinon.restore();
    db.close();
    if (savedDisplay === undefined) delete process.env.DISPLAY;
    else process.env.DISPLAY = savedDisplay;
    process.exitCode = undefined;
  });

  it('passes a healthy setup', async () => {
    const id = db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/a.png', width: 1920, height: 1080 });
    files.add('/m/a.png');
    const checks = await doctor().run();
    expect(checks.every(check => check.status === 'ok'), JSON.stringify(checks.filter(check => check.status !== 'ok'))).to.equal(true);
    expect(byName(checks, 'files').detail).to.equal('1 items, every file present');
    expect(lines.at(-1)).to.equal('Everything checks out');
    expect(process.exitCode).to.equal(undefined);
    expect(id).to.be.a('number');
  });

  it('lists the items that look the same, the larger first, without a warning', async () => {
    const add = (id, width, height) => db.addMedia({ kind: 'image', source: 'local', source_id: id, path: `/m/${id}.png`, width, height });
    const hashes = Array(6).fill('0123456789abcdef'.repeat(4)).join('.');
    for (const item of [add(1, 1920, 1080), add(2, 3840, 2160)]) db.setFingerprint(item, hashes);
    add(3, 1920, 1080);
    const check = byName(await doctor().run(), 'near duplicates');
    expect(check).to.include({ status: 'ok', detail: '1 pair looks the same, the larger first: #2 3840x2160 = #1 1920x1080 (backdrop remove <id> drops one); 1 not compared yet (backdrop rescan)' });
  });

  it('names the newest backup, warns when it is old or missing, and says how to restore one when the database is broken', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-doctor-backup-'));
    try {
      db.dbPath = path.join(dir, 'backdrop.db');
      expect(byName(await doctor().run(), 'database backup')).to.include({ status: 'warn', detail: 'none yet' });
      const old = makeBackup(db.db, db.dbPath, { now: Date.now() - 20 * 24 * 3600_000 });
      expect(byName(await doctor().run(), 'database backup')).to.include({ status: 'warn' });
      const made = makeBackup(db.db, db.dbPath);
      expect(byName(await doctor().run(), 'database backup')).to.include({ status: 'ok', detail: `the newest is 0 days old (${made})` });

      const raw = db.db;
      // The rest of the database cannot be read
      db.db = { prepare: sql => {
        if (!sql.includes('quick_check')) throw new Error('database disk image is malformed');
        return { get: () => ({ quick_check: 'row 3 missing' }) };
      } };
      const checks = await doctor().run();
      db.db = raw;
      expect(byName(checks, 'database').status).to.equal('fail');
      expect(byName(checks, 'database backup').hint).to.include(`cp ${made} ${db.dbPath}`).and.not.include(old);
    } finally {
      await fs.remove(dir);
    }
  });

  it('reports a relay client whose pipe or lyrics tunnel is down, and a held role', async () => {
    config.config.audio_relay = { ...config.config.audio_relay, enabled: true, peer: 'minerva' };
    const audio = status => doctor({ readAudio: async () => ({ running: true, enabled: true, peer: 'minerva', server: 'minerva', ...status }) }).run();
    let checks = await audio({ role: 'local', relay: null, lyricsTunnel: null, hold: 'auto' });
    expect(checks.filter(check => check.group === 'audio')).to.deep.equal([]);
    checks = await audio({ role: 'client', relay: { up: true, restarts: 2, lastError: null }, lyricsTunnel: { up: true, lastError: null } });
    expect(byName(checks, 'audio relay')).to.include({ status: 'ok', detail: 'client of minerva, relaying (started again 2 times)' });
    checks = await audio({ role: 'client', relay: { up: false, restarts: 3, lastError: { message: 'ssh ended (255)' } }, lyricsTunnel: { up: false, lastError: { message: 'Connection refused' } } });
    expect(byName(checks, 'audio relay')).to.include({ status: 'warn', detail: 'client of minerva, relay down: ssh ended (255)' });
    expect(byName(checks, 'lyrics tunnel')).to.include({ status: 'warn', detail: 'the way to minerva\'s sleeved is down: Connection refused' });
    checks = await audio({ role: 'server', hold: 'server' });
    expect(byName(checks, 'audio role')).to.include({ status: 'ok', detail: 'held as server (backdrop audio hold auto lets the music decide)' });
  });

  it('says how the last rating sync went, and that kept items wait for the disk', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'backdrop-sync-'));
    try {
      config = makeConfig({ 'sources.pexels.api_key': 'key', 'visualizer.enabled': false, 'sync.peer': 'desk', 'paths.runtime': root });
      const checks = async last => {
        if (last) fs.writeJsonSync(path.join(root, 'sync-status.json'), last);
        return (await doctor().check()).checks;
      };
      expect(byName(await checks(), 'rating sync')).to.include({ status: 'ok' });
      const now = new Date().toISOString();
      let found = await checks({ ok: true, at: now, kept: { missing: 7, failed: 0, held: { reason: 'disk', free_gb: 3.2, min_free_gb: 10 } } });
      expect(byName(found, 'rating sync').status).to.equal('ok');
      expect(byName(found, 'kept items')).to.include({ status: 'warn', detail: '7 kept elsewhere wait: 3.2 GB free, sync.min_free_gb is 10' });
      found = await checks({ ok: true, at: new Date(Date.now() - 2 * 3600_000).toISOString(), kept: { missing: 0, failed: 0, held: null } });
      expect(byName(found, 'rating sync').status).to.equal('warn');
      expect(byName(found, 'kept items')).to.equal(undefined);
      found = await checks({ ok: false, at: now, last_ok: null, error: 'no answer' });
      expect(byName(found, 'rating sync').detail).to.equal('with desk: no answer; none has worked since the login');
    } finally {
      fs.removeSync(root);
    }
  });

  it('finds library files no item names and files in another folder than their status\'s, and with --fix moves them', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'backdrop-strays-'));
    try {
      const paths = { media: path.join(root, 'media'), trash: path.join(root, 'trash'), inbox: path.join(root, 'inbox') };
      Object.assign(config.config.paths, paths);
      const old = new Date(Date.now() - 3600_000);
      const put = (dir, name) => {
        const file = path.join(paths[dir], name);
        fs.outputFileSync(file, name);
        fs.utimesSync(file, old, old);
        return file;
      };
      const media = (fields, file) => db.addMedia({ kind: 'image', source: 'pexels', source_id: fields.id, path: file, width: 1920, height: 1080, ...fields });
      // In place: a kept item in the library, a local new one there, a remote new one in the inbox
      const kept = media({ id: 1 }, put('media', 'remote-1.jpg'));
      db.addRating(kept, 3);
      media({ id: 2, source: 'local' }, put('media', 'local-2.jpg'));
      media({ id: 3 }, put('inbox', 'remote-3.jpg'));
      // Misplaced: a kept item in the trash, a skipped one in the inbox
      const lost = media({ id: 4 }, put('trash', 'remote-4.jpg'));
      db.addRating(lost, 3);
      const skipped = media({ id: 5 }, put('inbox', 'remote-5.jpg'));
      db.addRating(skipped, 0);
      // Strays: old files no row names; a new one, a partial download and a hidden file are left alone
      put('media', 'remote-9.jpg');
      put('trash', 'remote-9.jpg');
      fs.outputFileSync(path.join(paths.inbox, 'remote-10.jpg'), 'new');
      put('inbox', 'remote-11.jpg.abc.partial');
      put('media', '.hidden');
      for (const file of fs.readdirSync(paths.media).concat(fs.readdirSync(paths.trash), fs.readdirSync(paths.inbox))) files.add(file);

      let checks = await doctor({ pathExists: async () => true }).run();
      expect(byName(checks, 'misplaced files')).to.include({ status: 'warn', detail: `2 items' files are in another folder than their status's (#${lost}, #${skipped})` });
      expect(byName(checks, 'stray files')).to.include({ status: 'warn', detail: '2 files in the library folders that no item names (remote-9.jpg, remote-9.jpg)' });
      expect(fs.readdirSync(paths.trash)).to.include('remote-4.jpg');

      checks = await doctor({ pathExists: async () => true }).run({ fix: true });
      expect(byName(checks, 'misplaced files')).to.include({ status: 'ok', detail: 'moved 2 files to their status\'s folder' });
      expect(byName(checks, 'stray files').status).to.equal('ok');
      expect(db.getMedia(lost).path).to.equal(path.join(paths.media, 'remote-4.jpg'));
      expect(db.getMedia(skipped).path).to.equal(path.join(paths.trash, 'remote-5.jpg'));
      expect(fs.existsSync(db.getMedia(lost).path) && fs.existsSync(db.getMedia(skipped).path)).to.equal(true);
      expect(fs.readdirSync(path.join(root, 'stray')).sort()).to.deep.equal(['remote-9-1.jpg', 'remote-9.jpg']);
      expect(fs.readdirSync(paths.inbox).sort()).to.deep.equal(['remote-10.jpg', 'remote-11.jpg.abc.partial', 'remote-3.jpg']);
      expect(fs.readdirSync(paths.media).sort()).to.deep.equal(['.hidden', 'local-2.jpg', 'remote-1.jpg', 'remote-4.jpg']);

      checks = await doctor({ pathExists: async () => true }).run();
      expect(byName(checks, 'misplaced files')).to.equal(undefined);
      expect(byName(checks, 'stray files')).to.equal(undefined);
    } finally {
      fs.removeSync(root);
    }
  });

  it('matches library files by their real paths, leaves too many strays alone, holds the import lock and tells the playlists', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'backdrop-strays-'));
    const exitCode = process.exitCode;
    try {
      const real = { media: path.join(root, 'media'), trash: path.join(root, 'trash'), inbox: path.join(root, 'inbox') };
      const old = new Date(Date.now() - 3600_000);
      const put = (dir, name) => {
        const file = path.join(dir, name);
        fs.outputFileSync(file, name);
        fs.utimesSync(file, old, old);
        return file;
      };
      // The items were added under the real folders; the config now reaches them through a symlink
      fs.ensureDirSync(real.trash);
      fs.ensureDirSync(real.inbox);
      const lost = db.addMedia({ kind: 'image', source: 'pexels', source_id: 1, path: put(real.trash, 'remote-1.jpg'), width: 1920, height: 1080 });
      db.addRating(lost, 3);
      for (let n = 2; n < 30; n++) db.addMedia({ kind: 'image', source: 'local', source_id: n, path: put(real.media, `local-${n}.jpg`), width: 1920, height: 1080 });
      fs.symlinkSync(root, path.join(root, '..', `${path.basename(root)}-link`));
      const link = path.join(root, '..', `${path.basename(root)}-link`);
      Object.assign(config.config.paths, { media: path.join(link, 'media'), trash: path.join(link, 'trash'), inbox: path.join(link, 'inbox') });
      const refreshed = [];
      const control = { refreshMedia: async media => { refreshed.push(media.path); } };
      let checks = await doctor({ pathExists: async () => true, control }).run({ fix: true });
      expect(byName(checks, 'stray files')).to.equal(undefined);
      expect(byName(checks, 'misplaced files')).to.include({ status: 'ok' });
      expect(refreshed).to.deep.equal([path.join(real.trash, 'remote-1.jpg')]);
      expect(fs.readdirSync(real.media)).to.have.length(29);

      // Rows that name another folder altogether: every file looks a stray, and none is moved
      db.db.prepare("UPDATE media SET path = replace(path, ?, '/elsewhere')").run(root);
      checks = await doctor({ pathExists: async () => true, control }).run({ fix: true });
      expect(byName(checks, 'stray files').status).to.equal('fail');
      expect(byName(checks, 'stray files').detail).to.match(/^29 of the 29 files in the library folders are named by no item, too many to be strays/);
      expect(fs.readdirSync(real.media)).to.have.length(29);
      expect(fs.existsSync(path.join(root, 'stray'))).to.equal(false);

      // An import holds the lock: --fix moves nothing and fails
      const importLock = { acquire: async () => false, release: () => {} };
      checks = await doctor({ pathExists: async () => true, control, importLock }).run({ fix: true });
      expect(byName(checks, 'library files')).to.include({ status: 'fail', detail: 'an import is running, so --fix moved nothing' });
      fs.removeSync(link);

      // A move that cannot be made (its name taken where it goes) fails the run
      Object.assign(config.config.paths, real);
      db.db.prepare("UPDATE media SET path = replace(path, '/elsewhere', ?)").run(root);
      const stuck = db.addMedia({ kind: 'image', source: 'pexels', source_id: 99, path: put(real.trash, 'local-2.jpg'), width: 1920, height: 1080 });
      db.addRating(stuck, 3);
      checks = await doctor({ pathExists: async () => true, control }).run({ fix: true });
      expect(byName(checks, 'library files').status).to.equal('fail');
      expect(byName(checks, 'library files').detail).to.match(/^could not move 1: #\d+: /);
      expect(process.exitCode).to.equal(1);
    } finally {
      process.exitCode = exitCode;
      fs.removeSync(root);
    }
  });

  it('names the items left out for hanging mpv', async () => {
    const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/a.mp4', width: 1920, height: 1080 });
    files.add('/m/a.mp4');
    db.recordHang(id);
    expect(byName(await doctor().run(), 'hung items')).to.equal(undefined);
    db.recordHang(id);
    expect(byName(await doctor().run(), 'hung items')).to.include({ status: 'warn', detail: `1 item is left out for hanging mpv (#${id})` });
  });

  it('fails on a missing required tool and warns on optional ones only when their feature is on', async () => {
    installed.delete('xwinwrap');
    installed.delete('glava');
    installed.delete('pactl');
    // The default screensaver look without lyrics has one-speaker rings, which need pactl; leave it out here
    config.set('screensaver.preset_without_lyrics', null);
    const checks = await doctor().run();
    expect(byName(checks, 'xwinwrap')).to.include({ status: 'fail', hint: 'install xwinwrap' });
    expect(byName(checks, 'glava').status).to.equal('warn');
    // only_while_playing is off: pactl is not needed
    expect(byName(checks, 'pactl')).to.equal(undefined);
    expect(process.exitCode).to.equal(1);
    expect(errors.at(-1)).to.equal('1 failed, 1 warning');
  });

  it('wants yt-dlp only when a wallpaper preset lists streams', async () => {
    expect(byName((await doctor().check()).checks, 'yt-dlp')).to.equal(undefined);
    config.set('display.wallpapers', { rain: { streams: ['https://www.youtube.com/watch?v=x'] } });
    expect(byName((await doctor().check()).checks, 'yt-dlp')).to.include({ status: 'warn', hint: 'install yt-dlp' });
    installed.add('yt-dlp');
    expect(byName((await doctor().check()).checks, 'yt-dlp').status).to.equal('ok');
  });

  it('wants what the audio relay, rating sync and offloading run, each only where it is on', async () => {
    const tools = ['playerctl', 'pacat', 'parec', 'ssh', 'rsync'];
    const wanted = async settings => {
      config = makeConfig({ 'sources.pexels.api_key': 'key', 'visualizer.enabled': false, ...settings });
      const checks = await doctor().run();
      return Object.fromEntries(tools.concat('pactl').map(name => [name, byName(checks, name)?.status]).filter(([, status]) => status));
    };
    installed.delete('pactl');
    expect(await wanted({})).to.deep.equal({});
    expect(await wanted({ 'audio_relay.enabled': true, 'audio_relay.peer': 'desk' }))
      .to.deep.equal({ playerctl: 'warn', pacat: 'warn', parec: 'warn', ssh: 'warn', pactl: 'warn' });
    expect(await wanted({ 'sync.peer': 'desk' })).to.deep.equal({ ssh: 'warn' });
    expect(await wanted({ 'offload.hosts': ['desk'] })).to.deep.equal({ ssh: 'warn', rsync: 'warn' });
    for (const name of tools) installed.add(name);
    config = makeConfig({ 'sync.peer': 'desk', 'offload.hosts': ['desk'] });
    const checks = await doctor().run();
    expect(byName(checks, 'ssh')).to.include({ status: 'ok', detail: 'rating sync, offloaded encodes over SSH' });
  });

  it('wants pactl for an instance that follows one speaker', async () => {
    installed.delete('pactl');
    config.set('screensaver.preset_without_lyrics', null);
    config.set('visualizer.instances', [{ name: 'l', module: 'radial', channel: 'left' }]);
    const checks = await doctor().run();
    expect(byName(checks, 'pactl').status).to.equal('warn');
  });

  it('warns about what the screensaver relies on', async () => {
    let checks = await doctor().run();
    expect(byName(checks, 'i3 mode').status).to.equal('ok');
    modes = ['default'];
    installed.delete('polybar-msg');
    installed.delete('xprintidle');
    config.set('screensaver.idle', true);
    config.set('screensaver.on_enter', ['FOO=1 polybar-msg cmd hide', 'notify-send hi']);
    config.set('visualizer.presets', { night: { instances: [{ name: 'p', engine: 'projectm' }] } });
    config.set('screensaver.preset', 'night');
    checks = (await doctor().run()).filter(check => check.group === 'screensaver');
    expect(checks.map(check => [check.name, check.status])).to.deep.equal([
      ['i3 mode', 'warn'], ['polybar-msg', 'warn'], ['xprintidle', 'warn'], ['projectMSDL', 'warn']
    ]);
    expect(byName(checks, 'i3 mode').hint).to.include('mode "screensaver"');
  });

  it('checks milkglass for what the projectM instances ask of it', async () => {
    const projectm = settings => config.set('visualizer.instances', [{ name: 'p', engine: 'projectm', projectm: settings }]);
    let version = 'milkglass 0.5.0 (projectM 4.2.0)\n';
    let analyzed = false;
    const check = async () => byName(await doctor({
      exec: async (file, args) => {
        if (file === 'i3-msg') return JSON.stringify(modes);
        if (args[0] !== '--version' || !version) throw new Error(`no ${file}`);
        return version;
      },
      pathExists: async file => (file.endsWith('milkglass/analysis') ? analyzed : files.has(file))
    }).run(), 'milkglass');
    expect(await check()).to.equal(undefined);
    projectm({});
    expect(await check()).to.include({ status: 'ok', detail: 'version 0.5.0' });
    // The default leaves out flashing ones, which takes their analysis
    version = 'milkglass 0.9.0 (projectM 4.2.0)\n';
    expect((await check())).to.include({ status: 'warn', detail: 'its presets are not analyzed, so the ones projectm.traits leaves out show all the same (flashing)' });
    projectm({ traits: [] });
    expect((await check()).status).to.equal('ok');
    version = 'milkglass 0.5.0 (projectM 4.2.0)\n';
    projectm({ traits: ['calm'] });
    expect(await check()).to.include({ status: 'warn', hint: 'update milkglass' });
    version = 'milkglass 0.6.0 (projectM 4.2.0)\n';
    expect((await check()).hint).to.include('--analyze');
    analyzed = true;
    expect((await check()).status).to.equal('ok');
    version = null;
    expect(await check()).to.include({ status: 'warn', hint: 'install milkglass' });
    installed.add('projectMSDL');
    expect(await check()).to.equal(undefined);
  });

  it('checks the display and the compositor', async () => {
    let checks = await doctor({ x11: async fn => fn({ hasCompositor: async () => false }) }).run();
    expect(byName(checks, 'compositor')).to.include({ status: 'warn', hint: 'start picom or another compositor' });
    checks = await doctor({ x11: async () => { throw new Error('connection refused'); } }).run();
    expect(byName(checks, 'X display')).to.include({ status: 'fail' });
    expect(byName(checks, 'X display').detail).to.include('connection refused');
    delete process.env.DISPLAY;
    checks = await doctor().run();
    expect(byName(checks, 'X display').detail).to.equal('DISPLAY is not set');
  });

  it('reports invalid values, unknown keys, a bad visualizer section and a missing Pexels key', async () => {
    config.errors = ['display.notify must be commands, all or off, not "loud"'];
    config.warnings = ['Unknown config key "visualizr"; closest: "visualizer"'];
    config.visualizerError = 'visualizer.module must be bars, graph, radial, circle, wave, not "spiral"';
    config.get().sources.pexels.api_key = '';
    const checks = await doctor().run();
    expect(checks.filter(check => check.group === 'config').map(check => [check.name, check.status])).to.deep.equal([
      ['value', 'fail'], ['unknown key', 'warn'], ['visualizer', 'warn'], ['Pexels key', 'warn']
    ]);
  });

  it('reports the daemon: running behind the CLI, a stale state file, and processes a crash left', async () => {
    let checks = await doctor({ readStateFile: async () => ({ pid: 42, version: '2.30.0' }) }).run();
    expect(byName(checks, 'daemon')).to.include({ status: 'warn', detail: 'running (pid 42, 2.30.0)' });
    expect(byName(checks, 'daemon').hint).to.include('it runs 2.30.0, the CLI is 2.32.0').and.include('backdrop restart');
    expect(byName(checks, 'offload host')).to.equal(undefined);
    expect(byName(checks, 'daemon queue')).to.equal(undefined);
    checks = await doctor({ readStateFile: async () => ({ pid: 42, version: '2.32.0', queue: { task: 'Bounce.js:286', since: new Date(Date.now() - 40_000).toISOString() } }) }).run();
    expect(byName(checks, 'daemon queue')).to.include({ status: 'warn', detail: 'busy with Bounce.js:286 for 40 s: requests wait behind it' });
    checks = await doctor({ readStateFile: async () => ({ pid: 42, version: '2.32.0', offload: { host: 'minerva', version: '2.30.0', stale: true } }) }).run();
    expect(byName(checks, 'offload host')).to.include({ status: 'warn', detail: 'minerva runs backdrop 2.30.0, this daemon 2.32.0' });

    files.add(`${config.get().paths.runtime}/state.json`);
    checks = await doctor({ orphans: () => ({ daemon: 7, orphans: [{ command: 'xwinwrap', pid: 70 }] }) }).run();
    expect(byName(checks, 'daemon')).to.include({ status: 'warn', hint: 'backdrop stop clears it' });
    expect(byName(checks, 'left running')).to.include({ status: 'warn', detail: 'xwinwrap (pid 70), from daemon 7, which exited without stopping' });
  });

  it('reports items whose files are missing, a few by id', async () => {
    for (let index = 1; index <= 5; index++) db.addMedia({ kind: 'image', source: 'local', source_id: index, path: `/m/${index}.png`, width: 1920, height: 1080 });
    files.add('/m/1.png');
    const checks = await doctor().run();
    expect(byName(checks, 'files')).to.include({ status: 'warn', detail: '4 of 5 items have no file (#2, #3, #4, ...)' });
    expect(byName(checks, 'files').hint).to.include('backdrop rescan --all');
  });

  it('names animated WebP the import could not take, while the files are still there', async () => {
    const record = (file, detail) => db.recordImportedFile({ source_path: file, size: 1, mtime_ms: 1, status: 'unsupported', detail });
    record('/walls/a.webp', ANIMATED_WEBP);
    record('/walls/gone.webp', ANIMATED_WEBP);
    record('/walls/junk.png', 'no picture stream');
    files.add('/walls/a.webp').add('/walls/junk.png');

    const checks = await doctor().run();

    expect(byName(checks, 'animated WebP')).to.include({ status: 'warn', detail: '1 not imported: FFmpeg cannot decode them (a.webp)' });
    expect(byName(checks, 'animated WebP').hint).to.include('magick a.webp a.gif').and.include('FFmpeg 8');
  });

  it('reports the bounce cache against its limit, warning when the daemon left it well over', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-doctor-bounce-'));
    try {
      config.set('paths.bounce', dir);
      expect(byName(await doctor().run(), 'bounce cache')).to.equal(undefined);
      await fs.outputFile(path.join(dir, `${fakeSha(1)}.mp4`), Buffer.alloc(2048));
      config.set('display.bounce_cache_gb', 1);
      db.setSetting('bounce_encodes', { [new Date().toISOString().slice(0, 10)]: { count: 3, seconds: 90 } });
      expect(byName(await doctor().run(), 'bounce cache')).to.include({
        status: 'ok', detail: '1 reversed copy, 2.0 KB of 1.0 GB; 3 encoded today (1.5 min), 0 yesterday'
      });
      config.set('display.bounce_cache_gb', 1 / 1024 ** 2);
      expect(byName(await doctor().run(), 'bounce cache').status).to.equal('warn');
      config.set('display.bounce_cache_gb', 0);
      expect(byName(await doctor().run(), 'bounce cache').detail).to.include('(no limit)');
    } finally {
      await fs.remove(dir);
    }
  });

  it('checks RIFE and counts smoothed videos only with display.smooth on', async () => {
    expect(byName(await doctor().run(), 'smoothing')).to.equal(undefined);
    config.set('display.smooth', true);
    config.set('display.smooth_rife', '/opt/rife/rife-ncnn-vulkan');
    expect(byName(await doctor().run(), 'smoothing')).to.include({ status: 'fail', detail: 'RIFE not found: /opt/rife/rife-ncnn-vulkan' });
    files.add('/opt/rife/rife-ncnn-vulkan');
    expect(byName(await doctor().run(), 'smoothing').detail).to.include('no rife-v4.6 model');
    files.add('/opt/rife/rife-v4.6');
    db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/1.mp4', speed: 0.5, fps: 30, duration: 10 });
    expect(byName(await doctor().run(), 'smoothing')).to.include({ status: 'ok', detail: '0 of 1 slowed videos smoothed; the daemon makes the rest' });
  });

  it('warns when RIFE runs on the only GPU, cannot be watched there, or the daemon moved it to the CPU', async () => {
    config.set('display.smooth', true);
    config.set('display.smooth_rife', 'rife-ncnn-vulkan');
    const which = async () => true;
    const journal = (line = 'a kernel line') => async (file, args) => (file === 'journalctl' && args.includes('-k') ? line : '');
    // On the CPU (the default): nothing to say
    expect(byName(await doctor({ which }).run(), 'smoothing gpu')).to.equal(undefined);
    config.set('display.smooth_gpu', 0);
    let check = byName(await doctor({ which, exec: journal(), renderNodes: async () => ['renderD128'] }).run(), 'smoothing gpu');
    expect(check).to.include({ status: 'warn', detail: 'RIFE shares the only GPU, the one the desktop draws on: a hang there can freeze the machine' });
    expect(check.hint).to.include('smooth_gpu: -1');
    check = byName(await doctor({ which, exec: journal(), renderNodes: async () => ['renderD128', 'renderD129'] }).run(), 'smoothing gpu');
    expect(check).to.include({ status: 'ok', detail: 'RIFE on GPU 0 of 2, watched through the kernel log' });
    check = byName(await doctor({ which, exec: journal(''), renderNodes: async () => ['renderD128', 'renderD129'] }).run(), 'smoothing gpu');
    expect(check.status).to.equal('warn');
    expect(check.detail).to.include('the kernel log cannot be read');
    expect(check.hint).to.include('adm group');
    const at = new Date(2026, 10, 13, 21, 47).getTime();
    const readStateFile = async () => ({ pid: 1, monitors: [], smoothing: { gpu: 0, device: -1, fallback: { reason: 'the GPU hung under RIFE', at } } });
    check = byName(await doctor({ which, exec: journal(), readStateFile, renderNodes: async () => ['renderD128', 'renderD129'] }).run(), 'smoothing gpu');
    expect(check).to.include({ status: 'warn', detail: 'the daemon smooths on the CPU since 21:47: the GPU hung under RIFE' });
    expect(check.hint).to.include('restart the daemon');
  });

  it('reports the smooth cache against its limit, and says when a full cache holds the backlog', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-doctor-smooth-'));
    try {
      config.set('paths.smooth', dir);
      config.set('display.smooth', true);
      config.set('display.smooth_rife', 'rife-ncnn-vulkan');
      const video = path.join(dir, 'media', '1.mp4');
      await fs.outputFile(video, 'video');
      await fs.utimes(video, 1000, 1000);
      const done = db.getMedia(db.addMedia({ kind: 'video', source: 'local', source_id: 1, sha256: fakeSha(1), path: video, width: 2560, height: 1440, speed: 0.5, fps: 30, duration: 10 }));
      db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/2.mp4', speed: 0.5, fps: 30, duration: 10 });
      await fs.outputFile(path.join(dir, `${done.sha256}@0.5.mp4`), Buffer.alloc(2048));
      config.set('display.smooth_cache_gb', 1);
      expect(byName(await doctor({ which: async () => true }).run(), 'smoothing')).to.include({
        status: 'ok', detail: '1 of 2 slowed videos smoothed, 2.0 KB of 1.0 GB; the daemon makes the rest'
      });
      // A copy smaller than the daemon's monitors need does not count (sizes unchecked without a daemon, as above)
      await fs.writeJson(path.join(dir, `${done.sha256}@0.5.json`), { width: 1280, height: 720 });
      const withDaemon = { which: async () => true, readStateFile: async () => ({ pid: 1, monitors: [{ name: 'DP-1', width: 1920, height: 1080 }] }) };
      expect(byName(await doctor(withDaemon).run(), 'smoothing').detail).to.equal('0 of 2 slowed videos smoothed, 2.0 KB of 1.0 GB; '
        + '1 copy is smaller than the monitors need, the original plays until a larger one is made; the daemon makes the rest');
      await fs.writeJson(path.join(dir, `${done.sha256}@0.5.json`), { width: 1920, height: 1080 });
      expect(byName(await doctor(withDaemon).run(), 'smoothing').detail).to.include('1 of 2 slowed videos smoothed');
      config.set('display.smooth_cache_gb', 3 / 1024 ** 2);
      expect(byName(await doctor({ which: async () => true }).run(), 'smoothing').detail).to.include('the cache is full');
      config.set('display.smooth_cache_gb', 1 / 1024 ** 2);
      expect(byName(await doctor({ which: async () => true }).run(), 'smoothing').status).to.equal('warn');
    } finally {
      await fs.remove(dir);
    }
  });

  it('runs the visualizer check with --visualizer, and prints JSON', async () => {
    const checkVisualizers = async () => [{ preset: null, instance: 'main', ok: true }, { preset: 'ring', instance: 'ring', ok: false, code: 1, output: ['syntax error'] }];
    const checks = await doctor({ checkVisualizers }).run({ visualizer: true, json: true });
    expect(checks.filter(check => check.group === 'visualizer').map(check => [check.name, check.status, check.detail])).to.deep.equal([
      ['(no preset) main', 'ok', 'runs'], ['ring ring', 'fail', 'exited with code 1: syntax error']
    ]);
    const json = JSON.parse(lines.at(-1));
    expect(json).to.include({ ok: false, failed: 1, warned: 0 });
    expect(json.checks).to.have.length(checks.length);
  });

  describe('sleeve', () => {
    const sleeveChecks = async ({ version = '0.33.0\n', shell = 'inactive\n', which = async () => true, section = { enabled: true, engine: 'sleeve' }, hello = { running: true, version: version instanceof Error ? null : version.trim() }, state = null } = {}) => {
      config.set('visualizer', section);
      const checks = await doctor({
        which,
        sleevedHello: async () => hello,
        readStateFile: async () => state,
        exec: async file => {
          if (file === 'sleeve') { if (version instanceof Error) throw version; return version; }
          return shell;
        }
      }).run();
      return checks.filter(check => check.name.startsWith('sleeve') && (check.group !== 'tools' || check.status !== 'ok'));
    };

    it('reports nothing unless an enabled section uses it', async () => {
      expect(await sleeveChecks({ section: { enabled: false, engine: 'sleeve' } })).to.deep.equal([]);
      expect(await sleeveChecks({ section: { enabled: true } })).to.deep.equal([]);
    });

    it('asks the sleeve the config names, a checkout off PATH, rather than PATH\'s', async () => {
      const looked = [];
      const asked = [];
      config.set('visualizer', { enabled: true, engine: 'sleeve', sleeve: { command: '/opt/sleeve/bin/sleeve' } });
      const checks = await doctor({
        which: async name => { looked.push(name); return name !== 'sleeve'; },
        exec: async file => { asked.push(file); return file === '/opt/sleeve/bin/sleeve' ? '0.88.0\n' : 'inactive\n'; }
      }).run();
      expect(looked).to.include('/opt/sleeve/bin/sleeve').and.not.include('sleeve');
      expect(asked).to.include('/opt/sleeve/bin/sleeve');
      expect(checks.find(check => check.group === 'visualizer' && check.name === 'sleeve')).to.include({ status: 'ok', detail: 'version 0.88.0' });
    });

    it('says whether sleeved runs, and when it was not restarted after sleeve was upgraded', async () => {
      const sleeved = checks => checks.find(check => check.name === 'sleeved');
      expect(sleeved(await sleeveChecks({ version: '0.91.0\n' }))).to.include({ status: 'ok', detail: 'runs, version 0.91.0' });
      expect(sleeved(await sleeveChecks({ hello: { running: false, version: null } }))).to.include({ status: 'warn', hint: 'systemctl --user start sleeved.service' });
      const stale = sleeved(await sleeveChecks({ version: '0.91.0\n', hello: { running: true, version: '0.89.2' } }));
      expect(stale).to.include({ status: 'warn', hint: 'systemctl --user restart sleeved.service' });
      expect(stale.detail).to.include('0.89.2, older than the installed sleeve 0.91.0');
    });

    it('asks the relay server\'s sleeved on a relay client, and warns of another protocol', async () => {
      const sleeved = checks => checks.find(check => check.name === 'sleeved');
      const asked = [];
      config.set('visualizer', { enabled: true, engine: 'sleeve' });
      const checks = await doctor({
        which: async () => true,
        sleevedHello: async socket => { asked.push(socket); return socket ? { running: true, version: '0.92.1', protocol: 1 } : { running: false, version: null, protocol: null }; },
        readStateFile: async () => ({ visualizer: { sleevedVersion: '0.92.1', sleevedSocket: '/run/user/1000/backdrop/sleeved-peer.sock' } }),
        exec: async file => (file === 'sleeve' ? '0.92.1\n' : 'inactive\n')
      }).run();
      expect(asked).to.deep.equal(['/run/user/1000/backdrop/sleeved-peer.sock']);
      expect(sleeved(checks)).to.include({ status: 'ok' });
      expect(sleeved(checks).detail).to.include('relay server');
      const foreign = sleeved(await sleeveChecks({ version: '0.92.1\n', hello: { running: true, version: '2.0.0', protocol: 2 } }));
      expect(foreign).to.include({ status: 'warn' });
      expect(foreign.detail).to.include('protocol 2');
    });

    it('warns of the sleeve versions whose shell windows close themselves', async () => {
      for (const version of ['0.91.0', '0.92.0']) {
        const check = (await sleeveChecks({ version: `${version}\n` })).find(item => item.name === 'sleeve');
        expect(check).to.include({ status: 'warn', hint: 'update sleeve to 0.92.1 or later' });
      }
      expect((await sleeveChecks({ version: '0.92.1\n' })).find(item => item.name === 'sleeve').status).to.equal('ok');
    });

    it('names the options this config sets that the sleeve in use leaves out, here or on a relay server', async () => {
      const section = { enabled: true, engine: 'sleeve', sleeve: { lyrics_background: 'cover@0.6', style: { '--lyrics-scale': '1.2' } } };
      const options = checks => checks.find(check => check.name === 'sleeve options');
      expect(options(await sleeveChecks({ version: '0.91.0\n', section }))).to.equal(undefined);
      const here = options(await sleeveChecks({ version: '0.55.0\n', section }));
      expect(here).to.include({ status: 'warn', hint: 'update sleeve' });
      expect(here.detail).to.include('sleeve 0.55.0 leaves out').and.include('--lyrics-background').and.include('--lyrics-scale');
      // The relay's server runs the older sleeve
      const server = options(await sleeveChecks({ version: '0.91.0\n', section, state: { visualizer: { sleevedVersion: '0.55.2' } } }));
      expect(server.detail).to.include('sleeve 0.55.2 leaves out');
      expect(server.hint).to.include('the machine whose sleeved the lyrics come from');
    });

    it('accepts a new enough sleeve', async () => {
      expect(await sleeveChecks({ version: '1.2.0\n' })).to.deep.include({ group: 'visualizer', name: 'sleeve', status: 'ok', detail: 'version 1.2.0' });
      expect((await sleeveChecks()).find(check => check.name === 'sleeve').status).to.equal('ok');
    });

    it('warns of an old sleeve or one that cannot say', async () => {
      expect((await sleeveChecks({ version: '0.32.9\n' })).find(check => check.name === 'sleeve').status).to.equal('warn');
      expect((await sleeveChecks({ version: new Error('exit 1') })).find(check => check.name === 'sleeve').detail).to.include('unknown');
    });

    it('asks for a newer sleeve when the wallpaper layer is configured', async () => {
      const section = { enabled: true, engine: 'sleeve', sleeve: { background: 'cover' } };
      const found = (await sleeveChecks({ section, version: '0.35.0\n' })).find(check => check.name === 'sleeve');
      expect(found).to.include({ status: 'warn' });
      expect(found.detail).to.include('needs 0.36 or later');
      expect((await sleeveChecks({ section, version: '0.36.0\n' })).find(check => check.name === 'sleeve').status).to.equal('ok');
    });

    it('warns that its own overlay service would draw the lyrics twice', async () => {
      const overlay = (await sleeveChecks({ shell: 'active\n' })).find(check => check.name === 'sleeve overlay');
      expect(overlay.status).to.equal('warn');
      expect(overlay.detail).to.include('draw twice');
    });

    it('names a missing sleeve among the tools', async () => {
      const checks = await sleeveChecks({ which: async name => name !== 'sleeve' });
      expect(checks).to.deep.include({ group: 'tools', name: 'sleeve', status: 'warn', detail: 'not installed; the sleeve visualizer instances (docs/specs/sleeve.md)', hint: 'install sleeve' });
    });
  });

  describe('encoder', () => {
    const DRIVER = '/proc/driver/nvidia/version';
    const encoder = async answer => {
      files.add(DRIVER);
      const exec = async (file, args) => {
        if (file === 'nvidia-smi') return answer();
        if (file === 'i3-msg' && args.includes('get_binding_modes')) return JSON.stringify(modes);
        throw new Error(`unexpected ${file}`);
      };
      return byName(await doctor({ exec }).run(), 'encoder');
    };

    it('says nothing without NVIDIA\'s driver', async () => {
      expect(byName(await doctor().run(), 'encoder')).to.equal(undefined);
    });

    it('is ok with persistence mode on, and warns with the fix when it is off or unknown', async () => {
      expect((await encoder(() => 'Enabled\n')).status).to.equal('ok');
      const off = await encoder(() => 'Disabled\n');
      expect(off.status).to.equal('warn');
      expect(off.detail).to.include('libx264');
      expect(off.hint).to.include('nvidia-smi -pm 1');
      const unknown = await encoder(() => { throw new Error('nvidia-smi: not found'); });
      expect(unknown.status).to.equal('warn');
      expect(unknown.hint).to.include('install nvidia-smi');
    });
  });

  describe('GPU driver', () => {
    const DRIVER = '/proc/driver/nvidia/version';
    const gpu = async (answer, overrides = {}) => {
      files.add(DRIVER);
      const exec = async (file, args) => {
        if (file === 'nvidia-smi') return answer(args);
        if (file === 'i3-msg' && args.includes('get_binding_modes')) return JSON.stringify(modes);
        throw new Error(`unexpected ${file}`);
      };
      const checks = await doctor({ exec, ...overrides }).run();
      return byName(checks, 'GPU driver');
    };
    const failure = (message, extra) => Object.assign(new Error(message), extra);

    it('says nothing without NVIDIA\'s driver or without nvidia-smi', async () => {
      expect(byName(await doctor().run(), 'GPU driver')).to.equal(undefined);
      expect(await gpu(() => { throw failure('spawn nvidia-smi ENOENT', { code: 'ENOENT' }); })).to.equal(undefined);
    });

    it('is ok with the driver\'s version when nvidia-smi answers', async () => {
      const check = await gpu(args => (args.includes('--query-gpu=driver_version') ? '580.196.07\n' : 'Enabled\n'));
      expect(check).to.include({ group: 'display', status: 'ok', detail: 'NVIDIA 580.196.07' });
    });

    it('fails with both versions and a reboot on a driver and library mismatch', async () => {
      const mismatch = () => {
        throw failure('Command failed: nvidia-smi --query-gpu=driver_version --format=csv,noheader\n', {
          code: 18, stdout: 'Failed to initialize NVML: Driver/library version mismatch\nNVML library version: 580.196\n', stderr: ''
        });
      };
      const readText = async () => 'NVRM version: NVIDIA UNIX x86_64 Kernel Module  580.178.04  Tue Jul  7 12:38:21 UTC 2026\n';
      const check = await gpu(mismatch, { readText });
      expect(check.status).to.equal('fail');
      expect(check.detail).to.include('kernel module 580.178.04, libraries 580.196');
      expect(check.hint).to.equal('reboot to load the new driver');
      expect(process.exitCode).to.equal(1);
      // Without the versions it still fails
      expect((await gpu(mismatch, { readText: async () => { throw new Error('gone'); } })).detail).to.match(/^NVIDIA's driver and libraries differ: /);
    });

    it('warns with nvidia-smi\'s own line on another failure', async () => {
      const check = await gpu(() => { throw failure('Command failed: nvidia-smi\n', { code: 9, stdout: 'NVIDIA-SMI has failed because it couldn\'t communicate with the NVIDIA driver.\n' }); });
      expect(check).to.include({ status: 'warn', detail: 'nvidia-smi fails: NVIDIA-SMI has failed because it couldn\'t communicate with the NVIDIA driver.' });
    });

    it('warns when the daemon says a sleeve instance draws without the GPU', async () => {
      const state = { pid: 1, version: '2.32.0', visualizer: { software: ['HDMI-0/lyrics'] } };
      const checks = await doctor({ readStateFile: async () => state }).run();
      expect(byName(checks, 'visualizer GPU')).to.include({ group: 'daemon', status: 'warn', detail: 'HDMI-0/lyrics draws without the GPU, so sleeve\'s covers stay still' });
      state.visualizer.software = [];
      expect(byName(await doctor({ readStateFile: async () => state }).run(), 'visualizer GPU')).to.equal(undefined);
    });
  });
});
