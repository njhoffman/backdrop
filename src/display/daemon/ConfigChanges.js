import path from 'path';
import { notifyError } from '../../utils/notify.js';
import { visualizerSettings } from '../../visualizer/settings.js';

// How often a config watch that failed is tried again
export const CONFIG_REWATCH_MS = 60_000;

// Settings a saved config change applies to the running daemon, by how: taken in (read where used),
// durations (also changed on what plays now), bounce (playlist entries swapped), eligibility (playlists brought in line, keeping what plays), monitors (layout
// reconciled) or imports (the folders imported). Any other display, library or paths setting needs a
// restart: mpv's and xwinwrap's arguments are given when they start.
export const LIVE_SETTINGS = {
  'display.order': 'taken', 'display.rating_weights': 'taken', 'display.notify': 'taken', 'display.notify_actions': 'taken', 'display.info_label': 'label', 'display.info_label_seconds': 'taken', 'display.info_label_stats': 'label', 'display.info_label_wallpaper': 'label', 'display.keys': 'taken', 'display.fade_ms': 'taken',
  'display.image_motion': 'motion', 'display.image_motion_zoom': 'motion', 'display.night_dim': 'night', 'display.even_out': 'even',
  'library.trash_days': 'taken', 'library.backup_days': 'taken', 'library.backup_keep': 'taken', 'library.default_import_rating': 'taken',
  // Read by search and download, not the daemon
  'library.min_duration': 'taken',
  // The items get their look: tags again, and the playlist what it filters by them
  'library.looks': 'looks',
  'display.image_duration': 'durations', 'display.video_duration': 'durations', 'display.video_loop': 'bounce', 'display.bounce_cache_gb': 'bounce', 'display.bounce_idle_load': 'bounce', 'display.bounce_idle_minutes': 'bounce', 'display.bounce_stop_load': 'bounce',
  'display.smooth': 'smooth', 'display.smooth_fps': 'smooth', 'display.smooth_below': 'smooth', 'display.smooth_blend': 'smooth', 'display.smooth_rife': 'smooth', 'display.smooth_cache_gb': 'smooth', 'display.smooth_gpu': 'smooth', 'display.smooth_idle_load': 'smooth', 'display.smooth_idle_minutes': 'smooth', 'display.smooth_stop_load': 'smooth',
  'display.allow_upscale': 'eligibility', 'library.min_width': 'eligibility', 'library.min_height': 'eligibility',
  'display.monitors': 'monitors',
  // One wallpaper over every monitor, unless backdrop span chose otherwise
  'display.span': 'span',
  // The wallpaper presets: the one in force is resolved again
  'display.wallpapers': 'wallpapers',
  // The rule in force is found again, and its timer set for the new times
  'display.schedule': 'schedule',
  // Read when used
  'screensaver.idle': 'taken', 'screensaver.idle_minutes': 'taken', 'screensaver.max_load': 'taken', 'screensaver.preset': 'taken', 'screensaver.next_on_song': 'taken', 'screensaver.hide_pointer': 'taken', 'screensaver.hint': 'taken', 'screensaver.preset_without_lyrics': 'taken',
  'screensaver.workspace': 'taken', 'screensaver.on_enter': 'taken', 'screensaver.on_leave': 'taken',
  'library.import_dirs': 'imports', 'library.watch_imports': 'imports',
  // Read for each job, and offload.hosts again when the host is checked
  'offload.hosts': 'taken', 'offload.worker_command': 'taken', 'offload.memory_max': 'taken', 'offload.accept': 'taken', 'offload.send': 'taken'
};

// The config file watcher and how a saved change reaches the running daemon (LIVE_SETTINGS), for a Daemon
// (passed in), whose state they read and change.
export class ConfigChanges {
  constructor(daemon) {
    this.daemon = daemon;
  }

  // Applies saved changes to the config file without a restart (see applyConfigChange). The directory is
  // watched rather than the file, since editors often save by renaming a new file over it; changes are read
  // once the file has been quiet for configSettle.
  // A watch that fails, or cannot start (the folder gone for a moment), is tried again every rewatch ms, logged once;
  // once back, the file is read again, since a change may have come meanwhile
  watch({ again = false } = {}) {
    const file = this.daemon.config.configPath;
    if (!this.daemon.watch || !file || this.daemon.stopping) return;
    const rewatch = () => {
      if (this.rewatchTimer || this.daemon.stopping) return;
      this.rewatchTimer = setTimeout(() => {
        this.rewatchTimer = null;
        this.watch({ again: true });
      }, this.rewatchMs ?? CONFIG_REWATCH_MS);
      this.rewatchTimer.unref?.();
    };
    const warnOnce = (message, meta) => {
      if (this.warned) return;
      this.warned = true;
      this.daemon.logger.warn(message, { file, ...meta });
    };
    try {
      const watcher = this.daemon.watch(path.dirname(file), (event, name) => {
        if (name && name !== path.basename(file)) return;
        this.changed();
      });
      this.daemon.configWatcher = watcher;
      watcher.on('error', error => {
        warnOnce('Config watch failed; trying it again later', { error: error.message });
        watcher.close();
        if (this.daemon.configWatcher === watcher) this.daemon.configWatcher = null;
        rewatch();
      });
      if (again) {
        this.warned = false;
        this.daemon.logger.info('Watching the config file again', { file });
        this.changed();
      }
    } catch (error) {
      warnOnce('Not watching the config file for now; trying it again later (backdrop visualizer reload reads it)', { error: error.message });
      rewatch();
    }
  }

