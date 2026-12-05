import { OffloadService } from '../services/OffloadService.js';
import { fmt, formatResolution, out, setJsonOutput } from '../utils/output.js';
import { wantsJson } from '../utils/mediaView.js';

const clock = ms => (Number.isFinite(ms) ? new Date(ms).toTimeString().slice(0, 5) : '?');

// e.g. 'smoothing #1458 for charon since 02:03, chunk 12 of 40 (30%) (0.5x to 1920x1080, pid 402615)'
export function describeJob(job) {
  const name = Number.isInteger(job.id) ? `#${job.id}` : String(job.key ?? '').slice(0, 8);
  const what = job.kind === 'smooth' ? 'smoothing' : job.key?.includes('@') ? 'reversing a smoothed copy of' : 'reversing';
  const client = job.client ?? job.client_ip;
  const waiting = job.state === 'waiting' ? `, ${fmt.yellow('waiting for the job before it')},` : '';
  const details = [
    job.kind === 'smooth' && job.size ? `${job.media?.speed ?? 1}x to ${formatResolution(job.size.width, job.size.height)}` : null,
    `pid ${job.pid}`
  ].filter(Boolean).join(', ');
  return `${what} ${name}${client ? ` for ${client}` : ''}${waiting} since ${clock(job.since)}${describeProgress(job)} ${fmt.dim(`(${details})`)}`;
}

// ', 12 of 40 chunks (30%)' while encoding, from the worker's record; nothing before the first report
function describeProgress(job) {
  const { done, total } = job.progress ?? {};
  if (job.state !== 'encoding' || !Number.isInteger(done) || !(total > 0)) return '';
  return `, ${done} of ${total} chunks (${Math.floor((done / total) * 100)}%)`;
}

// A switch for a person: 'on', or 'off (set by hand; offload.accept is on)'
function describeSwitch({ on, set }, key, configured) {
  const value = on ? fmt.green('on') : fmt.yellow('off');
  return set ? `${value} ${fmt.dim(`(set by hand; ${key} is ${configured === false ? 'off' : 'on'}, backdrop offload ${key.split('.')[1]} default)`)}` : value;
}

// One line per host the daemon asked: in use, or why not, with its workers' jobs then
export function describeHost(entry, current) {
  const jobs = entry.jobs?.length ? `; its workers: ${entry.jobs.map(job => describeJob(job)).join('; ')}` : '';
  if (entry.available && current?.host === entry.name) {
    const what = entry.smooth ? 'reverses and smooths' : 'reverses (no RIFE there)';
    const stale = current.stale ? fmt.yellow(`, runs backdrop ${entry.version ?? '?'}`) : '';
    return `${entry.name}: ${fmt.green('in use')}, ${what}${stale}${jobs}`;
  }
  return `${entry.name}: ${fmt.yellow('not used')} ${fmt.dim(`(${entry.reason ?? 'not available'})`)}${jobs}`;
}

// The rows `backdrop offload` and `backdrop status` print for the workers here and what this machine sends
export function offloadRows(status, config, { daemon = true } = {}) {
  const rows = [];
  const settings = config.offload ?? {};
  if (status.workers.length) {
    status.workers.forEach((job, index) => rows.push([index ? '' : 'Workers', describeJob(job)]));
  }
  if (!status.accept.on || status.accept.set) rows.push(['Takes jobs', describeSwitch(status.accept, 'offload.accept', settings.accept)]);
  if (status.paused) rows.push(['Encodes', `${fmt.yellow('paused')}, here and on the hosts ${fmt.dim('(backdrop offload resume)')}`]);
  if (!status.offload_hosts.length) return rows;
  if (!status.send.on || status.send.set) rows.push(['Sends jobs', describeSwitch(status.send, 'offload.send', settings.send)]);
  if (!daemon || !status.daemon.running || !status.send.on) return rows;
  const at = Number.isFinite(status.checked_at) ? fmt.dim(` (asked at ${clock(status.checked_at)})`) : '';
  if (!status.hosts.length) rows.push(['Offload', `${fmt.dim('no host asked yet')}`]);
  status.hosts.forEach((entry, index) => rows.push([index ? '' : 'Offload', `${describeHost(entry, status.host)}${index ? '' : at}`]));
  return rows;
}

// Rows as `Label: text`, a row without a label continuing the one above under its text
export function printRows(rows) {
  let indent = 0;
  for (const [label, text] of rows) {
    if (label) indent = label.length + 2;
    out.print(label ? `${fmt.dim(`${label}:`)} ${text}` : `${' '.repeat(indent)}${text}`);
  }
}

// `backdrop offload [action] [value] [--host NAME]`: the workers here and the switches (status), accept on|off|default,
// send on|off|default, pause, resume and stop; with --host, on that machine over SSH
export class OffloadCommand {
  constructor(config, database, logger, { service } = {}) {
    this.config = config;
    this.service = service ?? new OffloadService({ config, database });
  }

  async run(action = 'status', value, options = {}) {
    if (['accept', 'send'].includes(action) && value === undefined) throw new Error(`offload ${action} takes on, off or default`);
    if (!['accept', 'send'].includes(action) && value !== undefined) throw new Error(`offload ${action} takes no value`);
    const json = wantsJson(options);
    if (json) setJsonOutput(true);
    const result = options.host ? await this.service.remote(options.host, action, value) : await this.service.run(action, value);
    if (json) {
      out.json(result);
      return;
    }
    this.print(action, result, options.host);
  }

  print(action, status, host) {
    const where = host ? ` on ${host}` : '';
    if (action === 'stop') {
      if (!status.stopped.length) out.info(`No worker runs${where}`);
      for (const job of status.stopped) out.success(`Stopped ${describeJob(job)}${where}`);
      if (status.stopped.length && status.accept.on) out.detail('Their clients send them again at their next check; backdrop offload accept off to refuse them');
      return;
    }
    if (action === 'accept') out.success(`${status.machine} ${status.accept.on ? 'takes' : 'refuses'} jobs from other machines${status.workers.length && !status.accept.on ? ' (running ones go on: backdrop offload stop)' : ''}`);
    if (action === 'send') out.success(`${status.machine} ${status.send.on ? 'sends its encodes to offload.hosts' : 'encodes here'}`);
    if (action === 'pause') out.success(`${status.machine} encodes nothing until backdrop offload resume${status.daemon.running ? '' : ' (from the daemon\'s next start)'}`);
    if (action === 'resume') out.success(`${status.machine} encodes again`);
    if (action !== 'status') return;
    out.row('Machine', status.machine);
    const rows = offloadRows(status, this.config.get());
    if (!status.workers.length) rows.unshift(['Workers', fmt.dim('none running')]);
    if (!rows.some(([label]) => label === 'Takes jobs')) rows.push(['Takes jobs', fmt.green('on')]);
    if (status.offload_hosts.length && !rows.some(([label]) => label === 'Sends jobs')) rows.push(['Sends jobs', `${fmt.green('on')} ${fmt.dim(`(to ${status.offload_hosts.join(', ')})`)}`]);
    if (status.offload_hosts.length && !status.daemon.running) rows.push(['Offload', fmt.dim('the daemon is not running')]);
    printRows(rows);
  }
}
