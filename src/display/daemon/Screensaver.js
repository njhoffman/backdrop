import fs from 'fs-extra';
import { notifyMode, notifyLoad } from '../../utils/notify.js';
import { hidePointer as hideX11Pointer } from '../x11.js';
import { screensaverPath } from '../runtimeFiles.js';
import { enterWorkspaces, DEFAULT_WORKSPACE } from '../../utils/workspace.js';
import { run as defaultRun } from '../Monitors.js';
import { SleevedWatcher, hasLyrics } from '../../visualizer/sleeved.js';

// The i3 binding mode the config defines for this, holding Escape and the keys that still work: only a binding
// can catch Escape with no window focused
export const I3_MODE = 'screensaver';
export const IDLE_CHECK_MS = 15_000;
// While it runs: how often input is looked for (xprintidle), and the least time between two hints
export const INPUT_CHECK_MS = 1000;
export const HINT_GAP_MS = 20_000;
export const HINT = 'Screensaver on: Escape to leave';
// How long entering waits for sleeved to say whether the song has lyrics, so the first look is the right one
export const LYRICS_WAIT_MS = 500;

// The screensaver's own looks (screensaver.preset and preset_without_lyrics), kept for it: no preset switch picks
// them while the screensaver is off, so the plain desktop never shows them. settings is the whole config; active
// whether the screensaver is on.
export function reservedPresets(settings, active) {
  if (active) return [];
  const { preset = null, preset_without_lyrics: withoutLyrics = null } = settings.screensaver ?? {};
  return [preset, withoutLyrics].filter(Boolean);
}

export const reservedMessage = name => `${name} is the screensaver's look and shows only in it (backdrop screensaver on)`;

// A hook that never exits is ended after this long: it would hold whatever waits for it
export const HOOK_TIMEOUT_MS = 60_000;

const runHooks = async (commands, run, logger) => {
  for (const command of commands ?? []) {
    try {
      await run('sh', ['-c', command], { timeout: HOOK_TIMEOUT_MS });
    } catch (error) {
      logger?.warn('Screensaver command failed', { command, error: error.message });
    }
  }
};

// Puts the desktop back from what a daemon recorded on entering, for a daemon that is gone: the workspaces, the
// i3 mode and on_leave. Resolves to whether there was anything to put back. hooks runs on_leave in place of waiting
// for it here (the daemon's, in the background after on_enter).
export async function restoreDesktop(runtimeDir, { run = defaultRun, logger, hooks } = {}) {
  const file = screensaverPath(runtimeDir);
  const saved = await fs.readJson(file).catch(() => null);
  if (!saved) return false;
  await run('i3-msg', ['mode', 'default']).catch(error => logger?.debug('No i3 mode to leave', { error: error.message }));
  await (hooks ? hooks(saved.onLeave) : runHooks(saved.onLeave, run, logger));
  if (saved.restore) await run('i3-msg', [saved.restore]).catch(error => logger?.warn('Failed to restore i3 workspaces', { error: error.message }));
  await fs.remove(file);
  return true;
}

// Screensaver mode, for a Daemon (passed in): an empty workspace on every output with nothing but the daemon's
// layers, its own visualizer preset, and the i3 mode that keeps only a few keys. It ends only by asking (Escape
// or the toggle in that mode), so rating from a menu cannot end it. What it changed is recorded in a file, so a
// crashed daemon's next start, or `backdrop screensaver off` without one, can put the desktop back. While it runs,
// another song moves every monitor to its next item (screensaver.next_on_song): the song as sleeved names it, through
// the daemon's NowPlaying, so MPD counts, a browser tab does not, and the relay's songs from the other machine do.
export class Screensaver {
  constructor(daemon, {
    followLyrics = options => new SleevedWatcher(options), lyricsWait = LYRICS_WAIT_MS,
    hidePointer = hideX11Pointer, inputCheck = INPUT_CHECK_MS
  } = {}) {
    this.daemon = daemon;
    this.hidePointer = hidePointer;
    this.inputCheck = inputCheck;
    this.pointer = null;
    this.inputTimer = null;
    this.active = null;
    this.saved = null;
    // While on: the song NowPlaying names (sleeved's key; undefined until the first), and how to stop hearing it
    this.song = undefined;
    this.unfollow = null;
    this.followLyrics = followLyrics;
    this.lyricsWait = lyricsWait;
    this.lyricsWatcher = null;
    // The server's sleeved while the audio relay follows its lyrics ({ socket }), as NowPlaying's; null for here
    this.route = null;
    // Whether the song has lyrics, from sleeved: null until it says
    this.lyrics = null;
    // The preset it shows, preset or preset_without_lyrics
    this.shown = null;
  }

