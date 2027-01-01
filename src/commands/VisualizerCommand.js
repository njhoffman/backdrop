import fs from 'fs/promises';
import path from 'path';
import { VISUALIZER_ACTIONS } from './actions.js';
import { readState } from '../display/state.js';
import { AUTO_SETTING, DEFAULT_PREFER, PREFER_SETTING } from '../display/daemon/AutoPreset.js';
import { installedGlava } from '../display/daemon/Randomizer.js';
import { reservedMessage, reservedPresets } from '../display/daemon/Screensaver.js';
import { DisplayControl } from '../display/DisplayControl.js';
import { sendControl } from '../display/control.js';
import { byLayout, LAYOUTS, listedPresets } from '../visualizer/layouts.js';
import { instanceLook, lookInstances, mainLive, monitorLive, presetsOf, visualizerSettings } from '../visualizer/settings.js';
import { AUTO_VALUES, PREFER_VALUES, PROJECTM_COMMANDS, RATE_VALUES } from './actions.js';
import { rateLook, ratedName } from '../visualizer/lookRatings.js';
import { STYLE_KINDS, readLyricStyles, styleName, stylesNamed } from '../visualizer/styles.js';
import { pageSleeveVersion, sleeveCommand } from '../visualizer/sleeveVersion.js';
import { ratingValue, ratingWords, readRatings, stepRated } from '../visualizer/presetRatings.js';
import { VEIL_LEVELS } from '../display/veil.js';
import { LABEL_MODES } from '../config/schema.js';
import { PRESET_NAME, VisualizerService } from '../services/VisualizerService.js';
import { SETTLE_S, ShotsService } from '../services/ShotsService.js';
import { RANDOM_GALLERIES, RANDOM_SETTING, randomModeOf, randomModes, randomName, randomValue, randomWords, withRandomMode } from '../visualizer/random.js';
import { checkVisualizer, compositorRuns } from '../visualizer/check.js';
import { presetShotPath } from '../visualizer/PresetShots.js';
import { importPreset, parsePreset, presetChanges, readPresets } from '../visualizer/galleryPresets.js';
import { BACKGROUNDS } from '../visualizer/backgroundNames.js';
import { BACKGROUND_SETTING } from '../visualizer/backgrounds.js';
import { displayPath, out, fmt } from '../utils/output.js';

// The actions each switch goes with, and those that take no name
const SWITCH_ACTIONS = { next: ['preset'], previous: ['preset'], clear: ['preset', 'background', 'try'], monitor: ['preset', 'random', 'rate', 'shots'], check: ['reload'], all: ['shots'], settle: ['shots'], replace: ['import'] };
const NAMELESS_ACTIONS = ['reload', 'check'];

export { VISUALIZER_ACTIONS };
const RELOAD_TIMEOUT_MS = 5000;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// The GLava visualizers that show on a monitor, as a running daemon's state has them: [{ instance (what a change is for:
// NAME, or NAME@MONITOR of a monitor's own preset), look }]
function glavaShown(section, state) {
  const { preset = null, live = {}, monitorPresets = {}, autoMonitorPresets = {} } = state.visualizer ?? {};
  const own = { ...autoMonitorPresets, ...monitorPresets };
  const names = (state.monitors ?? []).map(monitor => monitor.name);
  const looks = (options, target) => lookInstances(section, options).filter(item => item.visible && item.engine === 'glava')
    .map(({ name }) => ({ instance: target(name), look: instanceLook(section, options, name) }));
  return [
    ...(names.some(name => !own[name]) ? looks({ preset, live: mainLive(live) }, name => name) : []),
    ...names.filter(name => own[name]).flatMap(monitor => looks({ preset: own[monitor], live: monitorLive(live, monitor) }, name => `${name}@${monitor}`))
  ];
}


