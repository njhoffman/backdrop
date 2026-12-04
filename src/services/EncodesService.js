import { readState } from '../display/Daemon.js';
import { sendControl } from '../display/control.js';
import {
  BOUNCE_IDLE_LOAD, BOUNCE_IDLE_MINUTES, BOUNCE_STOP_LOAD, SMOOTH_IDLE_LOAD, SMOOTH_IDLE_MINUTES, SMOOTH_STOP_LOAD
} from '../display/IdleGate.js';
import { offloadSwitches } from '../offload/switches.js';
import { ConfigService } from './ConfigService.js';

// `backdrop encodes` as data: when the daemon's background encodes (reversing for bounce, smoothing with RIFE) start,
// as the idle gate's criteria in the config (display.<kind>_idle_load, _idle_minutes, _stop_load, written with
// ConfigService so they are checked and keep the file's comments; the daemon takes them live), and forcing a queue to
// start whatever the load until it is empty (a control request; the daemon keeps it in memory).

export const ENCODE_KINDS = ['bounce', 'smooth'];
export const ENCODES_ACTIONS = ['status', 'gate', 'force'];

const DEFAULTS = {
  bounce: { idle_load: BOUNCE_IDLE_LOAD, idle_minutes: BOUNCE_IDLE_MINUTES, stop_load: BOUNCE_STOP_LOAD },
  smooth: { idle_load: SMOOTH_IDLE_LOAD, idle_minutes: SMOOTH_IDLE_MINUTES, stop_load: SMOOTH_STOP_LOAD }
};

// The criteria `encodes gate` sets: option name, config key suffix, and how a value is read
const CRITERIA = [
  { option: 'idleLoad', name: 'idle_load', flag: '--idle-load', parse: value => (value === 'none' ? null : number(value, '--idle-load')) },
  { option: 'idleMinutes', name: 'idle_minutes', flag: '--idle-minutes', parse: value => number(value, '--idle-minutes') },
  { option: 'stopLoad', name: 'stop_load', flag: '--stop-load', parse: value => number(value, '--stop-load') }
];

function number(value, flag) {
  const parsed = Number(value);
  if (String(value).trim() === '' || !Number.isFinite(parsed)) throw new Error(`${flag} takes a number${flag === '--idle-load' ? ', none' : ''} or default, not ${value}`);
  return parsed;
}

// bounce, smooth or all as the kinds it names
export function encodeKinds(kind) {
  if (kind === 'all') return ENCODE_KINDS;
  if (ENCODE_KINDS.includes(kind)) return [kind];
  throw new Error(`Expected bounce, smooth or all, not ${kind ?? 'nothing'}`);
}

export class EncodesService {
  constructor({ config, database, logger, kill = process.kill, sendRequest = sendControl, read = readState, configService } = {}) {
    Object.assign(this, { config, database, logger, kill, sendRequest, read });
    this.configService = configService ?? new ConfigService({ config, logger, via: 'backdrop encodes' });
  }

  get settings() {
    return this.config.get();
  }

  // A kind's criteria as they apply now, with the keys the config file sets
  criteria(kind) {
    const display = this.settings.display ?? {};
    const values = {};
    for (const { name } of CRITERIA) {
      const value = display[`${kind}_${name}`];
      values[name] = value === undefined ? DEFAULTS[kind][name] : value;
    }
    return values;
  }

  // Everything `backdrop encodes` shows (format in docs/specs/json.md); state: the daemon's, when already read
  async status(state) {
    if (state === undefined) state = await this.read(this.settings.paths.runtime);
    const queue = part => (part ? {
      waiting: part.waiting ?? 0, encoding: part.encoding ?? null, forced: Boolean(part.forced), force_left: part.force_left ?? null, host: part.host ?? null, gate: part.gate ?? null
    } : null);
    return {
      daemon: { running: Boolean(state), pid: state?.pid ?? null },
      paused: offloadSwitches(this.database, this.settings).paused,
      load: state?.load ?? null,
      bounce: { video_loop: this.settings.display?.video_loop ?? null, criteria: this.criteria('bounce'), queue: queue(state?.bounce) },
      smooth: { enabled: Boolean(this.settings.display?.smooth), criteria: this.criteria('smooth'), queue: queue(state?.smoothing) }
    };
  }

  // gate KIND --idle-load N|none|default --idle-minutes N|default --stop-load N|default: writes the criteria into the
  // config (default removes the key, so its default applies). Every change is checked before any is written.
  async gate(kind, options = {}) {
    const kinds = encodeKinds(kind);
    const given = CRITERIA.filter(({ option }) => options[option] !== undefined);
    if (!given.length) throw new Error('encodes gate takes --idle-load, --idle-minutes or --stop-load');
    const changes = {};
    const resets = [];
    for (const criterion of given) {
      const raw = String(options[criterion.option]).trim();
      const value = raw === 'default' ? undefined : criterion.parse(raw);
      for (const each of kinds) {
        const key = `display.${each}_${criterion.name}`;
        if (raw === 'default') resets.push(key);
        else changes[key] = value;
      }
    }
    if (Object.keys(changes).length) await this.configService.update(changes);
    for (const key of resets) await this.configService.reset(key);
    return this.status();
  }

  // force KIND [on|off] [--count N]: the daemon starts what waits in those queues whatever the load, until each is
  // empty or has run count jobs; off brings the gates back. Needs the daemon running.
  async force(kind, value = 'on', { count } = {}) {
    const kinds = encodeKinds(kind);
    if (!['on', 'off'].includes(value)) throw new Error(`encodes force takes on or off, not ${value}`);
    let jobs = null;
    if (count !== undefined) {
      if (value === 'off') throw new Error('encodes force off takes no --count');
      jobs = Number(count);
      if (!Number.isInteger(jobs) || jobs < 1 || String(count).trim() !== String(jobs)) throw new Error(`--count takes a whole number of jobs, 1 or more, not ${count}`);
    }
    const state = await this.read(this.settings.paths.runtime);
    if (!state) throw new Error('The daemon is not running; backdrop start');
    const force = { ...Object.fromEntries(kinds.map(each => [each, value === 'on'])), ...(jobs ? { count: jobs } : {}) };
    const after = await this.sendRequest(this.settings.paths.runtime, state, { force }, { kill: this.kill, logfile: this.settings.paths.logfile });
    return this.status(after ?? null);
  }

  run(action, kind, value, options) {
    switch (action) {
      case 'status': return this.status();
      case 'gate': return this.gate(kind, options);
      case 'force': return this.force(kind, value, options);
      default: throw new Error(`Unknown encodes action: ${action}`);
    }
  }
}