  // The look for what sleeved last said: preset_without_lyrics for a song without lyrics (sleeved not running
  // included), else preset
  lookFor(lyrics) {
    const { preset, preset_without_lyrics: withoutLyrics } = this.settings;
    return lyrics === false && withoutLyrics ? withoutLyrics : preset;
  }

  // Follows sleeved while on; resolves once it has said whether the song has lyrics, or after lyricsWait
  startLyrics() {
    this.lyrics = null;
    return new Promise(resolve => {
      let entering = true;
      const entered = () => {
        entering = false;
        resolve();
      };
      const timer = setTimeout(entered, this.lyricsWait);
      // While entering, the answer only picks the first look, which enter shows
      const decided = lyrics => {
        if (entering) {
          this.lyrics = lyrics;
          clearTimeout(timer);
          entered();
          return undefined;
        }
        return this.daemon.enqueue(() => this.lyricsChanged(lyrics));
      };
      this.decided = decided;
      this.watchLyrics();
    });
  }

  // Follows the sleeved whose songs play here: the server's while the audio relay follows its lyrics
  watchLyrics() {
    const decided = this.decided;
    this.lyricsWatcher = this.followLyrics({
      ...(this.route?.socket ? { socket: this.route.socket } : {}),
      logger: this.daemon.logger,
      onMessage: message => {
        const lyrics = hasLyrics(message);
        if (lyrics === true || lyrics === false) decided(lyrics);
      },
      onClose: () => decided(false)
    });
    this.lyricsWatcher.start();
  }

  // The audio relay's route changed (AudioRelay): while on, the lyrics are followed from the other sleeved, the look
  // kept until it says
  setSleevedRoute(route) {
    const next = route?.socket ? { socket: route.socket } : null;
    if (next?.socket === this.route?.socket) return;
    this.route = next;
    if (!this.lyricsWatcher) return;
    this.lyricsWatcher.stop();
    this.watchLyrics();
  }

  // Switches between the two looks as the song's lyrics come and go; a lookup still out changes nothing
  async lyricsChanged(lyrics) {
    if (!this.active || this.daemon.stopping || this.automatic) return;
    this.lyrics = lyrics;
    const look = this.lookFor(lyrics);
    if (!look || look === this.shown) return;
    this.daemon.logger.info('Screensaver look', { preset: look, lyrics });
    this.shown = look;
    try {
      await this.daemon.visualizers.setPreset(look);
    } catch (error) {
      this.daemon.logger.error('Screensaver visualizer failed', { preset: look, error: error.message });
    }
  }

  get settings() {
    return this.daemon.config.get().screensaver ?? {};
  }

  // preset_before and visualizer_before: the preset it took over and whether the visualizer was on, which it gives back
  // on leaving (a restart meanwhile starts on them)
  summary() {
    if (!this.active) return { active: false };
    const before = this.saved?.preset === undefined ? this.daemon.config.get().visualizer?.preset ?? null : this.saved.preset;
    return { active: true, ...this.active, ...(this.saved ? { preset_before: before, visualizer_before: Boolean(this.saved.wasOn) } : {}) };
  }

  // Runs hooks in order, after any still running, without the caller (the daemon's queue) waiting for them
  runHooksAfter(commands) {
    const { exec: run, logger } = this.daemon;
    this.hooks = (this.hooks ?? Promise.resolve()).then(() => runHooks(commands, run, logger));
    return this.hooks;
  }

  async begin() {
    await restoreDesktop(this.daemon.runtimeDir, { run: this.daemon.exec, logger: this.daemon.logger });
  }

  async apply(action) {
    if (action === 'on' || (action === 'toggle' && !this.active)) return this.enter('key');
    const wasActive = Boolean(this.active);
    await this.leave();
    // Said on screen: a desktop that looks no different (a black wallpaper) once made a second press enter it again
    if (wasActive) await this.announceLeave();
  }

  async announceLeave() {
    await this.say('Screensaver off');
  }

