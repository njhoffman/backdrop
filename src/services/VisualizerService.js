import { execFile } from 'child_process';
import YAML from 'yaml';
import { sendControl } from '../display/control.js';
import { DisplayControl } from '../display/DisplayControl.js';
import { reservedMessage, reservedPresets } from '../display/daemon/Screensaver.js';
import fs from 'fs-extra';
import { presetShot, presetShotPath } from '../visualizer/PresetShots.js';
import { ruleProblem, sameWhen } from '../visualizer/autoRules.js';
import { BUILTIN_PRESETS } from '../visualizer/presets.js';
import { readGlavaVersion } from '../visualizer/GlavaVisualizer.js';
import { SWATCHES, moduleFields } from '../visualizer/moduleSettings.js';
import { paletteFields, readStyles } from '../visualizer/paletteStyles.js';
import { presetFields, readPresets } from '../visualizer/galleryPresets.js';
import { BACKGROUNDS } from '../visualizer/backgroundNames.js';
import { STYLE_KINDS, pickerFields, readLyricStyles, stylesIn } from '../visualizer/styles.js';
import { lyricLookChanges, lyricLookFields, lyricLooks, textOf } from '../visualizer/lyricLooks.js';
import { pageSleeveVersion, readStyleDefaults, sleeveCommand } from '../visualizer/sleeveVersion.js';
import { LAYOUTS, listedPresets, presetLayout } from '../visualizer/layouts.js';
import { installedFonts } from '../visualizer/fonts.js';
import { STYLE_GROUPS, styleFields } from '../visualizer/styleFields.js';
import {
  ANCHORS, MODULES, PALETTE_PICKS, PROJECTM_TRAITS, commandSetting, deepMerge, SLEEVE_ALIGNS, SLEEVE_COVERS, SLEEVE_NOW, SLEEVE_POSITIONS, instanceLook, instanceRaw, lookAsPreset, presetInfo, presetsOf, monitorLive, presetSummary, visualizerSettings
} from '../visualizer/settings.js';

// The running visualizer's look, its presets and live changes, for the rofi menu and the web interface's Visualizer page
// (docs/specs/web.md): what each instance looks like now, changes sent to the daemon as control requests
// (visualizer_set, checked against the section first, kept until the daemon restarts), presets, reset, and saving the
// look as a preset in the config file (ConfigManager.setInFile, which keeps the file's comments).

export const PRESET_NAME = /^[A-Za-z0-9_-]+$/;
// How long a read of `sleeve --version` or `glava --version` is kept, for the web server that runs for days while sleeve is upgraded
const SLEEVE_VERSION_MS = 60000;

const installedGlava = () => readGlavaVersion((file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 5000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
}));

export class VisualizerService {
  // reload: read the config file's visualizer section again before each call, for a long-running caller (the web
  // server) that must see presets saved since it started and edits made by hand
  // sleeveVersion: reads the sleeve version the pages take options by (null without one), for the page's sleeve fields;
  // sleeveDefaults: reads sleeve's style defaults given that version (null before 0.102.0)
  constructor({ config, database, logger, control, send = sendControl, reload = false, sleeveVersion = null, sleeveDefaults = null, lyricStyles = null, glavaVersion = installedGlava, glavaStyles = readStyles, glavaPresets = readPresets, now = () => Date.now() }) {
    this.config = config;
    // The configured sleeve's, or the older of it and a relay server's sleeved the daemon follows
    this.readSleeveVersion = sleeveVersion ?? (() => pageSleeveVersion(this.config.get().visualizer ?? {}, this.config.get().paths?.runtime));
    this.readSleeveDefaults = sleeveDefaults ?? (version => readStyleDefaults(sleeveCommand(this.config.get().visualizer ?? {}), version));
    // sleeve's styles of the lyric text given that version (styles.js), null before 0.118.0
    this.readLyricStyles = lyricStyles ?? (version => readLyricStyles(sleeveCommand(this.config.get().visualizer ?? {}), version));
    this.now = now;
    this.sleeveRead = null;
    this.readGlavaVersion = glavaVersion;
    this.glavaRead = null;
    this.readStyles = glavaStyles;
    this.readPresets = glavaPresets;
    this.reload = reload;
    this.logger = logger;
    this.control = control ?? new DisplayControl({ config, database });
    this.sendControl = send;
  }

