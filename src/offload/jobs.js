import { execFile } from 'child_process';
import fs from 'fs-extra';
import path from 'path';
import { promisify } from 'util';
import { processStart } from '../display/children.js';

// What the workers on this machine are doing: each `backdrop worker` with a job writes <paths.worker>/jobs/<pid>.json
// and removes it when it ends. A file whose process is gone (a worker killed outright) is skipped and removed by
// whoever lists the jobs: the pid must still run with the /proc start time the worker wrote. `backdrop status`,
// `backdrop offload` and the worker's hello read them.
//   { pid, start, client, client_ip, id, kind, key, media: { duration, speed, fps, width, height }, size, target,
//     state: waiting | encoding, since, started_at, progress: { done, total } chunks once encoding }

const execFileAsync = promisify(execFile);
const RESOLVE_TIMEOUT_MS = 2000;

export function jobsDir(workerDir) {
  return path.join(workerDir, 'jobs');
}

function jobPath(dir, pid) {
  return path.join(dir, `${pid}.json`);
}

// The SSH client's address from the worker's environment, or null when it was not started over SSH
export function sshClient(env = process.env) {
  const address = (env.SSH_CONNECTION ?? env.SSH_CLIENT ?? '').trim().split(/\s+/)[0];
  return address || null;
}

// The address's host name from /etc/hosts or DNS (getent), or the address itself
export async function resolveHost(address, { exec = (file, args) => execFileAsync(file, args, { timeout: RESOLVE_TIMEOUT_MS }) } = {}) {
  if (!address) return null;
  try {
    const { stdout } = await exec('getent', ['hosts', address]);
    const name = String(stdout).trim().split(/\s+/)[1];
    // A fully qualified name reads as its first label, the way machines are named in offload.hosts
    return name ? name.split('.')[0] : address;
  } catch {
    return address;
  }
}

// Writes the job's record (replacing the earlier one of this pid at once, so a reader never sees half of it)
export async function writeJob(dir, record) {
  await fs.ensureDir(dir);
  const file = jobPath(dir, record.pid);
  const temporary = `${file}.tmp`;
  await fs.writeJson(temporary, record);
  await fs.rename(temporary, file);
}

export async function removeJob(dir, pid) {
  await fs.remove(jobPath(dir, pid)).catch(() => {});
}

// The live jobs, oldest first; records of processes that are gone are removed
export async function listJobs(dir, { readStart = processStart } = {}) {
  const jobs = [];
  for (const name of await fs.readdir(dir).catch(() => [])) {
    if (!/^\d+\.json$/.test(name)) continue;
    const file = path.join(dir, name);
    let record;
    try {
      record = await fs.readJson(file);
    } catch {
      // Being replaced, or cut short: the next read sees it
      continue;
    }
    if (Number.isInteger(record?.pid) && record.start != null && readStart(record.pid) === record.start) jobs.push(record);
    else await fs.remove(file).catch(() => {});
  }
  return jobs.sort((a, b) => (a.started_at ?? 0) - (b.started_at ?? 0));
}

// Ends every job here (SIGTERM: the worker stops its encode, keeps its chunks for a later attempt, and tells its
// client); resolves to the jobs it signalled
export async function stopJobs(dir, { kill = process.kill, readStart = processStart } = {}) {
  const stopped = [];
  for (const job of await listJobs(dir, { readStart })) {
    try {
      kill(job.pid, 'SIGTERM');
      stopped.push(job);
    } catch {
      // Gone meanwhile
    }
  }
  return stopped;
}
