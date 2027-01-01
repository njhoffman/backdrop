import fs from 'fs-extra';
import { randomModeOf } from '../../visualizer/random.js';
import { streamLimits, validVideoDuration } from '../Playlist.js';
import { reservedMessage, reservedPresets } from './Screensaver.js';
import { controlPath, controlRequestPath, CONTROL_REQUEST, nextFiltersPath } from '../runtimeFiles.js';

// How many handled request ids state.json lists: more than can be waiting at once
const HANDLED_KEPT = 32;

// Control requests from the CLI (request files and SIGUSR1: parts on and off, a visualizer preset or menu change,
// durations, a restack) and the durations they set, for a Daemon (passed in), whose state they read and change.
export class ControlRequests {
  constructor(daemon) {
    this.daemon = daemon;
  }

  // SIGUSR1: applies every pending request, oldest first: one file per request (control-<id>.json, written by
  // sendControl) and the single control.json of CLIs before 2.38.2. Each is { pid, wallpaper, visualizer,
  // durations, preset, ... }, each part optional, and is applied only when pid is this daemon's. The ids of
  // handled requests go into state.json for the CLIs waiting on them; a request that fails goes into its failed list
  // with the error, which its CLI reports at once. With neither part left on, the daemon stops.
  async apply() {
    if (this.daemon.stopping) return;
    const pending = await this.pending();
    for (const { id, file } of pending) {
      let request = {};
      try {
        const { pid, ...rest } = await fs.readJson(file);
        if (pid === process.pid) request = rest;
      } catch {
        // Unreadable: handled as empty, so its CLI does not wait for nothing
      }
      await fs.remove(file);
      try {
        await this.applyRequest(request);
      } catch (error) {
        this.daemon.logger.error('Control request failed', { error: error.message });
        if (id) this.daemon.failedRequests = [...this.daemon.failedRequests, { id, error: error.message }].slice(-HANDLED_KEPT);
        continue;
      }
      this.daemon.controlGeneration++;
      if (id) this.daemon.handledRequests = [...this.daemon.handledRequests, id].slice(-HANDLED_KEPT);
      if (this.daemon.stopping) return;
    }
    // A signal without a request still moves the generation, which CLIs before 2.38.2 wait on
    if (!pending.length) this.daemon.controlGeneration++;
    if (!this.daemon.wallpaper && !this.daemon.visualizers.active) {
      this.daemon.logger.info('Wallpaper and visualizer are off, stopping');
      // Not awaited: an encode it ends may finish through the queue this runs in
      this.daemon.stop().catch(error => this.daemon.logger.error('Failed to stop', { error: error.message }));
      return;
    }
    await this.daemon.writeState();
  }

  // The request files waiting, oldest first: control.json, then control-<id>.json in name order
  async pending() {
    const names = await fs.readdir(this.daemon.runtimeDir).catch(() => []);
    const requests = names.map(name => CONTROL_REQUEST.exec(name)?.[1]).filter(Boolean).sort()
      .map(id => ({ id, file: controlRequestPath(this.daemon.runtimeDir, id) }));
    const legacy = controlPath(this.daemon.runtimeDir);
    return names.includes('control.json') ? [{ id: null, file: legacy }, ...requests] : requests;
  }

  // Requests left by an earlier daemon, removed on start and stop
  async clear() {
    for (const { file } of await this.pending()) await fs.remove(file);
  }