  // A change to the file: applied once it has been quiet for configSettle
  changed() {
    clearTimeout(this.daemon.configTimer);
    this.daemon.configTimer = setTimeout(() => this.daemon.enqueue(() => this.apply()), this.daemon.configSettle);
  }

  stopWatching() {
    clearTimeout(this.rewatchTimer);
    this.rewatchTimer = null;
  }

  // Applies a saved config file. The whole file is loaded and checked again first: a file that no longer
  // parses, a value that does not check out, or a visualizer section that does not, keeps every running
  // setting and is announced with a desktop notification, since nobody is at a prompt to see it. Then the
  // visualizer restarts when its section changed, unless only what it takes live did (opacity, the color pick),
  // and every other changed setting is applied by its kind (LIVE_SETTINGS); ones a running mpv cannot take are
  // announced as needing a restart.
  async apply() {
    if (this.daemon.stopping) return;
    const previousWarnings = this.daemon.config.warnings ?? [];
    let fresh;
    try {
      fresh = await this.daemon.readConfig();
      visualizerSettings(fresh.get().visualizer);
    } catch (error) {
      this.daemon.logger.error('Config change not applied, keeping the running settings', { error: error.message });
      await notifyError(`Config not applied: ${error.message}`, { logger: this.daemon.logger });
      return;
    }
    this.daemon.config.warnings = fresh.warnings ?? [];
    await this.reportWarnings(previousWarnings);
    const next = fresh.get();
    const settings = this.daemon.config.get();
    if (this.daemon.config.userConfig && fresh.userConfig) this.daemon.config.userConfig = fresh.userConfig;

    if (JSON.stringify(next.visualizer) !== JSON.stringify(settings.visualizer)) {
      // The automatic preset's rules apply at its next pick; one now, so a rule saved from the menu takes effect
      const rulesChanged = JSON.stringify(next.visualizer?.auto ?? null) !== JSON.stringify(settings.visualizer?.auto ?? null);
      settings.visualizer = next.visualizer;
      // Opacity and the wallpaper color pick apply to the running instances; other changes restart them
      await this.daemon.visualizers.refresh();
      await this.daemon.writeState();
      this.daemon.logger.info('Visualizer reloaded after a config change', this.daemon.visualizers.summary());
      if (rulesChanged) await this.daemon.autoPreset?.decide?.();
      // Problems only found when starting it, such as missing GLava shaders
      if (this.daemon.visualizers.error) {
        await notifyError(`Visualizer off: ${this.daemon.visualizers.error}`, { logger: this.daemon.logger });
      }
    }
    await this.applySettings(next);
  }

