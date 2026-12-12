import readline from 'readline';

const RECHECK_DELAY_MS = 150;
const RESTART_DELAY_MS = 5000;

// The windows in an i3 container and under it, floating ones too: X windows (window set) at its leaves
function windowsIn(node) {
  if (!node) return 0;
  const own = node.window ? 1 : 0;
  return own + [...(node.nodes ?? []), ...(node.floating_nodes ?? [])].reduce((sum, child) => sum + windowsIn(child), 0);
}

// Each workspace in an i3 tree (i3-msg -t get_tree) by name, with its window count
export function workspaceWindows(tree) {
  const found = new Map();
  const walk = node => {
    if (!node) return;
    if (node.type === 'workspace') {
      found.set(node.name, windowsIn(node));
      return;
    }
    for (const child of node.nodes ?? []) walk(child);
  };
  walk(tree);
  return found;
}

// Whether a workspace name is one of backdrop's own: the menu's (menu.workspace) or the screensaver's, each also
// with -OUTPUT after it for the other outputs
export function ownWorkspace(name, own) {
  return own.some(base => name === base || name.startsWith(`${base}-`));
}

// Which outputs show a workspace with no windows on it, for the automatic preset's `view: empty`. Follows i3 through
// `i3-msg -t subscribe -m` (workspace, window and output events) and, once they settle, reads the visible workspaces
// and the tree. A workspace of backdrop's own (own(): the menu's and the screensaver's names) never counts as empty:
// that output keeps what it showed before, so opening the menu, which shows an empty workspace by default, changes
// nothing. onChange(empty) gets the Set of empty outputs when it changes. Without i3 (no i3-msg, or not running) it
// reports nothing, and every output counts as covered.
export class WorkspaceWatcher {
  constructor({ spawn, exec, logger, onChange, own = () => [], recheckDelay = RECHECK_DELAY_MS, restartDelay = RESTART_DELAY_MS }) {
    Object.assign(this, { spawn, exec, logger, onChange, own, recheckDelay, restartDelay });
    this.empty = null;
    this.child = null;
    this.stopped = false;
    this.warned = false;
  }

  async start() {
    await this.check();
    this.listen();
    return this.empty;
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.recheckTimer);
    clearTimeout(this.listenTimer);
    this.child?.kill('SIGTERM');
  }

  listen() {
    if (this.stopped) return;
    const child = this.spawn('i3-msg', ['-t', 'subscribe', '-m', '["workspace","window","output"]'], { stdio: ['ignore', 'pipe', 'ignore'] });
    this.child = child;
    child.on('error', error => this.warn('Cannot follow i3 workspaces', error));
    if (child.stdout) readline.createInterface({ input: child.stdout }).on('line', () => this.recheck());
    // i3 restarted or is not running: try again a while later
    child.on('exit', () => {
      if (!this.stopped) this.listenTimer = setTimeout(() => this.listen(), this.restartDelay);
    });
  }

  recheck() {
    clearTimeout(this.recheckTimer);
    this.recheckTimer = setTimeout(() => {
      if (!this.stopped) this.check();
    }, this.recheckDelay);
  }

  // Reads the outputs' visible workspaces and their windows; an output on one of backdrop's own keeps its last state
  async check() {
    let workspaces;
    let tree;
    try {
      workspaces = JSON.parse(await this.exec('i3-msg', ['-t', 'get_workspaces']));
      tree = JSON.parse(await this.exec('i3-msg', ['-t', 'get_tree']));
    } catch (error) {
      this.warn('Cannot read i3 workspaces', error);
      return;
    }
    const counts = workspaceWindows(tree);
    const own = this.own();
    const empty = new Set();
    for (const workspace of workspaces.filter(item => item.visible)) {
      const kept = ownWorkspace(workspace.name, own);
      if (kept ? this.empty?.has(workspace.output) : (counts.get(workspace.name) ?? 0) === 0) empty.add(workspace.output);
    }
    if (this.empty && empty.size === this.empty.size && [...empty].every(output => this.empty.has(output))) return;
    this.empty = empty;
    this.onChange(empty);
  }

  warn(message, error) {
    if (this.warned) return;
    this.warned = true;
    this.logger?.debug?.(message, { error: error.message });
  }
}