  async applyRequest(request) {
    if (typeof request.wallpaper === 'boolean') await this.setWallpaper(request.wallpaper);
    if (request.durations) await this.applyDurations();
    // `backdrop mode`, back to videos under a wallpaper preset of streams: { reload: [screen names] }, which only the
    // daemon can load
    for (const name of Array.isArray(request.reload) ? request.reload : []) {
      const screen = this.daemon.screens.get(name);
      if (screen) await this.daemon.loadScreenPlaylist(screen);
    }
    // backdrop span: the setting changed in the database; the wallpapers follow it
    if (request.span) await this.daemon.syncSpan?.();
    // `backdrop offload pause|resume|send`: the switches are read again
    if (request.offload) await this.daemon.applyOffload();
    // `backdrop audio hold`: the role is decided again with the hold the database now has; not awaited, since the
    // relay's decisions go through this queue themselves
    if (request.audio_hold) this.daemon.audioRelay.decide();
    // `backdrop encodes force`: { bounce, smooth } on or off, each optional, and count: how many jobs a force lasts
    // at most (else until the queue is empty)
    if (request.force) this.applyForce(request.force);
    // `backdrop bounce` changed an item: its entries are swapped and it is reversed if it needs to be
    // `item` (a speed changed): the same, and its smoothed copy follows the new speed
    for (const id of [request.bounce, request.item].filter(Number.isInteger)) {
      await this.daemon.bounce.changed(id);
      await this.daemon.smoothing.changed(id);
    }
    // `backdrop copies --sync`: copies that are stale, unwanted or too small go, and the wanted ones are made again
    if (request.copies) {
      await this.daemon.bounce.resync();
      await this.daemon.smoothing.resync();
    }
    // From the visualizer menu: re-read the section (a preset it just saved), drop its changes, or apply one
    // A rule saved there picks again at once (the file watcher finds the section already taken in)
    if (request.reload_config) {
      const rulesChanged = await this.daemon.configChanges.reloadSection()
        .catch(error => { this.daemon.logger.error('Config reload failed', { error: error.message }); return false; });
      if (rulesChanged) await this.daemon.autoPreset?.decide?.();
    }
    // { monitor }: only that monitor's changes (NAME@MONITOR), as a monitor's own look is saved; a monitor preset
    // given with it applies them, so no reload here
    if (request.visualizer_reset?.monitor) {
      await this.daemon.visualizers.dropMonitorLive(request.visualizer_reset.monitor, { reload: !request.monitor_preset })
        .catch(error => this.daemon.logger.error('Visualizer reset failed', { error: error.message }));
    } else if (request.visualizer_reset) {
      await this.daemon.visualizers.setLive(null, { reload: request.preset === undefined })
        .catch(error => this.daemon.logger.error('Visualizer reset failed', { error: error.message }));
    }
    if (request.visualizer_set) {
      try {
        await this.daemon.visualizers.setLive(request.visualizer_set);
        this.daemon.logger.info('Visualizer changed from the menu', { change: request.visualizer_set });
      } catch (error) {
        this.daemon.logger.error('Visualizer change refused', { error: error.message });
      }
    }
    // The visualizer menu's and command's requests for projectM's presets (VisualizerManager.projectm)
    if (request.projectm && !this.daemon.visualizers.projectm(request.projectm)) {
      this.daemon.logger.warn('projectM request refused', { request: request.projectm });
    }
    // The menu's and the web page's styles of the lyric text: { KIND: NAME or null }, or 'random'
    if (request.styles) {
      await this.daemon.styles.pick(request.styles).catch(error => this.daemon.logger.warn('Lyric styles refused', { error: error.message }));
    }
    // The background of every preset: a name, null for each preset's own, or 'random'
    if (request.background !== undefined) {
      await this.daemon.backgrounds.pick(request.background).catch(error => this.daemon.logger.warn('Background refused', { error: error.message }));
    }
    // The screensaver switches to its own preset directly; a request cannot while it is off
    if (request.preset !== undefined && request.preset !== null
      && reservedPresets(this.daemon.config.get(), Boolean(this.daemon.screensaver.active)).includes(request.preset)) {
      this.daemon.logger.warn('Visualizer preset refused', { preset: request.preset, reason: reservedMessage(request.preset) });
    } else if (request.preset !== undefined) {
      this.daemon.visualizers.pickedByHand?.();
      await this.daemon.visualizers.setPreset(request.preset);
      this.daemon.logger.info('Visualizer preset', this.daemon.visualizers.summary());
    }
    // `backdrop visualizer preset NAME -m MONITOR` and the menu's load preset with a monitor as target: that monitor's own
    // preset, or with preset null the one for every monitor again
    if (request.monitor_preset) await this.monitorPreset(request.monitor_preset);
    // `backdrop retry --hung`: the items dropped for hanging mpv play again
    if (request.hung_clear) await this.daemon.clearHung();
    // `backdrop retry [MONITOR]`: true for every given-up monitor
    if (request.retry === true || typeof request.retry === 'string') await this.daemon.retryNow(request.retry === true ? null : request.retry);
    // `backdrop stop -m MONITOR` and `start -m MONITOR`
    if (request.monitor_off && typeof request.monitor_off.monitor === 'string' && typeof request.monitor_off.off === 'boolean') {
      await this.daemon.setMonitorOff(request.monitor_off.monitor, request.monitor_off.off);
    }
    // Kept in the menu's load (only there, not a preset tried or one from the CLI): the automatic preset leaves it
    // until the next song or change of view
    if (typeof request.hold === 'string') this.daemon.autoPreset.pickedByHand(request.hold);
    // `backdrop visualizer auto` and `prefer`: the automatic preset on or off, and the image it follows
    if (request.auto !== undefined) {
      await this.daemon.autoPreset.setEnabled(request.auto);
      // The two would pick against each other
      if (this.daemon.autoPreset.enabled && this.daemon.randomizer.modes.presets !== 'off') await this.daemon.randomizer.set('presets', 'off');
    }
    // `backdrop visualizer random` and the menus' random and randomize: { what, value, monitor? }
    if (request.random) {
      await this.daemon.randomizer.set(request.random.what, request.random.value, request.random.monitor ?? null)
        .catch(error => this.daemon.logger.warn('Random look request refused', { error: error.message }));
    }
    if (request.prefer !== undefined) await this.daemon.autoPreset.setPrefer(request.prefer);
    if (request.screensaver) await this.daemon.screensaver.apply(request.screensaver);
    if (typeof request.visualizer === 'boolean') {
      await this.daemon.visualizers.setEnabled(request.visualizer);
      this.daemon.logger.info(request.visualizer ? 'Visualizer on' : 'Visualizer off', this.daemon.visualizers.summary());
      // Turned on: the automatic preset picks for now rather than the preset from before standing until the next song,
      // unless the same request picked one (a preset chosen while it was off)
      if (request.visualizer && request.preset === undefined && request.monitor_preset === undefined) await this.daemon.autoPreset?.decide();
    }
    // `backdrop visualizer shots`: a screenshot of the preset in force; its result is in the visualizer's state
    if (request.shot) await this.daemon.visualizers.shots.take(request.shot);
    // `backdrop restack`: look for overlay windows on every monitor and stack everything again
    if (request.restack) await this.daemon.visualizers.restackAll({ scan: true });
  }

