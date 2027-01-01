import { getPlaylistFilter, setPlaylistFilter, setWallpaperPreset } from '../Playlist.js';
import { resolveWallpaper } from '../wallpapers.js';
import { notifyError } from '../../utils/notify.js';

// The wallpaper preset a visualizer preset names (visualizer.wallpaper: <name>, display.wallpapers), for a Daemon (passed
// in): while that look is in force its kind, filter and durations are laid over the user's own mode, playlist filter
// and durations (Playlist.getWallpaperPreset, stored with the daemon's pid), and every monitor's playlist is loaded
// again; when no look names one, the user's own apply again. The manager says which name is in force (noteWallpaper).
// The wallpaper preset on a monitor: its own visualizer preset's, else the one for every monitor
export function lookOn({ look, monitors }, name) {
  return Object.hasOwn(monitors, name) ? monitors[name] : look;
}

export class WallpaperPresets {
  constructor(daemon) {
    this.daemon = daemon;
    this.name = null;
    // The monitors given their own visualizer preset, each with the wallpaper preset that names (null: none)
    this.monitors = {};
  }

  // The looks in force name these wallpaper presets: name for every monitor, monitors for those with their own preset
  async follow(name, monitors = {}) {
    this.name = name ?? null;
    this.monitors = { ...monitors };
    await this.apply();
  }

  // Resolves a name against the config, null when it names none (warned about)
  async resolve(name) {
    const { daemon } = this;
    if (!name) return null;
    const look = resolveWallpaper(daemon.config.get().display, name);
    if (look) return look;
    daemon.logger.warn('No wallpaper preset by that name, keeping the playlist', { wallpaper: name });
    await notifyError(`No wallpaper preset named "${name}" (display.wallpapers)`, { logger: daemon.logger });
    return null;
  }

  // Resolves the names in force against the config (again after display.wallpapers changed) and applies them when
  // what they give differs from what applies now, loading again the playlists of the monitors that changed
  async apply() {
    const { daemon } = this;
    const look = await this.resolve(this.name);
    const monitors = {};
    for (const [monitor, name] of Object.entries(this.monitors)) monitors[monitor] = await this.resolve(name);
    const old = { look: daemon.wallpaperPreset ?? null, monitors: daemon.monitorWallpaperPresets ?? {} };
    if (JSON.stringify([look, monitors]) === JSON.stringify([old.look, old.monitors])) return;
    daemon.wallpaperPreset = look;
    daemon.monitorWallpaperPresets = monitors;
    setWallpaperPreset(daemon.database, look, process.pid, monitors);
    daemon.logger.info(look ? 'Wallpaper preset' : 'Wallpaper preset cleared, the chosen playlist again', { ...(look ?? {}), ...(Object.keys(monitors).length ? { monitors } : {}) });
    if (daemon.stopping) return;
    for (const screen of [...daemon.screens.values()]) {
      const name = screen.monitor.name;
      if (JSON.stringify(lookOn(old, name)) === JSON.stringify(lookOn({ look, monitors }, name))) continue;
      try {
        await daemon.loadScreenPlaylist(screen);
      } catch (error) {
        daemon.logger.warn('Failed to load the wallpaper preset\'s playlist', { monitor: name, error: error.message });
      }
    }
    await daemon.applyDurations();
    await daemon.writeState();
  }

  // The playlist the user picked by name (`backdrop playlist NAME`) follows what the config says under that name, at start
  // and when display.wallpapers changes; one no longer there stays as it was, without the name
  async followPlaylist() {
    const { daemon } = this;
    const { name, ...filter } = getPlaylistFilter(daemon.database) ?? {};
    if (!name) return;
    const look = resolveWallpaper(daemon.config.get().display, name);
    const now = look && !look.streams ? look.filter : null;
    if (now && JSON.stringify(now) === JSON.stringify(filter)) return;
    setPlaylistFilter(daemon.database, now ? { name, ...now } : look ? null : filter);
    if (now || look) await daemon.schedule.reload();
  }

  // On stop: the user's own choices are what a later CLI run sees
  clear() {
    this.daemon.wallpaperPreset = null;
    this.daemon.monitorWallpaperPresets = {};
    setWallpaperPreset(this.daemon.database, null);
  }
}
