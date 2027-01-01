import { MIN_SPEED, MAX_SPEED } from '../database/limits.js';
import { bounces, entryPath } from './bounce.js';
import { sendControl } from './control.js';
import { readNextFilters } from './nextFilters.js';
import { MpvClient } from './MpvClient.js';
import { pointerMonitor, run } from './Monitors.js';
import { SPAN } from './span.js';
import { dimFloor, readState } from './state.js';
import { fadeOutBeforeSwitch } from './daemon/WallpaperFade.js';
import { MODES, MODE_KINDS, appendToPlaylist, contrastFor, displayMode, dropEntries, getChosenMode, getMode, getModeHold, getPlaylistFilter, getWallpaperPreset, loadPlaylist, otherMode, playlistMatch, queueMatching, setMode, setPlaylistFilter } from './Playlist.js';

const SPEED_STEP = /^([+-])(\d*\.?\d+)$/;

// 'reset', an absolute value ('0.8'), or a step relative to the current speed ('+0.1', '-.25'). A step stops at the
// range's ends; an absolute value outside it is an error.
export function parseSpeed(spec, current) {
  const text = String(spec).trim();
  let speed;

  if (text === 'reset') {
    speed = 1;
  } else if (SPEED_STEP.test(text)) {
    const [, sign, amount] = SPEED_STEP.exec(text);
    speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round((current + (sign === '+' ? 1 : -1) * Number(amount)) * 100) / 100));
  } else if (/^\d*\.?\d+$/.test(text)) {
    speed = Math.round(Number(text) * 100) / 100;
    if (speed < MIN_SPEED || speed > MAX_SPEED) throw new Error(`Invalid speed: ${spec} (from ${MIN_SPEED} to ${MAX_SPEED})`);
  } else {
    throw new Error(`Invalid speed: ${spec} (use a value like 0.8, a step like +0.1, or reset)`);
  }

  return speed;
}

const DIM_STEP = /^([+-])(\d+)$/;

// 'reset', an absolute amount from 0 to 100 ('30'), or a step from the current amount ('+10', '-5').
// Steps are clamped to the range; an absolute value outside it is an error.
export function parseDim(spec, current) {
  const text = String(spec).trim();
  if (text === 'reset') return 0;
  if (DIM_STEP.test(text)) {
    const [, sign, amount] = DIM_STEP.exec(text);
    return Math.min(100, Math.max(0, current + (sign === '+' ? 1 : -1) * Number(amount)));
  }
  if (/^\d+$/.test(text) && Number(text) <= 100) return Number(text);
  throw new Error(`Invalid dim: ${spec} (use 0-100, a step like +10 or -10, or reset)`);
}

// 'on', 'off', 'toggle' (from whether it bounces now) or 'reset' (follow display.video_loop): the stored value,
// true, false or null
export function parseBounce(spec, media, display) {
  const text = String(spec).trim().toLowerCase();
  if (text === 'on') return true;
  if (text === 'off') return false;
  if (text === 'reset') return null;
  if (text === 'toggle') return !bounces(media, display);
  throw new Error(`Invalid bounce: ${spec} (use on, off, toggle or reset)`);
}

// Monitors with a running wallpaper (an mpv socket); none while the wallpaper is off or the daemon stopped
// The wallpapers to load a playlist into: each monitor's, or while one wallpaper spans them the span, once, as the
// daemon's span monitor (its area, least width and spanFits), never a monitor's playlist in the span's mpv
export function wallpaperMonitors(state) {
  const monitors = (state?.monitors ?? []).filter(monitor => monitor.socket);
  const span = state?.span?.socket ? { ...state.span, name: SPAN, span: true, primary: false } : null;
  return span ? [span, ...monitors.filter(monitor => monitor.socket !== span.socket)] : monitors;
}