  // Forces the queues named (or ends their force), then starts what may: a forced smoothing queue alone takes the
  // shared slot first, else reversing does as usual. A queue forced while empty ends its force at once.
  applyForce(force) {
    const { bounce, smoothing } = this.daemon;
    if (typeof force.bounce === 'boolean') bounce.setForced(force.bounce, force.count ?? null);
    if (typeof force.smooth === 'boolean') smoothing.setForced(force.smooth, force.count ?? null);
    // Both are kicked: the one that cannot take the slot only ends its force if nothing waits
    const order = smoothing.forced && !bounce.forced ? [smoothing, bounce] : [bounce, smoothing];
    for (const queue of order) queue.kick();
  }

  // `backdrop start/stop --wallpaper`: wallpapers on every active monitor, or none. Running visualizers are
  // placed above the new wallpaper windows.
  async setWallpaper(on) {
    if (this.daemon.stopping) return;
    if (on === this.daemon.wallpaper) {
      // On already: the monitors given up on are tried now
      if (on && this.daemon.showsWallpaper && this.daemon.givenUp?.size) await this.daemon.retryNow();
      return;
    }
    this.daemon.wallpaper = on;
    if (!on) await this.stopWallpapers();
    // Held off for the system load or by the preset: the wallpaper starts when that ends
    else if (this.daemon.showsWallpaper) {
      await this.startWallpapers();
      await this.daemon.visualizers.restackAll();
    }
    this.daemon.logger.info(on ? 'Wallpaper on' : 'Wallpaper off');
  }

