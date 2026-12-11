import { execFile } from 'child_process';
import { readState } from '../display/state.js';
import { olderVersion, versionAtLeast } from './SleeveVisualizer.js';

// The sleeve the visualizer section runs: the first sleeve instance's (or preset's) `sleeve.command`, a checkout
// say, else `sleeve` from PATH. Doctor, the check, the menu and the web page ask it as the adapter does.
export function sleeveCommand(section = {}) {
  const items = [section, ...(section.instances ?? []), ...Object.values(section.presets ?? {}).flatMap(preset => [preset, ...(preset?.instances ?? [])])];
  const command = items.find(item => item?.sleeve?.command)?.sleeve.command;
  return typeof command === 'string' && command.trim() ? command.trim() : 'sleeve';
}

// `sleeve --version` of that command, or null without one
export function readInstalledSleeve(command = 'sleeve', { exec = execFile } = {}) {
  return new Promise(resolve => exec(command, ['--version'], { timeout: 5000 }, (error, stdout) => resolve(error ? null : String(stdout).trim() || null)));
}

// The version the sleeve pages take options by: the installed sleeve's, or the older of it and the sleeved the
// daemon follows (a relay server's, from its hello; state.json visualizer.sleevedVersion), as the adapter gates
export async function pageSleeveVersion(section, runtimeDir, { exec = execFile, readStateFile = readState } = {}) {
  const installed = await readInstalledSleeve(sleeveCommand(section), { exec });
  const sleeved = runtimeDir ? (await readStateFile(runtimeDir).catch(() => null))?.visualizer?.sleevedVersion ?? null : null;
  return installed && sleeved ? olderVersion(installed, sleeved) : installed ?? sleeved;
}

// `sleeve styles --json` lists every style variable with its default (sleeve 0.102.0)
export const STYLE_DEFAULTS_SINCE = [0, 102];

// The default of each style variable the pages take, or null: before sleeve 0.102.0, or when it fails
export function readStyleDefaults(command = 'sleeve', version = null, { exec = execFile } = {}) {
  if (!versionAtLeast(version, STYLE_DEFAULTS_SINCE)) return Promise.resolve(null);
  return new Promise(resolve => exec(command, ['styles', '--json'], { timeout: 5000 }, (error, stdout) => {
    if (error) return resolve(null);
    try {
      const parsed = JSON.parse(String(stdout));
      resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null);
    } catch {
      resolve(null);
    }
  }));
}
