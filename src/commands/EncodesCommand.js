import { EncodesService } from '../services/EncodesService.js';
import { wantsJson } from '../utils/mediaView.js';
import { fmt, out, setJsonOutput } from '../utils/output.js';
import { printRows } from './OffloadCommand.js';

const NAMES = { bounce: 'Reversing', smooth: 'Smoothing' };
const clock = ms => new Date(ms).toTimeString().slice(0, 5);
const videos = count => `${count} ${count === 1 ? 'video waits' : 'videos wait'}`;

// e.g. 'after 10 min with the 5-minute load under 0.25 a CPU; stops over 0.75'
export function describeCriteria({ idle_load: idle, idle_minutes: minutes, stop_load: stop }) {
  if (idle === null) return `whatever the load ${fmt.dim('(idle_load none; only the load section holds it)')}`;
  return `after ${minutes} min with the 5-minute load under ${idle} a CPU; stops over ${stop} (1-minute)`;
}

// How long a force lasts: 'for 2 more jobs or until the queue is empty'
export function forceLasts(queue) {
  const left = queue.force_left;
  return Number.isInteger(left) ? `for ${left} more ${left === 1 ? 'job' : 'jobs'} or until the queue is empty` : 'until the queue is empty';
}

// What a queue does now, and why it waits
export function describeQueue(part, status) {
  const { queue } = part;
  if (!queue) return fmt.dim('the daemon is not running');
  const now = queue.encoding ? `#${queue.encoding} now` : null;
  const where = queue.host ? fmt.green(` on ${queue.host}`) : '';
  const parts = [now, queue.waiting ? videos(queue.waiting) : (now ? null : 'none waits')].filter(Boolean).join('; ');
  const forced = queue.forced ? ` ${fmt.yellow('forced')} ${fmt.dim(`(${forceLasts(queue)}; backdrop encodes force ... off)`)}` : '';
  let why = '';
  if (queue.waiting && !queue.encoding && !queue.host) {
    if (status.paused) why = fmt.yellow(' paused (backdrop offload resume)');
    else if (!queue.forced && status.load && status.load.level !== 'normal') why = fmt.yellow(` held: load level ${status.load.level}`);
    else if (!queue.forced && queue.gate && !queue.gate.open && queue.gate.idle_load !== null) {
      const load = queue.gate.load ? `load ${queue.gate.load.five.toFixed(2)} a CPU` : 'load not read yet';
      const since = Number.isFinite(queue.gate.low_since) ? `, under it since ${clock(queue.gate.low_since)}` : '';
      why = `${fmt.yellow(' waiting for an idle machine')} ${fmt.dim(`(${load}${since})`)}`;
    }
  }
  return `${parts}${where}${forced}${why}`;
}

// `backdrop encodes [status|gate|force] [kind] [value]`: when the background encodes start, changing those criteria
// (written to the config), and forcing a queue to start whatever the load
export class EncodesCommand {
  constructor(config, database, logger, { service } = {}) {
    this.config = config;
    this.service = service ?? new EncodesService({ config, database, logger });
  }

  async run(action = 'status', kind, value, options = {}) {
    if (action === 'status' && kind !== undefined) throw new Error('encodes status takes no kind');
    if (action !== 'status' && kind === undefined) throw new Error(`encodes ${action} takes bounce, smooth or all`);
    if (action !== 'force' && options.count !== undefined) throw new Error('--count goes with encodes force');
    if (action === 'gate' && value !== undefined) throw new Error('encodes gate takes its criteria as --idle-load, --idle-minutes and --stop-load');
    const json = wantsJson(options);
    if (json) setJsonOutput(true);
    const result = await this.service.run(action, kind, value, options);
    if (json) {
      out.json(result);
      return;
    }
    this.print(action, kind, value ?? 'on', result);
  }

  print(action, kind, value, status) {
    const kinds = kind === 'all' ? ['bounce', 'smooth'] : [kind];
    if (action === 'gate') {
      for (const each of kinds) out.success(`${NAMES[each]} starts ${describeCriteria(status[each].criteria)}`);
      for (const each of kinds) {
        const { idle_load: idle, stop_load: stop } = status[each].criteria;
        if (idle !== null && stop <= idle) out.warn(`${NAMES[each]}: stop_load ${stop} is not above idle_load ${idle}, so a job's own load stops it soon after it starts`);
      }
      if (status.daemon.running) out.detail('The daemon takes it within 15 s');
      return;
    }
    if (action === 'force') {
      for (const each of kinds) {
        const { queue } = status[each];
        if (value === 'off') out.success(`${NAMES[each]} waits for the load again`);
        else if (queue?.forced) out.success(`${NAMES[each]} runs whatever the load ${forceLasts(queue)}: ${describeQueue(status[each], status)}`);
        else if (each === 'smooth' && !status.smooth.enabled) out.info('Smoothing is off (display.smooth): nothing to force');
        else out.info(`${NAMES[each]}: nothing waits, so nothing was forced`);
      }
      if (value === 'on' && status.paused) out.warn('Encodes are paused, which a force does not lift: backdrop offload resume');
      return;
    }
    const rows = [];
    for (const each of ['bounce', 'smooth']) {
      const part = status[each];
      rows.push([NAMES[each], each === 'smooth' && !part.enabled ? fmt.dim('off (display.smooth)') : describeQueue(part, status)]);
      rows.push(['', `${fmt.dim('starts')} ${describeCriteria(part.criteria)}`]);
    }
    if (status.paused) rows.push(['Encodes', `${fmt.yellow('paused')} ${fmt.dim('(backdrop offload resume)')}`]);
    printRows(rows);
  }
}
