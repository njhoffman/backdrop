import { notifyKeys } from '../../utils/notify.js';
import { ratingWords } from '../../visualizer/presetRatings.js';
import { randomModeOf, randomThing, randomWords } from '../../visualizer/random.js';
import { FocusKeys } from '../FocusKeys.js';
import { run as defaultRun } from '../Monitors.js';
import { KeyTargets } from './KeyTargets.js';
import { KeysPanel } from './KeysPanel.js';
import { PresetPanel } from './PresetPanel.js';
import { SavedLooks } from './SavedLooks.js';

// What changes by itself is the one the keys change, with every song or every minute
const EVERY_KEYS = { R: 'song', M: 1 };
// How the targets go to the randomizer: [what, the group of presets]; the others have a pace of their own
const RANDOM_TARGETS = { preset: ['presets', 'visualizer'], lyrics: ['presets', 'lyrics'], glava: ['glava'], styles: ['styles'] };
const RATINGS = [0, 1, 2, 3];
const NAME_LENGTH = 44;
const LABEL_LENGTH = 15;
const CLOSING = ['Escape', 'q'];
const short = (name, length = NAME_LENGTH) => (name.length > length ? `${name.slice(0, length - 1).trimEnd()}…` : name);
const capital = text => `${text[0].toUpperCase()}${text.slice(1)}`;

// The keys of the visualizer, for a Daemon (passed in), on an empty workspace (FocusKeys): ? a panel of the keys there are (KeysPanel), which
// Escape, Ctrl-[, q or ? closes, I what is known of the projectM preset or the wallpaper (PresetPanel) until I is pressed again, F1 the info label on and off, J and K choose what is changed there (KeyTargets), H and L go to the
// one before and the next of it, and 0 to 3 rate it, with Shift the projectM preset whatever is chosen. R and M have it, and nothing
// else, change by itself with every song or every minute, and O stops that. S saves all that shows as a preset (SavedLooks). Letters take Shift, so that none is hit by chance. They are for
// the focused monitor: its own preset when it has one, else the one for every monitor. display.keys: false turns them off.
export class VisualizerKeys {
  constructor(daemon, { keys = options => new FocusKeys(options), panel = options => new KeysPanel(daemon, options), preset = () => new PresetPanel(daemon), targets = new KeyTargets(daemon), saved = new SavedLooks(daemon), run = defaultRun } = {}) {
    Object.assign(this, { daemon, run, targets, saved });
    this.busy = false;
    this.labelOn = 'always';
    this.panel = panel({ rows: monitor => this.rowsOn(monitor) });
    this.preset = preset();
    this.keys = keys({ logger: daemon.logger, onKey: press => this.pressed(press), onLeave: () => this.panel.close() });
  }

  // Once the visualizers are up
  begin() {
    return this.keys.start();
  }

  async end() {
    this.keys.stop();
    await Promise.all([this.panel.close(), this.preset.close()]);
  }

  // Both panels off the screen while a screenshot of a preset is taken, and back after
  hold(held) {
    return Promise.all([this.panel.hold(held), this.preset.hold(held)]);
  }

  // What the panel lists on a monitor: [[{ id, text }], words]. Only what would do something there
  rowsOn(monitor) {
    const close = [[{ id: '?', text: '?' }, { id: 'q', text: 'q' }], 'or Escape, Ctrl-[: close this'];
    const key = text => ({ id: text, text });
    const targets = this.targets.on(monitor);
    const chosen = this.targets.chosen(monitor, targets);
    const change = chosen ? [
      ['title', 'What the keys change'],
      ...targets.map(target => ['target', short(target.label, LABEL_LENGTH), short(target.now ?? 'none shown'), { rating: target.rating === null ? '-' : target.rating === 0 ? 'skipped' : `${target.rating} of 3`, chosen: target === chosen }]),
      ...(targets.length > 1 ? [[[key('J'), key('K')], 'choose what to change']] : []),
      [[key('H'), key('L')], `previous, next ${chosen.label}`],
      [RATINGS.map(rating => key(String(rating))), `rate the ${chosen.label}, 0 ${chosen.id === 'wallpaper' ? 'moves it to the trash' : 'skips it'}`]
    ] : [];
    if (!this.daemon.visualizers.active) return [...change, [[], 'The visualizer is off'], close];
    return [
      ...change,
      [[key('S')], 'save all this as a new preset'],
      [[key('F1')], `info label: ${this.labelMode === 'change' ? 'on change' : this.labelMode}`],
      ...(this.preset.about(monitor) || this.preset.monitor === monitor ? [[[key('I')], `${this.preset.monitor === monitor ? 'hide ' : ''}backdrop media info`]] : []),
      ...(chosen?.id !== 'projectm' && this.targets.projectmOn(monitor) ? [[RATINGS.map(rating => ({ id: `shift+${rating}`, text: String(rating) })), 'with Shift: rate the projectM preset, 0 skips it']] : []),
      ...(this.randomOf(chosen) ? [[[key('R'), key('M')], `random ${chosen.label} alone, every song, every minute`]] : []),
      ...(randomThing(this.daemon.randomizer.modes) ? [[[key('O')], `stop the random ${this.randomWords(monitor)}`]] : []),
      close
    ];
  }

