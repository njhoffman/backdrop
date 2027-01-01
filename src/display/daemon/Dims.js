import { PLAIN, wallpaperLevel } from '../evening.js';
import { contrastFor } from '../Playlist.js';
import { inTimeRange, minuteOfDay, timeRange, untilNextBoundary } from '../../visualizer/autoRules.js';

// The music dim (visualizer.wallpaper_dim) fades in and out over this long, in DIM_FADE_STEPS contrast changes; mpv
// has no fade for contrast, and each step is one IPC set
export const DIM_FADE_MS = 500;
const DIM_FADE_STEPS = 10;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// What each wallpaper is dimmed by for a Daemon (passed in): an item's own dim, or the music dim while the visualizer
// has sound if that is more, set as mpv's contrast and faded when the music starts or stops (daemon.dimFade ms)
export class Dims {
  constructor(daemon) {
    this.daemon = daemon;
  }

  // The dim an item shows with: its own, visualizer.wallpaper_dim while music plays, or display.night_dim in its hours,
  // whichever is most. monitor: its name, as one with a preset of its own has that preset's wallpaper_dim
  shownDim(media, monitor = null) {
    const { musicDims, musicDim } = this.daemon.visualizers;
    return Math.max(media?.dim ?? 0, musicDims?.[monitor] ?? musicDim ?? 0, this.nightDim());
  }

  // display.night_dim's dim while its time range holds, else 0
  nightDim() {
    const night = this.daemon.config.get().display?.night_dim;
    const range = night ? timeRange(night.time) : null;
    if (!range) return 0;
    return inTimeRange(minuteOfDay(this.daemon.now()), range) ? night.dim : 0;
  }

  // A timer for night_dim's next start or end, fading every wallpaper to its dim then; again on each config change
  scheduleNight() {
    clearTimeout(this.nightTimer);
    this.nightTimer = null;
    const daemon = this.daemon;
    const night = daemon.config.get().display?.night_dim;
    if (!night || daemon.stopping) return;
    const ms = untilNextBoundary([night.time], daemon.now());
    if (ms === null) return;
    this.nightTimer = setTimeout(() => {
      this.nightTimer = null;
      this.applyDims().catch(error => daemon.logger.warn('Failed to apply the night dim', { error: error.message }));
      this.scheduleNight();
    }, ms + 1000);
    this.nightTimer.unref?.();
  }

  stopNight() {
    clearTimeout(this.nightTimer);
    this.nightTimer = null;
  }

  // Sets every wallpaper's contrast again when the music or night dim changes, streams included, with each item's dim read again
  // (`backdrop dim` may have changed it since it loaded), fading to it (fadeContrast)
  async applyDims() {
    const daemon = this.daemon;
    if (daemon.stopping) return;
    await Promise.all([...daemon.screens.values()].map(async screen => {
      // A wallpaper preset's stream has no item, and no dim of its own: the music and night dims only
      if (!screen.client || (!screen.media && !screen.stream)) return;
      if (screen.media) screen.media = daemon.database.getMedia(screen.media.id) ?? screen.media;
      try {
        await this.fadeContrast(screen, contrastFor(this.shownDim(screen.media, screen.monitor.name)));
      } catch (error) {
        daemon.logger.warn('Failed to set contrast', { monitor: screen.monitor.name, error: error.message });
      }
    }));
    await daemon.writeState();
  }

  // How far wallpapers, projectM presets and sleeve's covers are evened out (display.even_out), 0 to 100
  get evenOut() {
    return this.daemon.config.get().display?.even_out ?? 0;
  }

  // The gamma and saturation an item shows with (evening.js). One not measured yet shows as it is until it has been, which is done now
  levelFor(screen) {
    const { media } = screen;
    if (!media || !(this.evenOut > 0)) return PLAIN;
    const measured = this.daemon.database.getMeasure(media.id);
    if (measured) return wallpaperLevel(measured, this.evenOut, media.path ?? '');
    this.daemon.measuring.now(media).then(stored => (stored && screen.media?.id === media.id ? this.applyLevel(screen) : null))
      .catch(error => this.daemon.logger.warn('Failed to even out a wallpaper', { monitor: screen.monitor.name, error: error.message }));
    return PLAIN;
  }

  // Sets a wallpaper's level, at once for a new item, else over dimFade ms; the visualizers take the colors it then has
  async applyLevel(screen, { fade = true } = {}) {
    const from = screen.level ?? PLAIN;
    const level = this.levelFor(screen);
    if (!screen.client || this.daemon.stopping || (from.gamma === level.gamma && from.saturation === level.saturation && fade)) return;
    // Nothing to set, and nothing was: most loads
    if (from === PLAIN && level === PLAIN) return;
    screen.level = level;
    const steps = fade && this.daemon.dimFade > 0 ? DIM_FADE_STEPS : 1;
    for (let step = 1; step <= steps; step++) {
      // A later change, or a load, goes on from here
      if (screen.level !== level || this.daemon.stopping) return;
      for (const name of ['gamma', 'saturation']) {
        await screen.client.setProperty(name, step === steps ? level[name] : Math.round(from[name] + (level[name] - from[name]) * step / steps));
      }
      if (step < steps) await sleep(this.daemon.dimFade / steps);
    }
    if (!fade) return;
    for (const monitor of screen.monitor.monitors ?? [screen.monitor.name]) await this.daemon.visualizers.recolor?.(monitor);
  }

  // After a change of display.even_out: every wallpaper and every projectM preset
  async applyLevels() {
    this.daemon.visualizers.applyLevels?.();
    await Promise.all([...this.daemon.screens.values()].map(screen => this.applyLevel(screen)
      .catch(error => this.daemon.logger.warn('Failed to even out a wallpaper', { monitor: screen.monitor.name, error: error.message }))));
  }

  // Steps a wallpaper's contrast from where mpv has it to target over dimFade ms. A later fade, or a load setting the
  // contrast at once (which clears screen.fade), ends this one where it is.
  async fadeContrast(screen, target) {
    const { dimFade } = this.daemon;
    const fade = { target };
    screen.fade = fade;
    const from = screen.contrast ?? await screen.client.getProperty('contrast').catch(() => target);
    const steps = dimFade > 0 && typeof from === 'number' && from !== target ? DIM_FADE_STEPS : 1;
    for (let step = 1; step <= steps; step++) {
      if (screen.fade !== fade || this.daemon.stopping) return;
      await screen.client.setProperty('contrast', step === steps ? target : Math.round(from + (target - from) * step / steps));
      if (step < steps) await sleep(dimFade / steps);
    }
    if (screen.fade === fade) screen.fade = null;
  }
}
