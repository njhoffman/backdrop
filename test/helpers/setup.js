import fs from 'fs';
import os from 'os';
import path from 'path';
import { configureOutput } from '../../src/utils/output.js';
import { configureNotify } from '../../src/utils/notify.js';
import { configurePointer } from '../../src/display/x11.js';
import { configureX11Watch } from '../../src/display/X11Watcher.js';
import { configureFonts } from '../../src/visualizer/fonts.js';
import { configureFocusKeys } from '../../src/display/FocusKeys.js';
import { configurePowerSupplies } from '../../src/display/daemon/Power.js';

// Every XDG location points into one directory for the run, so a test that leaves a path at its default
// writes there rather than into the user's config, library, cache or a running daemon's runtime dir.
// Kept short: mpv socket paths under the runtime dir must fit in 107 bytes.
export const xdgRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-test-'));
for (const [name, dir] of [['XDG_CONFIG_HOME', 'config'], ['XDG_DATA_HOME', 'data'], ['XDG_CACHE_HOME', 'cache'], ['XDG_RUNTIME_DIR', 'run']]) {
  process.env[name] = path.join(xdgRoot, dir);
  // Created, since tools the tests run (systemd-analyze) expect XDG_RUNTIME_DIR to exist
  fs.mkdirSync(process.env[name], { mode: 0o700 });
}

// A test that asks the real screen (xdotool, xrandr) fails here as it does in CI, which has none; the integration tests
// start one of their own, but for the one that has glava compile its shaders, which needs a graphics card (desktopDisplay)
export const desktopDisplay = process.env.DISPLAY;
delete process.env.DISPLAY;
delete process.env.WAYLAND_DISPLAY;

// Tests run from a systemd service start no daemon through systemd-run (DisplayService.start)
delete process.env.INVOCATION_ID;

const removeRoot = () => fs.rmSync(xdgRoot, { recursive: true, force: true });
export const mochaHooks = { afterAll: removeRoot };
// Also at exit: `mocha --dry-run` (which test-progress uses to count the tests) runs no hooks, and left one per count
process.on('exit', removeRoot);

// Plain output for every test, even when mocha runs in a terminal; output tests opt back in
configureOutput({ interactive: false });

// No test hides the desktop's pointer; hides and releases are counted here
export const pointer = { hidden: 0, released: 0 };
configurePointer({ hide: async () => { pointer.hidden++; return { release: async () => { pointer.released++; } }; } });

// notify-send never runs in tests; notifications sent are recorded here
export const notifications = [];
// the daemon's start and stop notifications here (their text)
export const lifecycleNotifications = [];
// and notifications closed (gdbus) here
export const closedNotifications = [];
configureNotify({
  // No ffmpeg for the notification's picture; tests that check it pass their own
  still: async () => null,
  exec: async (file, args) => {
    if (file === 'gdbus') {
      closedNotifications.push(args.at(-1));
      return '()\n';
    }
    // The daemon's own start and stop (Daemon.notifyLifecycle) apart, so tests counting the others are not thrown
    if (/^backdrop \S+ (started|stopped)$/.test(String(args.at(-1)))) {
      lifecycleNotifications.push(args.at(-1));
      return '0\n';
    }
    notifications.push(args);
    return `${notifications.length}\n`;
  },
  // A notification with Keep and Skip is recorded the same; no notify-wait starts
  wait: async args => {
    notifications.push(args);
    return { id: String(notifications.length), waiter: { pid: null, start: null } };
  }
});

// No test watches the desktop's X server for window changes; the stacking test on Xvfb turns it back on
configureX11Watch({ connect: null });
// The machine's fonts, the same on every one
configureFonts({ list: async () => 'Ubuntu\nLato,Lato Light\nSpecial Elite\nImpact\n' });
// Nor hears its keys
configureFocusKeys({ connect: null });
// No power supplies: on AC, as on a desktop
configurePowerSupplies(path.join(os.tmpdir(), 'backdrop-test-no-power-supplies'));
