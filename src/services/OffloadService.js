import { OFFLOAD_ACTIONS } from '../commands/actions.js';
import { execFile } from 'child_process';
import os from 'os';
import { readState } from '../display/state.js';
import { sendControl } from '../display/control.js';
import { jobsDir, listJobs, stopJobs } from '../offload/jobs.js';
import { shellQuote } from '../offload/RemoteEncoder.js';
import { ACCEPT_SETTING, SEND_SETTING, offloadSwitches, setPaused, setSwitch } from '../offload/switches.js';

// `backdrop offload` as data (docs/specs/offload.md): the workers running here for other machines, the switches, and
// what this machine's daemon sends where. Every action can also run on another machine over SSH (`remote`), which
// runs `backdrop offload <action> --json` there.

const REMOTE_TIMEOUT_MS = 30_000;
const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10'];
export { OFFLOAD_ACTIONS };

const defaultExec = (file, args, { timeout }) => new Promise(resolve => {
  execFile(file, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
    resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout: String(stdout), stderr: String(stderr) });
  });
});

// The backdrop command on another machine: offload.worker_command without its `worker`
export function backdropCommand(settings = {}) {
  const command = (settings.worker_command ?? 'backdrop worker').trim();
  const base = command.replace(/\s+worker$/, '');
  if (base === command) throw new Error(`offload.worker_command (${command}) does not end in "worker", so the backdrop command there is unknown`);
  return base;
}

export class OffloadService {
  constructor({
    config, database, kill = process.kill, readStart, exec = defaultExec, sendRequest = sendControl, ssh = 'ssh',
    hostname = () => config.hostname?.() ?? os.hostname()
  }) {
    Object.assign(this, { config, database, kill, readStart, exec, sendRequest, ssh, hostname });
  }

  get settings() {
    return this.config.get();
  }

  get runtimeDir() {
    return this.settings.paths.runtime;
  }

  jobs() {
    return listJobs(jobsDir(this.settings.paths.worker), this.readStart ? { readStart: this.readStart } : {});
  }

  // Everything `backdrop offload status` shows (format in docs/specs/json.md)
  async status() {
    const state = await readState(this.runtimeDir);
    const switches = offloadSwitches(this.database, this.settings);
    const queue = name => {
      const part = state?.[name];
      return part ? { encoding: part.encoding ?? null, waiting: part.waiting ?? 0, host: part.host ?? null } : null;
    };
    return {
      machine: this.hostname(),
      accept: switches.accept,
      send: switches.send,
      paused: switches.paused,
      // Jobs the workers here run for other machines
      workers: await this.jobs(),
      offload_hosts: this.settings.offload?.hosts ?? [],
      daemon: { running: Boolean(state), pid: state?.pid ?? null },
      // The host this daemon's jobs go to now: { host, smooth, version, stale }, or null
      host: state?.offload ?? null,
      // What each host answered at the last check, with its workers' jobs then
      checked_at: state?.offload_status?.checked_at ?? null,
      hosts: state?.offload_status?.hosts ?? [],
      queues: state ? { smoothing: queue('smoothing'), bounce: queue('bounce') } : null
    };
  }

  // accept on|off|default: whether workers here take jobs; running ones go on (stop ends them)
  async accept(value) {
    setSwitch(this.database, ACCEPT_SETTING, value);
    return this.status();
  }

  // send on|off|default: whether the daemon here sends its encodes to offload.hosts
  async send(value) {
    setSwitch(this.database, SEND_SETTING, value);
    await this.tellDaemon();
    return this.status();
  }

  async pause() {
    setPaused(this.database, true);
    await this.tellDaemon();
    return this.status();
  }

  async resume() {
    setPaused(this.database, false);
    await this.tellDaemon();
    return this.status();
  }

  // Ends the jobs the workers here run; their clients put them back in their queues
  async stop() {
    const stopped = await stopJobs(jobsDir(this.settings.paths.worker), { kill: this.kill, ...(this.readStart ? { readStart: this.readStart } : {}) });
    return { stopped, ...await this.status() };
  }

  // The running daemon reads the switches again; with none running they apply from its next start
  async tellDaemon() {
    const state = await readState(this.runtimeDir);
    if (!state) return null;
    return this.sendRequest(this.runtimeDir, state, { offload: true }, { kill: this.kill, logfile: this.settings.paths.logfile });
  }

  run(action, value) {
    switch (action) {
      case 'status': return this.status();
      case 'accept': return this.accept(value);
      case 'send': return this.send(value);
      case 'pause': return this.pause();
      case 'resume': return this.resume();
      case 'stop': return this.stop();
      default: throw new Error(`offload takes ${OFFLOAD_ACTIONS.join(', ')}, not ${action}`);
    }
  }

  // The same action on host, over SSH; resolves to what it answered
  async remote(host, action, value) {
    if (!/^[A-Za-z0-9_.@][A-Za-z0-9_.@:-]*$/.test(host)) throw new Error(`Not an SSH destination: ${host}`);
    // The backdrop command stays as offload.worker_command writes it, as the workers run it (remoteCommand): quoted,
    // ~/.local/bin/backdrop kept its tilde and node /opt/backdrop/src/index.js became one program name
    const words = ['offload', action, ...(value === undefined ? [] : [value]), '--json'];
    const command = `bash -lc ${shellQuote(`exec ${backdropCommand(this.settings.offload)} ${words.map(shellQuote).join(' ')}`)}`;
    const result = await this.exec(this.ssh, [...SSH_OPTIONS, host, '--', command], { timeout: REMOTE_TIMEOUT_MS });
    try {
      return JSON.parse(result.stdout);
    } catch {
      const why = result.stderr.trim().split('\n').filter(Boolean).at(-1) || `exit ${result.code}`;
      throw new Error(`${host}: ${why}`);
    }
  }
}