  // The installed sleeve's version, read again after SLEEVE_VERSION_MS
  async sleeveVersion() {
    if (!this.sleeveRead || this.now() - this.sleeveRead.at > SLEEVE_VERSION_MS) {
      const version = await this.readSleeveVersion().catch(() => null);
      const [defaults, fonts, catalog] = await Promise.all([this.readSleeveDefaults(version).catch(() => null), installedFonts(), this.readLyricStyles(version).catch(() => null)]);
      this.sleeveRead = { at: this.now(), version, defaults, fonts, catalog };
    }
    return this.sleeveRead.version;
  }

  // The installed glava's, the same
  async glavaVersion() {
    if (!this.glavaRead || this.now() - this.glavaRead.at > SLEEVE_VERSION_MS) {
      this.glavaRead = { at: this.now(), version: await this.readGlavaVersion() };
    }
    return this.glavaRead.version;
  }

  get section() {
    return this.config.get().visualizer ?? {};
  }

  // After writing the file: the section in memory follows it, so this process's next call sees its own change (the
  // menu saving a preset and then changing it), whatever reload says
  async written() {
    if (await this.hasFile()) await this.config.reloadSection('visualizer');
  }

  // Without a config file there is nothing newer to read than what is in memory
  hasFile() {
    return this.config.configPath ? fs.pathExists(this.config.configPath) : false;
  }

  async refresh() {
    if (this.reload && await this.hasFile()) await this.config.reloadSection('visualizer');
  }

  // The running daemon's state; changes need one
  async state() {
    const state = await this.control.state({ required: false });
    if (!state) throw new Error('The daemon is not running (start it to change the visualizer)');
    return state;
  }

  // The preset and live changes in force: the daemon's while it runs, else the config's preset
  static options(state, section) {
    return state ? { preset: state.visualizer?.preset ?? null, live: state.visualizer?.live ?? {}, ...stylesIn(state.visualizer) } : { preset: section.preset ?? null, live: {} };
  }

