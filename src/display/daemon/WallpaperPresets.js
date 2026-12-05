import { setWallpaperPreset } from '../Playlist.js';
import { resolveWallpaper } from '../wallpapers.js';
import { notifyError } from '../../utils/notify.js';

// The wallpaper preset a visualizer preset names (visualizer.wallpaper: <name>, display.wallpapers), for a Daemon (passed
// in): while that look is in force its kind, filter and durations are laid over the user's own mode, playlist filter
// and durations (Playlist.getWallpaperPreset, stored with the daemon's pid), and every monitor's playlist is loaded
// again; when no look names one, the user's own apply again. The manager says which name is in force (noteWallpaper).
export class WallpaperPresets {
  constructor(daemon) {
    this.daemon = daemon;
    this.name = null;
  }

  // The look in force names this wallpaper preset, or none (null)
  async follow(name) {
    this.name = name ?? null;
    await this.apply();
  }

  // Resolves the name in force against the config (again after display.wallpapers changed) and applies it when what it
  // gives differs from what applies now
  async apply() {
    const { daemon } = this;
    let look = this.name ? resolveWallpaper(daemon.config.get().display, this.name) : null;
    if (this.name && !look) {
      daemon.logger.warn('No wallpaper preset by that name, keeping the playlist', { wallpaper: this.name });
      await notifyError(`No wallpaper preset named "${this.name}" (display.wallpapers)`, { logger: daemon.logger });
      look = null;
    }
    if (JSON.stringify(look) === JSON.stringify(daemon.wallpaperPreset ?? null)) return;
    daemon.wallpaperPreset = look;
    setWallpaperPreset(daemon.database, look);
    daemon.logger.info(look ? 'Wallpaper preset' : 'Wallpaper preset cleared, the chosen playlist again', look ?? {});
    if (daemon.stopping) return;
    for (const screen of [...daemon.screens.values()]) {
      try {
        await daemon.loadScreenPlaylist(screen);
      } catch (error) {
        daemon.logger.warn('Failed to load the wallpaper preset\'s playlist', { monitor: screen.monitor.name, error: error.message });
      }
    }
    await daemon.applyDurations();
    await daemon.writeState();
  }

  // On stop: the user's own choices are what a later CLI run sees
  clear() {
    this.daemon.wallpaperPreset = null;
    setWallpaperPreset(this.daemon.database, null);
  }
}
