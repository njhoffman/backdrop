import { execFileSync } from 'child_process';

// The groups of tests that need programs a machine may lack. They skip themselves without those, which a green CI run
// does not show, so BACKDROP_REQUIRE (a comma-separated list of these names; the workflow sets it) makes a group that
// cannot run fail one test naming what is missing, while the rest of the suite goes on.
export const GROUPS = ['mpv', 'rofi', 'hotplug', 'placement', 'stacking', 'label', 'milkglass', 'browser', 'zsh', 'sqlite', 'ffmpeg', 'keys'];

export function requiredGroups(value = process.env.BACKDROP_REQUIRE) {
  const names = String(value ?? '').split(',').map(name => name.trim()).filter(Boolean);
  const unknown = names.filter(name => !GROUPS.includes(name));
  if (unknown.length) throw new Error(`BACKDROP_REQUIRE names no group of tests: ${unknown.join(', ')} (${GROUPS.join(', ')})`);
  return names;
}

export function hasCommand(name) {
  try {
    execFileSync('which', [name], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Whether a group's tests can run here: every command found, and the other conditions ({ what: boolean }) met.
// Called while a test file loads, so the failing test of a required group is one of that file's.
export function canRun(group, commands = [], conditions = {}, { required = requiredGroups(), test = it, has = hasCommand } = {}) {
  const missing = [...commands.filter(name => !has(name)), ...Object.keys(conditions).filter(what => !conditions[what])];
  if (missing.length && required.includes(group)) {
    test(`can run the ${group} tests (BACKDROP_REQUIRE)`, () => {
      throw new Error(`the ${group} tests are required and cannot run; missing: ${missing.join(', ')}`);
    });
  }
  return !missing.length;
}