  // Everything the Visualizer page shows: whether the daemon runs, the visualizer is on (and why not), the active
  // preset and every preset (built in, from the config, or both), each instance's look and the colors last sent to
  // it, whether it has live changes, and the choices each setting takes.
  async describe() {
    await this.refresh();
    const state = await this.control.state({ required: false });
    const section = this.section;
    const options = VisualizerService.options(state, section);
    const names = state?.visualizer?.instances?.length ? state.visualizer.instances
      : (Array.isArray(section.instances) && section.instances.length ? section.instances.map(item => item.name) : ['main']);
    const sent = name => state?.monitors?.flatMap(monitor => monitor.visualizers ?? []).find(item => item.instance === name)?.colors ?? null;
    const own = section.presets ?? {};
    const details = await this.presetDetails();
    const looks = names.map(name => [name, instanceLook(section, options, name)]);
    const sleeveVersion = looks.some(([, look]) => look.engine === 'sleeve') ? await this.sleeveVersion() : null;
    const glavaVersion = looks.some(([, look]) => look.colorOption && look.engine !== 'sleeve') ? await this.glavaVersion() : null;
    const styles = glavaVersion ? await this.readStyles(glavaVersion) : [];
    const gallery = glavaVersion ? await this.readPresets(glavaVersion).catch(() => []) : [];
    return {
      running: Boolean(state),
      enabled: state ? Boolean(state.visualizer?.enabled) : Boolean(section.enabled),
      error: state?.visualizer?.error ?? null,
      wallpaper: state ? state.wallpaper !== false : null,
      preset: options.preset,
      // The screensaver's own look only while it is on (or still in force)
      // Each with its description (or null), details (notes, maybe none), a summary made from its instances, how its
      // moving cover is drawn (or null), and when its screenshot was taken (ms, or null: none yet), which
      // /visualizer-shots/<name>.jpg serves
      presets: listedPresets(section, [options.preset]).filter(name => !this.reserved(state).includes(name) || name === options.preset).map(name => ({
        name, layout: LAYOUTS[presetLayout(section, name)].title, source: own[name] ? (BUILTIN_PRESETS[name] ? 'config, over the built-in one' : 'config') : 'built in',
        description: details[name].description, details: details[name].details, summary: details[name].summary,
        animation: details[name].animation, screenshot: details[name].shot?.mtime ?? null
      })),
      // What is behind every preset: the one picked (null: each preset's own) and those there are
      background: { picked: state?.visualizer?.background ?? null, names: Object.entries(BACKGROUNDS).map(([name, about]) => ({ name, about })) },
      // What no preset looks like: the section's own settings
      none: { summary: presetSummary(section, null) },
      changed: Object.keys(options.live).length > 0,
      // yaml: the instance's settings as they apply now and its live changes alone, for the page's Advanced box
      // fields: a sleeve instance's lyrics, words, backing, opacity and now panel settings (styleFields), a GLava one's
      // palette and module settings (paletteFields, moduleFields), null for others
      sleeveVersion,
      instances: looks.map(([name, look]) => ({
        name, look, changed: Boolean(options.live[name]), sent: sent(name),
        // What each monitor's milkglass shows, while one runs: [{ monitor, preset, file, locked, rating?, undo?, looks? }]
        projectm: projectmOf(state, name),
        fields: look.engine === 'sleeve' ? [...pickerFields(this.sleeveRead?.catalog, state?.visualizer?.styles?.picked, instanceRaw(section, options, name).sleeve), ...lyricLookFields(section, options, name), ...styleFields(look, sleeveVersion, this.sleeveRead?.defaults ?? null, this.sleeveRead?.fonts)] : look.colorOption && glavaVersion ? [...presetFields(look, gallery), ...paletteFields(look, glavaVersion, styles), ...moduleFields(look, glavaVersion)] : null,
        yaml: { settings: toYaml(instanceRaw(section, options, name)), live: options.live[name] ? toYaml(options.live[name]) : '' }
      })),
      choices: {
        modules: MODULES, anchors: ANCHORS, picks: PALETTE_PICKS, swatches: SWATCHES, traits: PROJECTM_TRAITS,
        sleeve: { now: SLEEVE_NOW, positions: SLEEVE_POSITIONS, aligns: SLEEVE_ALIGNS, covers: Object.keys(SLEEVE_COVERS), groups: STYLE_GROUPS.filter(group => group !== 'styles' || this.sleeveRead?.catalog) }
      }
    };
  }

  // Every preset's description (or null), details, summary, animation and screenshot ({ path, mtime } or null), by name, for the menu
  // and the page
  async presetDetails() {
    const dir = this.config.get().paths.thumbnails;
    const entries = await Promise.all(Object.entries(presetInfo(this.section))
      .map(async ([name, item]) => [name, { ...item, shot: await presetShot(dir, name) }]));
    return Object.fromEntries(entries);
  }

  // Sends a control request and waits for it; a visualizer_set the daemon refused is an error
  async send(state, change) {
    const { paths } = this.config.get();
    const current = await this.sendControl(paths.runtime, state, change, { logfile: paths.logfile });
    if (change.visualizer_set && current) {
      const { instance, changes } = change.visualizer_set;
      const applied = current.visualizer?.live?.[instance];
      // A clear may leave the instance no changes at all
      if (changes && (!applied || !Object.keys(changes).every(key => applied[key] !== undefined))) {
        throw new Error(`The daemon refused the change; see ${paths.logfile}`);
      }
    }
    return current;
  }

  async setEnabled(on) {
    return this.send(await this.state(), { visualizer: Boolean(on) });
  }

