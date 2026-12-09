import { execFile } from 'child_process';
import { readState } from '../display/Daemon.js';
import { olderVersion } from './SleeveVisualizer.js';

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
