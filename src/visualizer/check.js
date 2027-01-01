import { settlesWithin } from '../utils/wait.js';
import { execFile, spawn as spawnProcess } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { withX11 } from '../display/x11.js';
import { GLAVA_FEATURES, glavaAtLeast, readGlavaVersion } from './GlavaVisualizer.js';
import { createVisualizer } from './index.js';
import { MODULE_FEATURES, presetsOf, visualizerSettings } from './settings.js';
import { sleeveCommand } from './sleeveVersion.js';

// How long an instance must keep running to count as working: GLava fails on a bad shader within a second
const RUN_MS = 2000;
const STOP_GRACE_MS = 1000;
// How many run together: all at once took every connection the X server gives (256), the daemon's too
const AT_ONCE = 16;
// Lines of output kept from an instance that exits, to show why
const OUTPUT_LINES = 8;
// How long glava --check may take to compile a module offscreen before it counts as failed
const CHECK_MS = 30000;

const execText = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 5000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
});

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function onPath(name) {
  if (name.includes('/')) return fs.access(name, fs.constants.X_OK).then(() => true, () => false);
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const found = await Promise.all(dirs.map(dir => fs.access(path.join(dir, name), fs.constants.X_OK).then(() => true, () => false)));
  return found.includes(true);
}

// Starts every instance of the visualizer section and of each preset (none first, then each by name) as a
// 1x1 window for RUN_MS, AT_ONCE at a time, and reports which exit early. With the glava fork's --check (1.13.0) a GLava
// instance instead compiles offscreen and exits, 0 when it compiles, and that is its result; no window is shown. GLava reports a bad raw define or shader
// only by exiting with code 1, which in the daemon looks like five quick restarts and then nothing. Returns
// [{ preset, instance, ok, code, signal, output, error }]; error is a section or preset that does not check
// out (no instance ran). With audio: fifo and nothing writing to the fifo, GLava waits to open it, which
// counts as running.
export async function checkVisualizer(section, {
  spawn = spawnProcess, create = createVisualizer, kill = process.kill, runMs = RUN_MS, stopGrace = STOP_GRACE_MS,
  tmpRoot = os.tmpdir(), hasSleeve = () => onPath(sleeveCommand(section)), hasProjectm = async command => (command ? onPath(command) : await onPath('milkglass') || onPath('projectMSDL')),
  signals = process, die = signal => process.kill(process.pid, signal),
  glavaVersion = () => readGlavaVersion(execText), checkMs = CHECK_MS, atOnce = AT_ONCE
} = {}) {
  const version = await glavaVersion();
  // Whether any of them draws with a projectM (its own projectm.command, else either by name) that is not installed
  const lacksProjectm = async instances => {
    for (const item of instances) if (item.engine === 'projectm' && !await hasProjectm(item.projectm.command)) return true;
    return false;
  };
  const targets = [null, ...Object.keys(presetsOf(section))];
  const root = await fs.mkdtemp(path.join(tmpRoot, 'bd-vcheck-'));
  const runs = [];
  const batch = [];
  const results = [];
  // They run detached, so a check killed midway would leave them all running
  const handlers = ['SIGINT', 'SIGTERM'].map(signal => [signal, () => {
    for (const { child } of runs) {
      // One checked and ended before, whose number may be another program's by now
      if ((child.exitCode ?? null) !== null || (child.signalCode ?? null) !== null) continue;
      try {
        kill(-child.pid, 'SIGTERM');
      } catch {
        // already gone
      }
    }
    fs.removeSync(root);
    for (const [name, handler] of handlers) signals.off(name, handler);
    die(signal);
  }]);
  for (const [name, handler] of handlers) signals.on(name, handler);
  try {
    for (const [index, preset] of targets.entries()) {
      let settings;
      let own = {};
      try {
        // Only this target's preset in the section, so one bad preset fails only itself (the built-in ones
        // are always there and check out)
        own = preset !== null && section.presets?.[preset] !== undefined ? { [preset]: section.presets[preset] } : {};
        // The monitors' own presets only with the section itself, and there only the built-in and unknown ones: one naming
        // another of the config's presets, which is not in this target's section, would fail every target
        const monitorPresets = preset !== null ? {} : Object.fromEntries(Object.entries(section.monitor_presets ?? {}).filter(([, name]) => section.presets?.[name] === undefined));
        settings = visualizerSettings({ ...section, presets: own }, { preset, monitorPresets });
      } catch (error) {
        results.push({ preset, instance: null, ok: false, error: error.message });
        continue;
      }
      // A built-in preset the user may never choose says nothing about their setup without sleeve installed
      if (preset !== null && own[preset] === undefined && await lacksProjectm(settings.instances)) continue;
      if (preset !== null && own[preset] === undefined && settings.instances.some(item => item.engine === 'sleeve') && !await hasSleeve()) continue;
      // nor one of a module this glava does not have yet (vu before 1.34)
      if (preset !== null && own[preset] === undefined && settings.instances.some(item => MODULE_FEATURES[item.module] && !glavaAtLeast(version, GLAVA_FEATURES[MODULE_FEATURES[item.module]]))) continue;
      for (const instance of settings.instances) {
        const result = { preset, instance: instance.name, ok: true, code: null, signal: null, output: [] };
        results.push(result);
        // Its only window is a real one on the desktop, and it is costly: enough to know it is installed
        if (instance.engine === 'projectm') {
          const { command } = instance.projectm;
          if (!await hasProjectm(command)) Object.assign(result, { ok: false, error: command ? `${command} is not installed` : 'neither milkglass nor projectMSDL is installed' });
          continue;
        }
        try {
          const adapter = create(settings, instance, { runtimeDir: path.join(root, String(index)), glavaVersion: () => version });
          await adapter.prepare();
          const target = [{ name: 'check' }, { x: 0, y: 0, width: 1, height: 1 }];
          const checking = adapter.checkCommand?.(...target) ?? null;
          const { file, args, env } = checking ?? adapter.command(...target);
          // sleeve (0.85.1+) ends its window when its stdin closes, so a check killed outright leaves none behind
          const child = spawn(file, args, { detached: true, stdio: [instance.pipe || instance.engine === 'sleeve' ? 'pipe' : 'ignore', 'pipe', 'pipe'], env });
          // close too: a program that cannot start (not installed) emits error and close, never exit
          const exited = new Promise(resolve => {
            child.on('exit', (code, signal) => resolve({ code, signal }));
            child.on('close', (code, signal) => resolve({ code, signal }));
          });
          child.on('error', error => { result.ok = false; result.error = error.code === 'ENOENT' ? `${file} is not installed` : error.message; });
          for (const stream of [child.stdout, child.stderr]) {
            stream?.on('data', chunk => {
              result.output.push(...String(chunk).split('\n').filter(line => line.trim() && !/deprecated/.test(line)));
              result.output.splice(0, Math.max(0, result.output.length - OUTPUT_LINES));
            });
          }
          // A piped value that never arrives stays unset; sent one per line, as the manager does (not needed to compile)
          if (instance.pipe && !checking) {
            child.stdin?.on('error', () => {});
            (async () => {
              for (const [name, value] of Object.entries(instance.pipe)) {
                // nothing more for a child that exited or was stopped meanwhile
                if (child.exitCode !== null || child.signalCode !== null) break;
                child.stdin?.write(`${name} = ${value}\n`);
                await sleep(100);
              }
            })();
          }
          const run = { child, exited, result, checking: Boolean(checking), adapter };
          runs.push(run);
          batch.push(run);
        } catch (error) {
          result.ok = false;
          result.error = error.message;
        }
        if (batch.length >= atOnce) await finish(batch.splice(0));
      }
    }
    await finish(batch);
  } finally {
    for (const [name, handler] of handlers) signals.off(name, handler);
    await fs.remove(root);
  }
  return results;

  // Waits for the batch's results and ends what still runs
  async function finish(started) {
    if (started.some(run => !run.checking)) await sleep(runMs);
    await Promise.all(started.map(async ({ child, exited, result, checking, adapter }) => {
      // glava 1.17.0's status 2: it rejects its settings, which its output lines say how
      const configError = code => (adapter.exitIsConfigError?.(code) ? { error: `GLava rejects its settings (exit ${code})` } : {});
      // glava --check: its exit status, once it has compiled
      if (checking) {
        let timer;
        const done = await Promise.race([exited, new Promise(resolve => { timer = setTimeout(() => resolve(null), checkMs); })]);
        clearTimeout(timer);
        if (done) {
          if (done.code !== 0) Object.assign(result, { ok: false, ...done, ...configError(done.code) });
          return;
        }
        Object.assign(result, { ok: false, error: `glava --check did not finish within ${checkMs / 1000} s` });
      } else if (child.exitCode !== null || child.signalCode !== null) {
        const { code, signal } = await exited;
        Object.assign(result, { ok: false, code, signal, ...configError(code) });
        return;
      }
      const killGroup = signal => {
        try {
          kill(-child.pid, signal);
        } catch {
          // already gone
        }
      };
      killGroup('SIGTERM');
      if (!await settlesWithin(exited, stopGrace)) killGroup('SIGKILL');
    }));
  }
}

// Whether a compositor runs on $DISPLAY, or null when X cannot be reached
export async function compositorRuns(x11 = withX11) {
  try {
    return await x11(x => x.hasCompositor());
  } catch {
    return null;
  }
}
