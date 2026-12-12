import { out, fmt, padVisible } from '../utils/output.js';
import { formatMediaLine, mediaJson, wantsJson } from '../utils/mediaView.js';
import { formatDuration } from '../utils/output.js';

const DEFAULT_LIMIT = 20;

// A play's start as HH:MM today, else with its date
export function playTime(iso, now = new Date()) {
  const at = new Date(iso);
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (at.toDateString() === now.toDateString()) return time;
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')} ${time}`;
}

// `backdrop history`: the items each monitor showed, newest first, with when, for how long and the rating
export class HistoryCommand {
  constructor(config, database, logger) {
    this.config = config;
    this.database = database;
    this.logger = logger;
  }

  plays(options = {}) {
    const limit = options.limit === undefined ? DEFAULT_LIMIT : Number(options.limit);
    if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit must be a whole number from 1');
    return this.database.recentPlays({ monitor: options.monitor ?? null, limit });
  }

  async run(options = {}) {
    const plays = this.plays(options);
    if (wantsJson(options)) {
      out.json(plays.map(play => ({
        monitor: play.monitor, started_at: play.started_at, seconds: play.seconds,
        media: mediaJson(this.database, play.media, this.database.getLatestRating(play.media_id), { config: this.config.get() })
      })));
      return plays;
    }
    if (!plays.length) {
      out.info(options.monitor ? `Nothing played on ${options.monitor} yet` : 'Nothing played yet');
      return plays;
    }
    for (const play of plays) {
      const shown = play.seconds === null ? fmt.green('playing') : formatDuration(play.seconds);
      // padVisible: the color codes of 'playing' count for nothing
      out.print(`${fmt.dim(playTime(play.started_at).padEnd(16))} ${play.monitor.padEnd(8)} ${padVisible(shown, 8)} `
        + formatMediaLine(play.media, { rating: this.database.getLatestRating(play.media_id) }));
    }
    return plays;
  }
}