// Talks to the running daemon's mpv instances; the target is the monitor under the pointer
// unless one is named
// A change asked for the item someone saw (the menu's, open while the daemon moved on): refused when another plays now,
// so it never lands on an item nobody looked at. expect: that item's id; undefined asks for whatever plays.
export function expectShown(media, expect, monitor) {
  if (expect === undefined || expect === null || media?.id === expect) return;
  throw Object.assign(new Error(`Another item plays on ${monitor.name} now: nothing was changed`), { code: 'MOVED_ON' });
}

export class DisplayControl {
  constructor({ config, database, exec = run, connect = MpvClient.connect, send = sendControl, offWait = 300, fadeStep }) {
    this.fadeStep = fadeStep;
    this.config = config;
    this.offWait = offWait;
    this.database = database;
    this.exec = exec;
    this.connect = connect;
    this.send = send;
  }

  async state({ required = true } = {}) {
    const state = await readState(this.config.get().paths.runtime);
    if (!state && required) {
      throw new Error('backdrop daemon is not running (start it with `backdrop start`)');
    }
    return state;
  }

  async targetMonitor(name = null) {
    const { monitors } = await this.state();
    if (!monitors.length) {
      throw new Error('The daemon is waiting for its configured monitors (display.monitors); none is active');
    }

    if (name) {
      const monitor = monitors.find(m => m.name === name);
      if (!monitor) {
        throw new Error(`Monitor ${name} is not managed by the daemon (active: ${monitors.map(m => m.name).join(', ')})`);
      }
      return monitor;
    }
    if (monitors.length === 1) {
      return monitors[0];
    }
    return await pointerMonitor(monitors, this.exec)
      ?? monitors.find(m => m.primary)
      ?? monitors[0];
  }

  monitorMode(monitor) {
    return displayMode(this.database, monitor, { allowUpscale: this.config.get().display.allow_upscale });
  }

  // Why the wallpaper is off on a monitor, as an error marked wallpaperOff
  async wallpaperOff(monitor, state) {
    state ??= await this.state({ required: false });
    const error = new Error(state?.wallpaper === false
      ? 'The wallpaper is off; turn it on with `backdrop start --wallpaper`'
      : state?.monitors_off?.includes(monitor.name) ? `backdrop is off on ${monitor.name}; turn it on with \`backdrop start -m ${monitor.name}\``
        : state?.load?.level === 'off' ? 'The wallpaper is off until the system load falls' : 'The wallpaper is off while the preset hides it');
    error.wallpaperOff = true;
    return error;
  }

  async withClient(monitor, fn) {
    if (!monitor.socket) throw await this.wallpaperOff(monitor);
    let client;
    try {
      client = await this.connect(monitor.socket);
    } catch (error) {
      // The daemon may have stopped the wallpaper since the state was read (a preset that hides it, the load, a
      // toggle): it stops mpv before it writes the state, so look again, then once more a moment later
      for (const wait of [0, this.offWait]) {
        if (wait) await new Promise(resolve => setTimeout(resolve, wait));
        const state = await this.state({ required: false });
        const now = state?.monitors?.find(item => item.name === monitor.name);
        if (state && now && !now.socket) throw await this.wallpaperOff(monitor, state);
      }
      throw error;
    }
    try {
      return await fn(client);
    } finally {
      client.close();
    }
  }

  async current(monitorName) {
    const monitor = await this.targetMonitor(monitorName);
    return this.withClient(monitor, async client => {
      const filePath = await client.getProperty('path').catch(() => null);
      return this.describe(monitor, filePath);
    });
  }

  describe(monitor, filename) {
    const filePath = entryPath(filename);
    const media = filePath ? this.database.getMediaByPath(filePath) : null;
    const rating = media ? this.database.getLatestRating(media.id) : null;
    return { monitor, path: filePath, media, rating };
  }

  // Runs change(client, monitor), which switches what the monitor plays, and returns the new item along
  // with change's result. mpv marks the entry it switches to as current before the file loads, so this
  // reads the playlist instead of waiting for the load; an emptied playlist reports nothing playing.
  async switchTo(monitorName, change) {
    const monitor = await this.targetMonitor(monitorName);
    return this.withClient(monitor, async client => {
      const result = await change(client, monitor);
      const playlist = await client.getProperty('playlist');
      return { ...this.describe(monitor, playlist.find(entry => entry.current)?.filename ?? null), result };
    });
  }