export class VisualizerCommand {
  constructor(config, database, logger, {
    kill = process.kill, timeout = RELOAD_TIMEOUT_MS, pollInterval = 100, check = checkVisualizer, compositor = compositorRuns,
    control = new DisplayControl({ config, database }), shooter = null, requester = sendControl,
    glavaPresets = async () => readPresets(await installedGlava()),
    lyricStyles = async section => readLyricStyles(sleeveCommand(section), await pageSleeveVersion(section, this.runtimeDir).catch(() => null))
  } = {}) {
    Object.assign(this, { glavaPresets, lyricStyles });
    this.control = control;
    this.requester = requester;
    this.shooter = shooter ?? new ShotsService({ config, control });
    this.config = config;
    this.database = database;
    this.checker = check;
    this.compositor = compositor;
    this.logger = logger;
    this.kill = kill;
    this.timeout = timeout;
    this.pollInterval = pollInterval;
  }

  get runtimeDir() {
    return this.config.get().paths.runtime;
  }

  async run(action, name, options = {}) {
    if (!VISUALIZER_ACTIONS.includes(action)) throw new Error(`Unknown action ${action}; use ${VISUALIZER_ACTIONS.join(', ')}`);
    // A switch or name the action does not take is refused, not dropped: `visualizer reload calm` reloaded and said
    // nothing of calm
    for (const [key, actions] of Object.entries(SWITCH_ACTIONS)) {
      if (options[key] !== undefined && options[key] !== false && !actions.includes(action)) {
        throw new Error(`--${key} goes with visualizer ${actions.join(' or ')}, not ${action}`);
      }
    }
    if (name !== undefined && NAMELESS_ACTIONS.includes(action)) throw new Error(`visualizer ${action} takes no name: ${name}`);
    if (options.value !== undefined && !['random', 'rate', 'import'].includes(action)) throw new Error(`visualizer ${action} takes one name, not ${options.value} too`);
    if (action === 'check') return this.check();
    if (action === 'random') return this.random(name, options.value, options);
    if (action === 'rate') return this.rate(name, options.value, options);
    if (action === 'import') return this.import(name, options.value, options);
    if (action === 'try') return this.try(name, options);
    if (action === 'label') return this.label(name);
    if (action === 'veil') return this.veil(name);
    if (action === 'shots') return this.shots(name, options);
    if (action === 'preset') return this.preset(name, options);
    if (action === 'background') return this.background(name, options);
    if (action === 'auto') return this.auto(name);
    if (action === 'prefer') return this.prefer(name);
    if (action === 'projectm') return this.projectm(name);
    if (options.check && !await this.check()) throw new Error('Not reloaded: fix the visualizers that exited first');
    return this.reload();
  }

  // Runs every instance of the section and its presets briefly (see checkVisualizer) and reports each, and
  // whether a compositor runs. Resolves to whether all of them ran; a failure sets the exit code.
  async check() {
    const section = this.config.get().visualizer;
    out.info('Starting each visualizer for 2 seconds (a 1x1 window at the top left)...');
    const [results, compositor] = await Promise.all([this.checker(section), this.compositor()]);
    for (const result of results) {
      const name = `${result.preset ?? '(no preset)'}  ${result.instance ?? ''}`.trim();
      if (result.ok) {
        out.print(`  ${fmt.green('ok')}      ${name}`);
        continue;
      }
      const why = result.error ?? `exited${result.code !== null ? ` with code ${result.code}` : ''}${result.signal ? ` on ${result.signal}` : ''}`;
      out.print(`  ${fmt.red('failed')}  ${name}: ${why}`);
      for (const line of result.output ?? []) out.detail(line);
    }
    if (compositor === false) out.warn('No compositor runs: the area around the bars shows black (start picom or another compositor)');
    else if (compositor === null) out.warn('Cannot reach the X display to check for a compositor');
    const failed = results.filter(result => !result.ok).length;
    if (failed) {
      out.error(`${failed} of ${results.length} failed; the lines under each are its output (a bad define shows as a shader compilation error)`);
      process.exitCode = 1;
      return false;
    }
    out.success(`All ${results.length} ran`);
    return true;
  }

