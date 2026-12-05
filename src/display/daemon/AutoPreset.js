import { AUTO_RULES, choosePreset, imageStats, imageTags } from '../../visualizer/autoRules.js';
import { WorkspaceWatcher } from '../workspaceWatcher.js';
import { NowPlaying } from './NowPlaying.js';

export { serverArtUrl } from './NowPlaying.js';

// The settings that keep automatic preset picking on or off and the image it follows, across restarts
export const AUTO_SETTING = 'visualizer_auto';
export const PREFER_SETTING = 'visualizer_prefer';
export const DEFAULT_PREFER = 'wallpaper';

// Picks the visualizer preset by itself while on (`backdrop visualizer auto`, off by default), for a Daemon (passed
// in): from the moment (full screen, meaning the screensaver or no window on any monitor's visible workspace; else
// behind windows), whether the song has timed lyrics (sleeved), the image preferred (the cover or the wallpaper,
// `backdrop visualizer prefer`) and what that image is like, through the rules in autoRules.js (the config's
// visualizer.auto.rules first). It switches only when the pick changes. A preset kept in the menu's load holds until
// the next song or the next change between full screen and behind windows; presets only tried there, or set from the
// CLI, do not. While on, the screensaver leaves its looks to it.
export class AutoPreset {
  // nowPlaying: the daemon's (shared with the visualizer's cover colors); without one it makes its own from
  // followLyrics, coverUrl and sampleArt (NowPlaying's options), as its tests do
  constructor(daemon, {
    watchWorkspaces = options => new WorkspaceWatcher(options),
    nowPlaying = null,
    ...follow
  } = {}) {
    Object.assign(this, { daemon, watchWorkspaces });
    this.nowPlaying = nowPlaying ?? new NowPlaying(daemon, follow);
    this.nowPlaying.subscribe(kind => (kind === 'cover' ? undefined : this.decide()));
    this.workspaces = null;
    // Outputs whose visible workspace holds a window; null until i3 has said (every monitor counts as covered)
    this.occupied = null;
    this.choice = null;
    this.held = null;
    this.running = false;
  }

  // What sleeved says, through NowPlaying
  get track() {
    return this.nowPlaying.track;
  }

  get lyrics() {
    return this.nowPlaying.lyrics;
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
    const { daemon } = this;
    this.workspaces = this.watchWorkspaces({
      spawn: daemon.spawn, exec: daemon.exec, logger: daemon.logger,
      onChange: occupied => daemon.enqueue(() => this.workspacesChanged(occupied))
    });
    this.workspaces.start();
    this.nowPlaying.use('auto');
  }

  // The sleeved to learn the song from (NowPlaying.setRoute)
  setSleevedRoute(route) {
    this.nowPlaying.setRoute(route);
  }

  end() {
    this.running = false;
    this.workspaces?.stop();
    this.workspaces = null;
    this.nowPlaying.release('auto');
    this.occupied = null;
    this.choice = null;
    this.held = null;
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

  // The view: full screen with the screensaver on or no monitor showing a window, else behind windows
  get view() {
    if (this.daemon.screensaver?.active) return 'fullscreen';
    if (!this.occupied) return 'background';
    const names = [...this.daemon.monitors.keys()];
    return names.some(name => this.occupied.has(name)) ? 'background' : 'fullscreen';
  }

  // A preset kept in the menu's load (a hold control request): it holds until the next song or a change of view
  pickedByHand(preset) {
    if (!this.running) return;
    this.held = { preset, track: this.track, view: this.view };
  }

  async workspacesChanged(occupied) {
    this.occupied = occupied;
    await this.decide();
  }

  // The screensaver came on or went off: the view may have changed
  async screensaverChanged() {
    await this.decide();
  }

  // A wallpaper loaded on a monitor: sampled (once per item) when it is the image followed
  async wallpaperLoaded(name) {
    if (!this.running || this.prefer !== 'wallpaper') return;
    await this.daemon.sampleScreen(name);
    await this.decide();
  }

  // What the wallpaper is like: the first monitor's sample, or null while none is sampled
  get wallpaper() {
    for (const name of this.daemon.monitors.keys()) {
      const pixels = this.daemon.samples.get(name)?.sample?.pixels;
      if (pixels) return imageStats(pixels);
    }
    return null;
  }

  get moment() {
    const prefer = this.prefer;
    const stats = prefer === 'cover' ? this.cover : this.wallpaper;
    return { view: this.view, lyrics: this.lyrics, music: this.music, prefer, image: imageTags(stats), stats };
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
    const choice = choosePreset(moment, this.rules);
    this.choice = choice ? { ...choice, moment: { view: moment.view, lyrics: moment.lyrics, music: moment.music, prefer: moment.prefer, image: moment.image } } : null;
    if (!choice || !daemon.visualizers.active || choice.preset === daemon.visualizers.presetOverride) return;
    daemon.logger.info('Automatic preset', { preset: choice.preset, reason: choice.reason, view: moment.view, lyrics: moment.lyrics, music: moment.music, prefer: moment.prefer, image: moment.image });
    try {
      await daemon.visualizers.setPreset(choice.preset);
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
      moment: this.choice?.moment ?? null
    };
  }
}