  // What the monitor plays or is about to: the playlist's current entry, which mpv sets before the file
  // loads, so a menu redrawn right after next shows the new item rather than the one still on screen
  async selected(monitorName) {
    const { result, ...playing } = await this.switchTo(monitorName, async () => {});
    return playing;
  }

  // Advances to the next entry of the shuffled playlist, which is already random, so the daemon's preview of
  // that entry is ready and no item repeats within a pass. matches (media rows from --query/--tag/--keywords)
  // first moves one of their entries up to play next, so prev still returns to the item before it: the next
  // in playlist order, or with random any matching one still ahead. With no other matching entry the
  // playlist is left alone and the error says why, or with fallback (the advance after a rating) it
  // advances as without matches.
  async next(monitorName, { random = false, matches, fallback = false } = {}) {
    return this.switchTo(monitorName, async (client, monitor) => {
      if (matches && !await queueMatching(client, new Set(matches.map(media => media.path)), { random }) && !fallback) {
        throw new Error(await this.noMatch(client, monitor, matches));
      }
      await this.fadeOut(client);
      await client.command('playlist-next', 'force');
    });
  }

  async noMatch(client, monitor, matches) {
    if (!matches.length) return 'No downloaded media matches the filters';
    const mode = this.monitorMode(monitor);
    const inMode = matches.filter(media => MODE_KINDS[mode].includes(media.kind));
    if (!inMode.length) {
      const other = otherMode(mode);
      return `No matching ${mode}s; ${matches.length} matching ${other}s (switch with \`backdrop mode ${other}\`)`;
    }
    const currentPath = entryPath(await client.getProperty('path').catch(() => null));
    if (inMode.length === 1 && inMode[0].path === currentPath) return `Only the item playing on ${monitor.name} matches`;
    return `None of the ${inMode.length} matching ${mode}s is in the ${monitor.name} playlist besides the one playing`
      + ' (items smaller than the monitor are left out unless display.allow_upscale is set)';
  }

  async prev(monitorName) {
    return this.switchTo(monitorName, async client => {
      await this.fadeOut(client);
      await client.command('playlist-prev', 'force');
    });
  }

  // Half of display.fade_ms down to black before a switch; the daemon fades the new item in over the other half
  fadeOut(client) {
    const ms = this.config.get().display?.fade_ms;
    return fadeOutBeforeSwitch(client, Number.isInteger(ms) ? ms / 2 : 0, this.fadeStep);
  }

  // Changes the playing video's speed now and stores it for future plays
  async speed(spec, monitorName, { expect } = {}) {
    const { monitor, media } = await this.current(monitorName);
    if (!media) {
      throw new Error(`Nothing from the library is playing on ${monitor.name}`);
    }
    expectShown(media, expect, monitor);
    if (!MODE_KINDS.video.includes(media.kind)) {
      throw new Error('Speed only applies to videos and GIFs');
    }

    const speed = parseSpeed(spec, media.speed);
    this.database.setSpeed(media.id, speed);
    await this.withClient(monitor, client => client.setProperty('speed', speed));
    // The daemon's smoothed copy is made for a speed (display.smooth): another speed needs another
    const state = await this.state({ required: false });
    if (state && speed !== media.speed) {
      const { paths } = this.config.get();
      await this.send(paths.runtime, state, { item: media.id }, { logfile: paths.logfile }).catch(() => {});
    }
    return { monitor, media, speed };
  }

