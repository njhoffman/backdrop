import { AUTO_RULES, choosePreset, imageStats, imageTags, minuteOfDay, ruleKey, ruleTimes, untilNextBoundary, viewOf } from '../../visualizer/autoRules.js';
import { DEFAULT_WORKSPACE, workspaceName } from '../../utils/workspace.js';
import { WorkspaceWatcher } from '../WorkspaceWatcher.js';
import { NowPlaying } from './NowPlaying.js';

export { serverArtUrl } from './NowPlaying.js';

// The settings that keep automatic preset picking on or off and the image it follows, across restarts
export const AUTO_SETTING = 'visualizer_auto';
export const PREFER_SETTING = 'visualizer_prefer';
export const DEFAULT_PREFER = 'wallpaper';
// Seconds a pick waits between songs (visualizer.auto.song_grace): long enough for the next song to start and sleeve to
// find its timed lyrics, so the look does not drop to one without lyrics and come back
export const DEFAULT_SONG_GRACE = 10;

// Picks the visualizer preset by itself while on (`backdrop visualizer auto`, off by default), for a Daemon (passed
// in): from the moment (the screensaver, or the desktop, where the built-in rules keep the wallpaper with bars whatever
// covers it), whether the song has timed lyrics (sleeved), the image preferred (the cover or the wallpaper,
// `backdrop visualizer prefer`) and what that image is like, through the rules in autoRules.js (the config's
// visualizer.auto.rules first). It switches only when the pick changes. A preset kept in the menu's load holds until
// the next song or the screensaver coming on or going off; presets only tried there, or set from the
// CLI, do not. While on, the screensaver leaves its looks to it.
// Between songs (playback stopped, or a new song whose lyrics sleeved is still looking for) a different pick waits up to
// visualizer.auto.song_grace seconds, keeping the preset showing: the next song settling decides at once, and the grace
// running out decides with what is known then. A change of view, and the first pick, never wait.
// Rules are checked for each monitor (2026-12-12), with its own view (an empty workspace there, followed through i3
// while a rule names view: empty), whether it is the primary and its own wallpaper: the primary monitor's pick is the
// preset for every monitor, and another monitor whose pick differs gets it as its own (VisualizerManager's
// setAutoPresets), under any preset given to it by hand.
// How long past a time range's boundary the automatic preset decides again
const CLOCK_SLACK_MS = 1000;

export class AutoPreset {
  // nowPlaying: the daemon's (shared with the visualizer's cover colors); without one it makes its own from
  // followLyrics, coverUrl and sampleArt (NowPlaying's options), as its tests do
  constructor(daemon, {
    nowPlaying = null,
    now = () => Date.now(),
    workspaceWatcher = options => new WorkspaceWatcher(options),
    ...follow
  } = {}) {
    Object.assign(this, { daemon, now, workspaceWatcher });
    this.nowPlaying = nowPlaying ?? new NowPlaying(daemon, follow);
    // Queued, not awaited: NowPlaying tells its listeners from inside the daemon queue (a song or music message),
    // so waiting there for a task queued behind it would hold the queue for ever (2026-12-12: the screensaver could
    // not be left)
    this.nowPlaying.subscribe(kind => {
      if (kind !== 'cover') this.queueDecide().catch(error => this.daemon.logger.warn('Automatic preset failed', { error: error.message }));
    });
    // Outputs whose visible workspace has no windows, while a rule names view: empty; null until i3 has said (every
    // monitor counts as covered), and the watcher that follows them
    this.empty = null;
    this.workspaces = null;
    this.choice = null;
    // The monitors whose pick differs from the primary's: { monitor: preset }
    this.monitorChoices = {};
    this.held = null;
    // Where each rule naming several presets is in its list ({ track, index } by ruleKey): the next song takes the next
    this.turns = new Map();
    this.running = false;
    // Since when the song has been unsettled (Date.now), the timer that decides once its grace is over, and the view of
    // the last pick, which a change of view leaves at once
    this.unsettledSince = null;
    this.graceTimer = null;
    this.pickedView = null;
  }

  // Seconds a pick waits between songs
  get songGrace() {
    const value = this.daemon.config.get().visualizer?.auto?.song_grace;
    return typeof value === 'number' && value >= 0 ? value : DEFAULT_SONG_GRACE;
  }