  // Checks the section here first, so a mistake shows at the prompt rather than only in the daemon log,
  // then signals the daemon and waits for its state to show the reload
  async reload() {
    visualizerSettings(this.config.get().visualizer);
    const state = await readState(this.runtimeDir);
    if (!state) {
      out.info('Daemon not running; the visualizer settings apply when it starts');
      return;
    }
    // Daemons before 2.20.0 have no SIGHUP handler, and Node exits on an unhandled SIGHUP
    if (!state.version) {
      throw new Error(`The running daemon (pid ${state.pid}) cannot reload the visualizer; restart it with \`backdrop stop && backdrop start\``);
    }
    const before = state.visualizer?.generation ?? 0;
    this.kill(state.pid, 'SIGHUP');

    const deadline = Date.now() + this.timeout;
    let current = state;
    while ((current?.visualizer?.generation ?? 0) <= before) {
      if (Date.now() > deadline) throw new Error(`The daemon did not reload the visualizer; see ${this.config.get().paths.logfile}`);
      await sleep(this.pollInterval);
      current = await readState(this.runtimeDir);
      if (!current) this.stopped();
    }
    this.report(current, 'Reloaded the visualizer');
  }

  // Without a name, lists the presets and marks the active one and each monitor's own. A name, --next (the one after
  // the active, in the order listed) or --clear (back to visualizer.preset) switches the running daemon until it
  // restarts; with --monitor, that monitor's own preset (--clear: the one for every monitor there again).
  async preset(name, { next = false, previous = false, clear = false, monitor } = {}) {
    if (next && previous) throw new Error('--next and --previous go the other way: give one');
    const delta = next ? 1 : previous ? -1 : 0;
    const section = this.config.get().visualizer;
    const state = await readState(this.runtimeDir);
    const active = state?.visualizer?.preset ?? section?.preset ?? null;
    const assigned = state ? state.visualizer?.monitorPresets ?? {} : section?.monitor_presets ?? {};
    const names = listedPresets(section, [active, ...Object.values(assigned)]);
    // The screensaver's own look, unless it is on
    const reserved = reservedPresets(this.config.get(), Boolean(state?.screensaver?.active));
    const ratings = readRatings(this.database);
    if (!name && !delta && !clear) {
      // In the order next goes through them
      for (const [layout, group] of byLayout(section, names)) {
        const { title } = LAYOUTS[layout];
        out.print(fmt.bold(`${title[0].toUpperCase()}${title.slice(1)} (${group.length})`));
        for (const preset of group) {
          const note = reserved.includes(preset) ? fmt.dim('  (screensaver only)') : '';
          const monitors = Object.keys(assigned).filter(key => assigned[key] === preset).sort();
          const on = monitors.length ? fmt.dim(`  (${monitors.join(', ')})`) : '';
          out.print(`${preset === active ? fmt.bold(`* ${preset}`) : `  ${preset}`}${on}${ratings[preset] === undefined ? '' : fmt.dim(`  rated ${ratings[preset]}`)}${note}`);
        }
      }
      out.detail('Switch with `backdrop visualizer preset NAME`, `--next`, `--previous`, or `--clear` for visualizer.preset; `-m MONITOR` for one monitor');
      return;
    }
    if (monitor !== undefined) return this.monitorPreset(monitor, clear ? null : name, { delta, ratings, state, names, reserved, assigned, active });
    const choices = names.filter(preset => !reserved.includes(preset));
    const target = clear ? null : name ?? stepRated(choices, active, delta, ratings);
    if (!clear && !target) throw new Error('No other preset to go to');
    if (target && reserved.includes(target)) throw new Error(reservedMessage(target));
    // Checks the name and the preset before the daemon sees them
    visualizerSettings(section, { preset: target });
    if (!state) {
      out.info('Daemon not running; set visualizer.preset to start with a preset');
      return;
    }
    const current = await sendControl(this.runtimeDir, state, { preset: target }, {
      kill: this.kill, timeout: this.timeout, logfile: this.config.get().paths.logfile
    });
    this.report(current, target ? `Preset ${target}` : 'Preset cleared');
  }

