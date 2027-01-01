import { execFile } from 'node:child_process';
import { readGlavaVersion } from '../../visualizer/GlavaVisualizer.js';
import { presetChanges, presetOf, readPresets } from '../../visualizer/galleryPresets.js';
import { RANDOM_FROM, RANDOM_GALLERIES, RANDOM_SETTING, WITH_PRESET, randomModes, randomName, randomValue, withRandomMode } from '../../visualizer/random.js';
import { pickRated, readRatings } from '../../visualizer/presetRatings.js';
import { ratingsOf } from '../../visualizer/lookRatings.js';
import { instanceLook, lookInstances, mainLive, monitorLive, presetKind, presetsOf, sameKind } from '../../visualizer/settings.js';
import { styleWords } from '../../visualizer/styles.js';
import { reservedPresets } from './Screensaver.js';

const MINUTE_MS = 60_000;

export const installedGlava = () => readGlavaVersion((file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 5000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
}));

// Picks another backdrop preset, GLava preset or other styles of the lyric text by itself, for a Daemon (passed in): with each new
// song or every few minutes, as set for each of the three (`backdrop visualizer random`, the menus), kept in the
// database; the styles also with each random preset (mode preset). Presets are of the group shown, one group or all (from); a preset rated higher comes up more often, one rated 0 never (presetRatings.js). It changes the look for every monitor, and a monitor can have random presets of its own (modes.monitors),
// which change its own preset; one with a preset of its own and no random ones keeps it. Random presets wait
// while the screensaver, which has looks of its own, is on; the other two go on there. The automatic preset and random
// presets would pick against each other, so turning one on turns the other off; a monitor's own go before both there.
export class Randomizer {
  constructor(daemon, { random = Math.random, glavaVersion = installedGlava, gallery = readPresets, now = () => performance.now() } = {}) {
    Object.assign(this, { daemon, random, glavaVersion, gallery, now });
    this.running = false;
    this.timers = new Map();
    this.track = undefined;
    daemon.nowPlaying.subscribe(kind => (kind === 'lyrics' ? this.heard(daemon.nowPlaying.track) : undefined));
  }

  get modes() {
    return randomModes(this.daemon.database.getSetting(RANDOM_SETTING, null));
  }

  // Once the visualizers are up
  begin() {
    this.running = true;
    this.follow();
  }

  end() {
    this.running = false;
    this.follow();
  }

  // What changes by itself with the song or by the clock: { key, what, monitor (null: every monitor), mode }
  picks(modes = this.modes) {
    return [...RANDOM_GALLERIES.map(what => ({ key: what, what, monitor: null, mode: modes[what] })),
      ...Object.entries(modes.monitors).map(([monitor, mode]) => ({ key: `presets@${monitor}`, what: 'presets', monitor, mode }))]
      .filter(pick => pick.mode !== 'off' && pick.mode !== WITH_PRESET);
  }

  // What changes by itself on a monitor: { what, mode, left (ms to the next, null with the song or a preset) }, presets with
  // from, the group they are of (lyrics, visualizer or all). A monitor with a preset of
  // its own takes no part in the random presets for every monitor, and in the screensaver none change.
  on(monitor) {
    const { modes } = this;
    const active = this.presetPicks(modes);
    const own = this.daemon.visualizers.assignedPresets?.[monitor] !== undefined;
    const items = this.picks(modes).filter(pick => (pick.what === 'presets'
      ? !this.daemon.screensaver?.active && (pick.monitor === null ? !own && !modes.monitors[monitor] : pick.monitor === monitor) : true))
      .map(({ key, what, mode }) => ({ what, mode, ...(what === 'presets' ? { from: this.groupOn(monitor, modes) } : {}), left: this.timers.has(key) ? Math.max(0, this.timers.get(key).at - this.now()) : null }));
    // They change on every monitor, with the presets of any
    return modes.styles === WITH_PRESET && active.length ? [...items, { what: 'styles', mode: WITH_PRESET, left: null }] : items;
  }

  // The random presets that come: for every monitor only while one shows that preset, for one while it is connected
  presetPicks(modes = this.modes) {
    const { monitors, screensaver } = this.daemon;
    return screensaver?.active ? [] : this.picks(modes).filter(pick => pick.what === 'presets' && (pick.monitor === null ? this.shared() : monitors.has(pick.monitor)));
  }