  // One at a time: a key held down repeats, and a switch takes a while
  async pressed(press) {
    if (this.daemon.config.get().display?.keys === false) return;
    if (press.key === '?') return this.togglePanel(press);
    if (CLOSING.includes(press.key)) return this.panel.close();
    const found = this.actionOf(press);
    if (this.busy || !found) return;
    this.busy = true;
    try {
      const monitor = await this.focused(press);
      // The wallpaper has its keys without the visualizer, and the preset panel closes also once there is no preset
      if (!monitor || (!this.daemon.visualizers.active && !found.target && !(found.id === 'I' && this.preset.isOpen))) return;
      const target = found.target ? this.targets.chosen(monitor) : null;
      if (found.target && !target) return;
      // It goes where the keys do
      if (this.panel.isOpen && this.panel.monitor !== monitor) this.panel.open(monitor);
      await this.panel.light(found.id, async () => {
        // What goes through the daemon's own queue must not wait in it
        if (target?.outside && !found.queued) return found.action(monitor, target);
        return this.daemon.enqueue(async () => {
          const did = await found.action(monitor, target);
          await this.daemon.writeState();
          return did;
        });
      });
    } catch (error) {
      this.daemon.logger.warn('Visualizer key failed', { key: press.key, error: error.message });
    } finally {
      this.busy = false;
    }
  }

  async togglePanel(press) {
    const monitor = await this.focused(press);
    if (!monitor || this.panel.monitor === monitor) return this.panel.close();
    // GLava's presets are not read yet with the label off
    await this.daemon.infoLabel?.loadGallery?.();
    return this.panel.open(monitor);
  }

  // { id, action(monitor) } for a key, by its id in the panel; the action answers false when there was nothing to do
  actionOf({ key, shifted, plain }) {
    if (shifted && /^[0-3]$/.test(plain)) return { id: `shift+${plain}`, action: monitor => this.rateProjectm(monitor, Number(plain)) };
    if (/^[0-3]$/.test(key)) return { id: key, target: true, action: (monitor, target) => this.rate(target, Number(key)) };
    if (key === 'H' || key === 'L') return { id: key, target: true, action: (monitor, target) => this.step(target, key === 'L' ? 1 : -1) };
    if (key === 'J' || key === 'K') return { id: key, target: true, queued: true, action: monitor => this.choose(monitor, key === 'J' ? 1 : -1) };
    if (Object.hasOwn(EVERY_KEYS, key ?? '')) return { id: key, target: true, queued: true, action: (monitor, target) => this.randomEvery(monitor, target, EVERY_KEYS[key]) };
    if (key === 'F1') return { id: key, action: () => this.toggleLabel() };
    if (key === 'I') return { id: key, action: monitor => this.togglePreset(monitor) };
    if (key === 'S') return { id: key, action: monitor => this.save(monitor) };
    if (key === 'O') return { id: key, action: monitor => this.randomOff(monitor) };
    return null;
  }

  get labelMode() {
    return this.daemon.config.get().display?.info_label ?? 'off';
  }

  // The info label off, or on as it was last (always at first), kept in the config file; the state written after it shows it
  async toggleLabel() {
    const { config } = this.daemon;
    const mode = this.labelMode;
    if (mode !== 'off') this.labelOn = mode;
    const next = mode === 'off' ? this.labelOn : 'off';
    await config.setInFile(['display', 'info_label'], next);
    config.set('display.info_label', next);
  }

  // Closed where it shows, else shown on this monitor in place of another
  togglePreset(monitor) {
    return this.preset.monitor === monitor ? this.preset.close() : this.preset.open(monitor);
  }

