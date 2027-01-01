import { expect } from 'chai';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { configureFocusKeys, FocusKeys } from '../../src/display/FocusKeys.js';
import { VisualizerKeys } from '../../src/display/daemon/VisualizerKeys.js';
import { connect } from '../../src/display/x11.js';
import { PresetPanel, presetLines } from '../../src/display/daemon/PresetPanel.js';
import { KeyTargets } from '../../src/display/daemon/KeyTargets.js';
import { readGlavaRatings, rateGlava } from '../../src/visualizer/glavaRatings.js';
import { STYLE_RATINGS } from '../../src/visualizer/lookRatings.js';
import { KeysPanel } from '../../src/display/daemon/KeysPanel.js';
import { LISTED_PRESETS } from '../../src/visualizer/presets.js';
import { PRESET_RATINGS } from '../../src/visualizer/presetRatings.js';
import { TARGET_SETTING, randomModes, randomThing, withRandomMode } from '../../src/visualizer/random.js';
import { notifications } from '../helpers/setup.js';
import { silentLogger } from '../helpers/fakes.js';
import { canRun } from '../helpers/require.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const press = (key, { shifted = false, plain = key } = {}) => ({ key, shifted, plain, x: 2600, y: 10 });

describe('VisualizerKeys', () => {
  let preset, shown;
  let service, daemon, keys, calls, stored, workspaces, windows, drawn, render, leave;
  beforeEach(() => {
    drawn = [];
    shown = { preset: 'a', rating: null };
    windows = { show: async (monitor, image) => { drawn.push(['show', monitor.name, image.lit]); }, update: async (monitor, image) => { drawn.push(['draw', monitor.name, image.lit]); },
      hide: async name => { drawn.push(['hide', name]); }, close: async () => { drawn.push(['close']); } };
    render = async lines => ({ width: 100, lit: lines.filter(([kind]) => kind === 'keys').flatMap(([, list]) => list).filter(key => key.lit).map(key => `${key.id} ${key.lit}`).join() });
    calls = [];
    stored = {};
    workspaces = [{ output: 'DP-1', focused: false }, { output: 'DP-2', focused: true }];
    daemon = {
      logger: silentLogger, monitorsOff: new Set(), screensaver: { active: null },
      config: { get: () => ({ display: { info_label: 'always' }, screensaver: { preset: 'a-saver' }, visualizer: { presets: { 'a-saver': {} } } }) },
      monitors: new Map([['DP-1', { name: 'DP-1', x: 0, y: 0, width: 2560, height: 1440 }], ['DP-2', { name: 'DP-2', x: 2560, y: 0, width: 2560, height: 1440 }]]),
      database: { getSetting: (key, fallback) => stored[key] ?? fallback, setSetting: (key, value) => { stored[key] = value; } },
      autoPreset: { pickedByHand: name => calls.push(['hold', name]) },
      randomizer: {
        modes: randomModes(null), groupOn() { return this.modes.from === 'shown' ? 'visualizer' : this.modes.from; },
        async set(what, value, monitor = null) {
          calls.push(['random', what, value, ...(monitor ? [monitor] : [])]);
          const before = randomThing(this.modes);
          this.modes = withRandomMode(this.modes, what, value, monitor);
          if (randomThing(this.modes) && randomThing(this.modes) !== before) stored[TARGET_SETTING] = null;
        }
      },
      visualizers: {
        projectmOn: () => shown,
        active: true, assignedPresets: {}, autoMonitorPresets: {}, settings: { preset: 'subtle' },
        setPreset: async name => calls.push(['preset', name]), setMonitorPreset: async (monitor, name) => calls.push(['own', monitor, name]),
        describe: () => [{ instance: 'bars' }, { instance: 'milk', projectm: { file: '/p/a.milk', preset: 'a', rating: null } }], projectm: request => { calls.push(['projectm', request]); return true; }
      },
      enqueue: fn => fn(), writeState: async () => calls.push(['state'])
    };
    service = name => ({ [name]: async (...given) => { calls.push([name, ...given]); } });
    keys = new VisualizerKeys(daemon, {
      targets: new KeyTargets(daemon, { rating: { ...service('keep'), ...service('skip') }, display: { ...service('next'), ...service('prev') } }),
      keys: options => { leave = options.onLeave; return { start() {}, stop() {} }; }, panel: options => new KeysPanel(daemon, { ...options, windows, render, litMs: 20 }),
      preset: () => (preset = new PresetPanel(daemon, { windows, render: async lines => ({ width: 100, lit: lines[0][1] }) })), run: async () => JSON.stringify(workspaces)
    });
  });
  const choose = id => keys.targets.keep(id);
  const did = async (...given) => {
    calls = [];
    await keys.pressed(press(...given));
    return calls.filter(([kind]) => kind !== 'state');
  };

  it('saves what shows on the focused monitor as a preset, and says under which name', async () => {
    const made = [];
    keys.saved = { save: async monitor => { made.push(monitor); return { name: 'saved-010127', known: made.length > 1 }; } };
    notifications.length = 0;
    await did('S', { shifted: true, plain: 's' });
    await did('S', { shifted: true, plain: 's' });
    expect(made).to.deep.equal(['DP-2', 'DP-2']);
    expect(JSON.stringify(notifications)).to.include('Saved as the preset saved-010127').and.include('Already saved as saved-010127');
  });

  it('steps presets for every monitor, or the focused one alone when it has its own', async () => {
    const [[, next], hold] = await did('L', { shifted: true, plain: 'l' });
    expect(next).to.not.equal('subtle');
    expect(hold).to.deep.equal(['hold', next]);
    daemon.visualizers.settings.preset = next;
    const [[, before]] = await did('H', { shifted: true, plain: 'h' });
    expect(LISTED_PRESETS.filter(name => name !== next)).to.include(before);
    // One that is not listed is a place in the list while it shows
    daemon.visualizers.assignedPresets = { 'DP-2': 'subtle' };
    const [[, , after]] = await did('L', { shifted: true, plain: 'l' });
    expect(LISTED_PRESETS).to.include(after);
    // With lyrics or without, they are one list
    daemon.visualizers.assignedPresets = { 'DP-2': 'lyrics' };
    expect(await did('L', { shifted: true, plain: 'l' })).to.deep.equal([['own', 'DP-2', 'lyrics-strip-top']]);
    daemon.visualizers.assignedPresets = { 'DP-2': 'lyrics-wave' };
    expect(await did('L', { shifted: true, plain: 'l' })).to.deep.equal([['own', 'DP-2', 'lyrics']]);
    daemon.visualizers.assignedPresets = { 'DP-2': 'subtle' };
    stored[PRESET_RATINGS] = { [after]: 0 };
    expect((await did('L', { shifted: true, plain: 'l' }))[0][2]).to.not.equal(after);
  });

  it('rates the preset, and with Shift the projectM one, and says so in a notification without the label', async () => {
    await did('2');
    expect(stored[PRESET_RATINGS]).to.deep.equal({ subtle: 2 });
    daemon.visualizers.assignedPresets = { 'DP-2': 'ring' };
    await did('0');
    expect(stored[PRESET_RATINGS]).to.deep.equal({ subtle: 2, ring: 0 });
    notifications.length = 0;
    expect(await did('#', { shifted: true, plain: '3' })).to.deep.equal([['projectm', { instance: 'milk', command: 'rate', rating: 3, file: '/p/a.milk' }]]);
    expect(notifications.at(-1).at(-1)).to.equal('projectM a rated 3 of 3');
  });

  describe('what J and K choose', () => {
    const shift = letter => did(letter, { shifted: true, plain: letter.toLowerCase() });
    const gallery = [{ name: 'bars-a', module: 'bars', options: { bloom: 5 }, palette: null }, { name: 'bars-b', module: 'bars', options: { bloom: 9 }, palette: null }];
    const styles = names => names.map(name => ({ name, hardToReadWith: [] }));
    let picked;
    beforeEach(() => {
      picked = {};
      daemon.infoLabel = { presets: gallery, optionsOn: () => ({ preset: 'lyrics', live: {} }), loadGallery: async () => {}, glavaOn: () => [] };
      daemon.visualizers.settings.preset = 'lyrics';
      daemon.visualizers.setLive = async change => calls.push(['live', change.instance, change.changes.bars.bloom]);
      daemon.styles = {
        get picked() { return picked; }, catalog: async () => ({ backgrounds: { names: [], styles: [] }, styles: { colors: styles(['neon', 'gold']), lettering: styles(['plain', 'serif']), words: styles(['flickering', 'sweep']) } }),
        pick: async given => { calls.push(['styles', given]); picked = Object.fromEntries(Object.entries(given).filter(([, name]) => name)); return picked; }
      };
      daemon.screenOn = () => ({ media: { id: 7, source: 'local', original_name: 'Sea.jpg' } });
      daemon.database.getLatestRating = () => ({ rating: 2 });
    });
    const rows = () => keys.rowsOn('DP-2').filter(([kind]) => kind === 'target').map(([, label, now, { rating, chosen }]) => `${chosen ? '> ' : ''}${label}: ${now}, ${rating}`);

    it('steps and rates the background, and has it change by itself', async () => {
      let background = null;
      daemon.backgrounds = { get picked() { return background; }, names: async () => ['wallpaper', 'cover-flow'], pick: async name => { calls.push(['background', name]); background = name; return name; } };
      choose('backgrounds');
      expect(rows()).to.include('> background: as preset, -');
      expect(await did('3')).to.deep.equal([]);
      expect(await shift('L')).to.deep.equal([['background', 'wallpaper']]);
      expect(await shift('L')).to.deep.equal([['background', 'cover-flow']]);
      await did('3');
      expect(rows()).to.include('> background: cover-flow, 3 of 3');
      expect(await shift('L')).to.deep.equal([['background', null]]);
      expect(await shift('R')).to.deep.equal([['random', 'backgrounds', 'song']]);
    });

    it('lists the five with what shows and its rating, and remembers the one chosen', async () => {
      expect(rows()).to.have.lengthOf(5);
      expect(rows()[0]).to.equal('> preset: lyrics, -');
      expect(rows().slice(2)).to.deep.equal(['projectM: a, -', 'styles: as preset, -', 'wallpaper: #7 Sea.jpg, 2 of 3']);
      expect(rows()[1]).to.match(/^GLava: bars-a \(changed\), -$/);
      notifications.length = 0;
      await shift('J');
      expect(stored[TARGET_SETTING]).to.match(/^glava:/);
      expect(notifications.at(-1).at(-1)).to.match(/^The keys change: GLava/);
      await shift('K');
      await shift('K');
      expect(stored[TARGET_SETTING]).to.equal('wallpaper');
      // Another GLava visualizer's name after a preset change: still GLava's; one not there at all: the preset shown
      choose('glava:gone');
      expect(rows()[1]).to.match(/^> GLava/);
      daemon.infoLabel.presets = [];
      expect(rows()[0]).to.match(/^> preset/);
      // As chosen before 3.159.1, when those with lyrics were apart
      choose('lyrics');
      expect(rows()[0]).to.match(/^> preset/);
    });

    it('steps and rates GLava\'s presets, in the file of its gallery', async () => {
      choose('glava:');
      const [[kind, , bloom]] = await shift('L');
      expect([kind, bloom]).to.deep.equal(['live', 9]);
      await did('3');
      expect(readGlavaRatings()).to.deep.equal({ 'bars-a': 3 });
      rateGlava('bars-b', 0);
      expect(await shift('L')).to.deep.equal([]);
      rateGlava('bars-a', null);
      rateGlava('bars-b', null);
    });

    it('steps the styles through the sets and the combinations rated, and rates the one shown', async () => {
      choose('styles');
      // Nothing of its own to rate yet
      await did('2');
      expect(stored[STYLE_RATINGS]).to.equal(undefined);
      expect(await shift('L')).to.deep.equal([['styles', { colors: 'neon', lettering: 'plain', words: 'flickering' }]]);
      await did('2');
      expect(stored[STYLE_RATINGS]).to.deep.equal({ 'neon,plain,flickering': 2 });
      expect(rows()[3]).to.equal('> styles: neon, 2 of 3');
      stored[STYLE_RATINGS]['gold,-,sweep'] = 1;
      expect(await shift('L')).to.deep.equal([['styles', { colors: 'gold', lettering: null, words: 'sweep' }]]);
      expect(await shift('L')).to.deep.equal([['styles', { colors: null, lettering: null, words: null }]]);
    });

    it('steps projectM and the wallpaper, and rates both, the wallpaper outside the daemon\'s queue', async () => {
      choose('projectm');
      expect(await shift('H')).to.deep.equal([['projectm', { instance: 'milk', command: 'previous' }]]);
      expect(await did('1')).to.deep.equal([['projectm', { instance: 'milk', command: 'rate', rating: 1, file: '/p/a.milk' }]]);
      choose('wallpaper');
      daemon.enqueue = () => { throw new Error('queued'); };
      expect(await shift('L')).to.deep.equal([['next', { monitor: 'DP-2' }]]);
      expect(await shift('H')).to.deep.equal([['prev', { monitor: 'DP-2' }]]);
      expect(await did('3')).to.deep.equal([['keep', 3, { monitor: 'DP-2', expect: 7 }]]);
      // It works, and alone, with the visualizer off
      daemon.visualizers.active = false;
      expect(await did('0')).to.deep.equal([['skip', { monitor: 'DP-2', expect: 7 }]]);
      expect(rows()).to.deep.equal(['> wallpaper: #7 Sea.jpg, 2 of 3']);
    });
  });

  describe('random', () => {
    const shift = letter => did(letter, { shifted: true, plain: letter.toLowerCase() });
    const words = () => keys.rowsOn('DP-2').map(([, text]) => text).filter(text => /random/.test(text));
    beforeEach(() => { choose('preset'); });

    it('has the one thing the keys change by itself, in place of what did, and stops it', async () => {
      expect(words()).to.deep.equal(['random preset alone, every song, every minute']);
      expect(await shift('O')).to.deep.equal([]);
      expect(await shift('R')).to.deep.equal([['random', 'presets', 'song']]);
      expect(words()[1]).to.equal('stop the random presets every song');
      expect(await shift('M')).to.deep.equal([['random', 'presets', 1]]);
      expect(words()[1]).to.equal('stop the random presets every minute');
      daemon.visualizers.settings.preset = 'lyrics';
      daemon.styles = { picked: {} };
      choose('styles');
      expect(await shift('R')).to.deep.equal([['random', 'styles', 'song']]);
      expect(words()).to.deep.equal(['random styles alone, every song, every minute', 'stop the random styles every song']);
      expect(daemon.randomizer.modes.presets).to.equal('off');
      expect(await shift('O')).to.deep.equal([['random', 'styles', 'off']]);
      // projectM goes on at a pace of its own
      choose('projectm');
      expect(words()).to.deep.equal([]);
      expect(await shift('R')).to.deep.equal([]);
      expect(notifications.at(-1).at(-1)).to.match(/^The projectM changes at its own pace/);
    });

    it('is what the keys change and rate, until another is chosen', async () => {
      const chosen = () => keys.targets.chosen('DP-2').id;
      daemon.visualizers.settings.preset = 'lyrics';
      daemon.styles = { picked: {} };
      // Made random elsewhere, as in the menu: the choice from before gives way
      await daemon.randomizer.set('styles', 'song');
      expect(chosen()).to.equal('styles');
      choose('projectm');
      expect(chosen()).to.equal('projectm');
      await daemon.randomizer.set('styles', 1);
      expect(chosen(), 'as often or not, still styles').to.equal('projectm');
      await daemon.randomizer.set('presets', 'song');
      expect(chosen(), 'the preset shown').to.equal('preset');
      await daemon.randomizer.set('styles', 'song');
      await shift('O');
      expect(chosen(), 'stopped, they stay').to.equal('styles');
    });

    it('is for the presets of a monitor with its own alone, and O stops those too', async () => {
      daemon.visualizers.assignedPresets = { 'DP-2': 'subtle' };
      expect(await shift('R')).to.deep.equal([['random', 'presets', 'song', 'DP-2']]);
      expect(await shift('O')).to.deep.equal([['random', 'presets', 'off', 'DP-2']]);
      expect(daemon.randomizer.modes.monitors).to.deep.equal({});
    });
  });

  it('does nothing for other keys, a monitor that is off, the visualizer off, or with display.keys off', async () => {
    expect(await did('x')).to.deep.equal([]);
    for (const small of ['h', 'j', 'k', 'n', 'p', 'r', 'm', 'o', 'b', 'l', 'g', 's', 'q', 'Escape']) expect(await did(small)).to.deep.equal([]);
    daemon.monitorsOff.add('DP-2');
    expect(await did('L', { shifted: true, plain: 'l' })).to.deep.equal([]);
    daemon.monitorsOff.clear();
    daemon.visualizers.active = false;
    expect(await did('L', { shifted: true, plain: 'l' })).to.deep.equal([]);
    daemon.config = { get: () => ({ display: { keys: false } }) };
    await did('?');
    expect(drawn).to.deep.equal([]);
  });

  describe('the panel', () => {
    const question = { shifted: true, plain: '/' };
    const settled = async (ms = 60) => { await sleep(ms); await keys.panel.drawing; };

    it('opens with ?, and closes with it, Escape, q or a window taking the focus', async () => {
      for (const close of [() => did('?', question), () => did('Escape'), () => did('q'), () => leave()]) {
        drawn = [];
        await did('?', question);
        expect(keys.panel.isOpen).to.equal(true);
        await close();
        await settled(0);
        expect(drawn).to.deep.equal([['show', 'DP-2', ''], ['close']]);
        expect(keys.panel.isOpen).to.equal(false);
      }
    });

    it('stays open and lights each key while it is done, red when nothing came of it', async () => {
      await did('?', question);
      await did('2');
      await settled();
      expect(stored[PRESET_RATINGS]).to.deep.equal({ subtle: 2 });
      expect(drawn).to.deep.equal([['show', 'DP-2', ''], ['draw', 'DP-2', '2 done'], ['draw', 'DP-2', '']]);
      drawn = [];
      daemon.visualizers.projectm = () => false;
      await did('#', { shifted: true, plain: '3' });
      await settled();
      expect(drawn.map(([, , lit]) => lit)).to.deep.equal(['shift+3 done', 'shift+3 failed', '']);
      // One that is no key, or comes while another is at work, lights nothing
      drawn = [];
      await did('x');
      keys.busy = true;
      await did('1');
      keys.busy = false;
      expect(drawn).to.deep.equal([]);
      expect(keys.panel.isOpen).to.equal(true);
    });

    it('keeps the key lit when its drawing is slower than what it does', async () => {
      await did('?', question);
      await settled(0);
      const quick = render;
      keys.panel.render = async (...args) => { await sleep(60); return quick(...args); };
      await did('1');
      await settled(200);
      expect(drawn.slice(1).map(([, , lit]) => lit)).to.deep.equal(['1 done', '']);
    });

    it('lists only what would do something there', () => {
      const ids = () => keys.rowsOn('DP-2').flatMap(([list]) => (Array.isArray(list) ? list.map(key => key.id) : []));
      expect(ids()).to.deep.equal(['J', 'K', 'H', 'L', '0', '1', '2', '3', 'S', 'F1', 'I', 'shift+0', 'shift+1', 'shift+2', 'shift+3', 'R', 'M', '?', 'q']);
      daemon.visualizers.describe = () => [];
      shown = null;
      expect(ids()).to.not.include.members(['shift+0', 'I']);
      daemon.visualizers.active = false;
      expect(ids()).to.deep.equal(['?', 'q']);
    });

    it('follows the focus to another monitor, steps aside for a screenshot, and survives a failing X', async () => {
      await did('?', question);
      workspaces = [{ output: 'DP-1', focused: true }];
      await did('1');
      await settled();
      expect(drawn.slice(1, 4)).to.deep.equal([['hide', 'DP-2'], ['show', 'DP-1', '1 done'], ['draw', 'DP-1', '1 done']]);
      drawn = [];
      await keys.panel.hold(true);
      await keys.panel.hold(false);
      expect(drawn).to.deep.equal([['close'], ['show', 'DP-1', '']]);
      windows.update = async () => { throw new Error('no X'); };
      await did('1');
      await settled();
      expect(keys.panel.isOpen).to.equal(false);
      await keys.end();
    });
  });

  it('turns the info label off and on again as it was with F1, in the config file', async () => {
    const display = { info_label: 'change' };
    const written = [];
    daemon.config = { get: () => ({ display }), set: (key, value) => { display[key.split('.')[1]] = value; }, setInFile: async (...given) => written.push(given) };
    const row = () => keys.rowsOn('DP-2').find(([list]) => list[0]?.id === 'F1')[1];
    expect(row()).to.equal('info label: on change');
    for (const mode of ['off', 'change']) {
      await did('F1');
      expect([display.info_label, written.pop()]).to.deep.equal([mode, [['display', 'info_label'], mode]]);
    }
    keys.labelOn = 'always';
    display.info_label = 'off';
    await did('F1');
    expect(row()).to.equal('info label: always');
  });

  describe('the panel about the projectM preset', () => {
    const infoRow = monitor => keys.rowsOn(monitor).find(([list]) => list[0]?.id === 'I')[1];
    const info = () => did('I', { shifted: true, plain: 'i' });
    const update = async () => { drawn = []; await preset.update(); return drawn; };

    it('shows with I until I is pressed again, and brings it to the monitor with the focus', async () => {
      await info();
      await preset.drawing;
      leave();
      await did('Escape');
      await did('q');
      expect(drawn).to.deep.equal([['show', 'DP-2', 'a']]);
      expect(infoRow('DP-2')).to.equal('hide backdrop media info');
      expect(infoRow('DP-1')).to.equal('backdrop media info');
      workspaces = [{ output: 'DP-1', focused: true }];
      await info();
      await preset.drawing;
      expect(drawn.slice(1)).to.deep.equal([['hide', 'DP-2'], ['show', 'DP-1', 'a']]);
      // Also with the visualizer off meanwhile, which then opens none
      daemon.visualizers.active = false;
      await info();
      await preset.drawing;
      expect(preset.isOpen).to.equal(false);
      await info();
      expect(preset.isOpen).to.equal(false);
    });

    it('follows the preset, its rating and the monitor, and draws nothing for what stays', async () => {
      expect(await update()).to.deep.equal([]);
      await info();
      expect(await update()).to.deep.equal([]);
      shown = { preset: 'b', rating: null };
      expect(await update()).to.deep.equal([['draw', 'DP-2', 'b']]);
      shown = { preset: 'b', rating: 2 };
      expect(await update()).to.deep.equal([['draw', 'DP-2', 'b']]);
      daemon.monitorsOff.add('DP-2');
      expect(await update()).to.deep.equal([['hide', 'DP-2']]);
      expect(await update()).to.deep.equal([]);
      daemon.monitorsOff.clear();
      expect(await update()).to.deep.equal([['show', 'DP-2', 'b']]);
      daemon.monitors.set('DP-2', { name: 'DP-2', x: 0, y: 0, width: 1920, height: 1080 });
      expect(await update()).to.deep.equal([['show', 'DP-2', 'b']]);
      shown = null;
      expect(await update()).to.deep.equal([['draw', 'DP-2', 'Nothing known here']]);
      drawn = [];
      await keys.hold(true);
      await preset.update();
      await keys.hold(false);
      expect(drawn).to.deep.equal([['close'], ['show', 'DP-2', 'Nothing known here']]);
      await keys.end();
      expect(preset.isOpen).to.equal(false);
    });

    it('says what is known of the wallpaper where no projectM preset shows', async () => {
      const media = { id: 7, kind: 'image', source: 'local', original_name: 'Sea.jpg', width: 3840, height: 2160 };
      let measure = null;
      daemon.screenOn = name => (name === 'DP-2' ? { media } : undefined);
      Object.assign(daemon.database, { getLatestRating: () => ({ rating: 3 }), getMeasure: () => measure, getLooks: () => (measure ? ['dark', 'colorful'] : []) });
      expect(preset.about('DP-2')).to.have.property('projectm');
      shown = null;
      expect([preset.about('DP-1'), preset.about('DP-2')]).to.deep.equal([null, { media }]);
      expect(preset.lines('DP-2').map(line => line[1])).to.deep.equal(['#7  Sea.jpg', 'your rating', 'file', 'measures']);
      measure = { brightness: 0.1, contrast: 0.2, dark: 0, color: 0.6, detail: 0.05, symmetry: 0.7, motion: null, jerk: null, flashes: null, colors: ['#102030'] };
      const lines = preset.lines('DP-2');
      expect(lines[1]).to.deep.equal(['fact', 'your rating', '3 of 3']);
      expect(lines[3]).to.deep.equal(['fact', 'looks', 'dark, colorful']);
      expect(lines.slice(4).map(line => line.slice(0, 2).join(' '))).to.deep.equal(['swatches colors', 'bar brightness', 'bar contrast', 'bar dark', 'bar color', 'bar detail', 'bar symmetry']);
      expect(lines.find(line => line[1] === 'color').slice(2)).to.deep.equal([0.5, '0.6']);
      measure.flashes = 1.5;
      expect(preset.lines('DP-2').at(-1)).to.deep.equal(['fact', 'flashes', '1.5 a second']);
      // With the GLava look's name, which shows alone where there is no wallpaper
      daemon.infoLabel = { glavaOn: () => ['halo-nova'] };
      expect(preset.lines('DP-2')[1]).to.deep.equal(['fact', 'glava', 'halo-nova']);
      expect([preset.about('DP-1'), preset.lines('DP-1')]).to.deep.equal([{ glava: true }, [['title', 'halo-nova']]]);
    });

    it('says what is known, and only that', () => {
      const numbers = { brightness: 0.4082, motion: 0.5, jerk: 0, rated: 5, flashes: 0.1667, frame_ms: 12.11, load_ms: 189, copies: 1 };
      expect(presetLines({ preset: 'x'.repeat(60), rating: 2, traits: ['calm', 'dark'], colors: ['#102030'], numbers })).to.deep.equal([
        ['title', `${'x'.repeat(47)}…`], ['fact', 'your rating', '2 of 3'], ['fact', 'community', '5 of 5', '0x5fff5f'], ['fact', 'traits', 'calm, dark'], ['swatches', 'colors', ['#102030']],
        ['bar', 'brightness', 0.4082, '0.408'], ['bar', 'motion', 1, '0.5'], ['bar', 'jerk', 0, '0'], ['fact', 'flashes', '0.167 a second'], ['fact', 'frame', '12.1 ms'], ['fact', 'load', '189 ms']
      ]);
      expect(presetLines({ preset: 'a', rating: 0, numbers: null })).to.deep.equal([['title', 'a'], ['fact', 'your rating', 'skipped'], ['fact', 'analysis', 'none (milkglass --analyze)']]);
      expect(presetLines({ preset: 'a', rating: null, numbers: { rated: -1 } })).to.deep.equal([['title', 'a'], ['fact', 'your rating', 'not rated']]);
    });
  });
});