  // Whether a monitor shows the preset for every monitor, none of its own
  shared() {
    const { monitors, visualizers } = this.daemon;
    return [...monitors.keys()].some(name => visualizers.assignedPresets?.[name] === undefined);
  }

  // The preset a monitor shows (null: the one for every monitor)
  presetOn(monitor) {
    const { assignedPresets, autoMonitorPresets, settings } = this.daemon.visualizers;
    return (monitor ? assignedPresets?.[monitor] ?? autoMonitorPresets?.[monitor] : null) ?? settings?.preset ?? null;
  }

  // The group random presets are of there
  groupOn(monitor, { from } = this.modes) {
    return from === 'shown' ? presetKind(this.daemon.config.get().visualizer, this.presetOn(monitor)) : from;
  }

  // The timers of the ones that change every few minutes, and the song followed while one changes with it
  follow() {
    const picks = this.running ? this.picks() : [];
    const timed = picks.filter(pick => Number.isInteger(pick.mode));
    for (const [key, timer] of this.timers) {
      if (timed.some(pick => pick.key === key && pick.mode === timer.minutes)) continue;
      clearInterval(timer.id);
      this.timers.delete(key);
    }
    for (const pick of timed) {
      if (this.timers.has(pick.key)) continue;
      const timer = { minutes: pick.mode, at: this.now() + pick.mode * MINUTE_MS };
      timer.id = setInterval(() => {
        timer.at = this.now() + pick.mode * MINUTE_MS;
        this.queue([pick]);
      }, pick.mode * MINUTE_MS);
      timer.id.unref?.();
      this.timers.set(pick.key, timer);
    }
    if (picks.some(pick => pick.mode === 'song')) this.daemon.nowPlaying.use('random');
    else {
      this.daemon.nowPlaying.release('random');
      this.track = undefined;
    }
  }

  // A song sleeved names: the first one heard is the one playing already
  heard(track) {
    if (!track || track === this.track) return;
    const first = this.track === undefined;
    this.track = track;
    if (!first) this.queue(this.picks().filter(pick => pick.mode === 'song'));
  }

  // Not awaited: a song message comes from inside the daemon's queue, which this waits in
  queue(picks) {
    if (!this.running || !picks.length) return;
    this.daemon.enqueue(async () => {
      for (const { what, monitor } of picks) await this.pick(what, { monitor });
    }).catch?.(error => this.daemon.logger.warn('Random look failed', { error: error.message }));
  }

  // `backdrop visualizer random WHAT VALUE` and the menus' randomize: off, song, minutes, or now for one pick.
  // monitor: that monitor's own preset. WHAT from: which presets the random ones are of
  async set(asked, value, monitor = null) {
    const what = randomName(asked);
    if (what === 'from') {
      if (!RANDOM_FROM.includes(value)) throw new Error(`random from takes ${RANDOM_FROM.join(', ')}, not ${value}`);
      this.daemon.database.setSetting(RANDOM_SETTING, { ...this.modes, from: value });
      this.daemon.logger.info('Random presets', { from: value });
      return;
    }
    if (!RANDOM_GALLERIES.includes(what)) throw new Error(`random takes ${RANDOM_GALLERIES.join(', ')}, not ${what}`);
    if (monitor !== null && (what !== 'presets' || typeof monitor !== 'string')) throw new Error('only random presets are for one monitor');
    if (value === 'now') return this.pick(what, { asked: true, monitor });
    const mode = randomValue(value, what);
    if (mode === null) throw new Error(`random takes now, off, song${what === 'styles' ? ', preset' : ''} or 1 to 1440 minutes, not ${value}`);
    this.daemon.database.setSetting(RANDOM_SETTING, withRandomMode(this.modes, what, mode, monitor));
    this.daemon.logger.info('Random looks', { what, mode, ...(monitor ? { monitor } : {}) });
    if (what === 'presets' && monitor === null && mode !== 'off' && this.daemon.autoPreset?.enabled) await this.daemon.autoPreset.setEnabled(false);
    this.follow();
  }