  // A monitor's own preset (null: the one for every monitor there again), until the daemon restarts
  async monitorPreset(monitor, name, { delta, ratings, state, names, reserved, assigned, active }) {
    const section = this.config.get().visualizer;
    if (delta) {
      const choices = names.filter(preset => !reserved.includes(preset));
      name = stepRated(choices, assigned[monitor] ?? active, delta, ratings);
      if (!name) throw new Error('No other preset to go to');
    }
    if (name && reserved.includes(name)) throw new Error(reservedMessage(name));
    // Checks the names before the daemon sees them
    visualizerSettings(section, { monitorPresets: name ? { ...assigned, [monitor]: name } : {} });
    if (!state) {
      out.info('Daemon not running; set visualizer.monitor_presets to start with a preset on a monitor');
      return;
    }
    const known = (state.monitors ?? []).map(item => item.name);
    if (!known.includes(monitor)) throw new Error(`No monitor ${monitor}; the daemon shows ${known.join(', ') || 'none'}`);
    const current = await sendControl(this.runtimeDir, state, { monitor_preset: { monitor, preset: name, picked: true } }, {
      kill: this.kill, timeout: this.timeout, logfile: this.config.get().paths.logfile
    });
    const wasRandom = randomModeOf(randomModes(state.random), 'presets', monitor) !== 'off';
    this.report(current, `${name ? `Preset ${name} on ${monitor}` : `Preset on ${monitor} cleared`}${wasRandom ? '; random presets are off there' : ''}`);
  }

  // `backdrop visualizer auto [on|off|toggle]`: the automatic preset (src/display/daemon/AutoPreset.js) on or off, kept
  // across restarts; without a value, whether it is on and what it picked. With no daemon running the setting is kept for
  // the next start.
  async auto(value) {
    if (value !== undefined && !AUTO_VALUES.includes(value)) throw new Error(`auto takes ${AUTO_VALUES.join(', ')}, not ${value}`);
    const state = await readState(this.runtimeDir);
    if (value === undefined) return this.autoStatus(state);
    if (!state) {
      const on = value === 'toggle' ? !this.database.getSetting(AUTO_SETTING, false) : value === 'on';
      this.database.setSetting(AUTO_SETTING, on);
      out.info(`Automatic preset ${on ? 'on' : 'off'} from the daemon's next start (not running)`);
      return;
    }
    const current = await this.send(state, { auto: value === 'toggle' ? 'toggle' : value === 'on' });
    this.autoStatus(current);
  }

  // `backdrop visualizer prefer [cover|wallpaper|toggle]`: the image the automatic preset follows
  async prefer(value) {
    if (value !== undefined && !PREFER_VALUES.includes(value)) throw new Error(`prefer takes ${PREFER_VALUES.join(', ')}, not ${value}`);
    const state = await readState(this.runtimeDir);
    if (value === undefined) return this.autoStatus(state);
    if (!state) {
      const now = this.database.getSetting(PREFER_SETTING, DEFAULT_PREFER);
      const prefer = value === 'toggle' ? (now === 'cover' ? 'wallpaper' : 'cover') : value;
      this.database.setSetting(PREFER_SETTING, prefer);
      out.info(`The automatic preset follows the ${prefer} from the daemon's next start (not running)`);
      return;
    }
    this.autoStatus(await this.send(state, { prefer: value }));
  }

  // `backdrop visualizer background [NAME]`: what is behind every preset until --clear; the list without a name
  async background(name, { clear = false } = {}) {
    if (name !== undefined && clear) throw new Error('Give a background or --clear, not both');
    if (name !== undefined && !Object.hasOwn(BACKGROUNDS, name)) throw new Error(`No background ${name} (backdrop visualizer background lists them)`);
    const state = await readState(this.runtimeDir);
    const kept = () => (state ? state.visualizer?.background : this.database.getSetting(BACKGROUND_SETTING, null)) ?? null;
    if (name === undefined && !clear) {
      const current = kept();
      const width = Math.max(...Object.keys(BACKGROUNDS).map(each => each.length));
      for (const [each, about] of Object.entries(BACKGROUNDS)) out.print(`${each === current ? '*' : ' '} ${each.padEnd(width)}  ${fmt.dim(about)}`);
      if (!current) out.detail('None is picked: each preset has its own');
      return;
    }
    const wanted = name ?? null;
    if (!state) {
      this.database.setSetting(BACKGROUND_SETTING, wanted);
      out.info(`Background ${wanted ?? 'as each preset has it'} from the daemon's next start (not running)`);
      return;
    }
    const current = await this.send(state, { background: wanted });
    if (!current) this.stopped();
    if ((current.visualizer?.background ?? null) !== wanted) throw new Error(`The daemon refused the background; see ${displayPath(this.config.get().paths.logfile)}`);
    out.success(wanted ? `Background ${wanted}, behind every preset until --clear` : 'Background as each preset has it');
  }

