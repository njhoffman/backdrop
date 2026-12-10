import { execFile } from 'child_process';
import { promisify } from 'util';

// options: execFile's (a timeout, say)
export const run = async (file, args, options = {}) => (await promisify(execFile)(file, args, options)).stdout;

// The daemon's: a program that hangs (an X server or sound server not answering) is ended rather than waited for
const RUN_TIMEOUT_MS = 10_000;
export const runBounded = (file, args, options = {}) => run(file, args, { timeout: RUN_TIMEOUT_MS, ...options });

// Parses `xrandr --current`, e.g. "DP-3 connected primary 2304x1296+0+0 (normal left ...) 698mm x 393mm". Outputs
// without a geometry are off, so connected-but-disabled ones are skipped. The primary monitor comes first.
export function parseMonitors(text) {
  const monitors = [];
  const pattern = /^(\S+) (?:dis)?connected (primary )?(\d+)x(\d+)\+(-?\d+)\+(-?\d+)/;

  for (const line of text.split('\n')) {
    const match = pattern.exec(line);
    if (match) {
      const [, name, primary, width, height, x, y] = match;
      monitors.push({
        name,
        width: Number(width),
        height: Number(height),
        x: Number(x),
        y: Number(y),
        primary: Boolean(primary)
      });
    }
  }
  return monitors.sort((a, b) => b.primary - a.primary);
}

// display.monitors is 'auto' (all active) or a list of output names
function configuredNames(setting) {
  return setting === 'auto' || setting === undefined || setting === null ? null : [].concat(setting);
}

// The active monitors display.monitors asks for: all of them for auto, else the named ones that are active
export function selectMonitors(monitors, setting) {
  const wanted = configuredNames(setting);
  return wanted ? monitors.filter(monitor => wanted.includes(monitor.name)) : monitors;
}

// Names in display.monitors that are not active, e.g. an external monitor unplugged at boot
export function missingMonitors(monitors, setting) {
  return (configuredNames(setting) ?? []).filter(name => !monitors.some(monitor => monitor.name === name));
}

// Never --listmonitors or --listactivemonitors here: X answers those by probing every output again (EDID over DDC,
// with the display held up meanwhile), --current or not
export async function listMonitors(exec = run) {
  return parseMonitors(await exec('xrandr', ['--current']));
}

export function geometry(monitor) {
  return `${monitor.width}x${monitor.height}+${monitor.x}+${monitor.y}`;
}

export function monitorAt(monitors, x, y) {
  return monitors.find(monitor =>
    x >= monitor.x && x < monitor.x + monitor.width &&
    y >= monitor.y && y < monitor.y + monitor.height
  ) ?? null;
}

// Parses `xdotool getmouselocation --shell`
export function parsePointer(text) {
  const x = /^X=(-?\d+)$/m.exec(text);
  const y = /^Y=(-?\d+)$/m.exec(text);
  if (!x || !y) {
    throw new Error('Cannot read pointer location from xdotool');
  }
  return { x: Number(x[1]), y: Number(y[1]) };
}

export async function pointerMonitor(monitors, exec = run) {
  const { x, y } = parsePointer(await exec('xdotool', ['getmouselocation', '--shell']));
  return monitorAt(monitors, x, y);
}
