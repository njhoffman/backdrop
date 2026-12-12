import { setScheduleFilter, scheduleFilter, describePlaylistFilter } from '../Playlist.js';
import { minuteOfDay, inTimeRange, timeRange, untilNextBoundary } from '../../visualizer/autoRules.js';

// A boundary's timer fires this long after the minute turns, so the minute read then is the new one
const BOUNDARY_SLACK_MS = 1000;

// The rule of display.schedule in force at ms (the first whose time holds it), or null
export function scheduledRule(schedule, ms) {
  const minute = minuteOfDay(ms);
  return (schedule ?? []).find(rule => {
    const range = timeRange(rule?.time);
    return range && inTimeRange(minute, range);
  }) ?? null;
}

// display.schedule: the playlist filter of the rule whose time holds now, laid over the one `backdrop playlist` set
// (a wallpaper preset's still goes first), for a Daemon (passed in). It is kept in the database for the CLI, tagged
// with the daemon's pid, and switched at each start and end of a rule's time, loading the playlists again.
export class Schedule {
  constructor(daemon, { now = () => Date.now() } = {}) {
    this.daemon = daemon;
    this.now = now;
    this.timer = null;
    this.current = undefined;
  }

  // At start and after display.schedule changed
  async apply() {
    const { daemon } = this;
    clearTimeout(this.timer);
    this.timer = null;
    if (daemon.stopping) return;
    const schedule = daemon.config.get().display.schedule ?? [];
    const rule = scheduledRule(schedule, this.now());
    const filter = scheduleFilter(rule);
    const shown = filter ? { filter, time: rule.time } : null;
    const changed = JSON.stringify(shown) !== JSON.stringify(this.current ?? null);
    this.current = shown;
    if (changed) {
      setScheduleFilter(daemon.database, shown);
      daemon.logger.info(shown ? 'Scheduled playlist' : 'No scheduled playlist now', shown ? { time: shown.time, filter: describePlaylistFilter(filter) } : {});
      await this.reload();
    }
    const wait = untilNextBoundary(schedule.map(item => item?.time), this.now());
    if (wait !== null && !daemon.stopping) {
      this.timer = setTimeout(() => daemon.enqueue(() => this.apply()), wait + BOUNDARY_SLACK_MS);
      this.timer.unref?.();
    }
  }

  // The playlists of the monitors no wallpaper preset holds, loaded again for the new filter
  async reload() {
    const { daemon } = this;
    for (const screen of [...daemon.screens.values()]) {
      if (daemon.stopping) return;
      if (daemon.wallpaperPresetOn(screen.monitor.name)) continue;
      try {
        await daemon.loadScreenPlaylist(screen);
      } catch (error) {
        daemon.logger.warn('Failed to load the scheduled playlist', { monitor: screen.monitor.name, error: error.message });
      }
    }
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.current) setScheduleFilter(this.daemon.database, null);
    this.current = undefined;
  }
}