  // `backdrop visualizer random [WHAT] [VALUE]`: another look at once (now), by itself (song, minutes) or not (off); the
  // setting alone without a value. One thing changes at a time: on takes the place of what did. monitor: that monitor's own preset.
  async random(asked, value, { monitor = null } = {}) {
    const what = randomName(asked);
    if (what !== undefined && !RANDOM_GALLERIES.includes(what)) throw new Error(`random takes ${RANDOM_GALLERIES.join(', ')}, not ${what}`);
    const mode = value === undefined || value === 'now' ? value : randomValue(value);
    if (mode === null) throw new Error(`random takes now, off, song or 1 to 1440 minutes, not ${value}`);
    if (monitor !== null && what !== 'presets') throw new Error('--monitor goes with random presets (the others change on every monitor)');
    const state = await readState(this.runtimeDir);
    const known = (state?.monitors ?? []).map(item => item.name);
    if (monitor !== null && state && !known.includes(monitor)) throw new Error(`No monitor ${monitor}; the daemon shows ${known.join(', ') || 'none'}`);
    const kept = () => randomModes(this.database.getSetting(RANDOM_SETTING, null));
    // None shows the preset for every monitor: random ones of it wait
    const waits = now => known.length > 0 && known.every(name => now?.visualizer?.monitorPresets?.[name]);
    if (value === undefined) return this.randomStatus(randomModes(state?.random ?? kept()), what, monitor, waits(state));
    if (!state) {
      if (mode === 'now') {
        out.info('Daemon not running; nothing to change');
        return;
      }
      this.database.setSetting(RANDOM_SETTING, withRandomMode(kept(), what, mode, monitor));
      out.info(`Random ${what}${monitor ? ` on ${monitor}` : ''} ${randomWords(mode)} from the daemon's next start (not running)`);
      return;
    }
    const current = await this.send(state, { random: { what, value: mode, ...(monitor ? { monitor } : {}) } });
    if (!current) this.stopped();
    if (mode !== 'now') return this.randomStatus(randomModes(current.random), what, monitor, waits(current));
    if (monitor) out.success(`Preset ${current.visualizer?.monitorPresets?.[monitor] ?? 'none'} on ${monitor}`);
    else if (what === 'presets') out.success(`Preset ${current.visualizer?.preset ?? 'none'}`);
    else if (what === 'backgrounds') out.success(`Background ${current.visualizer?.background ?? 'as each preset has it'}`);
    else out.success(what === 'glava' ? 'Another GLava preset' : 'Other lyric styles');
  }

  // `backdrop visualizer rate VALUE [PRESET]`: a preset's rating, by default of the one shown (on monitor, when given), or with
  // glava:NAME, style:NAME or background:NAME that of one of GLava's presets, of styles of the lyric text or of a background
  async rate(value, preset, { monitor } = {}) {
    const rating = ratingValue(value);
    if (rating === undefined) throw new Error(`rate takes ${RATE_VALUES.join(', ')}${value === undefined ? '' : `, not ${value}`}`);
    const section = this.config.get().visualizer;
    const asked = preset === undefined ? null : ratedName(preset);
    if (asked && asked.kind !== 'preset') return this.rateOther(asked, rating);
    const state = await readState(this.runtimeDir);
    const known = (state?.monitors ?? []).map(item => item.name);
    if (monitor !== undefined && state && !known.includes(monitor)) throw new Error(`No monitor ${monitor}; the daemon shows ${known.join(', ') || 'none'}`);
    const name = preset ?? state?.visualizer?.monitorPresets?.[monitor] ?? (state ? state.visualizer?.preset : section?.preset) ?? null;
    if (!name) throw new Error('No preset is in force; name the one to rate');
    if (!presetsOf(section)[name]) throw new Error(`No preset ${name} (backdrop visualizer preset lists them)`);
    rateLook(this.database, 'preset', name, rating);
    out.success(`Preset ${name} ${rating === null ? 'has no rating' : `rated ${ratingWords(rating)}`}`);
    // The info label names it
    if (state) await this.send(state, {});
  }

