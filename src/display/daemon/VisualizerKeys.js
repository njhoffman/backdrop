import { notifyKeys } from '../../utils/notify.js';
import { ratePreset, ratingWords, readRatings, stepRated } from '../../visualizer/presetRatings.js';
import { randomWords } from '../../visualizer/random.js';
import { presetsOf, sameKind } from '../../visualizer/settings.js';
import { FocusKeys } from '../FocusKeys.js';
import { run as defaultRun } from '../Monitors.js';
import { KeysPanel } from './KeysPanel.js';
import { reservedPresets } from './Screensaver.js';

const RANDOM_KEYS = { R: 'song', M: 1, O: 'off' };
const RATINGS = [0, 1, 2, 3];
const CLOSING = ['Escape', 'q'];

// The keys of the visualizer, for a Daemon (passed in), on an empty workspace (FocusKeys): ? a panel of the keys there are (KeysPanel), which
// Escape, q or ? closes, N and P the next and previous preset of its group, 0 to 3 a rating for the preset, with Shift for the projectM
// preset, and R, M and O random presets with every song, every minute or off. Letters take Shift, so that none is hit by chance. They are for
// the focused monitor: its own preset when it has one, else the one for every monitor. display.keys: false turns them off.
export class VisualizerKeys {
  constructor(daemon, { keys = options => new FocusKeys(options), panel = options => new KeysPanel(daemon, options), run = defaultRun } = {}) {
    Object.assign(this, { daemon, run });
    this.busy = false;
    this.panel = panel({ rows: monitor => this.rowsOn(monitor) });
    this.keys = keys({ logger: daemon.logger, onKey: press => this.pressed(press), onLeave: () => this.panel.close() });
  }

  // Once the visualizers are up
  begin() {
    return this.keys.start();
  }

  async end() {
    this.keys.stop();
    await this.panel.close();
  }

  // What the panel lists on a monitor: [[{ id, text }], words]. Only what would do something there
  rowsOn(monitor) {
    const close = [[{ id: '?', text: '?' }, { id: 'q', text: 'q' }], 'or Escape: close this'];
    if (!this.daemon.visualizers.active) return [[[], 'The visualizer is off'], close];
    const key = text => ({ id: text, text });
    return [
      [[key('N')], 'next preset'],
      [[key('P')], 'previous preset'],
      [RATINGS.map(rating => key(String(rating))), 'rate the preset'],
      ...(this.projectmOn(monitor) ? [[RATINGS.map(rating => ({ id: `shift+${rating}`, text: String(rating) })), 'with Shift: rate the projectM preset, 0 skips it']] : []),
      [[key('R')], 'random preset every song'],
      [[key('M')], 'random preset every minute'],
      [[key('O')], 'random presets off'],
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
      if (!monitor || !this.daemon.visualizers.active) return;
      // It goes where the keys do
      if (this.panel.isOpen && this.panel.monitor !== monitor) this.panel.open(monitor);
      await this.panel.light(found.id, () => this.daemon.enqueue(async () => {
        const did = await found.action(monitor);
        await this.daemon.writeState();
        return did;
      }));
    } catch (error) {
      this.daemon.logger.warn('Visualizer key failed', { key: press.key, error: error.message });
    } finally {
      this.busy = false;
    }
  }

  async togglePanel(press) {
    const monitor = await this.focused(press);
    if (!monitor || this.panel.monitor === monitor) return this.panel.close();
    return this.panel.open(monitor);
  }

  // { id, action(monitor) } for a key, by its id in the panel; the action answers false when there was nothing to do
  actionOf({ key, shifted, plain }) {
    if (shifted && /^[0-3]$/.test(plain)) return { id: `shift+${plain}`, action: monitor => this.rateProjectm(monitor, Number(plain)) };
    if (/^[0-3]$/.test(key)) return { id: key, action: monitor => this.rate(monitor, Number(key)) };
    if (key === 'N' || key === 'P') return { id: key, action: monitor => this.step(monitor, key === 'N' ? 1 : -1) };
    if (Object.hasOwn(RANDOM_KEYS, key ?? '')) return { id: key, action: monitor => this.randomize(monitor, RANDOM_KEYS[key]) };
    return null;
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

  // The preset a monitor shows, and whether it is its own
  shownOn(monitor) {
    const { visualizers, screensaver } = this.daemon;
    const own = screensaver?.active ? undefined : visualizers.assignedPresets[monitor];
    return { own: own !== undefined, preset: own ?? visualizers.autoMonitorPresets?.[monitor] ?? visualizers.settings?.preset ?? null };
  }

  async step(monitor, delta) {
    const { daemon } = this;
    const settings = daemon.config.get();
    const reserved = reservedPresets(settings, Boolean(daemon.screensaver?.active));
    const names = Object.entries(presetsOf(settings.visualizer)).filter(([name, preset]) => !reserved.includes(name) && preset.visible !== false).map(([name]) => name);
    const { own, preset } = this.shownOn(monitor);
    const name = stepRated(sameKind(settings.visualizer, names, preset), preset, delta, readRatings(daemon.database));
    if (!name) return false;
    if (own) await daemon.visualizers.setMonitorPreset(monitor, name);
    else {
      daemon.visualizers.pickedByHand?.();
      await daemon.visualizers.setPreset(name);
      // The automatic preset leaves it until the next song, as one kept in the menu
      daemon.autoPreset?.pickedByHand(name);
    }
    this.say(`Preset ${name}${own ? ` on ${monitor}` : ''}`);
  }

  rate(monitor, rating) {
    const { preset } = this.shownOn(monitor);
    if (!preset) return false;
    ratePreset(this.daemon.database, preset, rating);
    this.say(`Preset ${preset} rated ${ratingWords(rating)}`);
  }

  // The projectM preset a monitor shows that can be rated
  projectmOn(monitor) {
    return this.daemon.visualizers.describe(monitor).find(item => item.projectm?.file && item.projectm.rating !== undefined);
  }

  rateProjectm(monitor, rating) {
    const { visualizers } = this.daemon;
    const shown = this.projectmOn(monitor);
    if (!shown) {
      this.say('No projectM preset to rate here', { always: true });
      return false;
    }
    const { preset, file } = shown.projectm;
    if (!visualizers.projectm({ instance: shown.instance, command: 'rate', rating, file })) return false;
    this.say(`projectM ${preset} rated ${ratingWords(rating)}`, { always: true });
    return true;
  }

  async randomize(monitor, mode) {
    const { randomizer } = this.daemon;
    const own = this.shownOn(monitor).own || Object.hasOwn(randomizer.modes.monitors, monitor);
    await randomizer.set('presets', mode, own ? monitor : null);
    this.say(`Random presets ${randomWords(mode)}${own ? ` on ${monitor}` : ''}`);
  }

  // A notification of what a key did, where the info label does not show it
  say(message, { always = false } = {}) {
    if (always || (this.daemon.config.get().display?.info_label ?? 'off') === 'off') notifyKeys(message, { logger: this.daemon.logger });
  }
}