  // A notification, unless display.notify is off
  async say(message) {
    let mode;
    try {
      mode = notifyMode(this.daemon.config.get().display);
    } catch {
      mode = 'commands';
    }
    if (mode !== 'off') await notifyLoad(message, { logger: this.daemon.logger });
  }

  // screensaver.hide_pointer: a lone pointer over a screen that ignores the keys looked like a frozen desktop
  async hide() {
    if (this.settings.hide_pointer === false) return;
    try {
      this.pointer = await this.hidePointer();
    } catch (error) {
      this.daemon.logger.warn('Cannot hide the pointer', { error: error.message });
    }
  }

  async show() {
    const pointer = this.pointer;
    this.pointer = null;
    await pointer?.release().catch(error => this.daemon.logger.warn('Cannot show the pointer again', { error: error.message }));
  }

  // screensaver.hint: says how to leave on entering, and again when a key or the mouse is used (the idle time
  // xprintidle reports falls), at most once every HINT_GAP_MS. i3 cannot bind every key in a mode, hence the polling.
  async startHints() {
    if (this.settings.hint === false) return;
    this.lastHint = this.daemon.now();
    this.lastIdle = null;
    await this.say(HINT);
    this.inputTimer = setInterval(() => { this.checkInput(); }, this.inputCheck);
    this.inputTimer.unref?.();
  }

  stopHints() {
    clearInterval(this.inputTimer);
    this.inputTimer = null;
  }

  async checkInput() {
    if (!this.active || this.checkingInput) return;
    this.checkingInput = true;
    try {
      const idleMs = Number(await this.daemon.exec('xprintidle', []));
      const used = this.lastIdle !== null && idleMs < this.lastIdle;
      this.lastIdle = idleMs;
      if (used && this.active && this.daemon.now() - this.lastHint >= HINT_GAP_MS) {
        this.lastHint = this.daemon.now();
        await this.say(HINT);
      }
    } catch (error) {
      if (!this.inputWarned) this.daemon.logger.debug('Cannot read input for the screensaver hint', { error: error.message });
      this.inputWarned = true;
    } finally {
      this.checkingInput = false;
    }
  }

  async enter(trigger) {
    if (this.active) return;
    const { exec: run, logger, visualizers, runtimeDir } = this.daemon;
    const { workspace, preset, on_enter: onEnter, on_leave: onLeave } = this.settings;
    const restore = await enterWorkspaces(workspace ?? DEFAULT_WORKSPACE, { run, logger });
    // A stop that came meanwhile found nothing to leave: entering ends here, and puts back what it did
    if (this.daemon.stopping) {
      if (restore) await run('i3-msg', [restore]).catch(error => logger.warn('Failed to restore i3 workspaces', { error: error.message }));
      return;
    }
    // tookPreset: whether entering sets its preset, which leaving gives back, whatever the config says by then
    this.saved = { preset: visualizers.presetOverride, wasOn: visualizers.active, tookPreset: Boolean(preset && !this.automatic) };
    // Its look shows on every monitor: the monitors' own presets wait until it ends (taken in by the switch below)
    visualizers.monitorPresetsHeld = true;
    await fs.writeJson(screensaverPath(runtimeDir), { restore, onLeave: onLeave ?? [] });
    this.active = { trigger, since: this.daemon.now() };
    logger.info('Screensaver on', { trigger, preset });
    if (this.daemon.stopping) return this.leave();
    await run('i3-msg', ['mode', I3_MODE]).catch(error => logger.warn('No i3 mode for the screensaver, so Escape will not end it', { error: error.message }));
    // The user's commands run in the background, in order: the request that entered is answered meanwhile
    this.runHooksAfter(onEnter);
    if (this.daemon.stopping) return this.leave();
    await this.hide();
    await this.startHints();
    if (this.daemon.stopping) return this.leave();
    this.followSongs();
    // The first look is the one for the song playing, when sleeved says in time; with the automatic preset on, its
    // pick for full screen instead
    if (preset && this.settings.preset_without_lyrics && !this.automatic) await this.startLyrics();
    this.shown = preset && !this.automatic ? this.lookFor(this.lyrics) : null;
    try {
      if (!visualizers.active) await visualizers.setEnabled(true);
      // Each screensaver starts at the looks' own colors
      visualizers.resetCycle?.();
      if (this.shown) await visualizers.setPreset(this.shown);
    } catch (error) {
      logger.error('Screensaver visualizer failed', { preset: this.shown, error: error.message });
    }
    await this.daemon.autoPreset?.screensaverChanged();
    await visualizers.holdMonitorPresets?.(true).catch(error => logger.error('Screensaver visualizer failed', { error: error.message }));
  }