  // Between songs: playback stopped, or a song sleeved is still finding timed lyrics for
  get unsettled() {
    return this.music === false || (this.track !== undefined && this.track !== null && this.lyrics === null);
  }

  // Whether a pick waits for the song to settle: unsettled (since unsettledSince) within its grace, with the view of
  // the last pick; a timer decides again when the grace is over
  waitsForSong(view) {
    if (this.unsettledSince === null || this.pickedView === null || view !== this.pickedView) return false;
    const left = this.unsettledSince + this.songGrace * 1000 - this.now();
    if (left <= 0) return false;
    if (!this.graceTimer) {
      this.graceTimer = setTimeout(() => {
        this.graceTimer = null;
        this.daemon.enqueue(() => this.decide());
      }, left);
      this.graceTimer.unref?.();
    }
    return true;
  }

  // A timer for the next start or end of a rule's time range (when.time), deciding again then; none without one
  scheduleClock() {
    clearTimeout(this.clockTimer);
    this.clockTimer = null;
    const ms = untilNextBoundary(ruleTimes(this.rules), this.now());
    if (ms === null) return;
    // A moment past the minute, so the new minute counts
    this.clockTimer = setTimeout(() => {
      this.clockTimer = null;
      this.daemon.enqueue(() => this.decide());
    }, ms + CLOCK_SLACK_MS);
    this.clockTimer.unref?.();
  }

  clearGrace() {
    clearTimeout(this.graceTimer);
    this.graceTimer = null;
  }

  // What sleeved says, through NowPlaying
  get track() {
    return this.nowPlaying.track;
  }

  get lyrics() {
    return this.nowPlaying.lyrics;
  }

  // Whether the lyrics shown carry the source's word times
  get words() {
    return this.nowPlaying.words ?? null;
  }

  get music() {
    return this.nowPlaying.music;
  }

  get cover() {
    return this.nowPlaying.cover;
  }

  get enabled() {
    return this.daemon.database.getSetting(AUTO_SETTING, false) === true;
  }

  get prefer() {
    const value = this.daemon.database.getSetting(PREFER_SETTING, DEFAULT_PREFER);
    return value === 'cover' ? 'cover' : 'wallpaper';
  }

  // Starts following the moment when on; the daemon calls it once its visualizers are up
  begin() {
    if (this.running || !this.enabled) return;
    this.running = true;
    this.nowPlaying.use('auto');
  }

  // The sleeved to learn the song from (NowPlaying.setRoute)
  setSleevedRoute(route) {
    this.nowPlaying.setRoute(route);
  }

  end() {
    this.running = false;
    this.nowPlaying.release('auto');
    this.choice = null;
    this.held = null;
    this.clearGrace();
    clearTimeout(this.clockTimer);
    this.clockTimer = null;
    this.unsettledSince = null;
    this.pickedView = null;
    this.monitorChoices = {};
    this.watchWorkspaces(false);
  }

  // Follows i3's workspaces while on and a rule names view: empty, and stops when none does
  watchWorkspaces(wanted = this.running && this.rules.some(rule => viewOf(rule?.when?.view) === 'empty')) {
    if (wanted === Boolean(this.workspaces)) return;
    if (!wanted) {
      this.workspaces.stop();
      this.workspaces = null;
      this.empty = null;
      return;
    }
    const { daemon } = this;
    const own = () => {
      const config = daemon.config.get();
      return [workspaceName(config.menu?.workspace), config.screensaver?.workspace ?? DEFAULT_WORKSPACE].filter(Boolean);
    };
    this.workspaces = this.workspaceWatcher({
      spawn: daemon.spawn, exec: daemon.exec, logger: daemon.logger, own,
      onChange: empty => {
        this.empty = empty;
        daemon.enqueue(() => this.decide());
      }
    });
    this.workspaces.start().catch(error => daemon.logger.warn('Cannot follow i3 workspaces', { error: error.message }));
  }

  // `backdrop visualizer auto on|off|toggle`
  async setEnabled(value) {
    const on = value === 'toggle' ? !this.enabled : value === true || value === 'on';
    this.daemon.database.setSetting(AUTO_SETTING, on);
    this.daemon.logger.info(on ? 'Automatic preset on' : 'Automatic preset off');
    if (on) {
      this.begin();
      await this.decide();
    } else {
      this.end();
      await this.daemon.visualizers.setAutoMonitorPresets?.({});
    }
  }