  // Changes one instance's look until the daemon restarts, checked against the section, preset and earlier changes
  // first, e.g. { module: 'radial' }, { opacity: 0.6 }, { placement: { anchor: 'top' } }, { palette: { source: 'wallpaper' } }
  // restricted (the web page): a change that would run a program of its choosing is refused
  async change(instance, changes, { restricted = false } = {}) {
    const command = restricted && commandSetting(changes);
    if (command) throw Object.assign(new Error(`${command} runs a command; change it in the config file`), { status: 403 });
    await this.refresh();
    const state = await this.state();
    const visualizer = state.visualizer ?? {};
    const live = { ...(visualizer.live ?? {}) };
    // Merged as the daemon merges them, so a nested change (sleeve: { background }) is checked with the rest kept
    live[instance] = deepMerge(live[instance] ?? {}, changes);
    // A monitor's own preset (NAME@MONITOR) is checked with the monitors' presets as the daemon has them
    const monitorPresets = { ...(visualizer.autoMonitorPresets ?? {}), ...(visualizer.monitorPresets ?? {}) };
    visualizerSettings(this.section, { preset: visualizer.preset ?? null, live, ...stylesIn(visualizer), ...(Object.keys(monitorPresets).length ? { monitorPresets } : {}) });
    return this.send(state, { visualizer_set: { instance, changes } });
  }

  // Picks styles of the lyric text for every preset and monitor: { KIND: NAME, or null for the preset's own }, or 'random'
  // for one of each kind. They stay until changed, over a restart too.
  async setStyles(styles) {
    if (styles !== 'random') {
      const wrong = Object.entries(styles ?? {}).find(([kind, name]) => !STYLE_KINDS.includes(kind) || !(name === null || typeof name === 'string'));
      if (wrong || !Object.keys(styles ?? {}).length) throw new Error(`Give styles as ${STYLE_KINDS.join(', ')}, each a name or null`);
    }
    const state = await this.send(await this.state(), { styles });
    const picked = state?.visualizer?.styles?.picked ?? {};
    if (styles !== 'random' && Object.entries(styles).some(([kind, name]) => (picked[kind] ?? null) !== name)) {
      throw new Error(`The daemon refused the styles; see ${this.config.get().paths.logfile}`);
    }
    return picked;
  }

  // What is behind every preset, on every monitor, until changed: a name of backgrounds.js, null for each preset's own, or
  // 'random'. It stays over a restart too.
  async setBackground(name) {
    if (name !== null && name !== 'random' && !Object.hasOwn(BACKGROUNDS, name)) throw new Error(`No background named ${name}`);
    const state = await this.send(await this.state(), { background: name });
    const picked = state?.visualizer?.background ?? null;
    if (name !== 'random' && picked !== name) throw new Error(`The daemon refused the background; see ${this.config.get().paths.logfile}`);
    return picked;
  }

  // A saved lyrics look over an instance's lyric text (name), or the preset's own text again (null)
  async setLyricLook(instance, name) {
    await this.refresh();
    if (name === null) return this.send(await this.state(), { visualizer_set: { instance, clear: 'lyrics' } });
    const look = lyricLooks(this.section).find(item => item.name === name);
    if (!look) throw new Error(`No lyrics look named ${name}`);
    return this.change(instance, lyricLookChanges(look));
  }

  // Writes an instance's lyric text as it is now into the config as visualizer.lyric_looks.<name>, one of the
  // saved looks; the daemon reads the config again, and the instance keeps its text. options: the look in force, as
  // instanceRaw takes it. An existing one is replaced only with replace; otherwise the error has status 409.
  async saveLyricLook(name, options, instance, { replace = false } = {}) {
    if (typeof name !== 'string' || !PRESET_NAME.test(name)) throw new Error(`A look's name is letters, digits, - and _, not "${name}"`);
    await this.refresh();
    const section = this.section;
    if (!replace && lyricLooks(section).some(look => look.name === name)) throw Object.assign(new Error(`A lyrics look named ${name} exists`), { status: 409 });
    const look = textOf(instanceRaw(section, options, instance).sleeve);
    const description = section.lyric_looks?.[name]?.description;
    visualizerSettings({ ...section, lyric_looks: { ...(section.lyric_looks ?? {}), [name]: look } }, options);
    await this.config.setInFile(['visualizer', 'lyric_looks', name], description ? { description, ...look } : look);
    await this.written();
    await this.refresh();
    const state = await this.control.state({ required: false });
    if (state) await this.send(state, { reload_config: true });
    this.logger.info('Lyrics look saved', { name });
    return { name, look };
  }