  async rateOther({ kind, name }, rating) {
    let rated = name;
    if (kind === 'glava') {
      if (!(await this.glavaPresets()).some(item => item.name === name)) throw new Error(`GLava's gallery has no preset ${name} (glava-gallery --list)`);
    } else if (kind === 'background') {
      if (!Object.hasOwn(BACKGROUNDS, name)) throw new Error(`No background ${name} (backdrop visualizer background lists them)`);
    } else {
      const picked = stylesNamed(name);
      const catalog = await this.lyricStyles(this.config.get().visualizer ?? {});
      rated = picked && styleName(picked);
      const unknown = !rated || (catalog && STYLE_KINDS.some(one => picked[one] && !catalog.styles[one].some(style => style.name === picked[one])));
      if (unknown) throw new Error(`No styles ${name}: a set such as neon, or ${STYLE_KINDS.join(',')} with - for the preset's own`);
    }
    rateLook(this.database, kind, rated, rating);
    out.success(`${{ glava: 'GLava preset', background: 'Background', style: 'Styles' }[kind]} ${name} ${rating === null ? 'without a rating' : `rated ${ratingWords(rating)}`}`);
  }

  // Each one's mode, and under the presets the monitors with a mode of their own; monitor: that one alone
  randomStatus(modes, what, monitor = null, waits = false) {
    for (const name of what ? [what] : RANDOM_GALLERIES) {
      const mode = randomModeOf(modes, name, monitor);
      out.print(`${name.padEnd(11)} ${fmt.bold(randomWords(mode))}${monitor ? fmt.dim(` on ${monitor}`) : ''}${name === 'presets' && !monitor && waits && mode !== 'off' ? fmt.dim(' (waiting: each monitor has a preset of its own; -m MONITOR is for that one)') : ''}`);
      if (name !== 'presets') continue;
      if (monitor) continue;
      for (const [own, mode] of Object.entries(modes.monitors)) out.print(`${''.padEnd(11)} ${fmt.bold(randomWords(mode))}${fmt.dim(` on ${own}`)}`);
    }
  }

  // `backdrop visualizer import FILE [NAME]`: a preset file of glava's gallery as visualizer.presets.NAME in the config
  // file (the file's own name by default). One of that name there is replaced only with --replace.
  async import(file, name, { replace = false } = {}) {
    if (!file) throw new Error('import takes a preset file of glava\'s gallery');
    const as = name ?? path.basename(file).replace(/\.preset$/, '');
    if (!PRESET_NAME.test(as)) throw new Error(`A preset name is letters, digits, - and _, not "${as}"`);
    const { preset, dropped } = importPreset(as, await fs.readFile(file, 'utf8'));
    const section = this.config.get().visualizer;
    const exists = await this.config.fileHas(['visualizer', 'presets', as]) || Boolean(presetsOf(section)[as]);
    if (exists && !replace) throw new Error(`A preset named ${as} exists; --replace writes over it`);
    visualizerSettings({ ...section, presets: { ...(section.presets ?? {}), [as]: preset } }, { preset: as });
    await this.config.setInFile(['visualizer', 'presets', as], preset);
    // A screenshot of what the name looked like before no longer shows it
    await fs.rm(presetShotPath(this.config.get().paths.thumbnails, as), { force: true }).catch(() => {});
    // The daemon reads the config file again when it changes
    out.success(`Preset ${as} ${exists ? 'replaced' : 'added'}`);
    if (dropped.length) out.warn(`Left out, as backdrop takes no such value: ${dropped.join(', ')}`);
    out.detail(`Switch to it with \`backdrop visualizer preset ${as}\``);
  }

