import fs from 'fs-extra';
import path from 'path';

// What DownloadCommand writes a download to, beside its final name
const PARTIAL = /^.+\.[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.partial$/;
// A transfer fails after 30 s without data, so one untouched this long has nobody writing it
export const PARTIAL_AGE_MS = 3600_000;

// Removes what interrupted downloads (Ctrl-C, a kill, a sync past its time) left in the inbox and the library; returns the files
export async function removePartials({ inbox, media }, { now = Date.now() } = {}) {
  const removed = [];
  for (const dir of new Set([inbox, media])) {
    for (const name of (await fs.readdir(dir).catch(() => [])).filter(item => PARTIAL.test(item))) {
      const file = path.join(dir, name);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile() || now - stat.mtimeMs < PARTIAL_AGE_MS) continue;
      await fs.remove(file);
      removed.push(file);
    }
  }
  return removed;
}