  // The Advanced box's changes: YAML of visualizer settings for one instance (`placement: { size: 0.3 }`), parsed and
  // applied as change() applies the page's controls
  async changeYaml(instance, text, options = {}) {
    let changes;
    try {
      changes = YAML.parse(String(text ?? ''));
    } catch (error) {
      throw new Error(`The changes are not YAML: ${error.message.split('\n')[0]}`);
    }
    if (changes === null || typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length) {
      throw new Error('Give the changes as a mapping of visualizer settings, such as `opacity: 0.6`');
    }
    return this.change(instance, changes, options);
  }

  // The presets kept for the screensaver while it is off
  reserved(state) {
    return reservedPresets(this.config.get(), Boolean(state?.screensaver?.active));
  }

  // Switches to a preset (null for none), checked before the daemon sees it; live changes stay. The screensaver's
  // own preset only while the screensaver is on.
  async setPreset(name) {
    await this.refresh();
    const state = await this.state();
    if (name && this.reserved(state).includes(name)) throw new Error(reservedMessage(name));
    visualizerSettings(this.section, { preset: name, live: state.visualizer?.live ?? {} });
    return this.send(state, { preset: name, ...this.turnsOn(state, name) });
  }

  // A preset picked while the visualizer is off would only be noted: one that shows something turns the visualizer on
  // with it. A wallpaper-only one (visible: false, as still and blank) does its work with the visualizer off.
  turnsOn(state, name) {
    if (!name || state.visualizer?.enabled !== false) return {};
    const preset = presetsOf(this.section)[name];
    return preset && preset.visible !== false ? { visualizer: true } : {};
  }

  // Gives a monitor its own preset (null: the one for every monitor there again), checked before the daemon sees it. Random
  // presets there end with it, unless picked is false (one dealt at random, or a try taken back)
  async setMonitorPreset(monitor, name, { picked = true } = {}) {
    await this.refresh();
    const state = await this.state();
    if (name && this.reserved(state).includes(name)) throw new Error(reservedMessage(name));
    const assigned = state.visualizer?.monitorPresets ?? {};
    if (name) visualizerSettings(this.section, { monitorPresets: { ...assigned, [monitor]: name } });
    return this.send(state, { monitor_preset: { monitor, preset: name, ...(picked ? { picked } : {}) }, ...this.turnsOn(state, name) });
  }

  // A request for an instance's projectM presets (VisualizerManager.projectm). A rating is for the preset showing on
  // monitor, which file names, so one that changed meanwhile is not rated by mistake.
  async projectm(instance, { command, rating = null, monitor = null, file = null }) {
    const state = await this.state();
    const shown = projectmOf(state, instance);
    if (!shown?.length) throw Object.assign(new Error(`${instance} shows no projectM presets that take commands (it needs milkglass)`), { status: 409 });
    if (!['next', 'previous', 'lock', 'unlock', 'rate', 'undo', 'retry-slow'].includes(command)) throw new Error(`Unknown projectM command ${command}`);
    if (command === 'retry-slow' && !shown.some(item => item.retries)) throw Object.assign(new Error('This milkglass cannot deal slow presets again; it needs 0.7.0 or later'), { status: 409 });
    if (command !== 'rate') return this.send(state, { projectm: { instance, command } });
    if (!(rating === null || [0, 1, 2, 3].includes(rating))) throw new Error('A rating is 0 (skip) to 3, or null for none');
    if (!shown.some(item => item.monitor === monitor && item.file && item.file === file && item.rating !== undefined)) {
      throw Object.assign(new Error('The preset changed meanwhile, or cannot be rated'), { status: 409 });
    }
    return this.send(state, { projectm: { instance, command, rating, file } });
  }

