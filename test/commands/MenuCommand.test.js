import { expect } from 'chai';
import { lyricStyles } from '../helpers/styles.js';
import { lyricLookChanges, lyricLooks } from '../../src/visualizer/lyricLooks.js';
import { lookInstances, presetKind } from '../../src/visualizer/settings.js';
import YAML from 'yaml';
import { EventEmitter } from 'events';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import sinon from 'sinon';
import { execFileSync, spawnSync } from 'child_process';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { askText, closedHookArgs, colorSwatch, crumbs, FORK_THEME, forkKeys, forkLayout, forkView, keptEvent, LAYOUT_SINCE, EDGE_SCROLL_SINCE, MenuCommand, menuKeys, minimalView, NO_PICTURE, NO_SHOT, openRofis, panelView, PANEL_THEME, rofiFork } from '../../src/commands/MenuCommand.js';
import { setMode, setModeHold } from '../../src/display/Playlist.js';
import { readNextFilters } from '../../src/display/nextFilters.js';
import { stillFor, thumbnailFor, THUMBNAIL_TIMEOUT_MS } from '../../src/library/thumbnail.js';
import { readGlavaRatings } from '../../src/visualizer/glavaRatings.js';
import { notifications } from '../helpers/setup.js';
import { makeConfig, silentLogger, writeDaemonState } from '../helpers/fakes.js';