  // Dims the playing item now and stores it for future plays; images and videos alike. While music plays with
  // visualizer.wallpaper_dim, or in display.night_dim's hours, the wallpaper shows the strongest (shown), as the
  // daemon does.
  async dim(spec, monitorName, { expect } = {}) {
    const { monitor, media } = await this.current(monitorName);
    if (!media) {
      throw new Error(`Nothing from the library is playing on ${monitor.name}`);
    }
    expectShown(media, expect, monitor);

    const dim = parseDim(spec, media.dim);
    this.database.setDim(media.id, dim);
    const state = await this.state({ required: false });
    const shown = Math.max(dim, dimFloor(state, monitor.name));
    await this.withClient(monitor, client => client.setProperty('contrast', contrastFor(shown)));
    return { monitor, media, dim, shown };
  }

  // Sets whether the playing video bounces and stores it; the daemon swaps its playlist entries, reversing the
  // video first when it has no copy yet, so the change shows from the item's next play
  async bounce(spec, monitorName, { expect } = {}) {
    const { monitor, media } = await this.current(monitorName);
    if (!media) {
      throw new Error(`Nothing from the library is playing on ${monitor.name}`);
    }
    expectShown(media, expect, monitor);
    if (!MODE_KINDS.video.includes(media.kind)) {
      throw new Error('Bounce only applies to videos and GIFs');
    }

    const { display, paths } = this.config.get();
    const bounce = parseBounce(spec, media, display);
    this.database.setBounce(media.id, bounce);
    const state = await this.state({ required: false });
    if (state) await this.send(paths.runtime, state, { bounce: media.id }, { logfile: paths.logfile });
    return { monitor, media, bounce, bouncing: bounces({ ...media, bounce }, display) };
  }

  // Appends media to every running monitor's playlist; returns { [monitor]: count }, empty when not running
  async appendMedia(mediaIds) {
    const state = await this.state({ required: false });
    const counts = {};
    if (!mediaIds.length) {
      return counts;
    }
    for (const monitor of wallpaperMonitors(state)) {
      if (this.playsStreams(monitor)) continue;
      counts[monitor.name] = await this.withClient(monitor, client => appendToPlaylist(client, {
        database: this.database, config: this.config.get(), mode: this.monitorMode(monitor), monitor, mediaIds, exclude: state?.dropped
      }));
    }
    return counts;
  }

  // Drops every reference to a file, including the playing entry, on every monitor.
  // Removing the current entry advances mpv; removing the final entry leaves it idle.
  async removeMedia(media) {
    if (!media.path) return;
    const state = await this.state({ required: false });
    for (const monitor of wallpaperMonitors(state)) {
      await this.withClient(monitor, client => dropEntries(client, media.path));
    }
  }

  // Rebuild affected playlists after a file move, keeping the same item selected where possible.
  // An item's file was replaced (download --upgrade): the daemon deletes its reversed and smoothed copies, named for
  // the old content, and makes them again first, at the new resolution. Nothing to do while no daemon runs, which
  // prunes them on start.
  async mediaReplaced(media) {
    const state = await this.state({ required: false });
    if (!state) return;
    const { paths } = this.config.get();
    await this.send(paths.runtime, state, { item: media.id }, { logfile: paths.logfile });
  }

  async refreshMedia(previous) {
    const state = await this.state({ required: false });
    for (const monitor of wallpaperMonitors(state)) {
      if (this.playsStreams(monitor)) continue;
      await this.withClient(monitor, async client => {
        const playlist = await client.getProperty('playlist');
        if (!playlist.some(entry => entryPath(entry.filename) === previous.path)) return;
        const currentPath = entryPath(await client.getProperty('path').catch(() => null));
        const current = currentPath === previous.path ? previous : this.database.getMediaByPath(currentPath);
        await loadPlaylist(client, {
          database: this.database, config: this.config.get(), mode: this.monitorMode(monitor),
          monitor, lastMediaId: current?.id,
          imageDuration: await this.imageDuration(monitor),
          exclude: state?.dropped
        });
      });
    }
  }

  // Whether a wallpaper preset of streams holds monitor (as the daemon's playingStreams): its playlist is the streams,
  // which no reload or append of library items may replace, unless none of them plays and the library stands in
  // (streams_away)
  playsStreams(monitor) {
    if (monitor.streams_away) return false;
    const preset = getWallpaperPreset(this.database, { monitor });
    return Boolean(preset?.streams?.length && this.monitorMode(monitor) === 'video');
  }