  // The menu's keep: the automatic preset leaves this preset until the next song or change of view
  async holdPreset(name) {
    return this.send(await this.state(), { hold: name });
  }

  // Drops every live change
  async reset() {
    return this.send(await this.state(), { visualizer_reset: true });
  }

  // Whether a preset of that name exists, in the file or built in
  async presetExists(name) {
    return await this.config.fileHas(['visualizer', 'presets', name]) || Boolean(presetsOf(this.section)[name]);
  }

  // Writes the active preset with the live changes into the config as visualizer.presets.<name>, keeping the file's
  // other lines and comments, then switches the daemon to it with the changes dropped, so nothing moves. An existing
  // preset is replaced only with replace; otherwise the error has status 409.
  // A monitor's own look as options for lookAsPreset: its own preset with the changes made to it (NAME@MONITOR)
  static monitorOptions(state, monitor) {
    const own = (state?.monitors ?? []).find(item => item.name === monitor)?.preset ?? null;
    if (!own) throw Object.assign(new Error(`${monitor} has no preset of its own`), { status: 409 });
    return { preset: own, live: monitorLive(state.visualizer?.live ?? {}, monitor) ?? {}, ...stylesIn(state.visualizer) };
  }

  // monitor: save that monitor's own look (its preset and its changes), and give the monitor the saved preset,
  // dropping only its changes; without, the look for every monitor, which the daemon then switches to
  async savePreset(name, { replace = false, monitor = null } = {}) {
    if (typeof name !== 'string' || !PRESET_NAME.test(name)) throw new Error(`A preset name is letters, digits, - and _, not "${name}"`);
    await this.refresh();
    const state = await this.state();
    if (!replace && await this.presetExists(name)) {
      throw Object.assign(new Error(`A preset named ${name} exists`), { status: 409 });
    }
    const section = this.section;
    const options = monitor ? VisualizerService.monitorOptions(state, monitor) : VisualizerService.options(state, section);
    const look = lookAsPreset(section, options);
    // Checked as the daemon will read it
    visualizerSettings({ ...section, presets: { ...(section.presets ?? {}), [name]: look } }, { preset: name });
    // Saving over the preset in force keeps its description; any other name gets the summary until one is written
    const own = presetInfo(section)[name];
    const description = name === options.preset ? own?.description : null;
    await this.config.setInFile(['visualizer', 'presets', name], description ? { description, ...look } : look);
    await this.written();
    // A screenshot of what the name looked like before no longer shows it
    await fs.remove(presetShotPath(this.config.get().paths.thumbnails, name)).catch(() => {});
    await this.refresh();
    await this.send(state, monitor
      ? { reload_config: true, visualizer_reset: { monitor }, monitor_preset: { monitor, preset: name } }
      : { reload_config: true, visualizer_reset: true, preset: name });
    this.logger.info('Visualizer preset saved', { preset: name, ...(monitor ? { monitor } : {}) });
    return { name, look };
  }

  // What names a preset and would break, or show nothing, without it: config keys, and the monitors it was given to
  presetUsers(name, state = null) {
    const { screensaver = {} } = this.config.get();
    const { auto, monitor_presets: monitors, preset_elsewhere: elsewhere } = this.section;
    const given = Object.entries(state?.visualizer?.monitorPresets ?? {}).filter(([, preset]) => preset === name).map(([monitor]) => monitor);
    return [
      ...(auto?.rules ?? []).flatMap((rule, index) => (rule?.preset === name ? [`visualizer.auto.rules (rule ${index + 1})`] : [])),
      ...Object.entries(monitors ?? {}).filter(([, preset]) => preset === name).map(([monitor]) => `visualizer.monitor_presets.${monitor}`),
      ...(elsewhere === name ? ['visualizer.preset_elsewhere'] : []),
      ...['preset', 'preset_without_lyrics'].filter(key => screensaver[key] === name).map(key => `screensaver.${key}`),
      ...given.filter(monitor => monitors?.[monitor] !== name).map(monitor => `monitor ${monitor}`)
    ];
  }