  // picked: by a person (the menus, the command line, the web page), which ends the random presets there; a restart giving back
  // what showed does not
  async monitorPreset({ monitor, preset = null, picked = false }) {
    const { daemon } = this;
    if (typeof monitor !== 'string' || !monitor || (preset !== null && typeof preset !== 'string')) {
      daemon.logger.warn('Monitor preset refused', { monitor, preset, reason: 'a monitor name and a preset name or null' });
      return;
    }
    if (preset !== null && reservedPresets(daemon.config.get(), Boolean(daemon.screensaver.active)).includes(preset)) {
      daemon.logger.warn('Monitor preset refused', { monitor, preset, reason: reservedMessage(preset) });
      return;
    }
    try {
      await daemon.visualizers.setMonitorPreset(monitor, preset);
      daemon.logger.info(preset ? 'Monitor preset' : 'Monitor preset cleared', { monitor, preset });
      if (picked === true && randomModeOf(daemon.randomizer.modes, 'presets', monitor) !== 'off') await daemon.randomizer.set('presets', 'off', monitor);
    } catch (error) {
      daemon.logger.error('Monitor preset refused', { monitor, preset, error: error.message });
    }
  }

  // On each monitor whose look shows it (Daemon.showsWallpaperOn)
  async startWallpapers() {
    // The span's one area while spanning, else every monitor
    for (const monitor of this.daemon.wallpaperMonitors?.() ?? [...this.daemon.monitors.values()]) {
      if (this.daemon.stopping) return;
      if (!this.daemon.screens.has(monitor.name) && (this.daemon.showsWallpaperOn?.(monitor.name) ?? true)) await this.daemon.startWallpaper(monitor);
    }
  }

  async stopWallpapers() {
    const screens = [...this.daemon.screens.values()];
    this.daemon.screens.clear();
    await Promise.all(screens.map(screen => this.daemon.stopScreen(screen)));
  }

  // Re-reads the durations next and the menu stored and applies them to what plays now: the image's
  // display time, and the video's end, counted from when it started
  async applyDurations() {
    try {
      const { pid, image_duration: image, video_duration: video } = await fs.readJson(nextFiltersPath(this.daemon.runtimeDir));
      this.daemon.durations = pid === process.pid ? Object.fromEntries(Object.entries({ image_duration: image, video_duration: video })
        .filter(([, value]) => value !== undefined)) : {};
    } catch {
      this.daemon.durations = {};
    }
    this.daemon.logger.info('Durations', { image: this.imageDuration(), video: this.videoDuration() });
    for (const screen of [...this.daemon.screens.values()]) {
      try {
        await screen.client.setProperty('image-display-duration', this.imageDuration(screen.monitor.name));
      } catch (error) {
        this.daemon.logger.warn('Failed to set image duration', { monitor: screen.monitor.name, error: error.message });
      }
      if (screen.stream) {
        // A stream's limit counts from where it plays now; one already past the new duration ends at once
        try {
          const elapsed = this.daemon.playedFor(screen);
          const position = await screen.client.getProperty('time-pos').catch(() => 0);
          const duration = this.videoDuration(screen.monitor.name);
          for (const [name, value] of Object.entries(streamLimits(screen.stream, duration && Math.max(duration - elapsed, 0.001), position))) {
            await screen.client.setProperty(name, value);
          }
        } catch (error) {
          this.daemon.logger.warn('Failed to set stream duration', { monitor: screen.monitor.name, error: error.message });
        }
      } else if (screen.media) await this.daemon.applyLimits(screen, screen.media, { elapsed: this.daemon.playedFor(screen) });
    }
  }

  // The visualizer preset's wallpaper first (daemon/WallpaperPresets.js), then what next and the menu set, then the config
  wallpaperPreset(monitor) {
    return monitor && this.daemon.wallpaperPresetOn ? this.daemon.wallpaperPresetOn(monitor) : this.daemon.wallpaperPreset;
  }

  // monitor: the name of the monitor whose wallpaper preset counts (wallpaperPresetOn), else the one for every monitor
  imageDuration(monitor) {
    return this.wallpaperPreset(monitor)?.image_duration ?? this.daemon.durations.image_duration ?? this.daemon.config.get().display.image_duration;
  }

  videoDuration(monitor) {
    return validVideoDuration(this.wallpaperPreset(monitor)?.video_duration ?? this.daemon.durations.video_duration ?? this.daemon.config.get().display.video_duration ?? 0);
  }
}