  // The monitor of i3's focused workspace, else the one under the pointer; null when backdrop does not show it
  async focused({ x, y }) {
    const monitors = [...this.daemon.monitors.values()];
    const workspaces = await this.run('i3-msg', ['-t', 'get_workspaces'], { timeout: 2000 }).then(text => JSON.parse(text), () => []);
    const output = workspaces.find(workspace => workspace.focused)?.output;
    const found = output ? monitors.find(monitor => monitor.name === output)
      : monitors.find(monitor => x >= monitor.x && x < monitor.x + monitor.width && y >= monitor.y && y < monitor.y + monitor.height);
    return found && !this.daemon.monitorsOff?.has(found.name) ? found.name : null;
  }

  // J and K: said in a notification where the panel does not show it
  choose(monitor, delta) {
    const target = this.targets.choose(monitor, delta);
    if (!this.panel.isOpen) this.say(`The keys change: ${target.label} (${target.now ?? 'none shown'})`, { always: true });
  }

  async save(monitor) {
    const { name, known } = await this.saved.save(monitor);
    this.say(known ? `Already saved as ${name}` : `Saved as the preset ${name}`, { always: true });
  }

  async step(target, delta) {
    const name = await target.step(delta);
    if (name === false) return false;
    this.say(`${capital(target.label)}: ${name}`);
  }

  async rate(target, rating) {
    const name = await target.rate(rating);
    if (!name) {
      this.say(`No ${target.label} to rate here`, { always: true });
      return false;
    }
    // The info label has the rating of the preset alone
    this.say(`${capital(target.label)} ${name} rated ${ratingWords(rating)}`, { always: !['preset', 'lyrics'].includes(target.id) && !this.panel.isOpen });
  }

  rateProjectm(monitor, rating) {
    const { visualizers } = this.daemon;
    const shown = this.targets.projectmOn(monitor);
    if (!shown) {
      this.say('No projectM preset to rate here', { always: true });
      return false;
    }
    const { preset, file } = shown.projectm;
    if (!visualizers.projectm({ instance: shown.instance, command: 'rate', rating, file })) return false;
    this.say(`projectM ${preset} rated ${ratingWords(rating)}`, { always: true });
    return true;
  }

  // The monitor whose own presets the keys change there, or null for the ones for every monitor
  randomTarget(monitor) {
    return this.targets.shownOn(monitor).own || Object.hasOwn(this.daemon.randomizer.modes.monitors, monitor) ? monitor : null;
  }

  // [what, group] of a target that can change by itself, or null: projectM and the wallpaper go on at a pace of their own
  randomOf(target) {
    return (target && RANDOM_TARGETS[target.id.split(':')[0]]) ?? null;
  }

  // What changes by itself, as seen from a monitor: "lyrics presets every song"
  randomWords(monitor) {
    const { randomizer } = this.daemon;
    const { modes } = randomizer;
    const what = randomThing(modes);
    const mode = what === 'presets' ? [modes.monitors[monitor], modes.presets, ...Object.values(modes.monitors)].find(value => value && value !== 'off') : modes[what];
    const name = what === 'presets' ? (randomizer.groupOn(monitor) === 'lyrics' ? 'lyrics presets' : 'presets') : what === 'glava' ? 'GLava presets' : 'styles';
    return `${name} ${randomWords(mode)}`;
  }

  async randomEvery(monitor, target, mode) {
    const { randomizer } = this.daemon;
    const random = this.randomOf(target);
    if (!random) {
      this.say(`The ${target.label} changes at its own pace; R and M are for presets, GLava and styles`, { always: true });
      return false;
    }
    const [what, group] = random;
    const own = what === 'presets' ? this.randomTarget(monitor) : null;
    if (group) await randomizer.set('from', group);
    await randomizer.set(what, mode, own);
    this.targets.keep(target.id);
    this.say(`Random ${this.randomWords(monitor)}${own ? ` on ${own}` : ''}`);
  }

  // All of it, a monitor's own presets too
  async randomOff(monitor) {
    const { randomizer } = this.daemon;
    const { modes } = randomizer;
    const what = randomThing(modes);
    if (!what) return false;
    // The keys go on changing what they did
    const target = this.targets.chosen(monitor);
    if (modes[what] !== 'off') await randomizer.set(what, 'off');
    for (const own of Object.keys(modes.monitors)) await randomizer.set('presets', 'off', own);
    if (target) this.targets.keep(target.id);
    this.say('Nothing random');
  }

  // A notification of what a key did, where the info label does not show it
  say(message, { always = false } = {}) {
    if (always || this.labelMode === 'off') notifyKeys(message, { logger: this.daemon.logger });
  }
}
