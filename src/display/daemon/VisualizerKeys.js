import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { notifyKeys } from '../../utils/notify.js';
import { ratePreset, ratingWords, readRatings, stepRated } from '../../visualizer/presetRatings.js';
import { randomWords } from '../../visualizer/random.js';
import { presetsOf, sameKind } from '../../visualizer/settings.js';
import { FocusKeys } from '../FocusKeys.js';
import { run as defaultRun } from '../Monitors.js';
import { reservedPresets } from './Screensaver.js';

const ENTRY_POINT = fileURLToPath(new URL('../../index.js', import.meta.url));
const RANDOM_KEYS = { r: 'song', m: 1, o: 'off' };

function openVisualizerMenu(monitor) {
  const child = spawn(process.execPath, [ENTRY_POINT, 'menu', 'visualizer', ...(monitor ? ['-m', monitor] : [])], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

// The keys of the visualizer, for a Daemon (passed in), on an empty workspace (FocusKeys): ? the visualizer menu, n and p the next
// and previous preset of its group, 0 to 3 a rating for the preset, with Shift for the projectM preset, and r, m and o random presets with every
// song, every minute or off. They are for the focused monitor: its own preset when it has one, else the one for every
// monitor. display.keys: false turns them off.
export class VisualizerKeys {
  constructor(daemon, { keys = options => new FocusKeys(options), openMenu = openVisualizerMenu, run = defaultRun } = {}) {
    Object.assign(this, { daemon, openMenu, run });
    this.busy = false;
    this.keys = keys({ logger: daemon.logger, onKey: press => this.pressed(press) });
  }

  // Once the visualizers are up
  begin() {
    return this.keys.start();
  }

  end() {
    this.keys.stop();
  }

  // One at a time: a key held down repeats, and a switch takes a while
  async pressed(press) {
    if (this.busy || this.daemon.config.get().display?.keys === false) return;
    const action = this.actionOf(press);
    if (!action) return;
    this.busy = true;
    try {
      const monitor = await this.focused(press);
      if (press.key === '?') this.openMenu(monitor);
      else if (monitor && this.daemon.visualizers.active) {
        await this.daemon.enqueue(async () => {
          await action(monitor);
          await this.daemon.writeState();
        });
      }
    } catch (error) {
      this.daemon.logger.warn('Visualizer key failed', { key: press.key, error: error.message });
    } finally {
      this.busy = false;
    }
  }

  actionOf({ key, shifted, plain }) {
    if (key === '?') return () => {};
    if (shifted && /^[0-3]$/.test(plain)) return monitor => this.rateProjectm(monitor, Number(plain));
    if (/^[0-3]$/.test(key)) return monitor => this.rate(monitor, Number(key));
    if (key === 'n' || key === 'p') return monitor => this.step(monitor, key === 'n' ? 1 : -1);
    if (Object.hasOwn(RANDOM_KEYS, key ?? '')) return monitor => this.randomize(monitor, RANDOM_KEYS[key]);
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
    if (!name) return;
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
    if (!preset) return;
    ratePreset(this.daemon.database, preset, rating);
    this.say(`Preset ${preset} rated ${ratingWords(rating)}`);
  }

  rateProjectm(monitor, rating) {
    const { visualizers } = this.daemon;
    const shown = visualizers.describe(monitor).find(item => item.projectm?.file && item.projectm.rating !== undefined);
    if (!shown) return this.say('No projectM preset to rate here', { always: true });
    const { preset, file } = shown.projectm;
    if (visualizers.projectm({ instance: shown.instance, command: 'rate', rating, file })) this.say(`projectM ${preset} rated ${ratingWords(rating)}`, { always: true });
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