  // How long a monitor shows each image, as the daemon has it: its wallpaper preset's, else what next or the menu set, or
  // undefined for display.image_duration
  async imageDuration(monitor) {
    const preset = getWallpaperPreset(this.database, { monitor })?.image_duration;
    return preset ?? (await readNextFilters(this.config.get().paths.runtime)).image_duration;
  }

  // The mode a toggle turns round: what monitor (a name) shows but for the load's hold, which a wallpaper preset may
  // decide, or the first monitor showing its wallpaper when that one shows none
  switchedMode(state, monitor) {
    const shown = wallpaperMonitors(state);
    const on = shown.find(item => item.name === monitor) ?? shown[0];
    return on ? displayMode(this.database, on, { allowUpscale: this.config.get().display.allow_upscale, held: false }) : getChosenMode(this.database);
  }

  // Sets the mode ('video', 'image' or 'toggle', from what monitor shows) and reloads every monitor if the daemon is
  // running. streams: the monitors whose preset plays streams again, which the daemon has to load
  async mode(requested = 'toggle', { monitor: from } = {}) {
    const mode = requested === 'toggle' ? otherMode(this.switchedMode(await this.state({ required: false }), from)) : requested;
    if (!MODES.includes(mode)) {
      throw new Error(`Unknown mode: ${requested} (expected video, image or toggle)`);
    }
    const state = await this.state({ required: false });
    const monitors = wallpaperMonitors(state);
    const hold = getModeHold(this.database);
    // While the load holds a mode the choice waits for it to end, and only a monitor outside the hold changes
    const before = new Map(monitors.map(monitor => [monitor.name, this.monitorMode(monitor)]));
    setMode(this.database, mode);

    const counts = {};
    const streams = [];
    for (const monitor of monitors) {
      const shown = this.monitorMode(monitor);
      if (hold && shown === before.get(monitor.name)) continue;
      if (this.playsStreams(monitor)) {
        if (shown !== before.get(monitor.name)) streams.push(monitor.name);
        continue;
      }
      const imageDuration = await this.imageDuration(monitor);
      counts[monitor.name] = await this.withClient(monitor, client => loadPlaylist(client, {
        database: this.database,
        config: this.config.get(),
        mode: shown,
        monitor,
        imageDuration,
        exclude: state?.dropped
      }));
    }
    return { mode, ...(hold && hold !== mode ? { held: hold } : {}), running: Boolean(state), counts, ...(streams.length ? { streams } : {}) };
  }

  // Sets the playlist filter (`backdrop playlist`; null clears it) and loads every showing monitor's playlist again,
  // resuming the item it showed when that is still in it. Returns { filter, running, monitors: { name: { count,
  // fallback } } }, fallback when the filter matched nothing that monitor can show, so it plays everything.
  async playlist(filter) {
    const state = await this.state({ required: false });
    setPlaylistFilter(this.database, filter);
    const stored = getPlaylistFilter(this.database);
    const { allow_upscale: allowUpscale } = this.config.get().display;
    const monitors = {};
    for (const monitor of wallpaperMonitors(state)) {
      const mode = this.monitorMode(monitor);
      // A stream preset holds the monitor: the filter applies once it ends
      if (this.playsStreams(monitor)) continue;
      const { fallback } = playlistMatch(this.database, mode, monitor, { allowUpscale, exclude: state?.dropped });
      const imageDuration = await this.imageDuration(monitor);
      const count = await this.withClient(monitor, async client => {
        const current = this.database.getMediaByPath(entryPath(await client.getProperty('path').catch(() => null)));
        return loadPlaylist(client, {
          database: this.database, config: this.config.get(), mode, monitor, lastMediaId: current?.id, imageDuration, exclude: state?.dropped
        });
      });
      monitors[monitor.name] = { count, fallback };
    }
    return { filter: stored, running: Boolean(state), monitors };
  }
}