  // Changes to another look at once; asked: by a person, who hears why it could not. Nothing to change to is no error.
  async pick(what, { asked = false, monitor = null } = {}) {
    const { daemon } = this;
    try {
      if (!daemon.visualizers.active) {
        if (asked) throw new Error('the visualizer is off');
        return null;
      }
      // By itself it would change what nobody sees, and the styles with it
      if (what === 'presets' && monitor === null && !asked && !this.shared()) return null;
      const name = what === 'presets' ? await this.pickPreset(monitor) : await this.pickLook(what);
      if (name) {
        daemon.logger.info('Random look', { what, name, ...(monitor ? { monitor } : {}) });
        await daemon.writeState();
      }
      return name;
    } catch (error) {
      daemon.logger.warn('Random look failed', { what, error: error.message });
      return null;
    }
  }

  // Another preset of the group set (from), for every monitor or for one that is connected
  async pickPreset(monitor) {
    const { daemon } = this;
    if (daemon.screensaver?.active || (monitor && !daemon.monitors.has(monitor))) return null;
    const section = daemon.config.get().visualizer;
    const { from, styles } = this.modes;
    const current = this.presetOn(monitor);
    const reserved = reservedPresets(daemon.config.get(), false);
    // One that shows no visualizer (visible: false, a wallpaper alone) is no look to land on
    const shown = Object.entries(presetsOf(section)).filter(([name, preset]) => !reserved.includes(name) && preset.visible !== false).map(([name]) => name);
    const names = from === 'shown' ? sameKind(section, shown, current) : from === 'all' ? shown : shown.filter(name => presetKind(section, name) === from);
    const name = pickRated(names, current, readRatings(daemon.database), this.random);
    // With random styles where that is set and it has lyrics; a sleeve too old for them keeps the preset's own
    if (name && styles === WITH_PRESET && presetKind(section, name) === 'lyrics') await daemon.styles?.pick('random', { preset: name }).catch(error => daemon.logger.info('No random styles', { reason: error.message }));
    if (name) await (monitor ? daemon.visualizers.setMonitorPreset(monitor, name) : daemon.visualizers.setPreset(name));
    return name;
  }

  // Another GLava preset for each GLava instance shown, or other styles of the lyric text when a page with lyrics shows
  async pickLook(what) {
    const { daemon } = this;
    const { visualizers } = daemon;
    const section = daemon.config.get().visualizer;
    const options = () => ({ preset: visualizers.settings?.preset ?? null, live: mainLive(visualizers.live) ?? {} });
    const shown = lookInstances(section, options()).filter(item => item.visible);
    if (what === 'styles') {
      const own = Object.values(visualizers.settings?.monitorPresets ?? {}).some(name => presetKind(section, name) === 'lyrics');
      const lyrics = own || shown.some(item => item.engine === 'sleeve' && instanceLook(section, options(), item.name).sleeve?.lyrics_area !== 'none');
      return lyrics ? styleWords(await daemon.styles.pick('random')) : null;
    }
    const targets = this.glavaTargets(section);
    if (!targets.length) return null;
    const looks = await this.gallery(await this.glavaVersion());
    const picked = [];
    for (const { instance, name: shownAs, options: lookOptions } of targets) {
      const look = instanceLook(section, lookOptions(), shownAs);
      const name = pickRated(looks.map(item => item.name), presetOf(look, looks)?.name, ratingsOf(daemon.database, 'glava'), this.random);
      const chosen = looks.find(item => item.name === name);
      if (!chosen) continue;
      await visualizers.setLive({ instance, changes: presetChanges(chosen, look, looks) });
      picked.push(name);
    }
    return picked.join(', ') || null;
  }

  // The GLava instances monitors show: { instance (setLive's), name, options (of the look it is in) }. Those of the
  // preset for every monitor while one shows it, and each monitor's with a preset of its own
  glavaTargets(section) {
    const { monitors, visualizers } = this.daemon;
    const own = visualizers.settings?.monitorPresets ?? {};
    const among = (options, target) => lookInstances(section, options())
      .filter(item => item.visible && item.engine === 'glava').map(({ name }) => ({ instance: target(name), name, options }));
    const names = [...monitors.keys()];
    return [
      ...(names.some(monitor => own[monitor] === undefined)
        ? among(() => ({ preset: visualizers.settings?.preset ?? null, live: mainLive(visualizers.live) ?? {} }), name => name) : []),
      ...names.filter(monitor => own[monitor] !== undefined)
        .flatMap(monitor => among(() => ({ preset: own[monitor], live: monitorLive(visualizers.live, monitor) ?? {} }), name => `${name}@${monitor}`))
    ];
  }

  summary() {
    return this.modes;
  }
}