  // Takes the changed settings outside the visualizer section from a checked config and applies each by its
  // kind; returns the keys applied and the ones that need a restart
  async applySettings(next) {
    const settings = this.daemon.config.get();
    const changed = [];
    for (const section of ['display', 'library', 'paths']) {
      const keys = new Set([...Object.keys(settings[section] ?? {}), ...Object.keys(next[section] ?? {})]);
      for (const key of keys) {
        if (JSON.stringify(settings[section]?.[key]) !== JSON.stringify(next[section]?.[key])) changed.push(`${section}.${key}`);
      }
    }
    if (JSON.stringify(settings.audio_relay) !== JSON.stringify(next.audio_relay)) {
      const { offset_ms: before, ...rest } = settings.audio_relay ?? {};
      const { offset_ms: offset, ...others } = next.audio_relay ?? {};
      settings.audio_relay = next.audio_relay;
      this.daemon.logger.info('Audio relay settings changed', next.audio_relay);
      if (before !== offset && JSON.stringify(rest) === JSON.stringify(others)) this.daemon.audioRelay.setOffset();
      // Not awaited: it waits for the queue this runs in
      else void this.daemon.audioRelay.reconfigure();
    }
    if (JSON.stringify(settings.load) !== JSON.stringify(next.load)) {
      const wasEnabled = Boolean(settings.load?.enabled);
      settings.load = next.load;
      this.daemon.logger.info('Load settings changed', next.load);
      await this.daemon.load.reconfigure(wasEnabled);
    }
    if (JSON.stringify(settings.power) !== JSON.stringify(next.power)) {
      settings.power = next.power;
      this.daemon.logger.info('Power settings changed', next.power);
      await this.daemon.power.reconfigure();
    }
    if (JSON.stringify(settings.sync) !== JSON.stringify(next.sync)) {
      settings.sync = next.sync;
      this.daemon.logger.info('Sync settings changed', next.sync);
      this.daemon.sync?.reconfigure();
    }
    // Read by the CLI only, which loads the file on every run, or by the daemon each time it uses them (offload:
    // RemoteEncoder reads its settings for each job and host check); kept current for anything else that asks
    for (const section of ['sources', 'menu', 'output', 'screensaver', 'web', 'offload']) settings[section] = next[section];

    const restart = changed.filter(key => LIVE_SETTINGS[key] === undefined);
    const applied = changed.filter(key => LIVE_SETTINGS[key] !== undefined);
    for (const key of applied) {
      const [section, name] = key.split('.');
      settings[section][name] = next[section][name];
    }
    const kinds = new Set(applied.map(key => LIVE_SETTINGS[key]));
    if (applied.length) this.daemon.logger.info('Config applied', { settings: applied });
    if (kinds.has('durations')) await this.daemon.applyDurations();
    if (kinds.has('motion')) await this.daemon.applyMotion();
    if (kinds.has('label')) await this.daemon.infoLabel.update();
    if (kinds.has('even')) await this.daemon.dims.applyLevels();
    if (kinds.has('night')) {
      this.daemon.dims.scheduleNight();
      await this.daemon.applyDims();
    }
    if (kinds.has('looks')) this.daemon.database.setLooks(next.library.looks);
    if (kinds.has('eligibility') || kinds.has('looks')) {
      for (const screen of [...this.daemon.screens.values()]) {
        try {
          await this.daemon.syncScreenPlaylist(screen);
        } catch (error) {
          this.daemon.logger.warn('Failed to update the playlist', { monitor: screen.monitor.name, error: error.message });
        }
      }
    }
    if (kinds.has('wallpapers')) {
      await this.daemon.wallpaperPresets?.apply();
      await this.daemon.wallpaperPresets?.followPlaylist();
    }
    if (kinds.has('schedule')) await this.daemon.schedule?.apply();
    if (kinds.has('bounce')) await this.daemon.bounce.reconfigure();
    if (kinds.has('smooth')) await this.daemon.smoothing.reconfigure();
    if (kinds.has('monitors')) await this.daemon.reconcileMonitors();
    if (kinds.has('span')) await this.daemon.syncSpan?.();
    if (kinds.has('imports')) {
      this.daemon.importWatcher.start();
      this.daemon.importing = this.daemon.importing.then(() => this.daemon.importDirs(this.daemon.firstMonitor()));
    }
    if (restart.length) {
      this.daemon.logger.warn('Config changes that need a daemon restart', { settings: restart });
      await notifyError(`Restart the daemon to apply: ${restart.join(', ')} (backdrop stop, then backdrop start)`, { logger: this.daemon.logger });
    }
    if (applied.length) await this.daemon.writeState();
    return { applied, restart };
  }

  // Unknown keys a save added, announced once each: nobody is at a prompt to see the CLI's warnings
  async reportWarnings(previous) {
    const added = (this.daemon.config.warnings ?? []).filter(warning => !previous.includes(warning));
    if (!added.length) return;
    this.daemon.logger.warn('Unknown config keys', { warnings: added });
    await notifyError(added.join('\n'), { logger: this.daemon.logger });
  }

  // Re-reads the visualizer section; resolves to whether the automatic preset's settings (its rules) changed, which
  // the file watcher then finds already taken in, so whoever reloads picks again (decide)
  async reloadSection() {
    const before = JSON.stringify(this.daemon.config.get().visualizer?.auto ?? null);
    await this.daemon.reloadConfig();
    return JSON.stringify(this.daemon.config.get().visualizer?.auto ?? null) !== before;
  }

  // SIGHUP (`backdrop visualizer reload`): re-reads the visualizer section and restarts only the
  // visualizer. A config file that no longer parses keeps the running visualizer and logs why.
  async reloadVisualizer() {
    if (this.daemon.stopping) return;
    let rulesChanged;
    try {
      rulesChanged = await this.reloadSection();
    } catch (error) {
      this.daemon.logger.error('Visualizer reload failed, keeping the running one', { error: error.message });
      return;
    }
    this.daemon.visualizers.dropMissingPresets?.();
    await this.daemon.visualizers.reload();
    await this.daemon.writeState();
    this.daemon.logger.info('Visualizer reloaded', this.daemon.visualizers.summary());
    if (rulesChanged) await this.daemon.autoPreset?.decide?.();
  }
}
