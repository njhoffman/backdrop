import fs from 'fs-extra';
import path from 'path';
import { notifyError } from '../../utils/notify.js';

// How long a monitor with no file left to play waits before its playlist is loaded again: doubling from the first to the last
export const FILE_RETRY_MS = 30_000;
export const FILE_RETRY_MAX_MS = 10 * 60_000;

// A monitor whose library files all failed to load, for a Daemon (passed in): each failed entry leaves mpv's playlist, so a
// library folder gone for a moment (a disk unmounted, a share away) empties it. The playlist is loaded again once the
// folder is there, after a growing delay, until something plays.
export class FileRetry {
  constructor(daemon, { delay = FILE_RETRY_MS, maxDelay = FILE_RETRY_MAX_MS, exists = fs.pathExists } = {}) {
    Object.assign(this, { daemon, delay, maxDelay, exists });
  }

  // The last entry was removed after an error; file: what it was
  failed(screen, file) {
    const state = screen.files ??= { tries: 0, timer: null };
    state.tries++;
    const { name } = screen.monitor;
    if (state.tries === 1) {
      const folder = path.dirname(file);
      this.daemon.logger.warn('No playable media left, trying again later', { monitor: name, folder });
      notifyError(`None of the files for ${name} could be played; is ${folder} there? The wallpaper comes back once they can be read`, { logger: this.daemon.logger })
        .catch(() => {});
    }
    this.schedule(screen, file);
  }

  // A file plays: the next failure is a new one
  played(screen) {
    clearTimeout(screen.files?.timer);
    screen.files = null;
  }

  schedule(screen, file) {
    const state = screen.files;
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      this.daemon.enqueue(() => this.retry(screen, file))
        .catch?.(error => this.daemon.logger.warn('Failed to load the playlist again', { monitor: screen.monitor.name, error: error.message }));
    }, Math.min(this.delay * 2 ** (state.tries - 1), this.maxDelay));
    state.timer.unref?.();
  }

  async retry(screen, file) {
    const { daemon } = this;
    if (daemon.stopping || !screen.files || !screen.client || daemon.screens.get(screen.monitor.name) !== screen) return;
    if (!await this.exists(path.dirname(file))) {
      screen.files.tries++;
      this.schedule(screen, file);
      return;
    }
    // Something else filled it meanwhile (a new mode, filter or item)
    if ((await screen.client.getProperty('playlist')).length) return;
    daemon.logger.info('Loading the playlist again', { monitor: screen.monitor.name });
    await daemon.loadScreenPlaylist(screen, { library: daemon.streamRetry.away(screen) });
    await daemon.writeState();
  }
}
