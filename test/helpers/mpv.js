import { spawn, spawnSync } from 'child_process';

const running = new Set();

// mpv with --idle stays forever, adopted by init, if nothing ends it, and removing its socket does not.
process.on('exit', () => {
  for (const child of running) child.kill('SIGKILL');
});

// The exit handler above misses a test process killed by a signal (Ctrl-C, SIGTERM or SIGKILL to node alone);
// setpriv --pdeathsig has the kernel end mpv then too. Without setpriv, only the exit handler is left.
const PDEATHSIG = spawnSync('setpriv', ['--version'], { stdio: 'ignore' }).status === 0 ? ['setpriv', '--pdeathsig', 'KILL'] : [];

// A headless mpv on a socket for a test or a one-off probe, ended with this process whatever happens to the test
export function startMpv(socketPath, args = []) {
  const [command, ...rest] = [...PDEATHSIG, 'mpv', '--no-config', '--idle=yes', '--vo=null', '--ao=null', '--no-audio', `--input-ipc-server=${socketPath}`, ...args];
  const child = spawn(command, rest, { stdio: 'ignore' });
  running.add(child);
  child.once('exit', () => running.delete(child));
  return child;
}
