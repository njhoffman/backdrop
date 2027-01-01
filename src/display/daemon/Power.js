import fs from 'fs';
import path from 'path';
import { notifyMode, notifyLoad } from '../../utils/notify.js';

export const POWER_SUPPLY_DIR = '/sys/class/power_supply';
const supplies = { dir: POWER_SUPPLY_DIR };

// Where the power supplies are read (tests point it at a folder of their own, so a laptop on battery runs them alike)
export function configurePowerSupplies(dir) {
  supplies.dir = dir;
}

// Whether the machine runs on its battery, from /sys/class/power_supply: a system battery discharging with no
// mains or USB supply online. A device's battery (a wireless mouse's, scope Device) does not count, and a machine
// with no system battery is never on it.
export function onBattery(dir = supplies.dir, { readdir = fs.readdirSync, readFile = fs.readFileSync } = {}) {
  let names;
  try {
    names = readdir(dir);
  } catch {
    return false;
  }
  const read = (name, file) => {
    try {
      return String(readFile(path.join(dir, name, file), 'utf8')).trim();
    } catch {
      return null;
    }
  };
  const supplies = names.map(name => ({ type: read(name, 'type'), scope: read(name, 'scope'), status: read(name, 'status'), online: read(name, 'online') }));
  const batteries = supplies.filter(supply => supply.type === 'Battery' && supply.scope !== 'Device');
  if (!batteries.length) return false;
  if (supplies.some(supply => ['Mains', 'USB'].includes(supply.type) && supply.online === '1')) return false;
  return batteries.some(supply => supply.status === 'Discharging');
}

// The power section: on battery, images only (power.images) and the visualizer stopped (power.visualizer_off), back
// on AC; for a Daemon (passed in). It holds apart from the user's choices and alongside the load (daemon.syncHolds).
export class Power {
  constructor(daemon, { read = () => onBattery() } = {}) {
    this.daemon = daemon;
    this.read = read;
    this.battery = false;
    this.since = null;
  }

  get settings() {
    return this.daemon.config.get().power ?? {};
  }

  get enabled() {
    return Boolean(this.settings.enabled);
  }

  // Whether the battery holds images now
  get holdsImages() {
    return this.enabled && this.battery && this.settings.images !== false;
  }

  // Whether the battery has the visualizer off now
  get stopsVisualizer() {
    return this.enabled && this.battery && this.settings.visualizer_off !== false;
  }

  // Whether the battery keeps this machine from encoding copies (daemon/Bounce.js, daemon/Smooth.js), forced ones and ones
  // made on another machine aside
  get holdsEncodes() {
    return this.enabled && this.battery;
  }

  // What runs here stops, keeping its chunks, or what waits starts
  applyEncodes() {
    const { bounce, smoothing } = this.daemon;
    if (this.holdsEncodes) {
      bounce?.pause?.();
      smoothing?.pause?.();
    } else if (!bounce?.kick?.()) smoothing?.kick?.();
  }

  summary() {
    if (!this.enabled) return null;
    return { on_battery: this.battery, since: this.since, images: this.holdsImages, visualizer_off: this.stopsVisualizer };
  }

  // Before anything starts: what the battery holds, which what starts next follows
  begin() {
    this.battery = this.enabled && this.read();
    this.since = this.battery ? new Date(this.daemon.now()).toISOString() : null;
    if (this.battery) this.daemon.logger.info('On battery: lightened', this.summary());
  }

  // One reading (through the daemon's queue); a change is applied with daemon.syncHolds
  async check() {
    if (this.daemon.stopping) return;
    const battery = this.enabled && this.read();
    if (battery === this.battery) return;
    this.battery = battery;
    this.since = battery ? new Date(this.daemon.now()).toISOString() : null;
    this.daemon.logger.info(battery ? 'On battery: lightened' : 'Back on AC power', this.summary() ?? {});
    this.applyEncodes();
    await this.daemon.syncHolds();
    await this.announce();
  }

  // A saved change to the section: read now, and every power.poll_seconds from now on
  async reconfigure() {
    this.daemon.pollPower?.();
    const battery = this.enabled && this.read();
    this.battery = battery;
    this.since = battery ? (this.since ?? new Date(this.daemon.now()).toISOString()) : null;
    this.applyEncodes();
    await this.daemon.syncHolds();
  }

  async announce() {
    const { daemon } = this;
    let mode;
    try {
      mode = notifyMode(daemon.config.get().display);
    } catch {
      return;
    }
    if (mode === 'off') return;
    const parts = [this.holdsImages && 'images only', this.stopsVisualizer && 'visualizer off'].filter(Boolean);
    const message = this.battery ? `On battery: ${parts.join(', ') || 'no change'}` : 'Back on AC power';
    await notifyLoad(message, { logger: daemon.logger });
  }
}