  // Removes a preset saved in the config file (removeInFile), and has the daemon read its presets again. A built-in
  // preset has nothing in the file to remove; one the config sets over a built-in one goes back to the built-in. The
  // preset in use, the daemon's or the config's own visualizer.preset, is refused.
  async deletePreset(name) {
    if (typeof name !== 'string' || !PRESET_NAME.test(name)) throw new Error(`A preset name is letters, digits, - and _, not "${name}"`);
    await this.refresh();
    if (!await this.config.fileHas(['visualizer', 'presets', name])) {
      throw Object.assign(new Error(BUILTIN_PRESETS[name] ? `${name} is built in; only presets saved in the config can be deleted` : `No preset named ${name} in the config`),
        { status: BUILTIN_PRESETS[name] ? 409 : 404 });
    }
    const state = await this.control.state({ required: false });
    const active = state ? state.visualizer?.preset ?? null : this.section.preset ?? null;
    if (active === name || this.section.preset === name) {
      throw Object.assign(new Error(`${name} is in use; switch to another preset first`), { status: 409 });
    }
    // Deleting one over a built-in leaves the built-in under its name
    if (!BUILTIN_PRESETS[name]) {
      if (this.reload && await this.hasFile()) await this.config.reloadSection('screensaver');
      const users = this.presetUsers(name, state);
      if (users.length) throw Object.assign(new Error(`${name} is used by ${users.join(', ')}; change that first`), { status: 409 });
    }
    // Whatever else would leave a section the daemon refuses: nothing is written
    const presets = Object.fromEntries(Object.entries(this.section.presets ?? {}).filter(([key]) => key !== name));
    visualizerSettings({ ...this.section, presets });
    await this.config.removeInFile(['visualizer', 'presets', name]);
    await this.written();
    await fs.remove(presetShotPath(this.config.get().paths.thumbnails, name)).catch(() => {});
    await this.refresh();
    if (state) await this.send(state, { reload_config: true });
    this.logger.info('Visualizer preset deleted', { preset: name });
    return { name, restored: Boolean(BUILTIN_PRESETS[name]) };
  }

  // The menu's save auto: gives preset to a moment (when: { view, lyrics, music, prefer, image }) as a rule in
  // visualizer.auto.rules. A rule for the same moment is replaced; a new one goes first, since the first that fits wins
  // and the config's rules come before the built-in ones. The daemon reloads the config and the automatic preset picks
  // again. Returns { rule, replaced: the preset the moment had, or null }.
  async saveAutoRule(when, preset) {
    await this.refresh();
    const section = this.section;
    const rule = { when, preset };
    const problem = Object.keys(when ?? {}).length ? ruleProblem(rule, Object.keys(presetsOf(section))) : 'needs at least one condition';
    if (problem) throw new Error(`Not a rule: ${problem}`);
    const rules = section.auto?.rules ?? [];
    const same = item => sameWhen(item.when, when);
    const replaced = rules.find(same)?.preset ?? null;
    const next = [rule, ...rules.filter(item => !same(item))];
    await this.config.setInFile(['visualizer', 'auto', 'rules'], next);
    await this.written();
    // In memory too, for a caller that does not read the file again (the menu, which shows what a save replaces)
    this.config.set('visualizer.auto', { ...(section.auto ?? {}), rules: next });
    await this.refresh();
    const state = await this.control.state({ required: false });
    if (state) await this.send(state, { reload_config: true });
    this.logger.info('Automatic preset rule saved', { when, preset, replaced });
    return { rule, replaced };
  }
}

function projectmOf(state, instance) {
  const shown = (state?.monitors ?? []).flatMap(monitor => (monitor.visualizers ?? [])
    .filter(item => item.instance === instance && item.running && item.projectm).map(item => ({ monitor: monitor.name, ...item.projectm })));
  return shown.length ? shown : null;
}

function toYaml(value) {
  return Object.keys(value ?? {}).length ? YAML.stringify(value, { indent: 2, lineWidth: 0 }) : '';
}