  // `backdrop visualizer prefer cover|wallpaper|toggle`
  async setPrefer(value) {
    const prefer = value === 'toggle' ? (this.prefer === 'cover' ? 'wallpaper' : 'cover') : value;
    if (prefer !== 'cover' && prefer !== 'wallpaper') throw new Error(`prefer must be cover, wallpaper or toggle, not ${value}`);
    this.daemon.database.setSetting(PREFER_SETTING, prefer);
    this.daemon.logger.info('Automatic preset follows', { prefer });
    await this.decide();
  }

  // In the screensaver or on the desktop; on a monitor, the desktop with no windows on its workspace is empty (known
  // only while a rule names it)
  get view() {
    return this.viewOn(this.primary);
  }

  viewOn(name) {
    if (this.daemon.screensaver?.active) return 'screensaver';
    return name && this.empty?.has(name) ? 'empty' : 'desktop';
  }

  // The primary monitor: xrandr's, else the first
  get primary() {
    const monitors = [...(this.daemon.monitors?.values() ?? [])];
    return (monitors.find(monitor => monitor.primary) ?? monitors[0])?.name ?? null;
  }

  // A preset kept in the menu's load (a hold control request): it holds until the next song or a change of view
  pickedByHand(preset) {
    if (!this.running) return;
    this.held = { preset, track: this.track, view: this.view };
  }

  // The screensaver came on or went off: the view may have changed
  async screensaverChanged() {
    await this.decide();
  }

  // A wallpaper loaded on a monitor: sampled (once per item) when it is the image followed, outside the queue, then
  // picked in it
  async wallpaperLoaded(name) {
    if (!this.running || this.prefer !== 'wallpaper') return;
    await this.daemon.sampleScreen(name);
    await this.queueDecide();
  }

  // A pick from an event outside the daemon queue (a song, a wallpaper), run in the queue so a preset switch never
  // runs beside a reload or another switch. Events that come while one waits share it: a new song's events, one per
  // monitor, make one pick.
  queueDecide() {
    if (this.queuedDecide) return this.queuedDecide;
    let started = false;
    const queued = this.daemon.enqueue(() => {
      started = true;
      this.queuedDecide = null;
      return this.decide();
    });
    // A queue that ran the task at once has nothing waiting to share
    if (!started) this.queuedDecide = queued;
    return queued;
  }

  // What the wallpaper is like: the first monitor's sample, or null while none is sampled
  get wallpaper() {
    return this.wallpaperOn(null);
  }

  // The sampled pixels of the screen showing a monitor (the span's, over them all)
  pixelsOn(name) {
    const { samples } = this.daemon;
    return samples.get(this.daemon.screenOn?.(name)?.monitor.name ?? name)?.sample?.pixels;
  }

  // A monitor's wallpaper, else the first sampled
  wallpaperOn(monitor) {
    const own = monitor ? this.pixelsOn(monitor) : null;
    if (own) return imageStats(own);
    for (const name of this.daemon.monitors.keys()) {
      const pixels = this.pixelsOn(name);
      if (pixels) return imageStats(pixels);
    }
    return null;
  }

  get moment() {
    return this.momentOn(this.primary);
  }

  // The moment on one monitor: its view, whether it is the primary, and its own wallpaper
  momentOn(name) {
    const prefer = this.prefer;
    const stats = prefer === 'cover' ? this.cover : this.wallpaperOn(name);
    return {
      view: this.viewOn(name), monitor: name === null || name === this.primary ? 'primary' : 'secondary',
      lyrics: this.lyrics, words: this.words, music: this.music, prefer, image: imageTags(stats), stats, minute: minuteOfDay(this.now())
    };
  }

  // The index into a rule's presets for the song playing: the same through the song (and its pauses and gaps, while
  // no other song is named), the next once another plays
  turnOf(rule) {
    const key = ruleKey(rule);
    const track = this.track ?? null;
    const at = this.turns.get(key);
    if (!at) {
      this.turns.set(key, { track, index: 0 });
      return 0;
    }
    if (track !== null && at.track !== track) {
      if (at.track !== null) at.index++;
      at.track = track;
    }
    return at.index;
  }