const runnable = canRun('keys', ['Xvfb', 'i3', 'xdotool', 'xmessage']);
(runnable ? describe : describe.skip)('FocusKeys under i3', function keysUnderI3() {
  this.timeout(30_000);
  const children = [];
  let dir, display0, env;
  const start = (file, args) => {
    const child = spawn(file, args, { env, stdio: 'ignore' });
    children.push(child);
    return child;
  };
  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-keys-'));
    const display = `:${90 + (process.pid % 900)}`;
    env = { ...process.env, DISPLAY: display, XDG_RUNTIME_DIR: dir };
    delete env.I3SOCK;
    await fs.writeFile(path.join(dir, 'i3.conf'), '# i3 config file (v4)\nfont pango:monospace 8\nbindsym r nop\n');
    start('Xvfb', [display, '-screen', '0', '800x600x24']);
    await sleep(1000);
    start('i3', ['-c', path.join(dir, 'i3.conf')]);
    await sleep(1000);
    display0 = process.env.DISPLAY;
    process.env.DISPLAY = display;
  });
  after(async () => {
    if (display0 === undefined) delete process.env.DISPLAY;
    else process.env.DISPLAY = display0;
    configureFocusKeys({ connect: null });
    for (const child of children.reverse()) child.kill('SIGKILL');
    await fs.remove(dir);
  });

  it('hears plain and shifted keys on an empty workspace, and none of a window\'s, i3\'s or with Control', async () => {
    const heard = [];
    let left = 0;
    const keys = new FocusKeys({ logger: silentLogger, connect, onLeave: () => { left++; }, onKey: ({ key, shifted, plain }) => heard.push([key, shifted, plain]) });
    await keys.start();
    const type = async (...names) => {
      heard.length = 0;
      execFileSync('xdotool', ['key', ...names], { env, timeout: 5000 });
      await sleep(300);
      return heard.map(([key]) => key);
    };
    try {
      expect(await type('n', 'question', '2', 'ctrl+n', 'super+n', 'Escape')).to.deep.equal(['n', '?', '2', 'Escape']);
      // Ctrl-[ is Escape, and Shift changes nothing about it; 67 is F1, whose name has xdotool hold Alt too
      expect(await type('ctrl+bracketleft', 'shift+Escape', 'super+bracketleft', 'q', '67', '68')).to.deep.equal(['Escape', 'Escape', 'q', 'F1']);
      await type('shift+3');
      expect(heard).to.deep.equal([['#', true, '3']]);
      // i3's own binding keeps its key
      expect(await type('r')).to.deep.equal([]);
      expect(left, 'focus lost to a grab').to.equal(0);
      const window = start('xmessage', ['hello']);
      await sleep(1000);
      expect(await type('n', '2')).to.deep.equal([]);
      expect(left).to.equal(1);
      window.kill();
      await sleep(700);
      expect(await type('p')).to.deep.equal(['p']);
    } finally {
      keys.stop();
    }
  });
});