  // Whether the automatic preset picks the looks (visualizer auto on): the screensaver then leaves them to it
  get automatic() {
    return Boolean(this.daemon.autoPreset?.enabled);
  }

  async leave() {
    if (!this.active) return;
    const { exec: run, logger, visualizers, runtimeDir, stopping } = this.daemon;
    const { preset, wasOn, tookPreset } = this.saved;
    this.active = null;
    this.saved = null;
    this.stopSongs();
    this.lyricsWatcher?.stop();
    this.lyricsWatcher = null;
    this.lyrics = null;
    this.shown = null;
    logger.info('Screensaver off');
    this.stopHints();
    await this.show();
    // on_leave after on_enter, in the background; a daemon on its way out waits for it (each with a time limit)
    await restoreDesktop(runtimeDir, { run, logger, hooks: commands => (stopping ? this.runHooksAfter(commands) : void this.runHooksAfter(commands)) });
    // A daemon on its way out stops them anyway
    if (stopping) return;
    if (visualizers.monitorPresetsHeld !== undefined) visualizers.monitorPresetsHeld = false;
    try {
      // Off before: off again, with the preset taken back without switching the running visualizer to it first
      if (!wasOn) {
        await visualizers.setEnabled(false);
        if (tookPreset) visualizers.presetOverride = preset;
        // The desktop's settings again, or turning the visualizer on would show the screensaver's look
        await visualizers.configure?.();
      } else if (tookPreset) {
        await visualizers.setPreset(preset);
      }
      await visualizers.holdMonitorPresets?.(false);
    } catch (error) {
      logger.error('Screensaver visualizer failed', { error: error.message });
    }
    await this.daemon.autoPreset?.screensaverChanged();
  }

  // Follows songs for as long as it runs; next_on_song is read on each song, so turning it off or on applies at once.
  // The first song heard is the one already playing, not a change; NowPlaying's listeners run in the daemon's queue.
  followSongs() {
    const { nowPlaying } = this.daemon;
    if (!nowPlaying) return;
    this.song = undefined;
    nowPlaying.use('screensaver');
    this.unfollow = nowPlaying.subscribe(kind => (kind === 'lyrics' ? this.heard(nowPlaying.track) : undefined));
  }

  stopSongs() {
    if (!this.unfollow) return;
    this.unfollow();
    this.unfollow = null;
    this.daemon.nowPlaying.release('screensaver');
    this.song = undefined;
  }

  // A key that names another song than the last one heard is a new song
  heard(key) {
    if (!key) return undefined;
    const before = this.song;
    this.song = key;
    return before !== undefined && before !== key ? this.nextOnSong({ key }) : undefined;
  }

  // Every monitor showing the wallpaper moves to its next item, as `backdrop next` does on one
  async nextOnSong(song) {
    if (!this.active || this.settings.next_on_song === false || this.daemon.stopping) return;
    const { logger, screens } = this.daemon;
    logger.info('New song, next wallpaper', { song: song.key });
    for (const screen of screens.values()) {
      try {
        await screen.client.command('playlist-next', 'force');
      } catch (error) {
        logger.warn('Failed to change the wallpaper for a new song', { monitor: screen.monitor?.name, error: error.message });
      }
    }
  }

  // Starts it once the desktop has been idle for idle_minutes, with screensaver.idle on and the load under max_load
  async checkIdle() {
    const { idle, idle_minutes: minutes, max_load: maxLoad } = this.settings;
    const { logger, load } = this.daemon;
    if (!idle || this.active || this.daemon.stopping) return;
    let idleMs;
    try {
      idleMs = Number(await this.daemon.exec('xprintidle', []));
    } catch (error) {
      logger.debug('Cannot read how long the desktop has been idle', { error: error.message });
      return;
    }
    if (!(idleMs >= minutes * 60_000) || load.off) return;
    if (typeof maxLoad === 'number' && load.governor.read() > maxLoad) return;
    await this.enter('idle');
  }
}