  // `backdrop visualizer try FILE`: a preset file of glava's gallery over each GLava visualizer that shows, as a pick in the
  // menu: an unsaved change, which a switch of the preset keeps and a restart of the daemon or --clear drops
  async try(file, { clear = false } = {}) {
    if (clear && file) throw new Error('Give a preset file or --clear, not both');
    const service = new VisualizerService({ config: this.config, database: this.database, logger: this.logger, control: this.control, send: this.requester });
    if (clear) {
      await service.reset();
      out.success('The unsaved changes are dropped');
      return;
    }
    if (!file) throw new Error('try takes a preset file of glava\'s gallery');
    const preset = parsePreset(path.basename(file).replace(/\.preset$/, ''), await fs.readFile(file, 'utf8'));
    if (!preset) throw new Error('Not a preset backdrop can show: it needs a "-m MODULE" line of a module backdrop has, and no --pipe lines');
    const state = await service.state();
    const targets = glavaShown(this.config.get().visualizer ?? {}, state);
    if (!targets.length) throw new Error('No GLava visualizer shows (pick a preset with one: backdrop visualizer preset)');
    const gallery = await this.glavaPresets().catch(() => []);
    for (const { instance, look } of targets) await service.change(instance, presetChanges(preset, look, gallery));
    out.success(`${preset.title} shows on the desktop, unsaved`);
    if (preset.dropped.length) out.warn(`Left out, as backdrop has no option for it: ${preset.dropped.join(', ')}`);
    out.detail('Back to the look before with `backdrop visualizer try --clear`, which drops every unsaved change');
  }

  // `backdrop visualizer veil [LEVEL]`: display.veil, as label keeps its setting
  async veil(value) {
    if (value !== undefined && !VEIL_LEVELS.includes(value)) throw new Error(`veil takes ${VEIL_LEVELS.join(', ')}, not ${value}`);
    if (value !== undefined) await this.config.setInFile(['display', 'veil'], value);
    out.print(`Veil ${fmt.bold(value ?? this.config.get().display.veil)}`);
  }

  // `backdrop visualizer label [VALUE]`: display.info_label, kept in the config file; the daemon follows the file
  async label(value) {
    if (value !== undefined && !LABEL_MODES.includes(value)) throw new Error(`label takes ${LABEL_MODES.join(', ')}, not ${value}`);
    if (value !== undefined) await this.config.setInFile(['display', 'info_label'], value);
    out.print(`Info label ${fmt.bold(value ?? this.config.get().display.info_label)}`);
  }

  // `backdrop visualizer shots [NAME]`: the screenshots of the presets without one, every one (--all), or one
  async shots(name, { all = false, settle = SETTLE_S, monitor } = {}) {
    const seconds = Number(settle);
    if (!(seconds >= 5 && seconds <= 300)) throw new Error(`--settle takes 5 to 300 seconds, not ${settle}`);
    if (name !== undefined && all) throw new Error('Give a preset or --all, not both');
    const names = await this.shooter.names({ name: name ?? null, all });
    if (!names.length) {
      out.info('Every preset has a screenshot (--all takes them again)');
      return;
    }
    const minutes = Math.ceil(names.length * (seconds + 5) / 60);
    out.info(`${names.length} preset${names.length === 1 ? '' : 's'}, about ${minutes} minute${minutes === 1 ? '' : 's'}; keep the music playing and ${monitor ?? 'a monitor'} free of windows (Ctrl-C stops)`);
    // Ctrl-C puts the preset back before it ends
    const stop = new AbortController();
    const onStop = () => stop.abort();
    process.once('SIGINT', onStop);
    try {
      const results = await this.shooter.run(names, {
        monitor: monitor ?? null, settle: seconds, signal: stop.signal,
        onProgress: ({ name: preset, index, total, done, taken, reason }) => {
          if (done) out.print(`  ${taken ? fmt.green('taken') : fmt.red('not taken')}  ${preset}${reason ? `: ${reason}` : ''}  ${fmt.dim(`${index + 1} of ${total}`)}`);
        }
      });
      const taken = results.filter(result => result.taken).length;
      if (taken === names.length) out.success(`${taken} taken`);
      else {
        out.warn(`${taken} of ${names.length} taken; run it again for the rest`);
        process.exitCode = 1;
      }
    } finally {
      process.removeListener('SIGINT', onStop);
    }
  }