  get rules() {
    return [...(this.daemon.config.get().visualizer?.auto?.rules ?? []), ...AUTO_RULES];
  }

  // Picks again, and switches when the pick is not the preset showing; a preset picked by hand holds meanwhile
  async decide() {
    const { daemon } = this;
    if (!this.running || daemon.stopping) return;
    // Following the wallpaper with none sampled yet (just turned on, or the cover followed until now): sample what
    // shows, once per item, rather than wait for the next load
    if (this.prefer === 'wallpaper' && !this.wallpaper) {
      for (const name of daemon.monitors.keys()) await daemon.sampleScreen(name);
    }
    const moment = this.moment;
    if (this.held) {
      if (this.held.track === this.track && this.held.view === moment.view) return;
      this.held = null;
    }
    this.watchWorkspaces();
    const choice = choosePreset(moment, this.rules, rule => this.turnOf(rule));
    // The other monitors, each by its own moment; one that picks other than the primary takes its pick as its own
    const primary = this.primary;
    const monitorChoices = {};
    if (choice) {
      for (const name of daemon.monitors.keys()) {
        if (name === primary) continue;
        const own = choosePreset(this.momentOn(name), this.rules, rule => this.turnOf(rule));
        if (own && own.preset !== choice.preset) monitorChoices[name] = own.preset;
      }
    }
    // A rule with a time of day may fit or stop fitting at its next boundary: decide again then
    this.scheduleClock();
    const monitorsChange = JSON.stringify(monitorChoices) !== JSON.stringify(daemon.visualizers.autoMonitorPresets ?? {});
    const changes = choice && daemon.visualizers.active && (choice.preset !== daemon.visualizers.presetOverride || monitorsChange);
    // The grace counts from the song stopping or changing, whether or not the pick differed then
    // A new track after the grace ran out (paused longer, then skipped while paused) starts the clock again, so the new
    // song's lyrics get the whole grace to load; a new track within it keeps counting from the stop
    if (this.unsettled) {
      const over = this.unsettledSince !== null && this.now() - this.unsettledSince >= this.songGrace * 1000;
      if (over && this.unsettledTrack !== this.track) this.unsettledSince = null;
      this.unsettledSince ??= this.now();
      this.unsettledTrack = this.track;
    } else {
      this.unsettledSince = null;
      this.unsettledTrack = undefined;
    }
    // Between songs a different pick waits, the last one standing meanwhile
    if (changes && this.waitsForSong(moment.view)) {
      daemon.logger.debug?.('Automatic preset waits for the song to settle', { preset: choice.preset, lyrics: moment.lyrics, music: moment.music });
      return;
    }
    // Nothing waits any more: this pick stands, or is the one showing
    this.clearGrace();
    this.choice = choice ? { ...choice, moment: { view: moment.view, lyrics: moment.lyrics, words: moment.words, music: moment.music, prefer: moment.prefer, image: moment.image } } : null;
    this.monitorChoices = choice ? monitorChoices : {};
    if (choice) this.pickedView = moment.view;
    if (!changes) return;
    daemon.logger.info('Automatic preset', { preset: choice.preset, monitors: monitorChoices, reason: choice.reason, view: moment.view, lyrics: moment.lyrics, music: moment.music, prefer: moment.prefer, image: moment.image });
    try {
      if (daemon.visualizers.setAutoPresets) await daemon.visualizers.setAutoPresets(choice.preset, monitorChoices);
      else await daemon.visualizers.setPreset(choice.preset);
      await daemon.writeState();
    } catch (error) {
      daemon.logger.error('Automatic preset failed', { preset: choice.preset, error: error.message });
    }
  }

  // For state.json: on or off, the image followed, and the last pick with why
  summary() {
    return {
      enabled: this.enabled,
      prefer: this.prefer,
      preset: this.choice?.preset ?? null,
      reason: this.choice?.reason ?? null,
      held: this.held?.preset ?? null,
      monitors: this.monitorChoices,
      waiting: Boolean(this.graceTimer),
      moment: this.choice?.moment ?? null
    };
  }
}