describe('MenuCommand', () => {
  const monitors = [{ name: 'DP-1', width: 1920, height: 1080 }, { name: 'HDMI-1', width: 1920, height: 1080 }];
  let db, config, display, rating, shown, picks, command, playing, thumbnail, workspace, leave, runtime;

  beforeEach(async () => {
    runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-menu-'));
    // readState treats the state as live because this test process's pid is running
    await writeDaemonState(runtime, { pid: process.pid, monitors });
    db = new DatabaseManager(); db.initialize(':memory:');
    const id = db.addMedia({ kind: 'video', source: 'local', source_id: 1, path: '/m/local-1.mp4', original_name: 'ocean-waves.mp4',
      width: 3840, height: 2160, duration: 18, fps: 25, speed: 0.8 });
    db.addRating(id, 2, '1920x1080');
    playing = { media: db.getMedia(id), rating: db.getLatestRating(id) };
    const control = {
      targetMonitor: sinon.stub().callsFake(async name => monitors.find(m => m.name === name) ?? monitors[0]),
      selected: sinon.stub().callsFake(async name => ({ monitor: monitors.find(m => m.name === name), path: playing.media?.path ?? null, ...playing })),
      state: sinon.stub().resolves({ monitors })
    };
    display = { control, next: sinon.stub().resolves(), prev: sinon.stub().resolves(), mode: sinon.stub().resolves(),
      speed: sinon.stub().resolves(), dim: sinon.stub().resolves(), bounce: sinon.stub().resolves() };
    rating = { keep: sinon.stub().resolves(), skip: sinon.stub().resolves(), undo: sinon.stub().resolves() };
    shown = [];
    picks = [];
    // Picks entries by label, or a { key }, in order; null is Escape, { inspect: label } presses i on that entry, and
    // running out of picks quits
    const view = async menu => {
      shown.push(menu);
      noteUndescribed(menu);
      // A kept rofi binds 15 keys at most (Escape takes the 16th): a menu with more fails there, with a real rofi only
      if (menuKeys(menu).length > 15) throw new Error(`${menu.prompt} binds ${menuKeys(menu).length} keys: ${menuKeys(menu).join(' ')}`);
      if (!picks.length) return { key: 'q' };
      const pick = picks.shift();
      // { inspectOn: label } presses Shift+I on it, as the fork reports it
      if (pick?.inspectOn) return { inspect: menu.entries.findIndex(entry => entry.label === pick.inspectOn) };
      if (pick?.inspect) return { key: 'i', index: menu.entries.findIndex(entry => entry.label === pick.inspect) };
      // { stepOn: label, step: 1 } presses Right (-1 Left) on that entry, as the rofi fork reports it
      if (pick?.stepOn) return { step: pick.step, index: menu.entries.findIndex(entry => entry.label === pick.stepOn) };
      if (typeof pick === 'function') return pick(menu);
      if (pick === null || typeof pick === 'object') return pick;
      const index = menu.entries.findIndex(entry => entry.label === pick);
      if (index === -1) throw new Error(`no entry ${pick} in ${menu.entries.map(entry => entry.label).join(', ')}`);
      return index;
    };
    thumbnail = sinon.stub().resolves('/cache/thumbnails/1.jpg');
    config = makeConfig({ 'paths.runtime': runtime });
    leave = sinon.stub().resolves();
    workspace = sinon.stub().resolves(leave);
    command = new MenuCommand(config, db, silentLogger, { display, rating, view, thumbnail, workspace, glavaVersion: async () => null });
    notifications.length = 0;
  });
  // Every button says what it does: its own words, or a submenu's value and that Enter opens it is not enough
  const undescribed = new Set();
  after(() => { expect([...undescribed], 'buttons without a description').to.deep.equal([]); });
  function noteUndescribed(menu) {
    // A plain rofi's preset list shows a preset's description with i
    if (menu.prompt === 'load') return;
    for (const entry of menu.entries) if (!String(entry.about ?? '').trim()) undescribed.add(`${menu.prompt}: ${entry.label}`);
  }

  afterEach(async () => {
    db.close();
    await fs.remove(runtime);
  });

  const labels = menu => menu.entries.map(entry => entry.label);
  const flagged = (menu, flag) => menu.entries.flatMap(entry => (entry[flag] ? [entry.label] : []));

  it('draws a fixed two-row grid with keys, highlighting the rating and changed speed', async () => {
    picks = ['keep 3'];
    await command.open();
    expect(shown).to.have.length(2);
    expect(labels(shown[0])).to.deep.equal(['next', 'keep 1', 'keep 2', 'keep 3', 'speed ▸', 'prev', 'skip', 'undo',
      'mode: switch to images', 'dim ▸']);
    expect(shown[0].entries.map(entry => entry.key)).to.deep.equal(['n', '1', '2', '3', 'v', 'p', 's', 'u', 'm', 'd']);
    // Nerd Font glyphs are private-use characters that editors can drop silently
    expect(shown[0].entries.every(entry => /[\u2605\uf000-\uf8ff]/.test(entry.icon))).to.be.true;
    expect(shown[0]).to.include({ title: 'ocean-waves.mp4', preview: '/cache/thumbnails/1.jpg', columns: 5 });
    expect(shown[0].keys).to.deep.equal(['q', 'z', 'o', 'Tab', 't']);
    expect(shown[0].message).to.equal(
      `#${playing.media.id}  video  <b>3840x2160</b>\n<b>0:18</b> · 25 fps · ★★☆ · DP-1\nocean, waves\n<b>speed 0.8</b>`);
    expect(flagged(shown[0], 'active')).to.deep.equal(['keep 2', 'speed ▸']);
    expect(shown[0].entries[4].caption).to.equal('speed 0.8');
    expect(flagged(shown[0], 'disabled')).to.deep.equal([]);
    // The order and filters for the advance are the stored ones, which keep reads itself
    // For the item the menu shows, which the service refuses to rate if another plays by then
    expect(rating.keep.calledOnceWithExactly(3, { monitor: 'DP-1', expect: playing.media.id })).to.be.true;
  });

  it('keeps every slot, fading what does not apply, and ignores picks of faded buttons', async () => {
    playing = { media: null, rating: null };
    picks = ['skip', { key: '1' }];
    await command.open();
    expect(labels(shown[0])).to.have.length(10);
    expect(flagged(shown[0], 'disabled')).to.deep.equal(['keep 1', 'keep 2', 'keep 3', 'speed ▸', 'skip', 'dim ▸']);
    expect(shown[0].message).to.equal('DP-1: nothing from the library playing');
    expect(shown).to.have.length(3);
    expect(rating.skip.called || rating.keep.called).to.be.false;

    const image = db.addMedia({ kind: 'image', source: 'pexels', source_id: 2, path: '/m/remote-2.jpg', width: 1920, height: 1080, dim: 30 });
    playing = { media: db.getMedia(image), rating: null };
    await command.open();
    expect(flagged(shown.at(-1), 'disabled')).to.deep.equal(['speed ▸']);
    expect(flagged(shown.at(-1), 'active')).to.deep.equal(['dim ▸']);
    expect(shown.at(-1).entries[9].caption).to.equal('dim 30');
    expect(shown.at(-1).title).to.equal('remote-2.jpg');
  });

  it('runs buttons by key and stays open until q or Escape on the main menu', async () => {
    picks = [{ key: 'n' }, { key: 'p' }, { key: 's' }, { key: 'u' }, { key: 'm' }, null];
    await command.open();
    expect(shown).to.have.length(6);
    expect(display.next.calledOnceWithExactly({ monitor: 'DP-1' })).to.be.true;
    expect(display.prev.calledOnceWithExactly({ monitor: 'DP-1' })).to.be.true;
    expect(rating.skip.calledOnceWithExactly({ monitor: 'DP-1', expect: playing.media.id })).to.be.true;
    expect(rating.undo.calledOnce).to.be.true;
    expect(display.mode.calledOnceWithExactly('image', { monitor: 'DP-1' })).to.be.true;
  });

  it('stores the order and filters it was opened with for next, and shows the stored ones on each redraw', async () => {
    db.addSearch('pexels', 'Ocean Waves');
    picks = [{ key: 'n' }, { key: '2' }];
    // next run elsewhere while the menu is open changes what the next redraw shows
    display.next.callsFake(async () => fs.writeJson(path.join(runtime, 'next-filters.json'), { pid: process.pid, tag: ['sky'] }));
    await command.open({ random: false, query: ['ocean waves'], tag: ['sunset', 'sea'] });
    expect(shown[0].status).to.deep.equal([
      'random  <b>off</b>', 'playlist  <b>everything</b>  (t, r there for history)', 'query  <b>"ocean waves"</b>', 'tags  <b>sunset, sea</b>', 'visualizer  <b>menu</b>  (z)', 'web  <b>off</b>  (o opens it)', 'monitor  <b>DP-1</b>  (Tab, b there turns backdrop off)'
    ]);
    // display.order defaults to random
    expect(shown[1].status).to.deep.equal(['random  <b>on</b>', 'playlist  <b>everything</b>  (t, r there for history)', 'tags  <b>sky</b>', 'visualizer  <b>menu</b>  (z)', 'web  <b>off</b>  (o opens it)', 'monitor  <b>DP-1</b>  (Tab, b there turns backdrop off)']);

    // Opening without any keeps what is stored; a mistyped query fails before anything is stored
    await command.open();
    expect(shown.at(-1).status[2]).to.equal('tags  <b>sky</b>');
    let caught;
    try { await command.open({ query: ['ocean'] }); } catch (error) { caught = error; }
    expect(caught.message).to.include('No search used the query "ocean"');
    expect(notifications.at(-1).join(' ')).to.include('No search used the query');
    expect(await readNextFilters(runtime)).to.deep.equal({ tag: ['sky'] });
  });

  it('shows what the monitor played lately with r in the playlist menu, each item once, and plays one picked there again', async () => {
    const other = db.addMedia({ kind: 'video', source: 'local', source_id: 9, path: '/m/9.mp4', width: 3840, height: 2160 });
    const first = db.startPlay(playing.media.id, 'DP-1');
    db.endPlay(first, 30);
    db.endPlay(db.startPlay(other, 'DP-1'), 12);
    db.startPlay(playing.media.id, 'DP-1');
    db.startPlay(other, 'HDMI-1');
    display.control.next = sinon.stub().resolves({});
    picks = [{ key: 't' }, { key: 'r' }, `#${other}`, { key: 'q' }];
    await command.open();
    const history = shown.find(menu => menu.prompt === 'history');
    expect(history.entries.map(entry => entry.label)).to.deep.equal([`#${playing.media.id}`, `#${other}`]);
    expect(history.entries[0].active).to.equal(true);
    expect(history.entries[1].about).to.include('for 12 s');
    expect(display.control.next.args[0][0]).to.equal('DP-1');
    expect(display.control.next.args[0][1].matches.map(item => item.id)).to.deep.equal([other]);
  });

  it('sets the playlist to one of the most used tags with t, or back to everything, warning about an empty monitor', async () => {
    for (const [id, name] of [[2, 'ocean night.mp4'], [3, 'ocean.mp4'], [4, 'forest.mp4']]) {
      db.addMedia({ kind: 'video', source: 'local', source_id: id, path: `/m/${id}.mp4`, original_name: name, width: 3840, height: 2160 });
    }
    display.playlist = sinon.stub().callsFake(async options => {
      db.setSetting('playlist_filter', options.clear ? null : options);
      return { monitors: { 'DP-1': { count: 1, fallback: options.tag?.[0] === 'night' } } };
    });
    picks = [{ key: 't' }, 'ocean', { key: 't' }, 'ocean', { key: 't' }, 'night', { key: 't' }, 'everything', { key: 'q' }];
    await command.open();
    const menus = shown.filter(menu => menu.prompt === 'playlist');
    expect(menus[0].entries.map(entry => entry.caption ?? entry.label).slice(0, 3)).to.deep.equal(['everything', 'ocean  3', 'forest  1']);
    expect(menus[0].entries[0].active).to.equal(true);
    expect(menus[1].entries.find(entry => entry.label === 'ocean').active).to.equal(true);
    expect(menus[1].message).to.include('playlist: tags ocean');
    // Picking the tag in force again changes nothing
    expect(display.playlist.args.map(([options]) => options)).to.deep.equal([{ tag: ['ocean'] }, { tag: ['night'] }, { clear: true }]);
    expect(notifications.at(-1).at(-1)).to.include('Nothing tagged night fits DP-1, which play everything');
    expect(shown.at(-1).status[1]).to.equal('playlist  <b>everything</b>  (t, r there for history)');
  });

  it('offers the saved playlists before the tags, and plays one by its name', async () => {
    db.addMedia({ kind: 'video', source: 'local', source_id: 2, path: '/m/2.mp4', original_name: 'ocean.mp4', width: 3840, height: 2160 });
    display.playlists = { list: () => [{ name: 'sea', kind: 'video', saved: true, active: false, count: 7 }, { name: 'all videos', kind: 'video', saved: false, active: false, count: 9 }] };
    display.playlist = sinon.stub().resolves({ monitors: { 'DP-1': { count: 1, fallback: true } } });
    picks = [{ key: 't' }, 'sea', { key: 't' }, 'ocean', { key: 'q' }];
    await command.open();
    const menu = shown.find(each => each.prompt === 'playlist');
    expect(menu.entries.map(entry => entry.caption ?? entry.label)).to.deep.equal(['everything', 'sea  7', 'ocean  2', 'waves  1']);
    expect(menu.entries[1].about).to.equal('plays your playlist of 7 videos');
    expect(display.playlist.args.map(([options]) => options)).to.deep.equal([{ name: 'sea' }, { tag: ['ocean'] }]);
    expect(notifications.some(each => each.at(-1).includes('Nothing of sea fits DP-1'))).to.equal(true);
  });

  it('sets the playlist to several checked tags on the fork from nh.51, the ones in force checked, everything dropping them', async () => {
    for (const [id, name] of [[2, 'ocean night.mp4'], [3, 'ocean.mp4'], [4, 'forest night.mp4']]) {
      db.addMedia({ kind: 'video', source: 'local', source_id: id, path: `/m/${id}.mp4`, original_name: name, width: 3840, height: 2160 });
    }
    command.view.multi = true;
    display.playlist = sinon.stub().callsFake(async options => {
      db.setSetting('playlist_filter', options.clear ? null : options);
      return { monitors: { 'DP-1': { count: 1, fallback: options.tag?.includes('forest') ?? false } } };
    });
    // Rows checked with Shift+Return, as forkView's multi window answers Enter
    const check = (...labels) => menu => ({ checked: labels.map(label => menu.entries.findIndex(entry => entry.label === label)) });
    picks = [{ key: 't' }, check('ocean', 'night'), { key: 't' }, check('night', 'ocean'), { key: 't' }, check('forest', 'night'),
      { key: 't' }, check('night', 'everything'), { key: 'q' }];
    await command.open();
    const menus = shown.filter(menu => menu.prompt === 'playlist');
    expect(menus[0]).to.include({ multi: true });
    expect(menus[0].filter).to.equal(undefined);
    expect(menus[0].message).to.include('Shift+Return checks several tags');
    // The tags in force come checked and marked as playing
    const checked = menu => menu.entries.filter(entry => entry.checked).map(entry => entry.label);
    expect(checked(menus[0])).to.deep.equal([]);
    expect(checked(menus[1]).sort()).to.deep.equal(['night', 'ocean']);
    expect(menus[1].entries.filter(entry => entry.active).map(entry => entry.label).sort()).to.deep.equal(['night', 'ocean']);
    // The same tags in another order change nothing
    expect(display.playlist.args.map(([options]) => options)).to.deep.equal([{ tag: ['ocean', 'night'] }, { tag: ['forest', 'night'] }, { clear: true }]);
    expect(notifications.at(-1).at(-1)).to.include('Nothing tagged forest and night fits DP-1, which play everything');
  });

  it('shows the playlist filter in the status, apart from next\'s filters', async () => {
    db.setSetting('playlist_filter', { tag: ['ocean'], query: ['sea'] });
    picks = [{ key: 'q' }];
    await command.open();
    expect(shown[0].status[1]).to.equal('playlist  <b>tags ocean · query "sea"</b>  (t, r there for history)');
  });

  it('clears the monitor picked with Tab, giving the first its windows back', async () => {
    const order = [];
    const leaves = name => async () => { order.push(`leave ${name}`); };
    workspace.callsFake(async (name, monitor) => { order.push(`enter ${monitor}`); return leaves(monitor); });
    const main = sinon.stub(command, 'mainMenu');
    main.onCall(0).resolves({ monitor: 'HDMI-1' });
    main.onCall(1).resolves({ monitor: 'HDMI-1' });
    main.onCall(2).resolves({ quit: true });
    await command.open({});
    expect(order).to.deep.equal(['enter DP-1', 'leave DP-1', 'enter HDMI-1', 'leave HDMI-1']);
    expect(main.lastCall.args[0]).to.equal('HDMI-1');
  });

  it('gives the workspace back and then raises the signal again when killed while open', async () => {
    const before = process.listenerCount('SIGTERM');
    const raised = [];
    const killed = new MenuCommand(config, db, silentLogger, {
      display, rating, thumbnail, workspace, glavaVersion: async () => null, resignal: signal => raised.push(signal),
      // A menu waiting for a pick that never comes
      view: () => new Promise(() => {})
    });
    killed.open();
    for (let waited = 0; process.listenerCount('SIGTERM') === before && waited < 1000; waited += 5) await new Promise(resolve => setTimeout(resolve, 5));
    process.emit('SIGTERM', 'SIGTERM');
    // Raised again by a kept rofi's handler meanwhile: ignored, the first is still ending the menu
    process.emit('SIGTERM', 'SIGTERM');
    for (let waited = 0; !raised.length && waited < 1000; waited += 5) await new Promise(resolve => setTimeout(resolve, 5));
    expect(leave.calledOnce).to.be.true;
    expect(raised).to.deep.equal(['SIGTERM']);
    expect(process.listenerCount('SIGTERM')).to.equal(before);
  });

  it('shows the menu workspace while open and returns from it however the menu closes', async () => {
    await command.open();
    expect(workspace.calledOnceWith('backdrop', 'DP-1')).to.be.true;
    expect(leave.calledOnce).to.be.true;

    config.set('menu.workspace', 'wall');
    display.control.selected.rejects(new Error('backdrop daemon is not running'));
    let caught;
    try { await command.open(); } catch (error) { caught = error; }
    expect(caught.message).to.equal('backdrop daemon is not running');
    expect(workspace.lastCall.args[0]).to.equal('wall');
    expect(leave.calledTwice).to.be.true;

    config.set('menu.workspace', false);
    display.control.selected.resolves({ monitor: monitors[0], ...playing });
    await command.open();
    expect(workspace.lastCall.args[0]).to.be.null;
  });

  it('draws every button of the main menu and the speed panel with an icon', async () => {
    picks = [{ key: 'v' }, null, { key: 'q' }];
    await command.open();
    for (const menu of shown.slice(0, 2)) {
      const blank = menu.entries.filter(entry => typeof entry.icon !== 'string' || !entry.icon.trim()).map(entry => entry.label);
      expect(blank, menu.prompt).to.deep.equal([]);
    }
    expect(shown[1].entries.find(entry => entry.label === 'bounce').icon).to.equal('\u{f0ec}');
  });

  it('opens the web interface\'s page with o: the running server\'s, else one started for it, and closes', async () => {
    const opened = [];
    let started = 0;
    let web = { pid: 9, port: 7737, token: 'abc' };
    const withWeb = new MenuCommand(config, db, silentLogger, {
      display, rating, view: command.view, thumbnail, workspace,
      webInfo: async () => web, openUrl: url => opened.push(url), startWeb: () => { started++; }
    });
    picks = [{ key: 'o' }];
    await withWeb.open();
    expect(opened).to.deep.equal(['http://127.0.0.1:7737/?token=abc']);
    expect(shown[0].status).to.include('web  <b>port 7737</b>  (o opens it)');
    // The menu closed: one menu shown, nothing after
    expect(shown).to.have.length(1);

    web = null;
    picks = [{ key: 'o' }];
    await withWeb.open();
    expect(started).to.equal(1);
    expect(opened).to.have.length(1);
  });

  it('closes a view\'s kept rofi before a text prompt and when the menu ends', async () => {
    const events = [];
    const kept = Object.assign(async menu => command.view(menu), { close: () => events.push('close') });
    const withKept = new MenuCommand(config, db, silentLogger, {
      display, rating, view: kept, thumbnail, workspace, ask: async prompt => { events.push(`ask ${prompt}`); return null; }
    });
    expect(await withKept.ask('save preset', null, [])).to.equal(null);
    expect(events).to.deep.equal(['close', 'ask save preset']);
    events.length = 0;
    picks = ['keep 1'];
    await withKept.open();
    expect(events).to.deep.equal(['close']);
  });

  it('labels the mode button from the chosen mode, and captions a load hold', async () => {
    const button = () => shown[0].entries.find(entry => entry.key === 'm');
    setMode(db, 'video');
    setModeHold(db, 'image');
    picks = [null];
    await command.open();
    // Video is still the choice, so the button offers images, and shows what holds the wallpaper there
    expect(button()).to.include({ label: 'mode: switch to images', caption: 'mode, held: images', active: true });
    shown.length = 0;
    setModeHold(db, null);
    await command.open();
    expect(button()).to.include({ label: 'mode: switch to images', caption: 'mode', active: false });
  });

  it('captions the bounce button "reversing" while its reversed copy is made', async () => {
    db.setBounce(playing.media.id, true);
    playing.media = db.getMedia(playing.media.id);
    picks = [{ key: 'v' }, null, { key: 'q' }];
    await command.open();
    expect(shown[1].entries.find(entry => entry.label === 'bounce')).to.include({ caption: 'reversing', active: true });
  });

  it('turns the video\'s bounce on and off from the speed submenu', async () => {
    picks = [{ key: 'v' }, 'bounce', null, { key: 'q' }];
    await command.open();
    expect(display.bounce.args).to.deep.equal([['on', { monitor: 'DP-1', expect: playing.media.id }]]);
    expect(flagged(shown[1], 'active')).to.not.include('bounce');

    db.setBounce(playing.media.id, true);
    playing.media = db.getMedia(playing.media.id);
    picks = [{ key: 'v' }, 'bounce', null, { key: 'q' }];
    await command.open();
    expect(flagged(shown.at(-3), 'active')).to.include('bounce');
    expect(display.bounce.lastCall.args[0]).to.equal('off');
  });

  it('steps speed in a submenu until Escape returns to the main menu; q there closes it', async () => {
    db.setSpeed(playing.media.id, 1);
    playing.media = db.getMedia(playing.media.id);
    picks = [{ key: 'v' }, '0.65', '+0.1', null, 'dim ▸', { key: 'q' }];
    await command.open();
    expect(labels(shown[1])).to.deep.equal(['0.4', '0.5', '0.65', '0.75', '0.85', '1', '1.25', '1.5', '2', '-0.1', '+0.1', 'bounce']);
    // The fake leaves the speed at 1, where +0.1 goes on above it
    expect(display.speed.args).to.deep.equal([['0.65', { monitor: 'DP-1', expect: playing.media.id }], ['+0.1', { monitor: 'DP-1', expect: playing.media.id }]]);
    expect(shown.map(menu => menu.prompt)).to.deep.equal(['backdrop', 'speed 1', 'speed 1', 'speed 1', 'backdrop', 'dim 0']);
    // Two rows of six
    expect(shown[1]).to.include({ columns: 6 });
    expect(flagged(shown[1], 'active')).to.deep.equal(['1']);
    expect(flagged(shown[0], 'active')).to.deep.equal(['keep 2']);

    db.setSpeed(playing.media.id, 0.85);
    playing.media = db.getMedia(playing.media.id);
    picks = [{ key: 'v' }, '+0.1', null];
    await command.open();
    expect(display.speed.lastCall.args[0]).to.equal('+0.1');

    // +0.1 stops at 2, the fastest button
    db.setSpeed(playing.media.id, 1.95);
    playing.media = db.getMedia(playing.media.id);
    picks = [{ key: 'v' }, '1.5', '+0.1', null];
    await command.open();
    expect(display.speed.args.slice(-2).map(args => args[0])).to.deep.equal(['1.5', '2']);
  });

  it('retargets another monitor with Tab, and offers no Tab with one monitor', async () => {
    picks = [{ key: 'Tab' }, 'HDMI-1', { key: 'n' }, { key: 'Tab' }, null, null];
    await command.open();
    expect(flagged(shown[1], 'active')).to.deep.equal(['DP-1']);
    expect(display.next.calledOnceWith(sinon.match({ monitor: 'HDMI-1' }))).to.be.true;
    expect(shown.at(-1).status.at(-1)).to.include('HDMI-1');

    display.control.state.resolves({ monitors: [monitors[0]] });
    picks = [];
    await command.open({ stay: true });
    expect(shown.at(-1).keys).to.deep.equal(['q', 'z', 'o', 't']);
    expect(shown.at(-1).status.some(line => line.includes('monitor'))).to.be.false;
  });

  it('makes no thumbnail for the minimal style and rejects an unknown style', async () => {
    await command.open({ style: 'minimal' });
    expect(thumbnail.called).to.be.false;
    expect(shown[0].preview).to.be.null;
    config.set('menu.style', 'fancy');
    let caught;
    try { await command.open(); } catch (error) { caught = error; }
    expect(caught.message).to.equal('menu.style must be panel or minimal, not "fancy"');
  });

  it('announces a failed action and stays open, but closes when it cannot read what plays', async () => {
    rating.undo.rejects(new Error('nothing <restorable>'));
    picks = [{ key: 'u' }, { key: 'n' }];
    await command.open();
    expect(notifications[0]).to.include('--urgency=critical').and.include('nothing &lt;restorable&gt;');
    expect(display.next.calledOnce).to.be.true;

    display.control.selected.rejects(new Error('backdrop daemon is not running'));
    let caught;
    try { await command.open(); } catch (error) { caught = error; }
    expect(caught.message).to.equal('backdrop daemon is not running');
    expect(notifications).to.have.length(2);
  });

  it('announces the playlist warnings of a rating, also when it fails after the rating', async () => {
    rating.keep.resolves({ rated: playing.media, warnings: ['Could not update the playlist: socket gone'], playing: null });
    const failed = Object.assign(new Error('next failed'), { done: { rated: playing.media, warnings: ['Could not remove it from the playlist'] } });
    rating.skip.rejects(failed);
    picks = ['keep 3', 'skip'];
    await command.open();
    const bodies = notifications.map(args => args.at(-1));
    expect(bodies).to.deep.equal(['Could not update the playlist: socket gone', 'Could not remove it from the playlist', 'next failed']);
    expect(notifications.every(args => args.includes('--urgency=critical'))).to.be.true;
  });

  const entryOf = (menu, label) => menu.entries.find(item => item.label === label);

  it('steps the speed and dim from the main menu with Left and Right, the highlight staying on the button', async () => {
    picks = [{ stepOn: 'speed ▸', step: 1 }, { stepOn: 'dim ▸', step: -1 }, { stepOn: 'next', step: 1 }, { key: 'q' }];
    await command.open({});
    expect(display.speed.firstCall.args).to.deep.equal(['+0.1', { monitor: 'DP-1', expect: playing.media.id }]);
    expect(display.dim.firstCall.args).to.deep.equal(['-10', { monitor: 'DP-1', expect: playing.media.id }]);
    // A button without a step does nothing
    expect(display.next.called).to.be.false;
    expect(shown.map(menu => menu.selected)).to.deep.equal([undefined, 4, 9, 0]);
    expect(entryOf(shown[0], 'speed ▸').about).to.include("the video's speed: 0.8");
  });

  describe('views', () => {
    function fakeSpawn(code, output = '', error = null) {
      const calls = [];
      const spawn = (file, args) => {
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        let input = '';
        child.stdin = { end: text => { input = text; } };
        calls.push({ file, args, input: () => input });
        setImmediate(() => {
          if (error) { child.emit('error', error); return; }
          if (output) child.stdout.emit('data', output);
          child.emit('close', code);
        });
        return child;
      };
      return { spawn, calls };
    }
    const menu = {
      prompt: 'backdrop', title: 'a "b".mp4', message: 'msg', preview: '/t/1 "x".jpg', status: ['random  <b>on</b>', "tags  \"sea\" it's a\\b"],
      keys: ['q', 'Tab'],
      entries: [{ icon: 'I', label: 'keep 1', key: '1' }, { icon: 'J', label: 'speed ▸', caption: 'speed 0.8', key: '0', active: true },
        { label: 'a|b <c>', disabled: true }]
    };

    it('asks for text, and with choices tells a listed line from typed text', async () => {
      const plain = fakeSpawn(0, 'evening\n');
      const asking = askText([], plain.spawn)('name', 'msg');
      // Open, it is one of the rofis the menu ends when it is killed; closed, it is not
      expect(openRofis.size).to.equal(1);
      expect(await asking).to.equal('evening');
      expect(openRofis.size).to.equal(0);
      expect(plain.calls[0].args).to.not.include('-format');
      expect(plain.calls[0].input()).to.equal('');

      const picked = fakeSpawn(0, '1 calm\n');
      expect(await askText(['-theme', 't'], picked.spawn)('save preset', null, ['ring', 'calm'])).to.deep.equal({ text: 'calm', picked: true });
      expect(picked.calls[0].args).to.include.ordered.members(['-dmenu', '-p', 'save preset', '-i', '-format', 'i s', '-theme', 't']);
      expect(picked.calls[0].input()).to.equal('ring\ncalm\n');
      // Typed: rofi gives -1 as the index
      expect(await askText([], fakeSpawn(0, '-1 my look\n').spawn)('save preset', null, ['ring'])).to.deep.equal({ text: 'my look', picked: false });
      // Escape, or nothing typed
      expect(await askText([], fakeSpawn(1).spawn)('save preset', null, ['ring'])).to.equal(null);
      expect(await askText([], fakeSpawn(0, '-1 \n').spawn)('save preset', null, [])).to.equal(null);
    });

    it('reads the rofi fork\'s build from rofi -version, 0 for any other rofi', () => {
      expect(rofiFork('Version: 2.1.2-dev+nh.38 (next)')).to.equal(38);
      expect(rofiFork('Version: 1.7.5')).to.equal(0);
      expect(rofiFork(null)).to.equal(0);
    });

    it('fork nh.61: scrolls a row at a time, with a scrollbar rofi shows while rows are out of sight', async () => {
      const draw = async (count, options) => {
        const fake = fakeSpawn(0, '0 \n');
        await forkView([], fake.spawn, FORK_THEME, options)({ ...menu, columns: 3, rows: 3, entries: Array.from({ length: count }, (_, i) => ({ label: String(i) })) });
        return fake.calls[0].args;
      };
      // 4 rows, 3 in sight
      let args = await draw(12, { edgeScroll: true });
      expect(args[args.indexOf('-scroll-method') + 1]).to.equal('2');
      expect(args).to.include('listview { columns: 3; lines: 3; scrollbar: true; spacing: 8px; }');
      // All in sight: asked for all the same, since rofi shows it only while rows are out of sight, which a screen too
      // short for the window can make
      args = await draw(9, { edgeScroll: true });
      expect(args).to.include('listview { columns: 3; lines: 3; scrollbar: true; spacing: 8px; }');
      // An older fork scrolls by pages, where a scrollbar would only follow the highlight
      args = await draw(12, {});
      expect(args).to.not.include('-scroll-method');
      expect(args).to.include('listview { columns: 3; lines: 3; scrollbar: false; spacing: 8px; }');
      expect(EDGE_SCROLL_SINCE).to.equal(61);
    });

    it('fork nh.49: typing sorts the buttons starting with the text first, only when asked', async () => {
      const { spawn, calls } = fakeSpawn(0, '0 \n');
      await forkView([], spawn, FORK_THEME, { prefixSort: true })(menu);
      const { args } = calls[0];
      expect(args).to.include('-sort');
      expect(args[args.indexOf('-sorting-method') + 1]).to.equal('prefix');
      const plain = fakeSpawn(0, '0 \n');
      await forkView([], plain.spawn)(menu);
      expect(plain.calls[0].args).to.not.include('-sort');
    });

    it('fork: an inline icon keeps a button to its caption line, so a grid of them is two lines tall with details', async () => {
      const { spawn, calls } = fakeSpawn(0, '0 \n');
      await forkView([], spawn)({
        prompt: 'load', entries: [
          { icon: 'M', inlineIcon: true, label: 'monitor: DP-1', caption: 'DP-1' },
          { icon: null, label: 'ring', detail: 'DP-1, HDMI-1' }
        ]
      });
      const { args } = calls[0];
      expect(args[args.indexOf('-eh') + 1]).to.equal('2');
      expect(calls[0].input().split('|')[0]).to.match(/^M {2}DP-1\0/);
    });

    it('fork: each button\'s details, the path as breadcrumbs, the status line, disabled and stepping rows', async () => {
      const { spawn, calls } = fakeSpawn(0, '1 \n');
      const forked = { ...menu, path: ['a "b".mp4', 'speed/dim'], entries: [
        ...menu.entries.slice(0, 2), { label: 'a|b <c>', disabled: true, about: 'nothing <b>here</b>' }, { label: 'size', step: () => {} }
      ] };
      expect(await forkView([], spawn)(forked)).to.equal(1);
      const { args } = calls[0];
      const after = flag => args[args.indexOf(flag) + 1];
      expect(after('-format')).to.equal('i v');
      expect(after('-theme')).to.equal(FORK_THEME);
      // A slash in a crumb is not taken for the separator
      expect(after('-breadcrumb')).to.equal('a "b".mp4/speed∕dim');
      expect(args).to.include('textbox-status { content: "random  <b>on</b>  ·  tags  &quot;sea&quot; it&apos;s a&#92;b"; }');
      expect(args).to.include('box-banner { background-image: url("/t/1 \\"x\\".jpg", width); }');
      expect(args).to.not.include('-mesg');
      const rows = calls[0].input().split('|');
      expect(rows).to.have.length(4);
      // Details: the full label in bold, what it says, then the menu's message dimmed, padded to the same lines
      const [, details] = rows[0].split('\0details\x1f');
      expect(details.split('\n')[0]).to.equal('<b>keep 1</b>');
      expect(details.split('\n')[1]).to.equal('<span alpha="60%">msg</span>');
      expect(details.split('\n')).to.have.length(4);
      // A button without its own words says its value and that Enter opens its choices
      expect(rows[1]).to.include('<b>speed</b>  <span alpha="60%">current</span>  <b>speed 0.8</b>  ·  Enter opens its choices');
      // A | in a label is not a row separator; disabled is rofi's state, not faded markup
      expect(rows[2]).to.include('<b>a¦b &lt;c&gt;</b>  Nothing <b>here</b>').and.include('\x1fdisabled\x1ftrue').and.not.include('alpha="35%"');
      // No \0step: rofi would give Left, Right and the wheel to the row; Shift+H and Shift+L step instead
      expect(rows[3]).to.not.include('\x1fstep');
      expect(rows[3]).to.include('Shift+H and Shift+L step it');
      expect(after('-kb-custom-18')).to.equal('H');
      expect(after('-kb-custom-19')).to.equal('L');
      expect(after('-kb-row-left')).to.equal('Control+Page_Up,h');
    });

    it('fork: a menu whose buttons have pictures shows the highlighted one\'s as the banner, the item\'s for the rest', async () => {
      const { spawn, calls } = fakeSpawn(0, '0 \n');
      await forkView([], spawn)({ ...menu, entries: [{ label: 'ring', preview: '/shots/ring.jpg' }, { label: 'none', preview: NO_SHOT }, { label: 'keep' }] });
      const rows = calls[0].input().split('|');
      expect(rows[0]).to.include('\x1fpreview\x1f/shots/ring.jpg');
      expect(rows[1]).to.include(`\x1fpreview\x1f${NO_SHOT}`);
      expect(rows[2]).to.include('\x1fpreview\x1f/t/1 "x".jpg');
      expect(calls[0].args).to.include('mainbox { children: [ "preview", "inputbar", "info", "listview" ]; }');
    });

    it('fork: a button without a picture shows a plain one where the menu has none either, and none where no button has', async () => {
      const first = fakeSpawn(0, '0 \n');
      await forkView([], first.spawn)({ ...menu, preview: null, entries: [{ label: 'random' }, { label: 'ring', preview: '/shots/ring.jpg' }] });
      expect(first.calls[0].input().split('|')[0]).to.include(`\x1fpreview\x1f${NO_PICTURE}`);
      expect(await fs.pathExists(NO_PICTURE)).to.equal(true);
      const second = fakeSpawn(0, '0 \n');
      await forkView([], second.spawn)({ ...menu, preview: null, entries: [{ label: 'random' }] });
      expect(second.calls[0].input()).to.not.include('\x1fpreview');
    });

    describe('the workspace hook (closedHookArgs, nh.50)', () => {
      // The hook as rofi runs it (GLib splits it as a POSIX shell does), with a stand-in i3-msg recording its argument
      const runHook = (args, dir) => {
        const record = path.join(dir, 'i3-msg.out');
        fs.writeFileSync(path.join(dir, 'i3-msg'), `#!/bin/sh\nprintf '%s' "$1" > '${record}'\n`, { mode: 0o755 });
        execFileSync('sh', ['-c', args[1]], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
        return fs.existsSync(record) ? fs.readFileSync(record, 'utf8') : null;
      };
      const restore = 'workspace --no-auto-back-and-forth "1"; workspace --no-auto-back-and-forth "it\'s \\"web\\""';
      let dir;
      beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-')); });
      afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

      it('brings the workspaces back with the command whole once the menu\'s process is gone', () => {
        const dead = spawnSync('true').pid;
        const args = closedHookArgs(restore, dead);
        expect(args[0]).to.equal('-on-menu-closed');
        expect(runHook(args, dir)).to.equal(restore);
      });

      it('does nothing while the menu runs (its own closes), and is left out without a workspace to restore', () => {
        expect(runHook(closedHookArgs(restore, process.pid), dir)).to.equal(null);
        expect(closedHookArgs(null)).to.deep.equal([]);
      });

    });

    describe('a kept rofi (forkView persist)', () => {
      // rofi left open: what it was started with, its stdin, and lines it writes as events; the socket's writes
      function keptRofi({ relayout = false, closedHook, inputEvents = false, multiSelect = false, multiKept = false, flash = false } = {}) {
        const runs = [];
        const written = [];
        const spawn = (file, args) => {
          const child = new EventEmitter();
          child.stdout = new EventEmitter();
          const run = { args, input: '', killed: null, child };
          child.stdin = { end: text => { run.input = text; } };
          child.kill = signal => {
            run.killed = signal;
            setImmediate(() => child.emit('close', null));
          };
          runs.push(run);
          return child;
        };
        const connect = socketPath => {
          const socket = new EventEmitter();
          socket.write = text => written.push(...text.replace(/\n$/, '').split('\n'));
          socket.destroy = () => {};
          written.push(`connect ${socketPath}`);
          return socket;
        };
        const event = (line, run = runs.at(-1)) => run.child.stdout.emit('data', `${line}\n`);
        const raised = [];
        return { runs, written, event, raised, view: forkView([], spawn, FORK_THEME, { persist: true, relayout, closedHook, inputEvents, multiSelect, multiKept, flash, connect, socketPath: '/run/menu.sock', resignal: signal => raised.push(signal) }) };
      }

      it('opens a rofi of its own for a menu taking several rows (nh.51), the checked ones its answer, then keeps one again', async () => {
        const { runs, event, view } = keptRofi({ multiSelect: true });
        expect(view.multi).to.equal(true);
        const first = view(menu);
        event('accept\t1 ');
        expect(await first).to.equal(1);
        const several = view({ ...menu, multi: true, entries: menu.entries.map((entry, index) => ({ ...entry, checked: index === 2 })) });
        // The kept rofi is closed, and one not kept takes the rows with -multi-select, the checked one marked
        expect(runs[0].killed).to.equal('SIGTERM');
        expect(runs).to.have.length(2);
        expect(runs[1].args).to.include('-multi-select');
        expect(runs[1].args).to.not.include('-persist');
        const rows = runs[1].input.split('|');
        expect(rows[2]).to.include('selected\x1ftrue');
        expect(rows[0]).to.not.include('selected');
        runs[1].child.stdout.emit('data', '0 \n2 \n');
        runs[1].child.emit('close', 0);
        expect(await several).to.deep.equal({ checked: [0, 2] });
        // The next menu keeps a rofi open again
        const after = view(menu);
        expect(runs).to.have.length(3);
        expect(runs[2].args).to.include('-persist');
        expect(runs[2].args).to.not.include('-multi-select');
        event('accept\t0 ');
        expect(await after).to.equal(0);
        // Without the build a menu marked multi is drawn as any other
        const plain = keptRofi();
        expect(plain.view.multi).to.equal(false);
        const single = plain.view({ ...menu, multi: true });
        expect(plain.runs[0].args).to.include('-persist');
        plain.event('accept\t1 ');
        expect(await single).to.equal(1);
        view.close();
        plain.view.close();
      });

      it('takes several rows in the kept rofi from nh.57, the rows up to its accepted event the answer', async () => {
        const { runs, written, event, view } = keptRofi({ relayout: true, multiSelect: true, multiKept: true });
        const first = view(menu);
        event('accept\t1 ');
        await first;
        const several = view({ ...menu, multi: true, entries: menu.entries.map((entry, index) => ({ ...entry, checked: index === 2 })) });
        expect(runs).to.have.length(1);
        expect(runs[0].killed).to.equal(null);
        expect(written).to.include('multi on');
        expect(written.indexOf('multi on')).to.be.below(written.findIndex(line => line.startsWith('rows ')));
        expect(written.filter(line => line.includes('selected\x1ftrue'))).to.have.length(1);
        event('accept\t0 ');
        event('accept\t2 ');
        event('accepted\t2');
        expect(await several).to.deep.equal({ checked: [0, 2] });
        // Off again for the next menu, where a pick is one row
        const after = view(menu);
        expect(written.filter(line => line.startsWith('multi '))).to.deep.equal(['multi on', 'multi off']);
        event('accept\t0 ');
        expect(await after).to.equal(0);
        // Escape in one goes back
        const again = view({ ...menu, multi: true });
        event('kb-custom-16\t0 ');
        expect(await again).to.equal(null);
        view.close();
        // Opened first it starts so
        const opened = keptRofi({ relayout: true, multiSelect: true, multiKept: true });
        const only = opened.view({ ...menu, multi: true });
        expect(opened.runs[0].args).to.include.members(['-persist', '-multi-select']);
        opened.event('accept\t1 ');
        opened.event('accepted\t1');
        expect(await only).to.deep.equal({ checked: [1] });
        opened.view.close();
      });

      const stepping = { ...menu, entries: [...menu.entries.slice(0, 3), { label: 'size', caption: 'size 1', step: () => {} }] };

      it('answers typing in the open window (nh.47): rows again for the text, letters free of moves and steps', async () => {
        const { runs, written, event, view } = keptRofi({ relayout: true, inputEvents: true });
        expect(view.typing).to.equal(true);
        const first = view(menu);
        expect(runs[0].args[runs[0].args.indexOf('-persist-events') + 1]).to.equal('input');
        event('accept\t0 a');
        await first;
        const entries = [{ label: 'calm' }];
        const typing = view({ prompt: 'save preset', entries, input: text => { entries.splice(0, entries.length, { label: text }, { label: 'calm' }); return 0; } });
        expect(runs).to.have.length(1);
        const keysLine = written.find(line => line.startsWith('keys '));
        expect(keysLine).to.include('kb-row-left=Control+Page_Up ').and.include('kb-custom-18= ').and.not.include(',h');
        written.length = 0;
        event('input\thello');
        expect(written[0]).to.equal('rows 2');
        expect(written.at(-1)).to.equal('select 0');
        event('accept\t0 hello');
        expect(await typing).to.equal(0);
        expect(entries[0].label).to.equal('hello');
        // The next menu moves with h j k l again, and typing in it is not answered
        written.length = 0;
        const after = view(menu);
        expect(written.find(line => line.startsWith('keys '))).to.include('kb-row-left=Control+Page_Up,h');
        written.length = 0;
        event('input\tx');
        expect(written).to.deep.equal([]);
        event('accept\t1 b');
        await after;
        view.close();
      });

      it('takes the workspace hook when it opens (nh.50), read then', async () => {
        let command = 'workspace "1"';
        const { runs, view } = keptRofi({ closedHook: () => closedHookArgs(command, 4242) });
        view(menu);
        expect(runs[0].args).to.include('-on-menu-closed');
        expect(runs[0].args[runs[0].args.indexOf('-on-menu-closed') + 1]).to.include("'workspace \"1\"'");
        view.close();
      });

      it('starts rofi with -persist and its socket, Escape as an event, and resolves each event as the exits are', async () => {
        const { runs, event, view } = keptRofi();
        const first = view(stepping);
        const { args } = runs[0];
        const after = flag => args[args.indexOf(flag) + 1];
        expect(args).to.include('-persist');
        expect(after('-control-socket')).to.equal('/run/menu.sock');
        expect(after('-kb-custom-16')).to.equal('Escape');
        expect(after('-kb-cancel')).to.equal('Control+g,Control+bracketleft');
        // Active rows are a row option, kept when the rows change
        expect(args).to.not.include('-a');
        expect(runs[0].input.split('|')[1]).to.include('\x1factive\x1ftrue');
        event('kb-custom-19\t3 ');
        expect(await first).to.deep.equal({ step: 1, index: 3 });
        const outcomes = [];
        for (const line of ['accept\t2 ', 'kb-custom-16\t0 ', 'kb-custom-17\t-1 1', 'kb-custom-18\t0 ', 'kb-custom-1\t2 ']) {
          const drawn = view(stepping);
          event(line);
          outcomes.push(await drawn);
        }
        expect(outcomes).to.deep.equal([2, null, { crumb: 1 }, { step: -1, index: 0 }, { key: '1', index: 2 }]);
        expect(runs).to.have.length(1);
        view.close();
      });

      it('draws a menu of the same shape over the socket: prompt, path, status, picture, rows on one line each, highlight', async () => {
        const { runs, written, event, view } = keptRofi();
        const first = view({ ...stepping, path: ['a.mp4', 'speed'] });
        event('kb-custom-19\t3 ');
        await first;
        const second = view({ ...stepping, path: ['a.mp4', 'speed'], title: 'a\\b', preview: '/t/2.jpg', selected: 3,
          entries: [...stepping.entries.slice(0, 3), { label: 'size', caption: 'size 2', step: () => {} }] });
        expect(runs).to.have.length(1);
        expect(written[0]).to.equal('connect /run/menu.sock');
        expect(written).to.include('prompt a\\\\b');
        expect(written).to.include('breadcrumb a.mp4/speed');
        expect(written.find(line => line.startsWith('theme textbox-status'))).to.include('random  <b>on</b>');
        expect(written).to.include('theme box-banner { background-image: url("/t/2.jpg", width); }');
        const rows = written.slice(written.indexOf('rows 4') + 1, written.indexOf('rows 4') + 5);
        expect(rows[3]).to.include('size 2').and.include('&#10;').and.not.include('\n');
        expect(written.at(-1)).to.equal('select 3');
        event('accept\t3 ');
        expect(await second).to.equal(3);
        view.close();
      });

      it('drops an event while no menu is drawn, opens a new rofi for another shape, and again once one is closed', async () => {
        const { runs, event, view } = keptRofi();
        const first = view(stepping);
        event('accept\t0 ');
        await first;
        // An action running: a key pressed meanwhile was meant for the rows shown before
        event('accept\t1 ');
        const second = view(stepping);
        event('accept\t2 ');
        expect(await second).to.equal(2);
        // Another grid: the first rofi is closed
        const wide = view({ ...stepping, columns: 2 });
        expect(runs).to.have.length(2);
        expect(runs[0].killed).to.equal('SIGTERM');
        // Control+g closes it: a dismissal, and the next menu opens a new rofi
        runs[1].child.emit('close', 1);
        expect(await wide).to.be.null;
        const third = view(stepping);
        expect(runs).to.have.length(3);
        // Closing while a menu is drawn dismisses it
        view.close();
        expect(await third).to.be.null;
        expect(runs[2].killed).to.equal('SIGTERM');
      });

      it('closes rofi when a signal ends the menu, then raises it again, and listens only while rofi is open', async () => {
        const { runs, raised, view } = keptRofi();
        const listening = () => process.listenerCount('SIGHUP');
        const before = listening();
        const drawn = view(stepping);
        expect(listening()).to.equal(before + 1);
        process.emit('SIGHUP', 'SIGHUP');
        expect(runs[0].killed).to.equal('SIGTERM');
        expect(raised).to.deep.equal(['SIGHUP']);
        expect(await drawn).to.be.null;
        expect(listening()).to.equal(before);
        expect(process.listenerCount('SIGTERM')).to.be.below(before + 2);
      });

      describe('flashing a picked button (nh.55)', () => {
        const infos = text => text.split('|').map(row => /info\x1f([^\x1f]*)/.exec(row)?.[1]);
        const keyed = { ...menu, ids: ['main'], path: ['sea.mp4'], keys: ['q'], entries: [{ label: 'next', key: 'n' }, { label: 'speed 1', key: 'v' }, { label: 'dim', key: 'd', disabled: true }, { label: 'tags' }] };

        it('flashes the button a key picks, before the next menu is drawn', async () => {
          const { written, event, view } = keptRofi({ relayout: true, flash: true });
          const first = view(keyed);
          event('kb-custom-2\t0 ');
          expect(await first).to.deep.equal({ key: 'v', index: 0 });
          expect(written).to.deep.equal(['connect /run/menu.sock', 'flash 1']);
          view(keyed);
          expect(written.findIndex(line => line.startsWith('rows '))).to.be.above(written.indexOf('flash 1'));
          view.close();
        });

        it('flashes nothing for rofi\'s own picks, steps, Escape, a disabled button\'s key or a key of the menu\'s', async () => {
          const { written, event, view } = keptRofi({ flash: true });
          for (const line of ['accept\t1 ', 'kb-custom-19\t1 +1', 'kb-custom-16\t1 ', 'kb-custom-3\t0 ', 'kb-custom-4\t0 ', 'kb-custom-17\t 0']) {
            const drawn = view(keyed);
            event(line);
            await drawn;
          }
          // A key while no menu is drawn (an action running) is dropped, with no flash
          event('kb-custom-2\t0 ');
          expect(written.filter(line => line.startsWith('flash '))).to.deep.equal([]);
          view.close();
        });

        it('knows each button by its menu and key, or its label, whatever the title or the caption say', async () => {
          const { runs, view } = keptRofi({ flash: true });
          view(keyed);
          expect(infos(runs[0].input)).to.deep.equal(['main/n', 'main/v', 'main/d', 'main/tags']);
          view.close();
          view({ ...keyed, path: ['other.mp4'], entries: keyed.entries.map(entry => ({ ...entry, caption: 'changed' })) });
          expect(infos(runs[1].input)).to.deep.equal(infos(runs[0].input));
          view.close();
          view({ ...keyed, ids: ['main', 'speed'] });
          expect(infos(runs[2].input)[0]).to.equal('main/speed/n');
          view.close();
        });

        it('does neither on an older build', async () => {
          const { runs, written, event, view } = keptRofi();
          const first = view(keyed);
          event('kb-custom-2\t0 ');
          await first;
          expect(written).to.deep.equal([]);
          expect(infos(runs[0].input)).to.deep.equal([undefined, undefined, undefined, undefined]);
          view.close();
        });
      });

      it('on nh.42 draws a menu of another layout and keys in the same rofi, sending layout and keys only when they change', async () => {
        const { runs, written, event, view } = keptRofi({ relayout: true });
        const first = view(stepping);
        expect(runs[0].args).to.include('mainbox { children: [ "box-banner", "inputbar", "info", "listview" ]; }');
        expect(runs[0].args).to.include('box-banner { padding: 100px 0px; }');
        event('accept\t0 ');
        await first;
        // A list of pictures with its own keys: the preview banner, one column, no glyph line
        const shots = { ...menu, columns: 1, keys: ['x', 'Tab'], entries: [{ label: 'ring', icon: null, preview: '/s/ring.jpg', key: 'r' }, { label: 'bars', icon: null, preview: '/s/bars.jpg' }] };
        const second = view(shots);
        expect(runs).to.have.length(1);
        const keys = written.find(line => line.startsWith('keys '));
        expect(keys).to.match(/^keys kb-custom-1=r kb-custom-2=x kb-custom-3=Tab kb-custom-4= /).and.match(/kb-custom-15= kb-element-next= kb-row-left=Control\+Page_Up,h /);
        const layout = written.find(line => line.startsWith('layout '));
        expect(layout).to.include('configuration { show-icons: false; eh: 1; }').and.include('listview { columns: 1; lines: 2; scrollbar: false; spacing: 8px; }')
          .and.include('mainbox { children: [ "preview", "inputbar", "info", "listview" ]; }');
        expect(written.indexOf(layout)).to.be.above(written.indexOf('rows 2'));
        // Its keys answer now
        event('kb-custom-2\t1 ');
        expect(await second).to.deep.equal({ key: 'x', index: 1 });
        // The same layout and keys again: rows alone
        written.length = 0;
        const third = view(shots);
        expect(written.some(line => /^(layout|keys) /.test(line))).to.be.false;
        event('accept\t1 ');
        expect(await third).to.equal(1);
        // A menu without Tab of its own: Tab moves between buttons again
        view({ ...stepping, keys: [] });
        expect(written.find(line => line.startsWith('keys '))).to.match(/kb-element-next=Tab kb-row-left/);
        expect(runs).to.have.length(1);
        view.close();
      });

      it('reads the build for the layout: a kept rofi for every shape from nh.42', () => {
        expect(LAYOUT_SINCE).to.equal(42);
        expect(forkLayout({ eh: 3, icons: true, rasi: ['a { b: c; }'] })).to.equal('configuration { show-icons: true; eh: 3; } a { b: c; }');
        expect(forkKeys([]).split(' ')).to.have.length(24);
      });

      it('leaves Escape out of the keys a menu may bind', async () => {
        const { view } = keptRofi();
        let caught;
        try { await view({ ...menu, keys: Array.from({ length: 16 }, (_, i) => `F${i + 1}`) }); } catch (error) { caught = error; }
        expect(caught.message).to.match(/^A menu binds at most 15 keys, not \d+$/);
      });

      it('reads the event lines', () => {
        expect(keptEvent('accept\t4 ', [])).to.equal(4);
        expect(keptEvent('step\t0 +1', [])).to.be.undefined;
        expect(keptEvent('kb-custom-2\t-1 ', ['a', 'b'])).to.deep.equal({ key: 'b' });
        expect(keptEvent('kb-custom-9\t1 ', ['a'])).to.be.undefined;
        expect(keptEvent('kb-custom-20\t3 ', ['a'])).to.deep.equal({ inspect: 3 });
        expect(keptEvent('kb-custom-20\t-1 ', ['a'])).to.deep.equal({ inspect: null });
      });
    });

    it('leaves h j k l to moving through the menu: no button may take one', async () => {
      let caught;
      try { await panelView([], fakeSpawn(0, '0\n').spawn)({ ...menu, keys: ['q', 'j'] }); } catch (error) { caught = error; }
      expect(caught.message).to.equal('j move through the menu and cannot be a button\'s key');
    });

    it('fork: resolves a row step to { step, index } and a breadcrumb click to { crumb }', async () => {
      // Shift+L and Shift+H: the index alone, since the rows carry no \0step
      expect(await forkView([], fakeSpawn(28, '3 \n').spawn)(menu)).to.deep.equal({ step: 1, index: 3 });
      expect(await forkView([], fakeSpawn(27, '0 \n').spawn)(menu)).to.deep.equal({ step: -1, index: 0 });
      expect(await forkView([], fakeSpawn(26, '-1 0\n').spawn)(menu)).to.deep.equal({ crumb: 0 });
      expect(await forkView([], fakeSpawn(11, '2 \n').spawn)(menu)).to.deep.equal({ key: '0', index: 2 });
      expect(await forkView([], fakeSpawn(1).spawn)(menu)).to.be.null;
      // The plain panel knows neither
      let caught;
      try { await panelView([], fakeSpawn(28, '3 +1\n').spawn)(menu); } catch (error) { caught = error; }
      expect(caught.message).to.equal('rofi exited with code 28');
    });

    it('minimal: one line per entry with its icon and key, the status under the message', async () => {
      const { spawn, calls } = fakeSpawn(0, '1\n');
      expect(await minimalView(['-theme', 'x.rasi'], spawn)(menu)).to.equal(1);
      expect(calls[0].file).to.equal('rofi');
      expect(calls[0].args).to.deep.equal(['-dmenu', '-i', '-no-custom', '-format', 'i',
        '-kb-element-next', '', '-me-select-entry', '', '-me-accept-entry', 'MousePrimary',
        '-kb-row-left', 'Control+Page_Up,h', '-kb-row-right', 'Control+Page_Down,l', '-kb-row-up', 'Up,Control+p,Control+P,k', '-kb-row-down', 'Down,Control+n,j',
        '-kb-custom-1', '1', '-kb-custom-2', '0', '-kb-custom-3', 'q', '-kb-custom-4', 'Tab',
        '-p', 'backdrop', '-mesg', 'msg\nrandom  <b>on</b>  ·  tags  "sea" it\'s a\\b', '-a', '1', '-theme', 'x.rasi']);
      expect(calls[0].input()).to.equal('I  1  keep 1\nJ  0  speed ▸\na|b <c>\n');
      // Its rows are plain text: an icon's markup (a color swatch) leaves its glyph alone
      const swatched = fakeSpawn(0, '0\n');
      await minimalView([], swatched.spawn)({ ...menu, entries: [{ icon: '<span foreground="#ffd166">\u25cf</span>', label: 'gold' }] });
      expect(swatched.calls[0].input()).to.equal('\u25cf  gold\n');
    });

    it('panel: buttons with an icon over key and caption, sized grid, status, title and preview image', async () => {
      const { spawn, calls } = fakeSpawn(0, '0\n');
      expect(await panelView([], spawn)(menu)).to.equal(0);
      const { args } = calls[0];
      expect(args).to.include.members(['-markup-rows', '-theme', PANEL_THEME, '-p', 'a "b".mp4', '-mesg', 'msg', '-a', '1']);
      expect(args[args.indexOf('-sep') + 1]).to.equal('|');
      expect(args).to.include('listview { columns: 3; lines: 1; }');
      // rasi takes no line breaks or quotes inside a string, so they arrive escaped and as entities
      expect(args).to.include('textbox-status { content: "random  <b>on</b>\\ntags  &quot;sea&quot; it&apos;s a&#92;b"; }');
      const grid = async (count, columns) => {
        const fake = fakeSpawn(0, '0\n');
        await panelView([], fake.spawn)({ ...menu, columns, entries: Array.from({ length: count }, (_, i) => ({ label: String(i) })) });
        return fake.calls[0].args.find(arg => arg.startsWith('listview'));
      };
      expect(await grid(10, 5)).to.equal('listview { columns: 5; lines: 2; }');
      expect(await grid(13)).to.equal('listview { columns: 7; lines: 2; }');
      expect(await grid(6)).to.equal('listview { columns: 6; lines: 1; }');
      expect(args).to.include('preview { background-image: url("/t/1 \\"x\\".jpg", width); }');
      expect(calls[0].input()).to.equal('<span font_size="x-large">I</span>\n<span alpha="55%">1</span>  keep 1|'
        + '<span font_size="x-large">J</span>\n<span alpha="55%">0</span>  <b>speed 0.8</b>|'
        + '<span alpha="35%"><span font_size="x-large"> </span>\na¦b &lt;c&gt;</span>');
      expect(await fs.pathExists(PANEL_THEME)).to.be.true;
    });

    it('panel: pictures as rofi icons, detail lines, the row to start on and a tall banner', async () => {
      const { spawn, calls } = fakeSpawn(0, '0\n');
      await panelView([], spawn)({
        prompt: 'load', message: 'm', selected: 1, banner: 'tall', preview: '/t/ring.jpg',
        entries: [{ icon: 'P', label: 'none', detail: 'No preset' }, { icon: 'P', label: 'ring', image: '/t/ring.jpg', detail: 'A ring | here' }]
      });
      const { args } = calls[0];
      expect(args).to.include.members(['-show-icons', 'element-icon { size: 112px; }', 'preview { padding: 205px 0px; }', '-selected-row', '1']);
      expect(args[args.indexOf('-eh') + 1]).to.equal('4');
      expect(calls[0].input()).to.equal('<span font_size="x-large">P</span>\nnone\n<span font_size="small" alpha="70%">No preset</span>|'
        + 'ring\n<span font_size="small" alpha="70%">A ring ¦ here</span>\0icon\x1f/t/ring.jpg');
      // Without pictures or details, as before
      const plain = fakeSpawn(0, '0\n');
      await panelView([], plain.spawn)(menu);
      expect(plain.calls[0].args).to.not.include('-show-icons');
      expect(plain.calls[0].args[plain.calls[0].args.indexOf('-eh') + 1]).to.equal('3');
      const minimal = fakeSpawn(0, '0\n');
      await minimalView([], minimal.spawn)({ prompt: 'load', entries: [{ icon: 'P', label: 'ring', detail: 'A ring' }] });
      expect(minimal.calls[0].input()).to.equal('P  ring  - A ring\n');
    });

    it('returns the entry under the cursor with a pressed key', async () => {
      expect(await panelView([], fakeSpawn(11, '4\n').spawn)(menu)).to.deep.equal({ key: '0', index: 4 });
    });

    it('returns a pressed key, null when dismissed, and fails when rofi is missing or errors', async () => {
      expect(await panelView([], fakeSpawn(10).spawn)(menu)).to.deep.equal({ key: '1' });
      expect(await panelView([], fakeSpawn(13).spawn)(menu)).to.deep.equal({ key: 'Tab' });
      expect(await minimalView([], fakeSpawn(1).spawn)(menu)).to.be.null;
      let caught;
      try { await panelView([], fakeSpawn(0, '', Object.assign(new Error('spawn'), { code: 'ENOENT' })).spawn)(menu); } catch (error) { caught = error; }
      expect(caught.message).to.equal('rofi is not installed');
      caught = null;
      try { await minimalView([], fakeSpawn(65).spawn)(menu); } catch (error) { caught = error; }
      expect(caught.message).to.equal('rofi exited with code 65');
    });
  });

  describe('thumbnailFor', () => {
    let dir;
    beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-thumb-')); });
    afterEach(async () => { await fs.remove(dir); });

    it('extracts a frame once per file version and caches it', async () => {
      const file = path.join(dir, 'v.mp4');
      await fs.outputFile(file, 'video');
      const exec = sinon.stub().callsFake(async (cmd, args) => fs.outputFile(args.at(-1), 'jpg'));
      const media = { id: 7, kind: 'video', path: file, duration: 18 };
      const thumbs = path.join(dir, 'thumbs');
      expect(await thumbnailFor(media, thumbs, { exec })).to.equal(path.join(thumbs, '7.jpg'));
      expect(exec.firstCall.args[1].slice(3, 9)).to.deep.equal(['-ss', '1', '-i', file, '-frames:v', '1']);
      await thumbnailFor(media, thumbs, { exec });
      expect(exec.calledOnce).to.be.true;
      // A replaced file (download --upgrade) gets a new thumbnail
      const later = new Date(Date.now() + 5000);
      await fs.utimes(file, later, later);
      await thumbnailFor(media, thumbs, { exec });
      expect(exec.calledTwice).to.be.true;
    });

    it('makes the notification\'s 16:9 still beside the banner, cached the same way', async () => {
      const file = path.join(dir, 'v.mp4');
      await fs.outputFile(file, 'video');
      const exec = sinon.stub().callsFake(async (cmd, args) => fs.outputFile(args.at(-1), 'jpg'));
      const media = { id: 7, kind: 'video', path: file, duration: 18 };
      expect(await stillFor(media, dir, { exec })).to.equal(path.join(dir, '7.still.jpg'));
      expect(exec.firstCall.args[1]).to.include('scale=320:180:force_original_aspect_ratio=increase,crop=320:180');
      await stillFor(media, dir, { exec });
      expect(exec.calledOnce).to.be.true;
      expect(await thumbnailFor(media, dir, { exec })).to.equal(path.join(dir, '7.jpg'));
      expect(exec.calledTwice).to.be.true;
    });

    it('bounds ffmpeg, and leaves no partial file when it is ended', async () => {
      const file = path.join(dir, 'i.png');
      await fs.outputFile(file, 'png');
      const killed = sinon.stub().callsFake(async (cmd, args) => {
        await fs.outputFile(args.at(-1), 'half');
        throw Object.assign(new Error('killed'), { killed: true });
      });
      expect(await thumbnailFor({ id: 11, kind: 'image', path: file }, dir, { exec: killed })).to.be.null;
      expect(killed.firstCall.args[2]).to.include({ timeout: THUMBNAIL_TIMEOUT_MS, killSignal: 'SIGKILL' });
      expect((await fs.readdir(dir)).filter(name => name.startsWith('11.'))).to.deep.equal([]);
    });

    it('scales images without seeking and returns null when ffmpeg fails', async () => {
      const file = path.join(dir, 'i.png');
      await fs.outputFile(file, 'png');
      const exec = sinon.stub().callsFake(async (cmd, args) => fs.outputFile(args.at(-1), 'jpg'));
      await thumbnailFor({ id: 8, kind: 'image', path: file }, dir, { exec });
      expect(exec.firstCall.args[1]).to.not.include('-ss');
      const failing = sinon.stub().rejects(new Error('ffmpeg failed'));
      expect(await thumbnailFor({ id: 9, kind: 'image', path: file }, dir, { exec: failing })).to.be.null;
      expect(await thumbnailFor({ id: 10, kind: 'image', path: null }, dir, { exec })).to.be.null;
    });

    it('runs ffmpeg at the lowest priority with nice', async () => {
      const file = path.join(dir, 'i.png');
      await fs.outputFile(file, 'png');
      const exec = sinon.stub().callsFake(async (cmd, args) => fs.outputFile(args.at(-1), 'jpg'));
      expect(await thumbnailFor({ id: 11, kind: 'image', path: file }, dir, { exec, nice: true })).to.equal(path.join(dir, '11.jpg'));
      expect(exec.firstCall.args[0]).to.equal('nice');
      expect(exec.firstCall.args[1].slice(0, 3)).to.deep.equal(['-n', '19', 'ffmpeg']);
    });
  });

  describe('with the wallpaper off', () => {
    beforeEach(() => {
      // The daemon reports a null socket for each monitor while the wallpaper is off
      const off = monitors.map(monitor => ({ ...monitor, socket: null }));
      display.control.state = sinon.stub().resolves({ monitors: off, visualizer: { enabled: true, preset: null, presets: [], instances: ['main'], live: {} } });
      display.control.selected = sinon.stub().rejects(new Error('The wallpaper is off; turn it on with `backdrop start --wallpaper`'));
      display.start = sinon.stub().resolves();
    });

    it('opens without asking mpv, fades the buttons that need it, and turns the wallpaper on with next\'s key', async () => {
      picks = [{ key: 'n' }, { key: 'q' }];
      await command.open();
      const menu = shown[0];
      expect(display.control.selected.called).to.equal(false);
      expect(menu.message).to.equal('DP-1: wallpaper off');
      expect(menu.preview).to.equal(undefined);
      expect(menu.entries.filter(entry => entry.disabled).map(entry => entry.label))
        .to.deep.equal(['keep 1', 'keep 2', 'keep 3', 'speed ▸', 'prev', 'skip', 'dim ▸']);
      expect(menu.entries[0]).to.include({ label: 'wallpaper on', key: 'n' });
      expect(menu.status[0]).to.equal('wallpaper  <b>off</b>  (n turns it on)');
      expect(display.start.calledOnceWith({ wallpaper: true })).to.equal(true);
      expect(notifications).to.deep.equal([]);
    });

    it('turns a monitor on that is off by itself, and says what holds a wallpaper', async () => {
      const opened = async (target, more = {}) => {
        shown.length = 0;
        display.start.resetHistory();
        display.control.state.resolves({ monitors: [{ ...monitors[0], socket: null, ...target }], wallpaper: true, visualizer: { enabled: true, preset: null, presets: [], instances: ['main'], live: {} }, ...more });
        picks = [{ key: 'n' }, { key: 'q' }];
        await command.open();
        return shown[0];
      };
      await opened({ off: true });
      expect(display.start.args).to.deep.equal([[{ monitor: monitors[0].name }]]);
      display.retry = sinon.stub().resolves();
      await opened({ given_up: { at: 'x', retry_at: 'y' } });
      expect(display.retry.args).to.deep.equal([[monitors[0].name]]);
      const menu = await opened({}, { load: { level: 'off' } });
      expect(menu.message).to.equal(`${monitors[0].name}: wallpaper off, until the system load falls`);
      expect(menu.entries[0]).to.include({ disabled: true, about: 'the wallpaper is off until the system load falls' });
    });

    it('opens the visualizer menu without a preview', async () => {
      picks = [null];
      await command.open({ page: 'visualizer' });
      expect(shown[0].prompt).to.equal('visualizer');
      expect(shown[0].preview).to.equal(undefined);
      expect(notifications).to.deep.equal([]);
    });
  });

  it('shows the wallpaper off when a preset stops it between reading the state and asking mpv', async () => {
    // The state still names the socket; mpv is gone by the time the menu asks it
    display.control.state = sinon.stub().resolves({ monitors, visualizer: { enabled: true, preset: null, presets: [], instances: ['main'], live: {} } });
    display.control.selected = sinon.stub().rejects(Object.assign(new Error('The wallpaper is off while the preset hides it'), { wallpaperOff: true }));
    picks = [null];
    await command.open({ page: 'visualizer' });
    expect(shown[0].prompt).to.equal('visualizer');
    expect(notifications).to.deep.equal([]);
  });

  it('turns backdrop off on the highlighted monitor with b in the monitor picker', async () => {
    display.setMonitorOff = sinon.stub().resolves();
    picks = [{ key: 'Tab' }, menu => ({ key: 'b', index: menu.entries.findIndex(entry => entry.label === 'HDMI-1') }), { key: 'q' }];
    await command.open();
    const picker = shown.find(menu => menu.prompt === 'monitor');
    expect(picker.keys).to.deep.equal(['q', 'b']);
    expect(picker.selected).to.equal(0);
    expect(display.setMonitorOff.calledOnceWith(sinon.match.object, 'HDMI-1', true)).to.be.true;
  });

  it('keeps the main menu within the 15 keys a kept rofi binds, with two monitors and the wallpaper off', async () => {
    display.control.state = sinon.stub().resolves({ monitors: monitors.map(monitor => ({ ...monitor, socket: null })) });
    display.control.selected = sinon.stub().rejects(new Error('The wallpaper is off; turn it on with `backdrop start --wallpaper`'));
    picks = [{ key: 'q' }];
    await command.open();
    const keys = new Set([...shown[0].entries.map(entry => entry.key).filter(Boolean), ...shown[0].keys]);
    expect(keys.size).to.be.at.most(15);
  });

  it('still reports an mpv that does not answer while the wallpaper should be on', async () => {
    display.control.state = sinon.stub().resolves({ monitors, visualizer: { enabled: true, preset: null, presets: [], instances: ['main'], live: {} } });
    display.control.selected = sinon.stub().rejects(new Error('Cannot connect to mpv at /x.sock: connect ECONNREFUSED'));
    picks = [null];
    const error = await command.open({ page: 'visualizer' }).catch(caught => caught);
    expect(error.message).to.match(/ECONNREFUSED/);
    expect(notifications.at(-1).at(-1)).to.match(/ECONNREFUSED/);
  });

  describe('visualizer menu', () => {
    let vis, requests, asked, configFile;
    // The daemon's side of the control requests: changes merge per instance, reset drops them
    const sendControl = async (runtimeDir, state, change) => {
      requests.push(change);
      if (change.visualizer_set) {
        const { instance, changes } = change.visualizer_set;
        if (!change.refuse) vis.live = { ...vis.live, [instance]: { ...(vis.live[instance] ?? {}), ...changes } };
      }
      if (change.styles) vis.styles = { changes: null, picked: change.styles === 'random' ? { colors: 'auto' } : Object.fromEntries(Object.entries({ ...vis.styles?.picked, ...change.styles }).filter(([, name]) => name)) };
      if (change.visualizer_reset) vis.live = {};
      if (change.preset !== undefined) vis.preset = change.preset;
      if (change.monitor_preset) {
        const { monitor, preset } = change.monitor_preset;
        vis.monitorPresets = { ...(vis.monitorPresets ?? {}), [monitor]: preset };
        if (preset === null) delete vis.monitorPresets[monitor];
      }
      if (typeof change.visualizer === 'boolean') vis.enabled = change.visualizer;
      return { monitors, visualizer: vis };
    };
    // The text prompt: records the prompt and the names offered, answers with asked.answer (typed text, or
    // { text, picked } for a listed name)
    const ask = async (prompt, message, choices) => { asked.push(prompt); asked.choices = choices; return asked.answer ?? null; };
    // The look is set in memory here, which a reload of the file would replace
    const open = (overrides = {}) => new MenuCommand(config, db, silentLogger, {
      reloadVisualizer: false,
      display, rating, thumbnail, workspace, view: command.view, control: sendControl, ask, sleeveVersion: async () => '0.69.0', glavaVersion: async () => '1.33.0', ...overrides
    });
    const captions = menu => menu.entries.map(entry => entry.caption ?? entry.label);
    // A button as it reads: its name, then its value on the line below
    const buttons = menu => menu.entries.map(entry => [entry.caption ?? entry.label, entry.detail].filter(Boolean).join(' '));
    const button = entry => [entry.caption ?? entry.label, entry.detail].filter(Boolean).join(' ');
    const entryOf = (menu, label) => menu.entries.find(item => item.label === label);

    beforeEach(async () => {
      requests = [];
      asked = [];
      vis = { enabled: true, error: null, preset: null, presets: ['subtle', 'ring', 'wave', 'party'], instances: ['main'], live: {} };
      display.control.state = sinon.stub().callsFake(async () => ({ monitors, visualizer: vis }));
      configFile = path.join(runtime, 'config.yaml');
      await fs.writeFile(configFile, 'visualizer:\n  enabled: true     # kept\n  bars: { amplify: 300 }\n');
      config.configPath = configFile;
      config.set('visualizer', { enabled: true, bars: { amplify: 300 } });
    });

    it('reads sleeve\'s style defaults with its version, once, and counts a part\'s opacity as set against them', async () => {
      const asked = [];
      const menu = open({ sleeveVersion: async () => '0.102.0', sleeveDefaults: async version => { asked.push(version); return { '--now-album-opacity': '0.5' }; } });
      await menu.readSleeve();
      await menu.readSleeve();
      expect(asked).to.deep.equal(['0.102.0']);
      expect(menu.opacitySummary({ '--now-album-opacity': '0.8' }, true)).to.equal('album 0.8');
      expect(menu.opacitySummary({ '--now-album-opacity': '0.5' }, true)).to.equal('all 1');
    });

    it('opens from the main menu with z and as `menu visualizer`, about presets, with the settings under customize', async () => {
      picks = [{ key: 'z' }, 'customize ▸', null, null, { key: 'q' }];
      await open().open();
      const [main, customize] = [shown[1], shown[2]];
      expect(main).to.include({ prompt: 'visualizer', title: 'visualizer' });
      expect(captions(main)).to.deep.equal(['on', 'load preset', 'randomize', 'auto preset', 'reset preset', 'save preset', 'save auto', 'customize', 'monitors']);
      // The preset in force and the automatic one under their labels
      expect(main.entries.map(entry => entry.detail)).to.deep.equal(['visualizer', 'none', 'off', 'off', undefined, undefined, undefined, undefined, 'DP-1 as all, HDMI-1 as all']);
      // Nothing changed: nothing to reset or save; no preset: no rule to save
      expect(main.entries.filter(entry => entry.disabled).map(entry => entry.caption ?? entry.label)).to.deep.equal(['reset preset', 'save preset', 'save auto']);
      expect(main.status).to.deep.equal(['preset  <b>none</b>']);
      // Each button its own icon
      expect(new Set(main.entries.map(entry => entry.icon)).size).to.equal(main.entries.length);
      expect(customize).to.include({ prompt: 'customize', title: 'visualizer  ›  customize  ›  none' });
      // Slots: the one GLava instance is visualizer 1, the rest are empty
      expect(captions(customize)).to.deep.equal(['wallpaper', 'auto follows', 'veil', 'lyrics', 'projectM', 'visualizer 1', 'visualizer 2', 'visualizer 3', 'visualizer 4', 'even out']);
      expect(customize.entries.map(entry => entry.detail)).to.deep.equal(['my playlist', 'wallpaper', 'disabled', 'disabled', 'disabled', 'bars · bottom', 'disabled', 'disabled', 'disabled', 'off']);
      expect(customize.entries.map(entry => entry.key)).to.deep.equal(['w', 'f', 'v', 'y', 'p', '1', '2', '3', '4', 'e']);
      expect(customize.status).to.deep.equal(['preset  <b>none</b>']);
      expect(shown.map(menu => menu.prompt)).to.deep.equal(['backdrop', 'visualizer', 'customize', 'visualizer', 'backdrop']);

      shown.length = 0;
      picks = [null];
      await open().open({ page: 'visualizer' });
      expect(shown.map(item => item.prompt)).to.deep.equal(['visualizer']);
    });

    it('applies steps, picks and colors live under customize, and resets the preset from the main menu', async () => {
      picks = [
        'customize ▸', 'visualizer 1 ▸',
        'opacity ▸', '0.4', '+0.1', null,
        'module ▸', 'radial',
        'colors ▸', 'wallpaper complement', 'ember', null,
        null, null,
        'reset preset', null
      ];
      await open().open({ page: 'visualizer' });
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'main', changes: { opacity: 0.4 } } },
        { visualizer_set: { instance: 'main', changes: { opacity: 0.5 } } },
        { visualizer_set: { instance: 'main', changes: { module: 'radial' } } },
        { visualizer_set: { instance: 'main', changes: { palette: { source: 'wallpaper', pick: 'complement' } } } },
        // radial has a gradient: the swatch's pair, as fixed colors
        { visualizer_set: { instance: 'main', changes: { palette: { source: 'config' }, radial: { colors: ['#3d0c02', '#ff7a33'] } } } },
        { visualizer_reset: true }
      ]);
      const colorsMenu = shown.find(item => item.prompt === 'colors');
      expect(colorsMenu.title).to.equal('visualizer  ›  customize  ›  colors');
      expect(entryOf(colorsMenu, 'ember').icon).to.equal('<span foreground="#3d0c02">●</span><span foreground="#ff7a33">●</span>');
      const changed = shown.filter(item => item.prompt === 'visualizer').at(-2);
      expect(changed.status.at(-1)).to.equal('changed  <b>until restart (r resets)</b>');
      // Changes to save; a rule only for a preset saved as it shows
      expect(changed.entries.filter(entry => entry.disabled).map(entry => entry.caption)).to.deep.equal(['save auto']);
    });

    it('filters a list menu after / on a view that can, with no keys while typing, Escape leaving the filter', async () => {
      const filtering = Object.assign(menu => command.view(menu), { filters: true });
      const drawn = [];
      picks = ['customize ▸', 'visualizer 1 ▸', 'module ▸', { key: 'slash' },
        menu => { drawn.push(menu); return null; },
        menu => { drawn.push(menu); return { key: 'slash' }; },
        menu => { drawn.push(menu); return menu.entries.findIndex(entry => entry.label === 'wave'); }, null, null, null];
      await open({ view: filtering }).open({ page: 'visualizer' });
      expect(drawn[0]).to.include({ typing: true, placeholder: 'filter' });
      expect(drawn[0].keys).to.deep.equal([]);
      // Escape left the filter: the list again, / bound
      expect(drawn[1].typing).to.equal(undefined);
      expect(drawn[1].keys).to.include('slash');
      expect(drawn[1].message).to.match(/\/ filters$/);
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'main', changes: { module: 'wave' } } }]);
      // A view that cannot filter binds no /
      shown.length = 0;
      picks = ['customize ▸', 'visualizer 1 ▸', 'module ▸', null, null, null];
      await open().open({ page: 'visualizer' });
      expect(shown.find(item => item.prompt === 'module').keys).to.not.include('slash');
    });

    it('turns bars vertical, and a graph only with glava 1.34', async () => {
      picks = ['customize ▸', 'visualizer 1 ▸', 'vertical', null, null, null, null];
      await open().open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'main', changes: { bars: { vertical: true } } } }]);
      shown.length = 0;
      vis.live = { main: { module: 'graph' } };
      picks = ['customize ▸', 'visualizer 1 ▸', null, null, null];
      await open().open({ page: 'visualizer' });
      expect(shown.find(item => item.prompt === 'visualizer 1').entries.map(entry => entry.label)).to.not.include('vertical');
    });

    it('offers the vu module only with a glava that has it, and no amplify for it', async () => {
      picks = ['customize ▸', 'visualizer 1 ▸', 'module ▸', null, null, null, null];
      await open().open({ page: 'visualizer' });
      expect(shown.find(item => item.prompt === 'module').entries.map(entry => entry.label)).to.not.include('vu');
      shown.length = 0;
      picks = ['customize ▸', 'visualizer 1 ▸', 'module ▸', 'vu', null, null, null];
      await open({ glavaVersion: async () => '1.34.0' }).open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'main', changes: { module: 'vu' } } }]);
      shown.length = 0;
      vis.live = { main: { module: 'vu' } };
      picks = ['customize ▸', 'visualizer 1 ▸', null, null, null];
      await open({ glavaVersion: async () => '1.34.0' }).open({ page: 'visualizer' });
      expect(shown.find(item => item.prompt === 'visualizer 1').entries.map(entry => entry.label)).to.not.include('amplify ▸');
    });

    it('steps bloom for a GLava that has it (1.34), and offers none before', async () => {
      picks = ['customize ▸', 'visualizer 1 ▸', 'bloom ▸', '40', null, null, null, null];
      await open({ glavaVersion: async () => '1.34.0' }).open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'main', changes: { bars: { bloom: 40 } } } }]);
      shown.length = 0;
      picks = ['customize ▸', 'visualizer 1 ▸', null, null, null];
      await open().open({ page: 'visualizer' });
      expect(shown.find(item => item.prompt === 'visualizer 1').entries.map(entry => entry.label)).to.not.include('bloom ▸');
    });

    it('offers halo from glava 1.42, its settings stepping from glava\'s defaults', async () => {
      picks = ['customize ▸', 'visualizer 1 ▸', 'module ▸', null, null, null, null];
      await open({ glavaVersion: async () => '1.41.0' }).open({ page: 'visualizer' });
      expect(shown.find(item => item.prompt === 'module').entries.map(entry => entry.label)).to.not.include('halo');
      shown.length = 0;
      vis.live = { main: { module: 'halo' } };
      picks = ['customize ▸', 'visualizer 1 ▸', 'settings ▸', 'amplify ▸', '+1', null, 'smoke ▸', '0', null, null, null, null, null];
      await open({ glavaVersion: async () => '1.42.0' }).open({ page: 'visualizer' });
      const instance = shown.find(item => item.prompt === 'visualizer 1').entries.map(entry => entry.label);
      // Its glow is on by default; its brightness is in its settings, not the amplify button's steps of 25
      expect(button(shown.find(item => item.prompt === 'visualizer 1').entries.find(entry => entry.label === 'bloom ▸'))).to.equal('bloom 40%');
      expect(instance).to.not.include('amplify ▸');
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'main', changes: { halo: { amplify: 11 } } } },
        { visualizer_set: { instance: 'main', changes: { halo: { smoke: 0 } } } }
      ]);
      // 1.43's are left out there, and offered by 1.43
      const settings = () => shown.find(item => item.prompt === 'settings').entries.map(entry => entry.label);
      const added = ['rise ▸', 'particle shape ▸', 'smoke speed ▸', 'smoke scale ▸'];
      expect(settings()).to.not.include.any.members(added);
      // The smoke is off now, which hides its speed and scale
      vis.live = { main: { module: 'halo' } };
      shown.length = 0;
      picks = ['customize ▸', 'visualizer 1 ▸', 'settings ▸', 'rise ▸', 'inward', 'smoke scale ▸', '+5', null, null, null, null, null];
      await open({ glavaVersion: async () => '1.43.0' }).open({ page: 'visualizer' });
      expect(settings()).to.include.members(added);
      expect(requests.slice(2)).to.deep.equal([
        { visualizer_set: { instance: 'main', changes: { halo: { rise: 'inward' } } } },
        { visualizer_set: { instance: 'main', changes: { halo: { smoke_scale: 51 } } } }
      ]);
    });

    it('offers the ring\'s effects from glava 1.46, each with what it needs on', async () => {
      const labels = () => shown.find(item => item.prompt === 'settings').entries.map(entry => entry.label);
      const run = async (version, radial, more = []) => {
        vis.live = { main: { module: 'radial', radial } };
        shown.length = 0;
        picks = ['customize ▸', 'visualizer 1 ▸', 'settings ▸', ...more, null, null, null, null, null];
        await open({ glavaVersion: async () => version }).open({ page: 'visualizer' });
        return labels();
      };
      expect(await run('1.45.0', {})).to.not.include.any.members(['center ▸', 'particles ▸', 'bass swell ▸']);
      const off = await run('1.46.0', {}, ['center ▸', 'orb', 'particles ▸', '4']);
      expect(off).to.include.members(['center ▸', 'beat ring ▸', 'particles ▸', 'smoke ▸', 'bass swell ▸']);
      expect(off).to.not.include.any.members(['center opacity ▸', 'particle size ▸', 'spread ▸', 'smoke speed ▸']);
      expect(requests.slice(-2)).to.deep.equal([
        { visualizer_set: { instance: 'main', changes: { radial: { center: 'orb' } } } },
        { visualizer_set: { instance: 'main', changes: { radial: { particles: 4 } } } }
      ]);
      const on = await run('1.46.0', { center: 'wave', particles: 2, smoke: 40 });
      expect(on).to.include.members(['center opacity ▸', 'center amplify ▸', 'particle lift ▸', 'spread ▸', 'smoke scale ▸']);
    });

    it('offers the module settings each glava has, toggling flags in place and picking colors', async () => {
      const labels = () => shown.find(item => item.prompt === 'settings').entries.map(entry => entry.label);
      vis.live = { main: { module: 'vu' } };
      picks = ['customize ▸', 'visualizer 1 ▸', 'settings ▸', null, null, null, null];
      await open({ glavaVersion: async () => '1.34.0' }).open({ page: 'visualizer' });
      // 1.34: vu's own colors, LED brightness and flip, beat flash (1.27) and drift (1.31); not 1.36's
      // then how glava follows the sound (autogain from 1.31; its pace only while it is on)
      expect(labels()).to.deep.equal(['beat flash ▸', 'drift ▸', 'style ▸', 'reference ▸', 'gap ▸', 'peak lamp ▸', 'scale width ▸', 'needle width ▸',
        'segments ▸', 'segment gap ▸', 'floor ▸', 'red zone ▸', 'peak color ▸', 'scale color ▸', 'led off ▸', 'flip',
        'autogain ▸', 'gravity step ▸', 'smooth factor ▸', 'avg frames ▸', 'mirror']);
      shown.length = 0;
      picks = ['customize ▸', 'visualizer 1 ▸', 'settings ▸', 'peak needle', 'layout ▸', 'stack', 'red zone ▸', 'gold', null, null, null, null];
      await open({ glavaVersion: async () => '1.40.0' }).open({ page: 'visualizer' });
      // The glow's tint only while the glow is on
      expect(labels()).to.include.members(['layout ▸', 'peak needle', 'keep stereo']).and.not.include('bloom color ▸');
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'main', changes: { vu: { peak_needle: true } } } },
        { visualizer_set: { instance: 'main', changes: { vu: { layout: 'stack' } } } },
        { visualizer_set: { instance: 'main', changes: { vu: { red_zone: '#ffd166' } } } }
      ]);
      shown.length = 0;
      vis.live = { main: { module: 'circle', circle: { bloom: 30 } } };
      picks = ['customize ▸', 'visualizer 1 ▸', 'settings ▸', null, null, null, null];
      await open({ glavaVersion: async () => '1.38.0' }).open({ page: 'visualizer' });
      // circle's inner fill is 1.39's
      expect(labels()).to.deep.equal(['beat flash ▸', 'drift ▸', 'bloom color ▸', 'radius ▸', 'line ▸', 'rotate ▸', 'offset x ▸', 'offset y ▸',
        'fill', 'smooth', 'flip', 'bass pulse ▸', 'autogain ▸', 'gravity step ▸', 'smooth factor ▸', 'avg frames ▸', 'mirror']);
      shown.length = 0;
      picks = ['customize ▸', 'visualizer 1 ▸', null, null, null];
      await open({ glavaVersion: async () => '1.33.0' }).open({ page: 'visualizer' });
      expect(shown.find(item => item.prompt === 'visualizer 1').entries.map(entry => entry.label)).to.not.include('settings ▸');
    });

    it('picks a negative module setting from a list: a leading minus is a step elsewhere', async () => {
      vis.live = { main: { module: 'circle' } };
      picks = ['customize ▸', 'visualizer 1 ▸', 'settings ▸', 'offset x ▸', '-100', null, null, null, null];
      await open({ glavaVersion: async () => '1.40.0' }).open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'main', changes: { circle: { offset_x: -100 } } } }]);
    });

    for (const [module, version, has, lacks] of [
      ['circle', '1.35.0', ['radius ▸', 'line ▸', 'rotate ▸', 'fill', 'smooth', 'flip'], ['offset x ▸', 'bass pulse ▸']],
      ['halo', '1.43.0', ['radius ▸', 'sectors ▸', 'particles ▸', 'offset x ▸'], ['fit']],
      ['halo', '1.44.0', ['fit'], []],
      ['bars', '1.40.0', ['width ▸', 'gap ▸', 'outline ▸', 'direction ▸', 'flip', 'swap channels'], []],
      ['graph', '1.40.0', ['direction ▸', 'outline', 'highlight', 'anti alias', 'join channels', 'flip'], []],
      ['wave', '1.40.0', ['min thickness ▸', 'max thickness ▸'], []]
    ]) {
      it(`offers ${module}'s shape options in the settings menu with glava ${version}`, async () => {
        vis.live = { main: { module } };
        picks = ['customize ▸', 'visualizer 1 ▸', 'settings ▸', null, null, null, null];
        await open({ glavaVersion: async () => version }).open({ page: 'visualizer' });
        const labels = shown.find(item => item.prompt === 'settings').entries.map(entry => entry.label);
        expect(labels).to.include.members(has);
        if (lacks.length) expect(labels).to.not.include.any.members(lacks);
      });
    }

    it('picks a look from glava\'s gallery, its colors over the wallpaper\'s', async () => {
      const preset = { name: 'radial-ripples', title: 'Radial with ripples', shows: null, module: 'radial', options: { center: 'ripples' },
        palette: { source: 'config', mode: 'height', colors: ['#20ffb0', '#2080ff'] }, autogain: null, sound: null, dropped: [] };
      vis.live = { main: { module: 'bars', bars: { width: 9 } } };
      picks = ['customize ▸', 'visualizer 1 ▸', 'gallery ▸', 'radial-ripples', null, null, null, null];
      await open({ glavaVersion: async () => '1.49.1', glavaPresets: async () => [preset] }).open({ page: 'visualizer' });
      // bars' options are the old module's, left as they were
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'main', changes: {
        module: 'radial', radial: { center: 'ripples' }, palette: preset.palette, autogain: null,
        sound: { gravity_step: null, smooth_factor: null, avg_frames: null, mirror: null } } } }]);
      const entry = shown.find(item => item.prompt === 'visualizer 1').entries.find(item => item.label === 'gallery ▸');
      expect(entry).to.include({ key: 'p', caption: 'gallery', detail: 'none' });
    });

    it('rates a look of glava\'s gallery with 0 to 3, the same again taking it away', async () => {
      const preset = { name: 'radial-ripples', title: 'Ripples', shows: null, module: 'radial', options: { center: 'ripples' }, palette: null, autogain: null, sound: null, dropped: [] };
      const three = menu => ({ key: '3', index: menu.entries.findIndex(entry => entry.label === 'radial-ripples') });
      picks = ['customize ▸', 'visualizer 1 ▸', 'gallery ▸', three, three, null, null, null, null];
      await open({ glavaVersion: async () => '1.49.1', glavaPresets: async () => [preset] }).open({ page: 'visualizer' });
      const captions = shown.filter(item => item.prompt === 'gallery').map(menu => entryOf(menu, 'radial-ripples').caption);
      expect(captions).to.deep.equal([undefined, 'radial-ripples ★★★', undefined]);
      expect(readGlavaRatings()).to.deep.equal({});
    });

    it('picks styles of the text apart from the preset, a set of them, random ones and the preset\'s own', async () => {
      vis.preset = 'lyrics';
      vis.instances = ['lyrics'];
      picks = ['customize ▸', 'lyrics ▸', 'styles ▸', 'colors ▸', 'gold', null, { stepOn: 'lettering ▸', step: 1 }, 'karaoke', 'random', 'as preset', null, null, null, null];
      await open({ sleeveVersion: async () => '0.118.0', sleeveDefaults: async () => null, lyricStyles }).open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ styles: { colors: 'gold' } }, { styles: { lettering: 'plain' } }, { styles: { colors: 'gold', lettering: 'bold', words: 'sweep' } }, { styles: 'random' }, { styles: { colors: null, lettering: null, words: null } }]);
      const menus = shown.filter(menu => menu.prompt === 'styles');
      expect(menus[0].entries.map(entry => entry.label)).to.deep.equal(['colors ▸', 'lettering ▸', 'words ▸', 'random', 'randomize', 'as preset', 'saved looks ▸', 'karaoke']);
      expect(menus[1].entries[0].detail).to.equal('gold');
      expect(entryOf(menus[3], 'karaoke').active).to.equal(true);
      const colors = shown.filter(menu => menu.prompt === 'colors');
      expect(colors[0].entries.map(entry => entry.label)).to.deep.equal(['as preset', 'auto', 'gold', 'ink']);
      expect(entryOf(colors[0], 'ink').about).to.include('Hard to read');
      expect(entryOf(colors[1], 'gold').active).to.equal(true);
    });

    it('leaves the styles with a random preset', async () => {
      vis.preset = 'lyrics-only';
      vis.styles = { picked: { colors: 'gold' }, changes: null };
      display.control.state = sinon.stub().callsFake(async () => ({ monitors, visualizer: vis, random: {} }));
      picks = ['load preset ▸', 'random', null, null];
      await open().open({ page: 'visualizer' });
      expect(requests[0].preset).to.be.a('string');
      expect(requests[0]).to.not.have.property('styles');
    });

    it('lays a saved look of the text over the preset, goes back to the preset\'s own, and saves the text as a look', async () => {
      vis.preset = 'lyrics';
      vis.instances = ['lyrics'];
      const name = lookInstances({}, { preset: 'lyrics', live: {} }).find(item => item.engine === 'sleeve').name;
      const neon = { style: { '--lyrics-color': '#ff4fd8' } };
      config.set('visualizer', { ...config.get().visualizer, lyric_looks: { neon } });
      picks = ['customize ▸', 'lyrics ▸', 'saved looks ▸', 'neon', { inspectOn: 'neon' }, null, null, null, null, null];
      await open({ sleeveVersion: async () => '0.110.2', sleeveDefaults: async () => null }).open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ visualizer_set: { instance: name, changes: lyricLookChanges(lyricLooks({ lyric_looks: { neon } })[0]) } }]);
      const grids = shown.filter(menu => menu.prompt === 'saved looks');
      expect(grids[0].entries.slice(0, 2).map(entry => entry.label)).to.deep.equal(['as preset', 'save look ▸']);
      expect(entryOf(grids[1], 'neon').active).to.equal(true);
      expect(shown.find(menu => menu.prompt === 'details').title).to.equal('neon');
      shown.length = 0;
      requests.length = 0;
      asked.answer = 'dusk';
      picks = ['customize ▸', 'lyrics ▸', 'saved looks ▸', 'save look ▸', 'as preset', null, null, null, null];
      await open({ sleeveVersion: async () => '0.110.2', sleeveDefaults: async () => null }).open({ page: 'visualizer' });
      expect(YAML.parse(await fs.readFile(configFile, 'utf8')).visualizer.lyric_looks.dusk).to.be.an('object');
      expect(requests).to.deep.equal([{ reload_config: true }, { visualizer_set: { instance: name, clear: 'lyrics' } }]);
      // Picked with the arrows from the entries for a name typed, a saved look is replaced once that is confirmed
      const menu = open({ sleeveVersion: async () => '0.110.2', sleeveDefaults: async () => null });
      menu.current = { show: { typing: true } };
      menu.typePresetName = async () => ({ text: 'dusk', picked: false });
      const replaced = sinon.stub(menu.visualizer, 'saveLyricLook').resolves();
      const confirm = sinon.stub(menu, 'show').resolves(1);
      expect(await menu.saveLyricLook(name, {}, null)).to.deep.equal({});
      expect(replaced.called).to.equal(false);
      expect(confirm.firstCall.args[0].message).to.equal('A look named dusk exists');
      confirm.resolves(0);
      await menu.saveLyricLook(name, {}, null);
      expect(replaced.firstCall.args[3]).to.deep.equal({ replace: true });
    });

    it('sets autogain and the sound as the instance\'s, showing autogain\'s pace while it is on', async () => {
      const labels = () => shown.filter(item => item.prompt === 'settings').at(-1).entries.map(entry => entry.label);
      picks = ['customize ▸', 'visualizer 1 ▸', 'settings ▸', 'autogain ▸', '0.6', null, 'mirror', null, null, null];
      await open({ glavaVersion: async () => '1.40.0' }).open({ page: 'visualizer' });
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'main', changes: { autogain: { level: 0.6 } } } },
        { visualizer_set: { instance: 'main', changes: { sound: { mirror: true } } } }
      ]);
      expect(shown.find(item => item.prompt === 'settings').entries.map(entry => entry.label)).to.not.include('autogain attack ▸');
      shown.length = 0;
      vis.live = { main: { autogain: { level: 0.6 } } };
      picks = ['customize ▸', 'visualizer 1 ▸', 'settings ▸', null, null, null];
      await open({ glavaVersion: async () => '1.40.0' }).open({ page: 'visualizer' });
      expect(labels()).to.include.members(['autogain attack ▸', 'autogain release ▸']);
    });

    it('picks GLava\'s palette mode under colors, and steps the period of one that turns', async () => {
      picks = ['customize ▸', 'visualizer 1 ▸', 'colors ▸', 'mode ▸', 'cycle', null, null, null, null];
      await open().open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'main', changes: { palette: { source: 'config', mode: 'cycle' } } } }]);
      const modes = shown.find(item => item.prompt === 'palette mode');
      expect(modes.entries.map(entry => entry.label)).to.deep.equal(['off', 'height', 'spectrum', 'level', 'cycle', 'hue', 'drift']);
      // No period while the mode does not turn
      expect(shown.find(item => item.prompt === 'colors').entries.map(entry => entry.label)).to.include('mode ▸').and.not.include('period ▸');

      requests.length = 0;
      shown.length = 0;
      vis.live = { main: { palette: { mode: 'hue' } } };
      picks = ['customize ▸', 'visualizer 1 ▸', 'colors ▸', 'period ▸', '60', null, null, null, null, null];
      await open().open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'main', changes: { palette: { period: 60 } } } }]);
      expect(button(entryOf(shown.find(item => item.prompt === 'colors'), 'mode ▸'))).to.equal('mode hue');
    });

    it('gives an instance one of GLava\'s color styles under colors, and a swatch takes it away', async () => {
      const style = { name: 'lava', title: 'Flowing lava', kind: 'dynamic', mode: 'flow', colors: ['#ff2010', '#ffd050'], period: 8, extras: {} };
      const overrides = { glavaVersion: async () => '1.48.0', glavaStyles: async version => (version === '1.48.0' ? [style] : []) };
      picks = ['customize ▸', 'visualizer 1 ▸', 'colors ▸', 'style ▸', 'lava', null, null, null, null];
      await open(overrides).open({ page: 'visualizer' });
      const palette = { source: 'config', mode: 'flow', colors: style.colors, period: 8 };
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'main', changes: { palette } } }]);
      const lava = shown.find(item => item.prompt === 'style').entries[0];
      expect(lava.icon).to.include('#ff2010').and.include('#ffd050');
      expect(lava.about).to.include('Flowing lava (flow)');

      requests.length = 0;
      shown.length = 0;
      vis.live = { main: { palette } };
      picks = ['customize ▸', 'visualizer 1 ▸', 'colors ▸', 'mode ▸', null, 'ember', null, null, null, null];
      await open(overrides).open({ page: 'visualizer' });
      const colors = shown.find(item => item.prompt === 'colors');
      expect(button(entryOf(colors, 'style ▸'))).to.equal('style lava');
      expect(button(entryOf(colors, 'period ▸'))).to.equal('period 8s');
      expect(shown.find(item => item.prompt === 'palette mode').entries.map(entry => entry.label)).to.include.members(['flow', 'pulse']);
      expect(requests[0].visualizer_set.changes.palette).to.deep.equal({ source: 'config', colors: null, mode: null });

      // A glava without them shows none
      shown.length = 0;
      picks = ['customize ▸', 'visualizer 1 ▸', 'colors ▸', null, null, null, null];
      await open({ glavaStyles: overrides.glavaStyles }).open({ page: 'visualizer' });
      expect(entryOf(shown.find(item => item.prompt === 'colors'), 'style ▸')).to.equal(undefined);
    });

    it('saves a rule for the automatic preset from what it saw, each condition stepping through any and its values', async () => {
      vis.preset = 'ring';
      display.control.state = sinon.stub().callsFake(async () => ({
        monitors, visualizer: vis, auto: { enabled: true, moment: { view: 'screensaver', lyrics: false, music: true, prefer: 'cover', image: ['grayscale', 'dark'] } }
      }));
      // lyrics: none -> timed; image: any -> grayscale; then save
      picks = [{ key: 'a' }, { key: 'y' }, { key: 'i' }, { key: 's' }, null];
      await open().open({ page: 'visualizer' });
      const rule = shown.filter(menu => menu.prompt === 'save auto');
      expect(rule[0].title).to.equal('visualizer  ›  save auto  ›  ring');
      expect(rule[0].entries.map(entry => entry.detail)).to.deep.equal(['screensaver', 'any monitor', 'no lyrics', 'playing', 'follows cover', 'any', 'ring']);
      expect(rule[0].message).to.include('<b>the screensaver, no lyrics, music playing, the cover preferred</b>').and.include('a new rule');
      expect(rule.at(-1).entries.map(entry => entry.detail)).to.deep.equal(['screensaver', 'any monitor', 'timed (lines or words)', 'playing', 'follows cover', 'grayscale', 'ring']);
      expect(config.get().visualizer.auto.rules).to.deep.equal([{ when: { view: 'screensaver', music: true, prefer: 'cover', image: 'grayscale', lyrics: true }, preset: 'ring' }]);
    });

    it('saves a rule for one monitor\'s empty workspace, with lines but no word times', async () => {
      vis.preset = 'ring';
      display.control.state = sinon.stub().callsFake(async () => ({ monitors, visualizer: vis, auto: { enabled: true, moment: { view: 'desktop', lyrics: true } } }));
      // view: desktop -> empty; monitor: any -> primary -> secondary; lyrics: timed -> lines; then save
      picks = [{ key: 'a' }, { key: 'v' }, { key: 'o' }, { key: 'o' }, { key: 'y' }, { key: 's' }, null];
      await open().open({ page: 'visualizer' });
      const rule = shown.filter(menu => menu.prompt === 'save auto');
      expect(rule.at(-1).entries.slice(0, 3).map(entry => entry.detail)).to.deep.equal(['empty workspace', 'secondary monitor', 'lines only']);
      expect(rule.at(-1).message).to.include('an empty workspace, a secondary monitor, lyrics, no word times');
      expect(config.get().visualizer.auto.rules).to.deep.equal([{ when: { view: 'empty', monitor: 'secondary', lyrics: true, words: false }, preset: 'ring' }]);
      expect(await fs.readFile(configFile, 'utf8')).to.include('# kept').and.include('auto:');
      expect(requests.at(-1)).to.deep.equal({ reload_config: true });
    });

    it('offers save auto only for a preset showing as saved, and says which rule a save replaces', async () => {
      vis.preset = 'ring';
      vis.live = { main: { opacity: 0.4 } };
      picks = [null];
      await open().open({ page: 'visualizer' });
      expect(shown[0].entries.find(entry => entry.caption === 'save auto').disabled).to.equal(true);

      vis.live = {};
      config.set('visualizer.auto', { rules: [{ when: { view: 'background' }, preset: 'wave' }] });
      shown.length = 0;
      // Nothing seen yet: every condition any, and save refused until one is chosen
      picks = [{ key: 'a' }, { key: 's' }, { key: 'v' }, { key: 'v' }, null, null];
      await open().open({ page: 'visualizer' });
      const rule = shown.filter(menu => menu.prompt === 'save auto');
      expect(rule[0].entries.at(-1).disabled).to.equal(true);
      expect(rule.at(-1).message).to.include('the desktop').and.include('replaces the rule giving it wave');
      expect(config.get().visualizer.auto.rules).to.have.length(1);
    });

    it('checks a change before sending it, and reports one the daemon refused', async () => {
      config.set('visualizer.bars', { amplify: 300, colors: Array(9).fill('#33aacc') });
      picks = ['customize ▸', 'visualizer 1 ▸', 'opacity ▸', '0.4', null, null, null, null];
      await open().open({ page: 'visualizer' }).catch(() => {});
      expect(requests).to.deep.equal([]);
      expect(notifications.at(-1).at(-1)).to.include('visualizer.bars.colors must be one color, two for a gradient, up to 8 for palette.mode');

      config.set('visualizer.bars', { amplify: 300 });
      notifications.length = 0;
      picks = ['customize ▸', 'visualizer 1 ▸', 'opacity ▸', '0.4', null, null, null, null];
      const refusing = async (runtimeDir, state, change) => { requests.push(change); return { monitors, visualizer: vis }; };
      await open({ control: refusing }).open({ page: 'visualizer' });
      expect(notifications.at(-1).at(-1)).to.include('The daemon refused the change');
    });

    it('turns it off and on, and switches presets', async () => {
      picks = ['turn off', 'turn on', 'load preset ▸', 'ring', 'ring', 'load preset ▸', 'none', 'keep', null];
      await open().open({ page: 'visualizer' });
      // Picking ring again keeps it, the one request that holds it against the automatic preset; tries do not
      expect(requests).to.deep.equal([{ visualizer: false }, { visualizer: true }, { preset: 'ring' }, { hold: 'ring' }, { preset: null }]);
      const afterRing = shown.filter(menu => menu.prompt === 'visualizer')[3];
      expect(entryOf(afterRing, 'load preset ▸').detail).to.equal('ring');
    });

    it('highlights the preset shown, then the one tried, though a try puts keep above the list', async () => {
      picks = ['load preset ▸', 'ring', 'wave', null, 'load preset ▸', null, null];
      await open().open({ page: 'visualizer' });
      const grids = shown.filter(menu => menu.prompt === 'load');
      const highlights = grids.map(menu => menu.entries[menu.selected].label);
      expect(grids.map(menu => menu.entries.some(entry => entry.label === 'keep'))).to.deep.equal([false, true, true, false]);
      expect(highlights.slice(1, 3)).to.deep.equal(['ring', 'wave']);
      // Opened again on the preset Escape went back to
      expect(highlights[3]).to.equal(highlights[0]);
      expect(entryOf(grids[3], highlights[3]).active).to.equal(true);
    });

    // The automatic preset, off by default, and the image it follows (wallpaper by default)
    it('turns the automatic preset on, and switches the image it follows under customize', async () => {
      picks = ['auto preset on', 'customize ▸', 'follow cover', null, null];
      await open().open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ auto: true }, { prefer: 'cover' }]);
      expect(shown[0].entries.map(entry => entry.label)).to.include('auto preset on');
      expect(shown.find(menu => menu.prompt === 'customize').entries.map(entry => entry.label)).to.include('follow cover');
    });

    it('says what the automatic preset saw, the rule that matched and its preset', async () => {
      const auto = {
        enabled: true, prefer: 'cover', preset: 'lyrics-blurred-soft-tinted', reason: 'the cover, with lyrics', held: null,
        moment: { view: 'fullscreen', lyrics: true, prefer: 'cover', image: ['muted', 'mid'] }
      };
      display.control.state = sinon.stub().callsFake(async () => ({ monitors, visualizer: vis, auto }));
      picks = [null];
      await open().open({ page: 'visualizer' });
      const [main] = shown;
      expect(entryOf(main, 'auto preset off')).to.include({ caption: 'auto preset', detail: 'lyrics-blurred-soft-tinted', active: true });
      expect(main.message.split('\n').slice(0, 3)).to.deep.equal([
        'auto preset  <b>lyrics-blurred-soft-tinted</b>',
        'because  <b>the cover, with lyrics</b>',
        'saw  <b>screensaver  ·  timed lyrics  ·  cover muted, mid</b>'
      ]);

      // A preset kept in load holds it; a rule from the config without a reason still says where it came from
      auto.held = 'ring';
      auto.reason = null;
      shown.length = 0;
      picks = [null];
      await open().open({ page: 'visualizer' });
      expect(shown[0].message).to.include('because  <b>a rule in visualizer.auto.rules</b>').and.include('held  <b>ring (kept in load, until the next song or view)</b>');
    });

    it('tries presets live in load preset, going back to the one in force on Escape', async () => {
      picks = ['load preset ▸', 'ring', 'wave', null, null];
      await open().open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ preset: 'ring' }, { preset: 'wave' }, { preset: null }]);
      const loads = shown.filter(menu => menu.prompt === 'load');
      expect(loads[0]).to.include({ title: 'visualizer  ›  presets' });
      // The target first, with two monitors
      expect(loads[0].entries.slice(0, 5).map(entry => entry.label)).to.deep.equal(['monitor: all', 'show: visualizer only', 'random', 'randomize', 'none']);
      expect(loads[2].entries[4].caption).to.equal('keep wave');
      expect(loads[2].message).to.include('trying wave');
      expect(vis.preset).to.equal(null);
    });

    it('rates the highlighted preset with 0 to 3, the same again taking it away', async () => {
      const keyOn = (key, label) => ({ inspectOn: label, key });
      picks = ['load preset ▸', keyOn('3', 'ring'), keyOn('0', 'wave'), keyOn('3', 'ring'), keyOn('2', 'random'), null, null];
      const view = async menu => {
        const pick = picks[0];
        if (!pick?.key || !pick.inspectOn) return command.view(menu);
        picks.shift();
        shown.push(menu);
        return { key: pick.key, index: menu.entries.findIndex(entry => entry.label === pick.inspectOn) };
      };
      await open({ view }).open({ page: 'visualizer' });
      const loads = shown.filter(menu => menu.prompt === 'load');
      expect(loads[0].keys).to.include.members(['0', '1', '2', '3']);
      expect(entryOf(loads[1], 'ring').caption).to.equal('ring ★★★');
      expect(loads[1].entries[loads[1].selected].label).to.equal('ring');
      expect(entryOf(loads[2], 'wave').caption).to.equal('wave ✕');
      expect(entryOf(loads[3], 'ring').caption).to.equal(undefined);
      expect(db.getSetting('preset_ratings', null)).to.deep.equal({ wave: 0 });
      expect(requests).to.deep.equal([]);
    });

    it('has a page with everything that can change by itself, and the presets on a monitor\'s page', async () => {
      let random = { presets: 'song', monitors: { 'HDMI-1': 5 } };
      display.control.state = sinon.stub().callsFake(async () => ({ monitors, visualizer: vis, random }));
      picks = ['randomize ▸', { stepOn: 'presets', step: 1 }, 'presets from', { stepOn: 'GLava presets', step: -1 }, { stepOn: 'styles', step: -1 }, 'styles', null, 'monitors ▸', 'HDMI-1 ▸', 'randomize preset', null, null, null];
      await open().open({ page: 'visualizer' });
      expect(entryOf(shown[0], 'randomize ▸')).to.include({ detail: 'presets', active: true });
      const pages = shown.filter(menu => menu.prompt === 'randomize');
      expect(pages[0].entries.map(entry => [entry.label, entry.detail, entry.active])).to.deep.equal([
        ['presets', 'every song', true], ['presets from', 'the group shown', false], ['GLava presets', 'off', false], ['styles', 'off', false]
      ]);
      expect(pages[0].message).to.include('HDMI-1: presets every 5 minutes');
      expect(entryOf(shown.find(menu => menu.prompt === 'HDMI-1'), 'randomize preset')).to.include({ detail: 'every 5 minutes', active: true });
      expect(requests).to.deep.equal([
        { random: { what: 'presets', value: 1 } }, { random: { what: 'from', value: 'lyrics' } }, { random: { what: 'glava', value: 60 } },
        { random: { what: 'styles', value: 60 } }, { random: { what: 'styles', value: 'song' } }, { random: { what: 'presets', value: 10, monitor: 'HDMI-1' } }
      ]);
      // On a monitor with a preset of its own, that one's
      random = { presets: 'song' };
      vis.monitorPresets = { 'DP-1': 'ring' };
      picks = ['randomize ▸', 'presets on DP-1', null, null];
      shown.length = 0;
      await open().open({ page: 'visualizer' });
      expect(entryOf(shown[1], 'presets on DP-1')).to.include({ detail: 'off', active: false });
      expect(requests.at(-1)).to.deep.equal({ random: { what: 'presets', value: 'song', monitor: 'DP-1' } });
      vis.monitorPresets = {};
    });

    it('marks what is no preset in the grid, and randomizes one monitor by itself', async () => {
      picks = ['load preset ▸', 'ring', { stepOn: 'monitor: all', step: 1 }, 'randomize', { stepOn: 'randomize', step: -1 }, null, null];
      await open().open({ page: 'visualizer' });
      const loads = shown.filter(menu => menu.prompt === 'load');
      const tools = menu => menu.entries.filter(entry => entry.tool).map(entry => entry.label);
      expect(tools(loads[0])).to.deep.equal(['monitor: all', 'show: visualizer only', 'random', 'randomize']);
      expect(tools(loads[1])).to.deep.equal(['monitor: all', 'show: visualizer only', 'random', 'randomize', 'keep', 'none']);
      const monitor = loads[2].entries[0].caption;
      expect(loads[2].entries.find(entry => entry.label === 'randomize').about).to.include(`on ${monitor} alone`);
      expect(requests.filter(request => request.random)).to.deep.equal([
        { random: { what: 'presets', value: 'song', monitor } }, { random: { what: 'presets', value: 60, monitor } }
      ]);
    });

    it('shows the presets with lyrics apart, by layout, opening on the one in force, and picks random ones from them all', async () => {
      picks = ['load preset ▸', { key: 't' }, 'song below ▸', 'lyrics-only', 'random', { stepOn: 'show: with lyrics', step: 1 }, 'ring', 'ring', null];
      await open().open({ page: 'visualizer' });
      const loads = shown.filter(menu => menu.prompt === 'load');
      const has = (menu, label) => menu.entries.some(entry => entry.label === label);
      expect([has(loads[0], 'ring'), has(loads[0], 'lyrics-only'), has(loads[0], 'none')]).to.deep.equal([true, false, true]);
      // None is in force, so the layouts come first
      expect(loads[1].entries.filter(entry => entry.label.endsWith('▸')).map(entry => entry.label)).to.include.members(['panel left ▸', 'song below ▸', 'card above ▸']).and.not.include('other ▸');
      expect(entryOf(loads[1], 'song below ▸').about).to.include('lyrics-focus');
      expect([has(loads[2], 'lyrics-only'), has(loads[2], 'lyrics-veil'), has(loads[2], 'none'), has(loads[2], 'layout: song below')]).to.deep.equal([true, false, true, true]);
      expect(loads[3].entries[loads[3].selected].label).to.equal('lyrics-only');
      const sent = requests.filter(request => request.preset !== undefined).map(request => request.preset);
      expect(sent[0]).to.equal('lyrics-only');
      expect(presetKind({}, sent[1])).to.equal('lyrics');
      // The one dealt shows in its own layout
      expect(has(loads[4], sent[1])).to.equal(true);
      expect(sent[2]).to.equal('ring');
      // What is tried in the other group can still be kept
      expect(has(loads[5], 'keep')).to.equal(true);
    });

    it('opens on the layout of the preset in force, steps through them, and goes back to their list from one picked there', async () => {
      vis.preset = 'lyrics-only';
      picks = ['load preset ▸', { stepOn: 'layout: song below', step: 1 }, { key: 'g' }, 'lyrics alone ▸', null, null, null];
      await open().open({ page: 'visualizer' });
      const loads = shown.filter(menu => menu.prompt === 'load');
      const layout = menu => menu.entries.find(entry => entry.label.startsWith('layout: '))?.label ?? 'list';
      expect(loads.map(layout)).to.deep.equal(['layout: song below', 'layout: song and wave below', 'list', 'layout: lyrics alone', 'list']);
      expect(loads[0].entries[loads[0].selected].label).to.equal('lyrics-only');
      expect(loads[2].entries[loads[2].selected].label).to.equal('song below ▸');
      expect(loads[4].entries[loads[4].selected].label).to.equal('lyrics alone ▸');
      expect(requests).to.deep.equal([]);
    });

    it('offers the fonts installed, each drawn in its own letters', async () => {
      config.set('visualizer.preset', 'lyrics');
      vis.preset = 'lyrics';
      vis.live = { lyrics: { sleeve: { style: { '--lyrics-font': 'Gone Font, serif' } } } };
      const command = open({ sleeveVersion: async () => '0.116.0' });
      await command.readSleeve();
      const look = { engine: 'sleeve', sleeve: { style: { '--lyrics-font': 'Gone Font, serif' } } };
      const entry = command.fieldEntry('lyrics', command.fieldsOf(look).font, { key: 'f', pick: 'font' });
      expect(entry.detail).to.equal('Gone Font');
      const menus = [];
      command.show = async menu => { menus.push(menu); return null; };
      await entry.run();
      expect(menus[0].entries.map(item => item.label)).to.deep.equal(['default', 'serif', 'sans', 'mono', 'script', 'display', 'Ubuntu', 'Lato', 'Special Elite', 'Impact', 'Gone Font']);
      expect(menus[0].entries[8].icon).to.equal('<span face="Special Elite, monospace">Aa</span>');
      expect(menus[0].entries[8].about).to.include('a worn typewriter');
    });

    it('tries a random preset as any other, and steps the random ones through the daemon', async () => {
      picks = ['load preset ▸', 'random', { stepOn: 'randomize', step: 1 }, 'randomize', null, null];
      await open().open({ page: 'visualizer' });
      expect(requests[0].preset).to.be.a('string');
      expect(requests.slice(1)).to.deep.equal([
        { random: { what: 'presets', value: 'song' } }, { random: { what: 'presets', value: 'song' } }, { preset: null }
      ]);
    });

    it('opens the details window with Shift+I: the changed settings of a preset, v for the rest, a part alone, and back to the same preset', async () => {
      picks = ['load preset ▸', { inspectOn: 'ring' }, { key: 'v' }, 'ring: placement', null, { key: 'v' }, null, { inspectOn: 'ring' }, null, null, null];
      await open().open({ page: 'visualizer' });
      const details = shown.filter(menu => menu.prompt === 'details');
      const labels = at => details[at].entries.map(entry => entry.label);
      expect(details).to.have.length(6);
      expect(details[0]).to.include({ title: 'ring', columns: 1, list: true });
      expect(labels(0)).to.include('Position: center').and.to.not.include('Fade: 400');
      expect(details[0].message).to.match(/v shows \d+ more/);
      expect(labels(1)).to.include.members(['Shown: on', 'Fade: 400', 'Position: center']);
      expect(labels(2)).to.include('Width: 50%').and.to.not.include('Fade: 400');
      expect(details[2].title).to.include('placement');
      expect(labels(4)).to.deep.equal(labels(0));
      // Compact again whenever it opens
      expect(labels(5)).to.deep.equal(labels(0));
      const loads = shown.filter(menu => menu.prompt === 'load');
      expect(loads[1].entries[loads[1].selected].label).to.equal('ring');
      expect(requests).to.deep.equal([]);
    });

    it('opens the details of what the monitor plays anywhere else', async () => {
      picks = [{ inspectOn: 'customize ▸' }, null, null];
      await open().open({ page: 'visualizer' });
      expect(shown[1]).to.include({ prompt: 'details', title: 'DP-1' });
      expect(shown.at(-1).prompt).to.equal('visualizer');
    });

    it('steps how far the backgrounds are evened out, from customize', async () => {
      picks = ['customize ▸', 'even out', null, null];
      await open().open({ page: 'visualizer' });
      expect(YAML.parse(await fs.readFile(configFile, 'utf8')).display.even_out).to.equal(25);
      expect(entryOf(shown.at(-2), 'even out')).to.include({ detail: '25%', active: true });
    });

    it('gives one monitor its own preset with the target row, marks who has what, and goes back on Escape', async () => {
      vis.monitorPresets = { 'DP-1': 'wave' };
      picks = ['load preset ▸', { stepOn: 'monitor: all', step: 1 }, 'ring', 'party', null, null, null];
      await open().open({ page: 'visualizer' });
      const loads = shown.filter(menu => menu.prompt === 'load');
      expect(entryOf(loads[0], 'wave')).to.include({ detail: 'DP-1' });
      // Stepped to DP-1: its own preset is current, and none means the one for every monitor
      expect(loads[1].entries.slice(0, 5).map(entry => entry.label)).to.deep.equal(['monitor: DP-1', 'show: visualizer only', 'random', 'randomize', 'as all']);
      expect(entryOf(loads[1], 'wave').active).to.equal(true);
      expect(loads[1].message).to.include('preset on DP-1: wave');
      expect(loads[3].message).to.include('trying party on DP-1');
      // Escape goes back to what DP-1 had
      expect(requests).to.deep.equal([
        { monitor_preset: { monitor: 'DP-1', preset: 'ring', picked: true } }, { monitor_preset: { monitor: 'DP-1', preset: 'party', picked: true } }, { monitor_preset: { monitor: 'DP-1', preset: 'wave' } }
      ]);
      expect(vis.preset).to.equal(null);
    });

    it('opens on the monitor under the pointer when each has its own, where a pick ends the random presets until Escape', async () => {
      vis.monitorPresets = { 'DP-1': 'wave', 'HDMI-1': 'party' };
      const random = { monitors: { 'DP-1': 5 } };
      display.control.state = sinon.stub().callsFake(async () => ({ monitors, visualizer: vis, random }));
      picks = ['load preset ▸', 'ring', null, null];
      await open().open({ page: 'visualizer' });
      const loads = shown.filter(menu => menu.prompt === 'load');
      expect(loads[0].entries[0].label).to.equal('monitor: DP-1');
      expect(loads[0].message).to.include('random presets are on for DP-1, every 5 minutes: picking one turns them off');
      expect(requests).to.deep.equal([
        { monitor_preset: { monitor: 'DP-1', preset: 'ring', picked: true } }, { monitor_preset: { monitor: 'DP-1', preset: 'wave' } },
        { random: { what: 'presets', value: 5, monitor: 'DP-1' } }
      ]);
      // One dealt at random leaves them on, and with a monitor on the one for every monitor it opens on all
      requests.length = 0;
      picks = ['load preset ▸', 'random', null, null];
      await open().open({ page: 'visualizer' });
      expect(requests.some(request => request.random || request.monitor_preset?.picked)).to.equal(false);
      vis.monitorPresets = { 'DP-1': 'wave' };
      picks = ['load preset ▸', null, null];
      shown.length = 0;
      await open().open({ page: 'visualizer' });
      expect(shown.find(menu => menu.prompt === 'load').entries[0].label).to.equal('monitor: all');
      vis.monitorPresets = {};
    });

    it('steps the target with Enter too, through every monitor and back to all, and clears one with as all', async () => {
      vis.monitorPresets = { 'HDMI-1': 'ring' };
      // as all is tried, then picked again to keep it
      picks = ['load preset ▸', 'monitor: all', 'monitor: DP-1', 'as all', 'as all', null];
      await open().open({ page: 'visualizer' });
      const loads = shown.filter(menu => menu.prompt === 'load');
      expect(loads.map(menu => menu.entries[0].label)).to.deep.equal(['monitor: all', 'monitor: DP-1', 'monitor: HDMI-1', 'monitor: HDMI-1']);
      expect(loads[3].entries[4].caption).to.equal('keep as all');
      expect(requests).to.deep.equal([{ monitor_preset: { monitor: 'HDMI-1', preset: null, picked: true } }]);
      expect(vis.monitorPresets).to.deep.equal({});
    });

    it('gives a monitor its own preset and turns backdrop off there from the monitors menu', async () => {
      display.setMonitorOff = sinon.stub().resolves();
      picks = ['monitors ▸', 'HDMI-1 ▸', 'own preset ▸', 'wave', 'keep', 'turn off here', null, null, null];
      await open().open({ page: 'visualizer' });
      const [list] = shown.filter(menu => menu.prompt === 'monitors');
      expect(buttons(list)).to.deep.equal(['DP-1 as all', 'HDMI-1 as all']);
      const load = shown.find(menu => menu.prompt === 'load');
      expect(load.entries[0].label).to.equal('monitor: HDMI-1');
      expect(requests).to.deep.include({ monitor_preset: { monitor: 'HDMI-1', preset: 'wave', picked: true } });
      const own = shown.filter(menu => menu.prompt === 'HDMI-1');
      expect(buttons(own.at(-1)).slice(0, 4)).to.deep.equal(['backdrop on', 'own preset wave', 'randomize preset off', 'as all none']);
      expect(display.setMonitorOff.calledOnceWith(sinon.match.object, 'HDMI-1', true)).to.be.true;
    });

    it('changes a monitor\'s own preset from customize once the monitor row targets it', async () => {
      vis.monitorPresets = { 'HDMI-1': 'ring' };
      const withOwn = [monitors[0], { ...monitors[1], preset: 'ring' }];
      display.control.state = sinon.stub().callsFake(async () => ({ monitors: withOwn, visualizer: vis }));
      picks = ['customize ▸', 'monitor: all', 'visualizer 1 ▸', 'opacity ▸', '0.4', null, null, null, null];
      await open().open({ page: 'visualizer' });
      const customize = shown.filter(menu => menu.prompt === 'customize');
      expect(button(customize[0].entries[0])).to.equal('monitor all');
      expect(customize[1].title).to.equal('visualizer  ›  customize  ›  ring on HDMI-1');
      expect(requests.at(-1)).to.deep.equal({ visualizer_set: { instance: 'ring@HDMI-1', changes: { opacity: 0.4 } } });
      // Customize again starts on every monitor
      expect(shown.at(-1).prompt).to.equal('visualizer');
    });

    it('starts customize on the own preset of the monitor under the pointer, and saves that look for it', async () => {
      vis.monitorPresets = { 'DP-1': 'ring' };
      vis.live = { 'ring@DP-1': { opacity: 0.3 } };
      const withOwn = [{ ...monitors[0], preset: 'ring' }, monitors[1]];
      display.control.state = sinon.stub().callsFake(async () => ({ monitors: withOwn, visualizer: vis }));
      picks = ['customize ▸', 'visualizer 1 ▸', 'opacity ▸', '0.4', null, null, null, null];
      await open().open({ page: 'visualizer' });
      const customize = shown.find(menu => menu.prompt === 'customize');
      expect(customize.title).to.equal('visualizer  ›  customize  ›  ring on DP-1');
      expect(requests.at(-1)).to.deep.equal({ visualizer_set: { instance: 'ring@DP-1', changes: { opacity: 0.4 } } });
      // Save keeps DP-1's look, its own preset with its changes, and gives DP-1 the saved preset
      shown.length = 0;
      asked.answer = 'dusk';
      picks = ['save preset ▸', null];
      await open().open({ page: 'visualizer' });
      expect(entryOf(shown[0], 'save preset ▸')).to.include({ detail: 'DP-1', disabled: false });
      expect(requests.at(-1)).to.deep.equal({ reload_config: true, visualizer_reset: { monitor: 'DP-1' }, monitor_preset: { monitor: 'DP-1', preset: 'dusk' } });
      expect(YAML.parse(await fs.readFile(configFile, 'utf8')).visualizer.presets.dusk.instances[0]).to.include({ name: 'ring', opacity: 0.4 });
    });

    it('saves another monitor\'s own preset when the one under the pointer has nothing changed, there and from its monitor menu', async () => {
      vis.monitorPresets = { 'DP-1': 'ring', 'HDMI-1': 'ring' };
      vis.live = { 'ring@HDMI-1': { opacity: 0.3 } };
      const withOwn = [{ ...monitors[0], preset: 'ring' }, { ...monitors[1], preset: 'ring' }];
      display.control.state = sinon.stub().callsFake(async () => ({ monitors: withOwn, visualizer: vis }));
      asked.answer = 'dusk';
      picks = ['save preset ▸', null];
      await open().open({ page: 'visualizer' });
      expect(entryOf(shown[0], 'save preset ▸')).to.include({ detail: 'HDMI-1', disabled: false });
      expect(requests.at(-1)).to.deep.equal({ reload_config: true, visualizer_reset: { monitor: 'HDMI-1' }, monitor_preset: { monitor: 'HDMI-1', preset: 'dusk' } });
      expect(YAML.parse(await fs.readFile(configFile, 'utf8')).visualizer.presets.dusk.instances[0]).to.include({ name: 'ring', opacity: 0.3 });
      // The monitor's own menu saves it as well, and says so where nothing changed
      shown.length = 0;
      requests.length = 0;
      vis.live = { 'ring@HDMI-1': { opacity: 0.5 } };
      asked.answer = { text: 'dusk', picked: true };
      picks = ['monitors ▸', 'DP-1 ▸', null, 'HDMI-1 ▸', 'save preset ▸', null, null, null];
      await open().open({ page: 'visualizer' });
      expect(entryOf(shown.find(menu => menu.prompt === 'DP-1'), 'save preset ▸')).to.include({ disabled: true, about: 'nothing changed to save in ring on DP-1' });
      expect(requests.at(-1)).to.deep.include({ monitor_preset: { monitor: 'HDMI-1', preset: 'dusk' } });
    });

    it('opens the lyrics text menu within the keys a kept rofi binds', async function () {
      // Four levels of menus, over a second on an idle machine
      this.timeout(15000);
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full' } }]);
      picks = ['customize ▸', 'lyrics ▸', 'weights and fades ▸', null, null, null, null];
      await open({ sleeveVersion: async () => '0.104.0', fork: true }).open({ page: 'visualizer' });
      const text = shown.find(menu => menu.prompt === 'lyrics text');
      expect(menuKeys(text).length).to.be.at.most(15);
      expect(text.entries.find(entry => entry.caption === 'pulse')).to.include({ key: null });
    });

    it('lists presets by name alone, describing one with its screenshot in the info window with i', async () => {
      const thumbs = path.join(runtime, 'thumbs');
      config.set('paths.thumbnails', thumbs);
      await fs.outputFile(path.join(thumbs, 'visualizer-ring.jpg'), 'jpeg');
      config.set('visualizer.presets', { calm: { opacity: 0.3 } });
      picks = ['load preset ▸', { inspect: 'ring' }, { inspect: 'wave' }, 'wave', null, null, null];
      await open().open({ page: 'visualizer' });
      const [grid, ring, wave, tried, back] = shown.filter(menu => menu.prompt === 'load');
      // No screenshots or descriptions in the buttons, however many presets have one
      for (const menu of [grid, back]) {
        expect(menu.entries.filter(item => !item.target && (item.image || item.detail))).to.deep.equal([]);
        expect(menu.title).to.equal('visualizer  ›  presets');
      }
      expect(grid.message).to.include('i describes the one under the cursor');
      // With i: the screenshot as a tall banner, the description and summary, the cursor kept on it
      expect(ring).to.include({ title: 'visualizer  ›  presets  ›  ring', preview: path.join(thumbs, 'visualizer-ring.jpg'), banner: 'tall', selected: grid.entries.indexOf(entryOf(grid, 'ring')) });
      expect(ring.message).to.include('<b>ring</b>  A ring of bars in the middle').and.include('radial (center)');
      expect(wave).to.not.have.property('preview');
      expect(wave.message).to.include('No screenshot yet');
      // A pick while inspecting tries it and keeps describing what is tried, the cursor following past keep
      expect(requests).to.deep.equal([{ preset: 'wave' }, { preset: null }]);
      expect(tried.title).to.equal('visualizer  ›  presets  ›  wave');
      expect(tried.selected).to.equal(tried.entries.indexOf(entryOf(tried, 'wave')));
    });

    it('on the rofi fork gives every preset its description as details and its screenshot as the banner, without i', async () => {
      const thumbs = path.join(runtime, 'thumbs');
      config.set('paths.thumbnails', thumbs);
      await fs.outputFile(path.join(thumbs, 'visualizer-ring.jpg'), 'jpeg');
      picks = ['load preset ▸', 'wave', 'ring', null, null, null];
      await open({ fork: true }).open({ page: 'visualizer' });
      const [grid, tried, ring] = shown.filter(menu => menu.prompt === 'load');
      expect(grid.keys).to.not.include('i');
      expect(grid.message).to.not.include('i describes');
      expect(entryOf(grid, 'ring')).to.include({ preview: path.join(thumbs, 'visualizer-ring.jpg') });
      expect(entryOf(grid, 'ring').about).to.include('A ring of bars in the middle').and.include('radial (center)');
      // No screenshot yet: a placeholder the size of one, so the window keeps its size
      expect(entryOf(grid, 'wave')).to.include({ preview: NO_SHOT });
      expect(entryOf(grid, 'wave').about).to.include('No screenshot yet');
      expect(entryOf(tried, 'keep').about).to.include('keeps wave');
      expect(grid).to.include({ crumb: 'presets' });
      // The buttons above the presets show the one in force: none, wave (no screenshot yet), then ring
      expect([grid, tried, ring].map(item => item.preview)).to.deep.equal([NO_SHOT, NO_SHOT, path.join(thumbs, 'visualizer-ring.jpg')]);
    });

    // A swirl look's i also says how its cover moves and what the long look at it showed
    it('shows how a look\'s cover moves and its notes with i', async () => {
      config.set('paths.thumbnails', path.join(runtime, 'empty'));
      picks = ['load preset ▸', { key: 't' }, 'panel left ▸', { inspect: 'lyrics-blurred-soft' }, null, null, null, null];
      await open().open({ page: 'visualizer' });
      const soft = shown.filter(menu => menu.prompt === 'load')[3];
      expect(soft.title).to.equal('visualizer  ›  presets  ›  lyrics-blurred-soft');
      expect(soft.message).to.include('CSS swirl (Sunamu\'s, full-resolution cover): layers 2x the screen, brightness 0.75')
        .and.include('blur 50px').and.include('Seen over 80 s on 1440p').and.include('The top pick.');
    });

    it('goes back along the breadcrumbs: a crumb closes every menu after it, its own draws it again', async () => {
      // visualizer > customize > visualizer 1 > colors: a click on customize (crumb 1), then on its own crumb, then out
      picks = ['customize ▸', 'visualizer 1 ▸', 'colors ▸', { crumb: 1 }, { crumb: 1 }, null, null];
      await open({ fork: true }).open({ page: 'visualizer' });
      expect(shown.map(menu => menu.prompt)).to.deep.equal(['visualizer', 'customize', 'visualizer 1', 'colors', 'customize', 'customize', 'visualizer']);
      expect(shown[3].path).to.deep.equal(['visualizer', 'customize', 'visualizer 1', 'colors']);
      expect(shown[4].path).to.deep.equal(['visualizer', 'customize']);
      expect(requests).to.deep.equal([]);
    });

    it('steps a setting in place with Left and Right, drawing the menu again on the same button', async () => {
      picks = ['customize ▸', 'visualizer 1 ▸', { stepOn: 'opacity ▸', step: 1 }, { stepOn: 'amplify ▸', step: -1 }, { stepOn: 'module ▸', step: 1 }, null, null, null];
      await open({ fork: true }).open({ page: 'visualizer' });
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'main', changes: { opacity: 0.9 } } },
        { visualizer_set: { instance: 'main', changes: { bars: { amplify: 275 } } } },
        { visualizer_set: { instance: 'main', changes: { module: 'graph' } } }
      ]);
      const slots = shown.filter(menu => menu.prompt === 'visualizer 1');
      expect(slots.map(menu => menu.selected)).to.deep.equal([undefined, 2, 3, 1]);
      expect(buttons(slots[1])).to.include('opacity 0.9');
    });

    it('sets the word being sung\'s look and its effects in the words menu from sleeve 0.77.0, and the line\'s own color', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', lyrics_word_effects: 'trail', style: { '--lyrics-word-scale': 1.1 } } }]);
      picks = ['customize ▸', 'lyrics ▸', 'line color ▸', 'gold', 'words ▸', 'word color ▸', 'twilight', 'word glow ▸', 'strong',
        { stepOn: 'word size ▸', step: 1 }, { stepOn: 'word lift ▸', step: 1 }, 'effects ▸', 'pulse', 'trail', 'none', null, null, null, null, null];
      await open({ sleeveVersion: async () => '0.77.0', fork: true }).open({ page: 'visualizer' });
      const words = shown.find(menu => menu.prompt === 'words');
      expect(words.entries.map(entry => entry.key)).to.deep.equal(['w', 'e', 'x', 's', 'f', 'c', 'g', 'o', 'u']);
      expect(words.entries.filter(entry => entry.disabled)).to.be.empty;
      // A size the config holds as a number shows as the choice it is, and the effects as they are on
      expect(buttons(words)).to.include.members(['word glow none', 'word size 1.1', 'word lift none', 'effects trail']);
      expect(words.title).to.deep.equal(crumbs('customize', 'lyrics', 'words'));
      // Opened with trail alone on
      const effects = shown.find(menu => menu.prompt === 'effects');
      expect(effects.entries.map(entry => entry.label)).to.deep.equal(['none', 'pulse', 'ripple', 'wave', 'swell', 'spotlight', 'bounce', 'rise', 'trail', 'flicker', 'jitter', 'type', 'focus']);
      expect(effects.entries.filter(entry => entry.active).map(entry => entry.label)).to.deep.equal(['trail']);
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-current-color': '#ffd166' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-word-color': '135deg #a18cd1 #fbc2eb' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-word-glow': '16px' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-word-scale': '1.15' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-word-lift': '0.03em' } } } } },
        // pulse joins trail in sleeve's order; picking trail turns it off, leaving pulse; none turns all off
        { visualizer_set: { instance: 'page', changes: { sleeve: { lyrics_word_effects: 'pulse trail' } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { lyrics_word_effects: 'pulse' } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { lyrics_word_effects: 'none' } } } }
      ]);
    });

    it('leaves the word options disabled for a sleeve before them, saying which it needs', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full' } }]);
      picks = ['customize ▸', 'lyrics ▸', { stepOn: 'words ▸', step: 1 }, 'words ▸', null, null, null, null];
      await open({ sleeveVersion: async () => '0.67.4', fork: true }).open({ page: 'visualizer' });
      const lyrics = shown.find(menu => menu.prompt === 'lyrics');
      expect(entryOf(lyrics, 'words ▸').disabled).to.not.equal(true);
      expect(entryOf(lyrics, 'line color ▸')).to.include({ disabled: true, about: 'needs sleeve 0.77.0 or later (found 0.67.4)' });
      const words = shown.find(menu => menu.prompt === 'words');
      expect(entryOf(words, 'style ▸').disabled).to.not.equal(true);
      expect(entryOf(words, 'ease ▸')).to.include({ disabled: true, about: 'needs sleeve 0.69.0 or later (found 0.67.4)' });
      expect(entryOf(words, 'sung color ▸')).to.include({ disabled: true });
      expect(entryOf(words, 'effects ▸')).to.include({ disabled: true, about: 'needs sleeve 0.77.0 or later (found 0.67.4)' });
      // The step went to the next style
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'page', changes: { sleeve: { lyrics_words: 'word' } } } }]);
    });

    it('offers gradient lyric colors from sleeve 0.76.0, with swatches, and says which sleeve they need before it', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', style: { '--lyrics-color': '#ffd166' } } }]);
      picks = ['customize ▸', 'lyrics ▸', 'text color ▸', 'sunset', 'coming color ▸', 'ocean', 'words ▸', 'sung color ▸', 'twilight', null, { stepOn: 'text color ▸', step: -1 }, null, null, null];
      await open({ sleeveVersion: async () => '0.76.0', fork: true }).open({ page: 'visualizer' });
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-color': '#ff9a8b #ff6a88 #ff99ac' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-color-coming': '#89f7fe #66a6ff' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-sung-color': '135deg #a18cd1 #fbc2eb' } } } } },
        // The look still holds gold (the fake daemon keeps no change), so a step down goes to lime, the color before it
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-color': '#d2f58a' } } } } }
      ]);
      const textMenu = shown.find(menu => menu.prompt === 'text color');
      const labels = textMenu.entries.map(entry => entry.label);
      expect(labels.slice(0, 3)).to.deep.equal(['auto', 'wallpaper', 'white']);
      expect(labels).to.include.members(['gold', 'sunset', 'rainbow']);
      const sunset = textMenu.entries.find(entry => entry.label === 'sunset');
      expect(sunset.icon.match(/\u2588/g)).to.have.length(4);
      expect(sunset.icon).to.include('foreground="#ff9a8b"').and.include('foreground="#ff99ac"');
      expect(sunset.about).to.include('#ff9a8b #ff6a88 #ff99ac');
      expect(textMenu.entries.find(entry => entry.label === 'gold').icon).to.equal('<span foreground="#ffd166">\u25cf</span>');
      expect(textMenu.entries.find(entry => entry.label === 'auto').icon).to.not.include('<span');
      // Before 0.76.0: the solid colors alone, and the button says what gradients need
      shown.length = 0;
      picks = ['customize ▸', 'lyrics ▸', 'text color ▸', null, null, null, null];
      await open({ sleeveVersion: async () => '0.74.0', fork: true }).open({ page: 'visualizer' });
      expect(shown.find(menu => menu.prompt === 'text color').entries.map(entry => entry.label)).to.not.include('sunset');
      expect(entryOf(shown.find(menu => menu.prompt === 'lyrics'), 'text color ▸').about).to.include('Gradients need sleeve 0.76.0 or later.');
    });

    it('draws a color swatch: a dot for one color, blocks along a gradient\'s stops, nothing for auto', () => {
      expect(colorSwatch('#ffffff')).to.equal('<span foreground="#ffffff">\u25cf</span>');
      expect(colorSwatch('90deg #000000 #ffffff', 3)).to.equal(['#000000', '#808080', '#ffffff'].map(color => `<span foreground="${color}">\u2588</span>`).join(''));
      expect(colorSwatch('#ff0000 #00ff00 #0000ff', 5)).to.equal(['#ff0000', '#808000', '#00ff00', '#008080', '#0000ff'].map(color => `<span foreground="${color}">\u2588</span>`).join(''));
      expect(colorSwatch('auto')).to.equal(null);
    });

    it('picks the look\'s wallpaper under customize: none, my playlist, or a wallpaper preset', async () => {
      config.set('display.wallpapers', { 'stormy videos': { kind: 'video', tag: ['storm'] } });
      picks = ['customize ▸', 'wallpaper ▸', '3 star videos', 'wallpaper ▸', 'disabled', 'wallpaper ▸', 'disabled', null, null];
      await open().open({ page: 'visualizer' });
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: '@look', changes: { wallpaper: '3 star videos' } } },
        { visualizer_set: { instance: '@look', changes: { wallpaper: false } } }
      ]);
      const choices = shown.find(menu => menu.prompt === 'wallpaper');
      expect(choices.entries.map(entry => entry.label)).to.deep.equal(['disabled', 'my playlist', 'all videos', 'all images', '3 star videos', '3 star images', 'all videos 60s', 'stormy videos']);
      expect(choices.entries.find(entry => entry.active).label).to.equal('my playlist');
      const customizes = shown.filter(menu => menu.prompt === 'customize');
      expect(customizes.map(menu => menu.entries.find(entry => entry.key === 'w').detail)).to.deep.equal(['my playlist', '3 star videos', 'disabled', 'disabled']);
      // A stopped wallpaper says so
      shown.length = 0;
      display.control.state = sinon.stub().callsFake(async () => ({ monitors, visualizer: vis, wallpaper: false }));
      picks = ['customize ▸', null, null];
      await open().open({ page: 'visualizer' });
      expect(shown.find(menu => menu.prompt === 'customize').entries[0].detail).to.equal('stopped');
    });

    it('saves a changed look under a new name in the file, keeping its comments, and switches to it', async () => {
      vis.live = { main: { opacity: 0.5 } };
      asked.answer = 'evening';
      picks = ['save preset ▸', null];
      await open().open({ page: 'visualizer' });
      expect(asked).to.deep.equal(['save preset']);
      expect(await fs.readFile(configFile, 'utf8')).to.equal(
        'visualizer:\n  enabled: true     # kept\n  bars: { amplify: 300 }\n  presets:\n    evening:\n      opacity: 0.5\n');
      expect(requests).to.deep.equal([{ reload_config: true, visualizer_reset: true, preset: 'evening' }]);
    });

    it('takes the name typed in the open menu on the rofi fork nh.47, with no text prompt', async () => {
      const typing = Object.assign(menu => command.view(menu), { typing: true });
      vis.live = { main: { opacity: 0.5 } };
      let offered;
      // A name that is no name is faded and does nothing; a new one is first and saves
      picks = ['save preset ▸', menu => { menu.input('no good'); offered = menu.entries[0]; return 0; },
        menu => { expect(menu.input('morning')).to.equal(0); return 0; }, null];
      await open({ view: typing }).open({ page: 'visualizer' });
      expect(asked).to.deep.equal([]);
      expect(offered).to.include({ label: 'no good', caption: 'no good', detail: 'not a name', disabled: true });
      const menu = shown.find(item => item.prompt === 'save preset');
      expect(menu.keys).to.equal(undefined);
      expect(menu.entries.every(entry => !entry.key)).to.equal(true);
      expect(requests).to.deep.equal([{ reload_config: true, visualizer_reset: true, preset: 'morning' }]);
      expect(YAML.parse(await fs.readFile(configFile, 'utf8')).visualizer.presets.morning).to.deep.equal({ opacity: 0.5 });
    });

    it('saves only with changes, offering the preset in force and the saved ones to replace', async () => {
      // Nothing changed: the button does nothing
      picks = ['save preset ▸', null];
      await open().open({ page: 'visualizer' });
      expect(asked).to.deep.equal([]);

      await fs.appendFile(configFile, '  presets:\n    calm:\n      opacity: 0.3\n    evening:\n      opacity: 0.5\n');
      config.set('visualizer.presets', { calm: { opacity: 0.3 }, evening: { opacity: 0.5 } });
      vis.preset = 'ring';
      vis.live = { ring: { opacity: 0.6 } };
      // Picked from the list: replaced without asking again
      asked.answer = { text: 'calm', picked: true };
      picks = ['save preset ▸', null];
      await open().open({ page: 'visualizer' });
      expect(asked.choices).to.deep.equal(['ring', 'calm', 'evening']);
      expect(shown.find(item => item.prompt === 'replace?')).to.equal(undefined);
      expect(requests.at(-1)).to.deep.equal({ reload_config: true, visualizer_reset: true, preset: 'calm' });
      const saved = YAML.parse(await fs.readFile(configFile, 'utf8')).visualizer.presets;
      expect(saved.calm.instances[0]).to.include({ name: 'ring', module: 'radial', opacity: 0.6 });
      expect(saved.evening).to.deep.equal({ opacity: 0.5 });
    });

    it('asks before replacing a preset picked in the open menu while other text was typed', async () => {
      const typing = Object.assign(menu => command.view(menu), { typing: true });
      vis.preset = 'ring';
      vis.live = { ring: { opacity: 0.6 } };
      // Enter before the entries for the typed text were drawn: the first row, the preset in force, is picked
      picks = ['save preset ▸', menu => { menu.input('tes'); return menu.entries.findIndex(entry => entry.name === 'ring'); }, 'keep it', null];
      await open({ view: typing }).open({ page: 'visualizer' });
      expect(shown.find(item => item.prompt === 'replace?').title).to.equal('visualizer  ›  save preset  ›  ring');
      expect(requests).to.deep.equal([]);
    });

    it('asks before replacing a preset whose name was typed, and rejects a bad name', async () => {
      vis.live = { main: { opacity: 0.5 } };
      asked.answer = 'ring';
      picks = ['save preset ▸', 'keep it', null];
      await open().open({ page: 'visualizer' });
      expect(requests).to.deep.equal([]);
      expect(shown.find(item => item.prompt === 'replace?').title).to.equal('visualizer  ›  save preset  ›  ring');

      asked.answer = 'my look';
      picks = ['save preset ▸', null];
      await open().open({ page: 'visualizer' });
      expect(notifications.at(-1).at(-1)).to.include('A preset name is letters, digits, - and _, not "my look"');
    });

    it('deletes a saved preset from the preset menu with x, after a confirmation', async () => {
      await fs.appendFile(configFile, '  presets:\n    evening:\n      opacity: 0.5\n');
      config.set('visualizer', { enabled: true, bars: { amplify: 300 }, presets: { evening: { opacity: 0.5 } } });
      picks = ['load preset ▸', { key: 'x' }, 'evening', 'keep it', 'load preset ▸', { key: 'x' }, 'evening', 'delete', null];
      await open().open({ page: 'visualizer' });
      const presetMenu = shown.find(menu => menu.prompt === 'load');
      expect(presetMenu.keys).to.deep.equal(['q', 'i', 'x', '0', '1', '2', '3']);
      const deleting = shown.find(menu => menu.prompt === 'delete preset');
      expect(deleting.title).to.equal('visualizer  ›  presets  ›  delete');
      expect(deleting.entries.map(entry => entry.label)).to.deep.equal(['evening']);
      expect(await fs.readFile(configFile, 'utf8')).to.equal('visualizer:\n  enabled: true     # kept\n  bars: { amplify: 300 }\n');
      expect(requests).to.deep.equal([{ reload_config: true }]);
    });

    it('offers projectM its frame rate and preset time instead of GLava\'s controls', async () => {
      config.set('visualizer', { enabled: true, instances: [{ name: 'main', engine: 'projectm' }] });
      picks = ['customize ▸', 'projectM ▸', 'fps ▸', '24', null, null, null, null];
      await open().open({ page: 'visualizer' });
      expect(entryOf(shown.find(menu => menu.prompt === 'customize'), 'projectM ▸').detail).to.equal('bottom');
      const slot = shown.find(menu => menu.prompt === 'projectM');
      expect(buttons(slot)).to.deep.equal(['projectM enabled', 'fps 30', 'preset time 30s each', 'opacity 1', 'region anchored bottom']);
      expect(slot.status).to.deep.equal(['preset  <b>none</b>']);
      expect(requests[0]).to.deep.equal({ visualizer_set: { instance: 'main', changes: { projectm: { fps: 24 } } } });
    });

    it('steps through a running milkglass\'s presets and keeps one', async () => {
      config.set('visualizer', { enabled: true, instances: [{ name: 'main', engine: 'projectm' }] });
      const running = projectm => { stateMonitors = [{ name: 'DP-1', visualizers: [{ instance: 'main', running: true, projectm }] }]; };
      let stateMonitors;
      const menu = open();
      const state = menu.control.state.bind(menu.control);
      menu.control.state = async () => ({ ...await state(), monitors: stateMonitors });
      running({ preset: 'Swirl & <Co>', locked: false });
      picks = ['customize ▸', 'projectM ▸', 'next preset', 'previous preset', 'stay on preset', null, null, null];
      await menu.open({ page: 'visualizer' });
      const slot = shown.find(item => item.prompt === 'projectM');
      expect(entryOf(slot, 'next preset').about).to.equal('showing Swirl &amp; &lt;Co&gt;');
      expect(entryOf(slot, 'stay on preset').active).to.equal(false);
      expect(requests).to.deep.equal(['next', 'previous', 'lock'].map(command => ({ projectm: { instance: 'main', command } })));
      running({ preset: null, locked: true });
      requests.length = 0;
      picks = ['customize ▸', 'projectM ▸', 'stay on preset', null, null, null];
      await menu.open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ projectm: { instance: 'main', command: 'unlock' } }]);
      // No ratings from a milkglass before 0.2.0
      expect(slot.entries.map(entry => entry.label)).to.not.include.any.members(['skip preset', 'rate 1', 'undo rating']);

      running({ preset: 'Swirl', file: '/p/Swirl.milk', locked: false, rating: 2, undo: true });
      requests.length = 0;
      shown.length = 0;
      picks = ['customize ▸', 'projectM ▸', 'rate 3', 'rate 2', 'skip preset', 'undo rating', null, null, null];
      await menu.open({ page: 'visualizer' });
      const rated = shown.find(item => item.prompt === 'projectM');
      expect(['rate 1', 'rate 2', 'rate 3'].map(label => entryOf(rated, label).active)).to.deep.equal([false, true, false]);
      // Every button has a key, and no two the same
      const keys = rated.entries.map(entry => entry.key);
      expect(new Set(keys).size).to.equal(keys.length);
      expect(keys.length).to.be.below(15);
      expect(rated.entries.map(entry => entry.label)).to.not.include('look ▸');
      const file = '/p/Swirl.milk';
      expect(requests.map(request => request.projectm)).to.deep.equal([
        { instance: 'main', command: 'rate', rating: 3, file }, { instance: 'main', command: 'rate', rating: null, file },
        { instance: 'main', command: 'rate', rating: 0, file }, { instance: 'main', command: 'undo' }
      ]);
    });

    it('plays a playlist of a milkglass 0.16, and goes on to its next preset', async () => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-lists-'));
      const data = process.env.XDG_DATA_HOME;
      process.env.XDG_DATA_HOME = root;
      config.set('visualizer', { enabled: true, instances: [{ name: 'main', engine: 'projectm' }] });
      const menu = open();
      const state = menu.control.state.bind(menu.control);
      const projectm = { preset: 'a', file: '/p/a.milk', locked: false, rating: null, looks: true, plays: true };
      menu.control.state = async () => ({ ...await state(), monitors: [{ name: 'DP-1', visualizers: [{ instance: 'main', running: true, projectm }] }] });
      const changes = [];
      menu.changeVisualizer = async (instance, change) => { changes.push(change); return {}; };
      const sent = () => requests.filter(request => request.projectm).map(request => request.projectm);
      try {
        // None made yet
        picks = ['customize ▸', 'projectM ▸', 'look ▸', 'playlist ▸', null, null, null, null];
        await menu.open({ page: 'visualizer' });
        expect(shown.some(item => item.prompt === 'playlist')).to.equal(false);
        await fs.outputFile(path.join(root, 'milkglass/playlists/night'), '# mine\ncolor:dark\n rated>=4\n+/p/a.milk\n-/p/b.milk\n');
        await fs.outputFile(path.join(root, 'milkglass/playlists/.new.1'), 'calm\n');
        shown.length = 0;
        picks = ['customize ▸', 'projectM ▸', 'look ▸', 'playlist ▸', 'every preset', 'night', () => { projectm.locked = true; return null; }, 'playlist ▸', 'night', null, null, null, null, null];
        await menu.open({ page: 'visualizer' });
        const page = shown.find(item => item.prompt === 'playlist');
        expect(page.entries.map(entry => entry.label)).to.deep.equal(['every preset', 'night']);
        expect(entryOf(page, 'every preset').active).to.equal(true);
        expect(entryOf(page, 'night').about).to.equal('color:dark rated&gt;=4; 1 put in by hand');
        expect(changes).to.deep.equal([{ projectm: { playlist: 'night' } }, { projectm: { playlist: 'night' } }]);
        // A locked preset stays
        expect(sent()).to.deep.equal([{ instance: 'main', command: 'next' }]);
      } finally {
        if (data === undefined) delete process.env.XDG_DATA_HOME;
        else process.env.XDG_DATA_HOME = data;
        await fs.remove(root);
      }
    });

    it('sets how a milkglass 0.3 draws, and picks a preset from its folder', async () => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-milk-'));
      const file = path.join(root, 'Dancer', 'Blob.milk');
      await fs.outputFile(file, '');
      config.set('visualizer', { enabled: true, instances: [{ name: 'main', engine: 'projectm', projectm: { preset_path: root } }] });
      const menu = open();
      const state = menu.control.state.bind(menu.control);
      const projectm = { preset: 'Blob', file, locked: false, rating: 2, undo: true, looks: true, scales: true, deals: true, retries: true };
      let live;
      menu.control.state = async () => {
        const now = await state();
        return { ...now, ...(live ? { visualizer: { ...now.visualizer, live } } : {}), monitors: [{ name: 'DP-1', visualizers: [{ instance: 'main', running: true, projectm }] }] };
      };
      const changes = [];
      menu.changeVisualizer = async (instance, change) => { changes.push(change); return {}; };
      try {
        picks = ['customize ▸', 'projectM ▸', 'look ▸', 'tint from', 'see-through ▸', '0.5', null, 'scale ▸', '0.75', null, 'rated ▸', '2', 'looks ▸', 'any', '-flashing', 'calm', () => { live = { main: { projectm: { traits: ['-flashing'] } } }; return null; }, 'looks ▸', 'calm', 'flashing', '-flashing', 'any', null, 'match colors', 'ripples', 'deal slow ones again', null,
          'pick preset ▸', 'Dancer', 'Blob', 'only this folder', null, null, null, null, null];
        await menu.open({ page: 'visualizer' });
        expect(changes).to.deep.equal([
          { palette: { source: 'cover' } }, { projectm: { transparency: 0.5 } }, { projectm: { scale: 0.75 } }, { projectm: { min_rating: 2 } },
          { projectm: { traits: [] } }, { projectm: { traits: [] } }, { projectm: { traits: ['-flashing', 'calm'] } }, { projectm: { traits: ['-flashing', 'calm'] } },
          { projectm: { traits: ['flashing'] } }, { projectm: { traits: [] } }, { projectm: { traits: [] } }, { projectm: { match_colors: true } }, { projectm: { pointer: 'off' } }, { projectm: { folders: ['Dancer'] } }
        ]);
        expect(requests.filter(request => request.projectm).map(request => request.projectm)).to.deep.equal([{ instance: 'main', command: 'retry-slow' }, { instance: 'main', command: 'preset', file, monitor: 'DP-1' }]);
        const slot = shown.find(item => item.prompt === 'projectM');
        const keys = slot.entries.map(entry => entry.key);
        expect(new Set(keys).size).to.equal(keys.length);
        // Escape and q take the last of rofi's 16
        expect(keys.length).to.be.below(15);
        expect(entryOf(shown.find(item => item.prompt === 'preset'), 'Blob').active).to.equal(true);
        // By the name milkglass gave it
        const data = process.env.XDG_DATA_HOME;
        process.env.XDG_DATA_HOME = path.join(root, 'data');
        await fs.outputFile(path.join(root, 'data/milkglass/names'), `0123456789abcdef\tGoo: Blob\t${file}\n`);
        try {
          picks = ['customize ▸', 'projectM ▸', 'pick preset ▸', 'Dancer', null, null, null, null, null];
          shown.length = 0;
          await menu.open({ page: 'visualizer' });
          expect(entryOf(shown.find(item => item.prompt === 'preset'), 'Goo: Blob').active).to.equal(true);
        } finally {
          if (data === undefined) delete process.env.XDG_DATA_HOME;
          else process.env.XDG_DATA_HOME = data;
        }
        // On the fork, with the picture milkglass took of it, or the stand-in
        menu.forkOption = true;
        picks = ['customize ▸', 'projectM ▸', 'pick preset ▸', 'Dancer', null, null, null, null, null];
        shown.length = 0;
        await menu.open({ page: 'visualizer' });
        expect(entryOf(shown.find(item => item.prompt === 'preset'), 'Blob').preview).to.equal(NO_SHOT);
      } finally {
        await fs.remove(root);
      }
    });

    it('gives each of several instances its own menu under customize, which Escape leaves', async () => {
      vis.instances = ['low', 'ring'];
      config.set('visualizer.instances', [{ name: 'low' }, { name: 'ring', module: 'radial' }]);
      picks = ['customize ▸', 'visualizer 2 ▸', 'module ▸', 'wave', null, 'visualizer 1 ▸', null, null, null];
      await open().open({ page: 'visualizer' });
      expect(shown[1].entries.slice(5, 7).map(entry => entry.detail)).to.deep.equal(['bars · bottom', 'radial · bottom']);
      expect(shown[2].title).to.equal('visualizer  ›  customize  ›  visualizer 2');
      expect(buttons(shown[2])).to.deep.equal(['visualizer 2 enabled', 'module radial', 'opacity 0.8', 'amplify 300', 'region anchored bottom', 'colors fixed colors']);
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'ring', changes: { module: 'wave' } } }]);
      expect(shown.map(menu => menu.prompt)).to.deep.equal(['visualizer', 'customize', 'visualizer 2', 'module', 'visualizer 2', 'customize', 'visualizer 1', 'customize', 'visualizer']);
    });

    it('hides and shows one instance of several, leaving the others and the visualizer on', async () => {
      vis.instances = ['lyrics', 'ring'];
      config.set('visualizer.instances', [{ name: 'lyrics', engine: 'sleeve' }, { name: 'ring', module: 'radial' }]);
      picks = ['customize ▸', 'visualizer 1 ▸', 'disable', null, 'visualizer 1 ▸', 'enable', null, null, null];
      await open().open({ page: 'visualizer' });
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'ring', changes: { visible: false } } },
        { visualizer_set: { instance: 'ring', changes: { visible: true } } }
      ]);
      const slot = shown.filter(menu => menu.prompt === 'visualizer 1');
      expect(buttons(slot[1])).to.deep.equal(['visualizer 1 disabled']);
      expect(entryOf(shown.filter(menu => menu.prompt === 'customize')[1], 'visualizer 1 ▸').detail).to.equal('disabled');
      expect(vis.enabled).to.equal(true);
    });

    it('adds an instance for an empty slot, named for it, and moves it by region or anchor', async () => {
      picks = ['customize ▸', 'visualizer 2 ▸', 'enable', 'region ▸', 'right half', 'region ▸', 'anchored top', null, null, null];
      await open().open({ page: 'visualizer' });
      expect(requests[0].visualizer_set.instance).to.equal('visualizer-2');
      expect(requests[0].visualizer_set.changes).to.include({ engine: 'glava', module: 'radial', visible: true });
      expect(requests.slice(1)).to.deep.equal([
        { visualizer_set: { instance: 'visualizer-2', changes: { rect: { x: '50%', y: 0, width: '50%', height: '100%' } } } },
        { visualizer_set: { instance: 'visualizer-2', changes: { rect: null, placement: { anchor: 'top' } } } }
      ]);
      const slot = shown.filter(menu => menu.prompt === 'visualizer 2');
      expect(buttons(slot[1])).to.deep.equal(['visualizer 2 enabled', 'module radial', 'opacity 0.8', 'amplify 300', 'region center', 'colors wall vivid']);
      expect(buttons(slot[2])).to.include('region right half');
      expect(entryOf(shown.findLast(menu => menu.prompt === 'customize'), 'visualizer 2 ▸').detail).to.equal('radial · top');
    });

    describe('every customize slot, button and choice', function () {
      // Each walk draws every menu of a look, over a second alone; a loaded machine took it past mocha's 2 s
      this.timeout(10000);
      // The looks walked: GLava alone (the other slots empty, to be added), and sleeve, projectM and two GLava
      // instances, on a sleeve with every word option (0.77.0) and on one with none of them
      const LOOKS = {
        'GLava alone': { instances: null, sleeve: '0.69.0' },
        'sleeve, projectM and GLava': {
          instances: [
            { name: 'page', engine: 'sleeve', sleeve: { background: 'cover', now: 'full', lyrics_area: '33%x100%+0+0' } },
            { name: 'milk', engine: 'projectm' }, { name: 'main' }, { name: 'ring', module: 'radial', placement: { anchor: 'top' } }
          ],
          sleeve: '0.77.0'
        },
        'an older sleeve': { instances: [{ name: 'page', engine: 'sleeve', sleeve: { now: 'minimal' } }], sleeve: '0.66.0' }
      };

      const setLook = look => {
        if (look.instances) {
          config.set('visualizer.instances', look.instances);
          vis.instances = look.instances.map(item => item.name);
        }
      };

      // Walks one slot: every button of its menu in turn, and under each every choice it opens, re-entering a pick
      // menu (which goes back after one pick) until each of its choices was sent, and so on down nested menus (the
      // module settings menu's pick and step menus). Resolves to what was seen.
      async function walkSlot(look, slotLabel) {
        setLook(look);
        const seen = { buttons: [], leaves: {} };
        let buttons = null;
        let button = null;
        // The menus open under the button, outermost first: { key, remaining labels, via: the ▸ label being walked }
        const stack = [];
        // Shown menu key (or the slot menu, null): the frames above it whose walk ended are closed
        const settle = key => {
          while (stack.length && stack.at(-1).key !== key && stack.at(-1).remaining.length === 0 && !stack.at(-1).via) {
            stack.pop();
            if (stack.length) stack.at(-1).via = null;
          }
        };
        const view = menu => {
          shown.push(menu);
          noteUndescribed(menu);
          if (shown.length > 5000) throw new Error(`walked too long: ${shown.slice(-6).map(item => item.id ?? item.prompt).join(' / ')}`);
          if (menu.prompt === 'visualizer') return seen.done ? { key: 'q' } : menu.entries.findIndex(entry => entry.label === 'customize ▸');
          if (menu.prompt === 'customize') {
            if (seen.done) return null;
            const index = menu.entries.findIndex(entry => entry.label === `${slotLabel} ▸`);
            if (index === -1) throw new Error(`no ${slotLabel} slot`);
            return index;
          }
          if (menu.id === undefined && menu.prompt === slotLabel) {
            // An empty slot is enabled first and its buttons read again; disable goes last, since it hides the rest
            if (!seen.enabled && menu.entries.some(entry => entry.label === 'enable')) {
              seen.enabled = true;
              seen.buttons.push('enable');
              return menu.entries.findIndex(entry => entry.label === 'enable');
            }
            if (!buttons) {
              const labels = menu.entries.filter(entry => !entry.disabled && entry.run !== undefined).map(entry => entry.label);
              buttons = [...labels.filter(label => label !== 'disable'), ...labels.filter(label => label === 'disable')];
            }
            settle(null);
            if (button && stack.length === 0) button = null;
            if (!button) {
              button = buttons.shift();
              if (!button) {
                seen.done = true;
                return null;
              }
              seen.buttons.push(button);
            }
            const index = menu.entries.findIndex(entry => entry.label === button);
            if (index === -1) {
              // An action that changed its own label (enable, disable): done
              button = null;
              return view(menu);
            }
            if (!button.endsWith(' ▸')) {
              button = null;
              return index;
            }
            return index;
          }
          // A choice menu under the button: each choice once, then back
          // The choice in force last, so the look ends as it began and later buttons see it (word ease needs words)
          const key = menu.id ?? menu.prompt;
          settle(key);
          let frame = stack.find(candidate => candidate.key === key);
          if (!frame) {
            frame = { key, via: null, remaining: [...menu.entries.filter(entry => !entry.active), ...menu.entries.filter(entry => entry.active)].map(entry => entry.label) };
            if (stack.length === 0) seen.leaves[button] ??= menu.entries.map(entry => entry.label);
            stack.push(frame);
          }
          // Its parent's choice opened it (this time)
          if (stack.indexOf(frame) > 0) stack[stack.indexOf(frame) - 1].child = true;
          // A menu of its own under one of this menu's choices is still being walked: that choice again
          // (unless it opened no menu of its own, or the menu drawn again no longer has it: then it is done)
          const via = menu.entries.findIndex(entry => entry.label === frame.via);
          if (frame.via && frame.child && via !== -1) {
            frame.child = false;
            return via;
          }
          // Its menu is not walked further: a choice that opened nothing this time
          if (frame.via) stack.splice(stack.indexOf(frame) + 1);
          frame.via = null;
          let next = frame.remaining.shift();
          // A label the menu drawn again no longer has (one that names its state) is passed over
          while (next !== undefined && !menu.entries.some(entry => entry.label === next)) next = frame.remaining.shift();
          if (next === undefined) {
            stack.splice(stack.indexOf(frame));
            if (stack.length) stack.at(-1).via = null;
            return null;
          }
          if (next.endsWith(' ▸')) Object.assign(frame, { via: next, child: false });
          return menu.entries.findIndex(entry => entry.label === next);
        };
        const command = new MenuCommand(config, db, silentLogger, {
          reloadVisualizer: false,
          display, rating, thumbnail, workspace, view, control: sendControl, ask, sleeveVersion: async () => look.sleeve, fork: true,
          // Every GLava button there is, whatever glava this machine has
          glavaVersion: async () => '1.43.0'
        });
        await command.open({ page: 'visualizer' });
        return seen;
      }

      for (const [name, look] of Object.entries(LOOKS)) {
        for (const slot of ['veil', 'lyrics', 'projectM', 'visualizer 1', 'visualizer 2']) {
          it(`${name}: ${slot}`, async () => {
            // Enabled first where it was empty, so its settings show too
            const seen = await walkSlot(look, slot);
            expect(notifications, notifications.map(item => item.join(' ')).join('\n')).to.be.empty;
            expect(requests.filter(request => request.refuse)).to.be.empty;
            // Every choice of every button that opens some was sent
            for (const [button, labels] of Object.entries(seen.leaves)) expect(labels, button).to.not.be.empty;
            expect(Object.keys(seen.leaves)).to.have.members(seen.buttons.filter(button => button.endsWith(' ▸')));
            // and the menus under a button's menu too: each of the module settings' pick and step menus
            const settings = shown.find(menu => menu.prompt === 'settings');
            if (seen.buttons.includes('settings ▸')) {
              expect(settings, slot).to.exist;
              for (const label of settings.entries.map(entry => entry.label).filter(label => label.endsWith(' ▸'))) {
                expect(shown.some(menu => menu.prompt.startsWith(label.slice(0, -2))), label).to.equal(true);
              }
            }
            // An empty slot turned on shows its own settings, not another slot's
            if (seen.buttons[0] === 'enable' && slot !== 'veil') expect(seen.buttons.length, slot).to.be.above(2);
            expect(requests.length, slot).to.be.at.least(slot === 'veil' ? 9 : 30);
            // Every button and choice says what it does
            for (const menu of shown.filter(item => item.entries)) {
              // h j k l move through the menu, so no button or menu key takes one
              expect([...(menu.keys ?? []), ...menu.entries.map(entry => entry.key)].filter(key => ['h', 'j', 'k', 'l'].includes(key)), menu.prompt).to.be.empty;
              // and no key is bound twice in one menu, where rofi would take only one of them
              const bound = [...(menu.keys ?? []), ...menu.entries.map(entry => entry.key)].filter(Boolean);
              expect(bound.filter((key, index) => bound.indexOf(key) !== index), `${menu.prompt}: ${bound.join(' ')}`).to.be.empty;
              // and no more than rofi's custom keys, past which runRofi refuses the menu
              expect(bound.length, `${menu.prompt}: ${bound.join(' ')}`).to.be.at.most(16);
              for (const entry of menu.entries) {
                const about = entry.about ?? '';
                expect(about || entry.detail || entry.caption, `${menu.prompt}: ${entry.label}`).to.be.a('string').and.not.empty;
              }
            }
          });
        }
      }

      it('steps every button that has a step with Left and Right, each sending a change the settings take', async () => {
        for (const look of Object.values(LOOKS)) {
          setLook(look);
          for (const slot of ['lyrics', 'projectM', 'visualizer 1']) {
            requests.length = 0;
            let stepped = null;
            let slotMenu = null;
            const queue = [];
            // Right then Left on each button with a step, the slot menu drawn again after each
            const stepper = menu => {
              slotMenu = menu;
              if (stepped === null) {
                for (const entry of menu.entries.filter(item => item.step && !item.disabled)) queue.push([entry.label, 1], [entry.label, -1]);
                stepped = queue.map(([label]) => label);
              }
              const next = queue.shift();
              if (!next) return null;
              picks.unshift(stepper);
              return { step: next[1], index: menu.entries.findIndex(entry => entry.label === next[0]) };
            };
            const enable = menu => {
              const index = menu.entries.findIndex(entry => entry.label === 'enable');
              return index === -1 ? stepper(menu) : index;
            };
            picks = ['customize ▸', `${slot} ▸`, enable, stepper, null, null];
            const command = open({ sleeveVersion: async () => look.sleeve, fork: true });
            await command.open({ page: 'visualizer' });
            expect(slotMenu, slot).to.not.equal(null);
            expect(notifications, notifications.map(item => item.join(' ')).join('\n')).to.be.empty;
            const changes = requests.filter(request => request.visualizer_set);
            expect(stepped, slot).to.not.be.empty;
            expect(changes.length, `${slot}: ${stepped.join(', ')}`).to.be.at.least(stepped.length);
          }
        }
      });
    });

    it('switches the veil and the lyrics within one sleeve page, hiding it only when both are off', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { background: 'cover', now: 'full', lyrics_area: '33%x100%+0+0' } }]);
      picks = ['customize ▸', 'veil ▸', 'neutral shade', 'disabled', null, 'lyrics ▸', 'disable', 'enable', null, null, null];
      await open().open({ page: 'visualizer' });
      const customize = shown.find(menu => menu.prompt === 'customize');
      expect(customize.entries.slice(2, 4).map(entry => entry.detail)).to.deep.equal(['cover', 'panel full']);
      const veil = shown.find(menu => menu.prompt === 'veil');
      expect(veil.entries.map(entry => entry.label)).to.deep.equal(['strength ▸', 'disabled', 'follows brightness', 'muting', 'neutral shade', 'rich tint',
        'complement tint', 'adaptive', 'deep shade', 'gentle shade', 'light shade', 'dark', 'black', 'cover blurred', 'cover flow', 'cover swirl', 'cover sharp',
        'cover slow-swirl', 'cover sunamu', 'cover sunamu-tinted', 'cover soft', 'cover soft-tinted', 'cover offset', 'cover vivid', 'cover sharp-tinted',
        'cover collage', 'cover collage-tinted', 'cover duotone', 'cover focus-pull', 'cover focus-trade', 'cover sharp-over-soft', 'cover sharp-in-haze', 'cover sharp-in-shadow', 'cover bokeh', 'cover focus-rim', 'cover focus-lens', 'cover focus-sweep', 'cover develop', 'artist blurred', 'artist sharp', 'artist swirl', 'artist flow']);
      expect(veil.entries.find(entry => entry.active)).to.equal(undefined);
      // The artist's pictures need sleeve 0.110.0; this one is older
      expect(veil.entries.find(entry => entry.label === 'artist sharp')).to.include({ disabled: true });
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'page', changes: { visible: true, sleeve: { background: 'neutral', cover: null } } } },
        // The lyrics are on: the page stays, see-through
        { visualizer_set: { instance: 'page', changes: { sleeve: { background: 'transparent' } } } },
        // The veil is off: the page hides with the lyrics
        { visualizer_set: { instance: 'page', changes: { sleeve: { lyrics_area: 'none', now: 'lyrics' }, visible: false } } },
        // Back as the preset has them
        { visualizer_set: { instance: 'page', changes: { visible: true, sleeve: { lyrics_area: '33%x100%+0+0', now: 'full' } } } }
      ]);
      expect(buttons(shown.filter(menu => menu.prompt === 'lyrics')[0])).to.deep.equal(['lyrics enabled', 'song panel full', 'align left', 'opacity 0.8', 'saved looks as preset', 'text size 1', 'text color auto', 'coming color auto', 'line color auto', 'glow none', 'words fill', 'lettering plain',
        'weights and fades 700', 'direction vertical', 'song fade normal', 'background none', 'background opacity 1', 'background edge hard', 'background corners square', 'backing plain', 'part opacity all 1']);
    });

    it('steps the veil\'s strength, and keeps it when another worked-out veil or cover is picked', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { background: 'rich@0.5', now: 'full', lyrics_area: '33%x100%+0+0' } }]);
      picks = ['customize ▸', 'veil ▸', { stepOn: 'strength ▸', step: 1 }, 'cover swirl', 'black', 'strength ▸', '0.2', null, null, null, null];
      await open({ fork: true }).open({ page: 'visualizer' });
      const veil = shown.find(menu => menu.prompt === 'veil');
      expect(veil.entries.find(entry => entry.active).label).to.equal('rich tint');
      expect(veil.entries[0].detail ?? veil.entries[0].caption).to.include('0.5');
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'page', changes: { sleeve: { background: 'rich@0.6' } } } },
        { visualizer_set: { instance: 'page', changes: { visible: true, sleeve: { background: 'cover@0.6', cover: 'swirl' } } } },
        // A fixed shade is its own alpha, which the strength then sets
        { visualizer_set: { instance: 'page', changes: { visible: true, sleeve: { background: '#000000e6', cover: null } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { background: '#00000033' } } } }
      ]);
    });

    it('sets the lyrics\' own background, text size, color and glow from the lyrics slot', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { background: 'cover', now: 'full', lyrics_area: '33%x100%+0+0', lyrics_background: 'cover@0.6', style: { '--lyrics-color': '#123456' } } }]);
      picks = ['customize ▸', 'lyrics ▸', 'background ▸', 'dark veil', 'text size ▸', '1.5', 'text color ▸', 'warm', 'glow ▸', 'soft', null, null, null];
      await open().open({ page: 'visualizer' });
      const lyrics = shown.find(menu => menu.prompt === 'lyrics');
      expect(buttons(lyrics)).to.include.members(['background faded cover', 'background opacity 0.6', 'text size 1', 'text color custom', 'coming color auto', 'glow none']);
      const background = shown.find(menu => menu.prompt === 'lyrics background');
      expect(background.entries.map(entry => entry.label)).to.deep.equal(['none', 'light shade', 'dark veil', 'deep veil', 'light veil', 'cover', 'faded cover', 'soft cover']);
      expect(background.entries.find(entry => entry.active).label).to.equal('faded cover');
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'page', changes: { sleeve: { lyrics_background: '#000000a0' } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-scale': '1.5' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-color': '#ffd8a8' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-current-glow': '6px' } } } } }
      ]);
    });

    it('sizes and places the song panel in its own menu, apart from the lyrics\' text size', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', style: { '--now-scale': 1.2, '--lyrics-scale': '1.5' } } }]);
      picks = ['customize ▸', 'lyrics ▸', 'song panel ▸', 'size ▸', '2', { stepOn: 'margin ▸', step: 1 }, { stepOn: 'position ▸', step: 1 }, null, null, null, null];
      await open({ fork: true }).open({ page: 'visualizer' });
      const panel = shown.find(menu => menu.prompt === 'song panel');
      expect(panel.entries.map(entry => entry.key)).to.deep.equal(['m', 'p', 's', 'g', 't', 'c', 'b', 'o']);
      // A size the config holds as a number still shows as the choice it is
      expect(buttons(panel)).to.deep.equal(['layout full', 'position top-left', 'size 1.2', 'margin normal', 'text default', 'cover default', 'backing none', 'opacity all 1']);
      // Two rows of four
      expect(panel.columns).to.equal(4);
      // The choices keep what the setting does in view
      expect(shown.find(menu => menu.prompt === 'panel size').message).to.include('<b>1.2</b>').and.include('The size of the whole song panel');
      expect(shown.find(menu => menu.prompt === 'panel size').entries.find(entry => entry.active).label).to.equal('1.2');
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--now-scale': '2' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--now-margin': '48px' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { now_position: 'top-center' } } } }
      ]);
      // The lyrics' own size is another button, untouched
      expect(buttons(shown.find(menu => menu.prompt === 'lyrics'))).to.include('text size 1.5');
      // The layout lyrics shows no panel: nothing to place or size
      shown.length = 0;
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'lyrics' } }]);
      picks = ['customize ▸', 'lyrics ▸', 'song panel ▸', null, null, null, null];
      await open({ fork: true }).open({ page: 'visualizer' });
      const bare = shown.find(menu => menu.prompt === 'song panel');
      expect(bare.entries.map(entry => Boolean(entry.disabled))).to.deep.equal([false, ...Array(7).fill(true)]);
      expect(entryOf(bare, 'size ▸').about).to.equal('The size of the whole song panel: its text, cover and progress together. The layout lyrics shows no panel');
    });

    it('fades and rounds the lyrics background from the lyrics slot, and leaves both disabled with no background', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', lyrics_background: '#000000d0', style: { '--lyrics-background-edge': '14%' } } }]);
      picks = ['customize ▸', 'lyrics ▸', 'edge ▸', 'fade out', 'corners ▸', 'pill', { stepOn: 'edge ▸', step: 1 }, { stepOn: 'corners ▸', step: -1 }, null, null, null];
      await open({ fork: true }).open({ page: 'visualizer' });
      const lyrics = shown.find(menu => menu.prompt === 'lyrics');
      expect(buttons(lyrics)).to.include.members(['background deep veil', 'background opacity 0.82', 'background edge wide', 'background corners square']);
      expect(shown.find(menu => menu.prompt === 'edge').entries.map(entry => entry.label)).to.deep.equal(['hard', 'soft', 'wide', 'very wide', 'fade out']);
      // The look keeps wide and square (the fake daemon takes no change), so the steps go from them
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-background-edge': '40%' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-background-radius': '64px' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-background-edge': '24%' } } } } },
        // Steps stop at the ends: down from square stays square
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-background-radius': '0px' } } } } }
      ]);
      shown.length = 0;
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full' } }]);
      picks = ['customize ▸', 'lyrics ▸', null, null, null];
      await open({ fork: true }).open({ page: 'visualizer' });
      const bare = shown.find(menu => menu.prompt === 'lyrics');
      expect(entryOf(bare, 'edge ▸')).to.include({ disabled: true, about: 'How the lyrics background fades in from each side: hard has a sharp border, fade out leaves only the middle. Pick a background first' });
      expect(entryOf(bare, 'corners ▸')).to.include({ disabled: true, step: undefined });
      expect(entryOf(bare, 'background opacity ▸')).to.include({ disabled: true, step: undefined });
    });

    it('sets an opacity for each part of the lyrics page and the song panel from sleeve 0.78.0, each stepped apart', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', style: { '--lyrics-past-opacity': '40%', '--now-cover-opacity': '0.5' } } }]);
      picks = ['customize ▸', 'lyrics ▸', 'part opacity ▸', 'glow ▸', '0.6', null, { stepOn: 'past lines ▸', step: 1 }, null, null, null, null];
      await open({ sleeveVersion: async () => '0.78.0', fork: true }).open({ page: 'visualizer' });
      const lyrics = shown.find(menu => menu.prompt === 'lyrics');
      expect(entryOf(lyrics, 'part opacity ▸').about).to.include('past lines 0.4');
      const parts = shown.find(menu => menu.prompt === 'opacity');
      expect(buttons(parts).slice(0, 6)).to.deep.equal(['lyrics 1', 'current line 1', 'coming lines 1', 'past lines 0.4', 'glow 1', 'page background 1']);
      // The later ones wait for sleeve 0.100.0, at sleeve's own value
      expect(entryOf(parts, 'translation ▸')).to.include({ caption: 'translation', detail: '0.75', disabled: true, about: 'needs sleeve 0.100.0 or later (found 0.78.0)' });
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-glow-opacity': '0.6' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-past-opacity': '0.5' } } } } }
      ]);

      shown.length = 0;
      requests.length = 0;
      picks = ['customize ▸', 'lyrics ▸', 'song panel ▸', 'opacity ▸', { stepOn: 'panel cover ▸', step: -1 }, null, null, null, null, null];
      await open({ sleeveVersion: async () => '0.78.0', fork: true }).open({ page: 'visualizer' });
      const panel = shown.find(menu => menu.prompt === 'opacity');
      expect(buttons(panel).slice(0, 3)).to.deep.equal(['song panel 1', 'panel cover 0.5', 'panel text 1']);
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--now-cover-opacity': '0.4' } } } } }]);

      // An older sleeve refuses the names: both stay in place, disabled
      shown.length = 0;
      picks = ['customize ▸', 'lyrics ▸', 'song panel ▸', null, null, null, null];
      await open({ sleeveVersion: async () => '0.77.4', fork: true }).open({ page: 'visualizer' });
      expect(entryOf(shown.find(menu => menu.prompt === 'lyrics'), 'part opacity ▸')).to.include({ disabled: true, about: 'needs sleeve 0.78.0 or later (found 0.77.4)' });
      expect(entryOf(shown.find(menu => menu.prompt === 'song panel'), 'opacity ▸')).to.include({ disabled: true, about: 'needs sleeve 0.78.0 or later (found 0.77.4)' });
    });

    it('styles the song panel from sleeve 0.80.0: sizes, colors, glow, weights and a backing that the rest of it needs', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', style: { '--now-color': '#ffd166', '--now-title-weight': '700' } } }]);
      picks = ['customize ▸', 'lyrics ▸', 'song panel ▸', 'cover ▸', 'size ▸', '1.5', null, 'text ▸', { stepOn: 'glow ▸', step: 1 }, null, 'backing ▸', 'color ▸', 'deep',
        null, null, null, null, null];
      await open({ sleeveVersion: async () => '0.80.0', fork: true }).open({ page: 'visualizer' });
      const panel = shown.find(menu => menu.prompt === 'song panel');
      expect(buttons(panel).slice(4, 7)).to.deep.equal(['text 2 set', 'cover default', 'backing none']);
      expect(buttons(shown.find(menu => menu.prompt === 'panel text'))).to.deep.equal(['size 1', 'color gold', 'dim color auto', 'font default', 'spacing normal', 'weight 400', 'title weight 700', 'glow none', 'halo off', 'halo size normal']);
      const backing = shown.find(menu => menu.prompt === 'panel backing');
      // No backing color yet: the rest of it waits for one
      expect(backing.entries.filter(entry => !/gradient/.test(entry.label)).map(entry => Boolean(entry.disabled))).to.deep.equal([false, ...Array(12).fill(true)]);
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--now-cover-scale': '1.5' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--now-glow': '6px' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--now-background': '#000000d0' } } } } }
      ]);

      // With a backing, its corners step; an older sleeve refuses the names, so the entries stay disabled
      shown.length = 0;
      requests.length = 0;
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', style: { '--now-background': '#000000a0' } } }]);
      picks = ['customize ▸', 'lyrics ▸', 'song panel ▸', 'backing ▸', { stepOn: 'corners ▸', step: 1 }, null, null, null, null, null];
      await open({ sleeveVersion: async () => '0.80.0', fork: true }).open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--now-background-radius': '16px' } } } } }]);
      shown.length = 0;
      picks = ['customize ▸', 'lyrics ▸', 'song panel ▸', null, null, null, null];
      await open({ sleeveVersion: async () => '0.79.0', fork: true }).open({ page: 'visualizer' });
      expect(entryOf(shown.find(menu => menu.prompt === 'song panel'), 'backing ▸')).to.include({ disabled: true, about: 'needs sleeve 0.80.0 or later (found 0.79.0)' });

      // The panel's halo from sleeve 0.82.0, its size once it is on
      shown.length = 0;
      requests.length = 0;
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', style: { '--now-halo': '0.45' } } }]);
      picks = ['customize ▸', 'lyrics ▸', 'song panel ▸', 'text ▸', { stepOn: 'halo size ▸', step: 1 }, null, null, null, null, null];
      await open({ sleeveVersion: async () => '0.82.0', fork: true }).open({ page: 'visualizer' });
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--now-halo-size': '0.6em' } } } } }]);
      shown.length = 0;
      picks = ['customize ▸', 'lyrics ▸', 'song panel ▸', 'text ▸', null, null, null, null, null];
      await open({ sleeveVersion: async () => '0.81.0', fork: true }).open({ page: 'visualizer' });
      expect(entryOf(shown.find(menu => menu.prompt === 'panel text'), 'halo ▸')).to.include({ disabled: true, about: 'needs sleeve 0.82.0 or later (found 0.81.0)' });
    });

    it('sets the fade on a song change from sleeve 0.81.0, with the cover\'s crossfade to match', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', style: { '--song-fade': '1.5s' } } }]);
      picks = ['customize ▸', 'lyrics ▸', 'song fade ▸', 'off', { stepOn: 'song fade ▸', step: 1 }, null, null, null, null];
      await open({ sleeveVersion: async () => '0.81.0', fork: true }).open({ page: 'visualizer' });
      expect(button(entryOf(shown.find(menu => menu.prompt === 'lyrics'), 'song fade ▸'))).to.equal('song fade slow');
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--song-fade': '0', '--art-fade': '0ms' } } } } },
        // Up from off, the live change in force
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--song-fade': '400ms', '--art-fade': '400ms' } } } } }
      ]);
      shown.length = 0;
      picks = ['customize ▸', 'lyrics ▸', null, null, null];
      await open({ sleeveVersion: async () => '0.80.0', fork: true }).open({ page: 'visualizer' });
      expect(entryOf(shown.find(menu => menu.prompt === 'lyrics'), 'song fade ▸')).to.include({ disabled: true, about: 'needs sleeve 0.81.0 or later (found 0.80.0)' });
    });

    it('softens the lyrics backing from sleeve 0.79.0: shape, a blur needing a background, and a halo with its size', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', lyrics_background: '#00000001', style: { '--lyrics-halo': '0.45' } } }]);
      picks = ['customize ▸', 'lyrics ▸', 'backing ▸', 'shape ▸', 'ellipse', 'blur ▸', 'frosted', { stepOn: 'halo size ▸', step: 1 }, null, null, null, null];
      await open({ sleeveVersion: async () => '0.79.0', fork: true }).open({ page: 'visualizer' });
      expect(button(entryOf(shown.find(menu => menu.prompt === 'lyrics'), 'backing ▸'))).to.equal('backing halo soft');
      const backing = shown.find(menu => menu.prompt === 'backing');
      expect(buttons(backing)).to.include.members(['shape rectangle', 'blur none', 'halo soft', 'halo size normal']);
      expect(['shape ▸', 'blur ▸', 'halo ▸', 'halo size ▸'].map(label => entryOf(backing, label).key)).to.deep.equal(['s', 'b', 'a', 'z']);
      expect(entryOf(backing, 'gradient ▸')).to.include({ disabled: true, about: 'needs sleeve 0.100.0 or later (found 0.79.0)' });
      expect(requests).to.deep.equal([
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-background-shape': 'ellipse' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-background-blur': '8px' } } } } },
        { visualizer_set: { instance: 'page', changes: { sleeve: { style: { '--lyrics-halo-size': '0.6em' } } } } }
      ]);

      // No background: no blur; no halo: no size; and an older sleeve draws none of it
      shown.length = 0;
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full' } }]);
      picks = ['customize ▸', 'lyrics ▸', 'backing ▸', null, null, null, null];
      await open({ sleeveVersion: async () => '0.79.0', fork: true }).open({ page: 'visualizer' });
      const bare = shown.find(menu => menu.prompt === 'backing');
      expect(['shape ▸', 'blur ▸', 'halo ▸', 'halo size ▸'].map(label => Boolean(entryOf(bare, label).disabled))).to.deep.equal([false, true, false, true]);
      shown.length = 0;
      picks = ['customize ▸', 'lyrics ▸', null, null, null];
      await open({ sleeveVersion: async () => '0.78.0', fork: true }).open({ page: 'visualizer' });
      expect(entryOf(shown.find(menu => menu.prompt === 'lyrics'), 'backing ▸')).to.include({ disabled: true, about: 'needs sleeve 0.79.0 or later (found 0.78.0)' });
    });

    it('sets the containers, lettering, panel cover and later opacities from sleeve 0.100.0, no menu binding a key twice', async () => {
      vis.instances = ['page'];
      config.set('visualizer.instances', [{ name: 'page', engine: 'sleeve', sleeve: { now: 'full', background: 'cover', lyrics_background: '#00000080' } }]);
      picks = ['customize ▸', 'lyrics ▸', 'backing ▸', 'shadow ▸', 'deep', { stepOn: 'blend ▸', step: 1 }, null,
        'lettering ▸', 'tilt ▸', 'crawl', { stepOn: "other lines' size ▸", step: -1 }, null,
        'part opacity ▸', { stepOn: 'translation ▸', step: 1 }, null,
        'song panel ▸', 'cover ▸', { stepOn: 'spin ▸', step: 1 }, null, 'text ▸', null, 'backing ▸', 'gradient ▸', 'ember', null, null, null, null, null];
      await open({ sleeveVersion: async () => '0.101.0', fork: true }).open({ page: 'visualizer' });
      const style = (name, value) => ({ visualizer_set: { instance: 'page', changes: { sleeve: { style: { [name]: value } } } } });
      expect(requests).to.deep.equal([
        style('--lyrics-background-shadow', '0 18px 40px #000000b0'), style('--lyrics-background-blend', 'multiply'), style('--lyrics-tilt', '28deg'),
        style('--lyrics-rest-scale', '0.9'), style('--lyrics-translation-opacity', '0.85'), style('--now-cover-spin', '16s'),
        style('--now-background-gradient', 'linear-gradient(120deg, #ff6a8850, #2a3a8a30 70%)')
      ]);
      for (const prompt of ['backing', 'lettering', 'panel text', 'panel cover', 'panel backing', 'song panel']) {
        const keys = ['q', ...shown.find(menu => menu.prompt === prompt).entries.map(entry => entry.key).filter(Boolean)];
        expect(new Set(keys).size, prompt).to.equal(keys.length);
        // rofi has 16, one of them Escape's in a kept rofi
        expect(keys.length, prompt).to.be.at.most(15);
        expect(keys.filter(key => 'hjkl'.includes(key)), prompt).to.deep.equal([]);
      }
      expect(entryOf(shown.find(menu => menu.prompt === 'backing'), 'blur saturation ▸').about).to.include('Turn the blur on first');

      shown.length = 0;
      picks = ['customize ▸', 'lyrics ▸', null, null, null];
      await open({ sleeveVersion: async () => '0.99.2', fork: true }).open({ page: 'visualizer' });
      expect(entryOf(shown.find(menu => menu.prompt === 'lyrics'), 'lettering ▸')).to.include({ disabled: true, about: 'needs sleeve 0.100.0 or later (found 0.99.2)' });
    });

    it('adds a sleeve page for the veil alone when the preset has none', async () => {
      picks = ['customize ▸', 'veil ▸', 'dark', null, null, null];
      await open().open({ page: 'visualizer' });
      expect(requests).to.have.length(1);
      const { instance, changes } = requests[0].visualizer_set;
      expect(instance).to.equal('lyrics');
      expect(changes).to.include({ engine: 'sleeve', visible: true });
      expect(changes.sleeve).to.deep.equal({ background: '#000000b3', cover: null, lyrics_area: 'none', now: 'lyrics' });
    });

    it('picks how sleeve draws the cover, only for an instance whose background is the cover', async () => {
      vis.instances = ['lyrics', 'veiled'];
      config.set('visualizer.instances', [
        { name: 'lyrics', engine: 'sleeve', sleeve: { background: 'cover', cover: 'swirl' } },
        { name: 'veiled', engine: 'sleeve', sleeve: { background: 'auto' } }
      ]);
      picks = ['customize ▸', 'lyrics ▸', 'cover ▸', 'sharp', null, 'veiled ▸', null, null, null];
      await open().open({ page: 'visualizer' });
      const labels = menu => menu.entries.map(entry => entry.label);
      expect(button(entryOf(shown[2], 'cover ▸'))).to.equal('cover swirl');
      expect(shown[3].prompt).to.equal('cover');
      expect(labels(shown[3])).to.deep.equal(['blurred', 'flow', 'swirl', 'sharp', 'slow-swirl', 'sunamu', 'sunamu-tinted', 'soft', 'soft-tinted', 'offset', 'vivid',
        'sharp-tinted', 'collage', 'collage-tinted', 'duotone', 'focus-pull', 'focus-trade', 'sharp-over-soft', 'sharp-in-haze', 'sharp-in-shadow', 'bokeh', 'focus-rim', 'focus-lens', 'focus-sweep', 'develop']);
      expect(shown[3].entries.find(entry => entry.active).label).to.equal('swirl');
      expect(requests).to.deep.equal([{ visualizer_set: { instance: 'lyrics', changes: { sleeve: { cover: 'sharp' } } } }]);
      expect(labels(shown.find(menu => menu.prompt === 'veiled'))).to.not.include('cover ▸');
    });

    it('shows the colors last sent to a sleeve instance as colors', async () => {
      vis.instances = ['lyrics', 'ring'];
      config.set('visualizer.instances', [{ name: 'lyrics', engine: 'sleeve', palette: { source: 'wallpaper' } }, { name: 'ring', module: 'radial' }]);
      const sent = { background: '#0a0f1a', main: [{ color: '#aabbcc', share: 0.6 }, { color: '#334455', share: 0.4 }] };
      display.control.state = sinon.stub().callsFake(async () => ({
        monitors: monitors.map(item => ({ ...item, visualizers: [{ instance: 'lyrics', colors: sent }] })), visualizer: vis
      }));
      picks = ['customize ▸', 'lyrics ▸', null, null, null];
      await open().open({ page: 'visualizer' });
      expect(shown[2].status).to.deep.equal(['preset  <b>none</b>', 'colors  <b>#0a0f1a to #aabbcc to #334455</b>']);
    });
  });
});