  // `backdrop visualizer projectm <command>`: steps, holds or rates the projectM preset on the monitor under the pointer
  async projectm(command) {
    if (!PROJECTM_COMMANDS.includes(command)) throw new Error(`projectm takes ${PROJECTM_COMMANDS.join(', ')}${command ? `, not ${command}` : ''}`);
    const state = await this.control.state();
    const { name } = await this.control.targetMonitor();
    const running = item => item.running && item.projectm;
    const here = state.monitors.find(item => item.name === name);
    const item = [here, ...state.monitors].flatMap(monitor => monitor?.visualizers ?? []).find(running);
    if (!item) throw new Error('No projectM visualizer that takes commands runs (it needs milkglass)');
    const { preset, file, rating } = item.projectm;
    const rates = ['skip', '1', '2', '3', 'unrate', 'undo'].includes(command);
    if (rates && rating === undefined) throw new Error('This milkglass keeps no ratings; it needs 0.2.0 or later');
    if (rates && command !== 'undo' && !file) throw new Error('No projectM preset shows yet');
    if (command === 'undo' && !item.projectm.undo) throw new Error('No projectM rating to take back');
    if (command === 'retry-slow' && !item.projectm.retries) throw new Error('This milkglass cannot deal slow presets again; it needs 0.7.0 or later');
    const change = !rates || command === 'undo' ? { command }
      : { command: 'rate', rating: command === 'skip' ? 0 : command === 'unrate' ? null : Number(command), file };
    const current = await this.send(state, { projectm: { instance: item.instance, ...change } });
    if (!current) this.stopped();
    if (command === 'skip') out.success(`Skipped ${preset}`);
    else if (command === 'unrate') out.success(`Took back the rating of ${preset}`);
    else if (rates && command !== 'undo') out.success(`Rated ${preset} ${command}`);
    else if (command === 'retry-slow') out.success('projectM deals its slow presets again');
    else out.success(`projectM: ${command}`);
  }

  send(state, request) {
    return sendControl(this.runtimeDir, state, request, { kill: this.kill, timeout: this.timeout, logfile: this.config.get().paths.logfile });
  }

  autoStatus(state) {
    const auto = state?.auto ?? {
      enabled: this.database.getSetting(AUTO_SETTING, false) === true, prefer: this.database.getSetting(PREFER_SETTING, DEFAULT_PREFER)
    };
    const follows = fmt.dim(`  following the ${auto.prefer === 'cover' ? 'cover' : 'wallpaper'}`);
    if (!auto.enabled) {
      out.print(`Automatic preset ${fmt.bold('off')}${follows}`);
      return;
    }
    const picked = auto.held ? `${auto.held} ${fmt.dim('(picked by hand, until the next song or view)')}` : auto.preset ? `${auto.preset} ${fmt.dim(`(${auto.reason})`)}` : fmt.dim('nothing yet');
    out.print(`Automatic preset ${fmt.bold('on')}${follows}`);
    out.print(`  ${picked}`);
    for (const [monitor, name] of Object.entries(auto.monitors ?? {})) out.print(`  ${name} ${fmt.dim(`on ${monitor} alone`)}`);
  }

  // The daemon went away (state.json removed) while a request waited for its answer
  stopped() {
    throw new Error(`The daemon stopped before it answered; see ${displayPath(this.config.get().paths.logfile)}`);
  }

  report(state, title) {
    if (!state?.visualizer) this.stopped();
    if (state.visualizer.error) throw new Error(`Visualizer off: ${state.visualizer.error}`);
    if (!state.visualizer.enabled) {
      out.info('Visualizer off (visualizer.enabled is false)');
      return;
    }
    const { preset, silenced } = state.visualizer;
    const shown = preset && !title.startsWith('Preset') ? fmt.dim(`  preset ${preset}`) : '';
    out.success(`${title}${shown}${silenced ? fmt.dim('  (waiting for sound)') : ''}`);
    for (const monitor of state.monitors) {
      const instances = monitor.visualizers ?? (monitor.visualizer ? [monitor.visualizer] : []);
      if (monitor.preset) out.print(`  ${fmt.bold(monitor.name)} ${fmt.dim(`its own preset ${monitor.preset}`)}`);
      if (!instances.length) out.print(`  ${fmt.bold(monitor.name)} ${fmt.dim('no visualizer')}`);
      for (const item of instances) out.print(`  ${fmt.bold(monitor.name)} ${item.instance ?? 'main'}: ${item.module} at ${item.geometry}`);
    }
  }
}
