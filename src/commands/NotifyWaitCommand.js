import { spawn as spawnProcess } from 'child_process';
import { RatingService } from '../services/RatingService.js';
import { notifyError } from '../utils/notify.js';

// The longest a waiter stays for a notification left open (a server that never expires it)
const WAIT_LIMIT_MS = 30 * 60_000;

// `backdrop notify-wait` (hidden): shows a playing notification with Keep and Skip actions through notify-send and
// waits for one. notifyPlaying starts it detached, reads the notification's id from its first line, and leaves it;
// a newer notification for the monitor ends it (SIGTERM). Keep rates the item 1 and Skip skips it, on the monitor
// it was shown for, and only while that item still plays there.
export class NotifyWaitCommand {
  constructor(config, database, logger, { spawn = spawnProcess, service, write = text => process.stdout.write(text) } = {}) {
    this.config = config;
    this.database = database;
    this.logger = logger;
    this.spawn = spawn;
    this.write = write;
    this.service = service ?? new RatingService({ config, database, logger });
  }

  async run(args, { monitor, media } = {}) {
    const expect = Number(media);
    const child = this.spawn('notify-send', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    const end = () => child.kill('SIGTERM');
    process.once('SIGTERM', end);
    const limit = setTimeout(end, WAIT_LIMIT_MS);
    let output = '';
    let lines = 0;
    child.stdout.on('data', chunk => {
      output += chunk;
      const all = output.split('\n');
      // The id, as soon as it is known, for notifyPlaying; the pipe may be gone by the action
      while (lines < all.length - 1 && lines === 0) {
        try { this.write(`${all[0]}\n`); } catch { /* the parent stopped reading */ }
        lines++;
      }
    });
    const code = await new Promise(resolve => {
      child.on('exit', resolve);
      child.on('error', () => resolve(null));
    });
    clearTimeout(limit);
    process.off('SIGTERM', end);
    if (code !== 0) return null;
    const action = output.split('\n').map(line => line.trim()).filter(Boolean)[1] ?? null;
    if (action === 'keep' || action === 'skip') await this.act(action, { monitor, expect });
    return action;
  }

  async act(action, options) {
    try {
      if (action === 'keep') await this.service.keep(1, options);
      else await this.service.skip(options);
      this.logger.info(`Rated from the notification: ${action}`, { mediaId: options.expect, monitor: options.monitor });
    } catch (error) {
      this.logger.warn('Rating from the notification failed', { action, error: error.message });
      await notifyError(`${action === 'keep' ? 'Keep' : 'Skip'} from the notification: ${error.message}`, { logger: this.logger });
    }
  }
}
