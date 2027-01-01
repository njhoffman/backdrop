import { forceLasts } from './EncodesCommand.js';
import { busyWith, readState } from '../display/state.js';
import { readNextFilters } from '../display/nextFilters.js';
import { MODES, getMode, getChosenMode, displayMode, describePlaylistFilter, getPlaylistFilter, getModeHold, getWallpaperPreset, playlistMatch, getScheduled } from '../display/Playlist.js';
import { FILTER_FIELDS } from '../library/filterText.js';
import { positiveInteger } from '../library/quality.js';
import { DisplayService } from '../services/DisplayService.js';
import { offloadRows as describeOffload, printRows } from './OffloadCommand.js';
import { readWebInfo, webAddress } from '../web/info.js';
import { bounceState } from '../display/bounce.js';
import { out, fmt, icon, displayPath, describeMedia, formatResolution, formatCpu, formatDecoder, formatSetting, formatBytes } from '../utils/output.js';
import {

  printMedia, printPlaying, formatMediaLine, formatMediaHeader, formatAdjustments, formatPlaybackCost, wantsJson, playingJson
} from '../utils/mediaView.js';

// HH:MM of an ISO time, in local time
function clockTime(iso) {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

// A visualizer's colors for status: GLava's { fg, fg2 }, or the background sleeve was sent ('' before any)
function colorText(colors) {
  if (!colors) return '';
  if (colors.main) return `over ${colors.background}`;
  const { background, ...rest } = colors;
  const short = value => value.replace(/^(#[0-9a-f]{6})ff$/i, '$1');
  return [Object.values(rest).map(short).join(' to '), background ? `background ${short(background)}` : ''].filter(Boolean).join(', ');
}

// --monitor-presets: a JSON mapping of monitor names to preset names
function parseMonitorPresets(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`--monitor-presets takes a JSON mapping of monitors to presets, not ${text}`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.values(value).some(name => typeof name !== 'string')) {
    throw new Error(`--monitor-presets takes a JSON mapping of monitors to presets, not ${text}`);
  }
  return value;
}

// --visualizer-live: a JSON mapping of instance names to the changes made to each
function parseLive(text) {
  const isMapping = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  let value = null;
  try {
    value = JSON.parse(text);
  } catch {
    // Refused below
  }
  if (!isMapping(value) || !Object.values(value).every(isMapping)) throw new Error(`--visualizer-live takes a JSON mapping of visualizers to their changes, not ${text}`);
  return value;
}

const hidesWallpaperOn = ({ visualizer }, name) => Boolean(visualizer?.hiddenWallpapers?.includes(name) ?? visualizer?.hidesWallpaper);

// Why the wallpaper is off on some or every monitor for the looks shown there, or '' (state.json visualizer)
function hiddenOn(state) {
  const visualizer = state.visualizer ?? {};
  const hidden = visualizer.hiddenWallpapers ?? (visualizer.hidesWallpaper ? (state.monitors ?? []).map(monitor => monitor.name) : []);
  if (!hidden.length) return '';
  const all = (state.monitors ?? []).every(monitor => hidden.includes(monitor.name));
  return all ? ' (the preset hides it)' : ` on ${hidden.join(', ')} (the preset there hides it)`;
}

export class DisplayCommand {
  constructor(config, database, logger, { service, version = null, ...options } = {}) {
    this.config = config;
    this.version = version;
    this.database = database;
    this.logger = logger;
    this.service = service ?? new DisplayService({ config, database, logger, ...options });
  }

  get control() {
    return this.service.control;
  }

  get offloadService() {
    return this.service.offload;
  }

  set control(control) {
    this.service.control = control;
  }

  get runtimeDir() {
    return this.config.get().paths.runtime;
  }

  // Foreground daemon, for i3 `exec` or a systemd user unit. --no-wallpaper starts without wallpapers;
  // --visualizer/--no-visualizer override visualizer.enabled.
  async daemon(options = {}) {
    this.logger.enableConsole();
    // The daemon's own code is loaded only to run it
    const { Daemon } = await import('../display/Daemon.js');
    await new Daemon({ config: this.config, database: this.database, logger: this.logger })
      .run({
        wallpaper: options.wallpaper ?? true, visualizer: options.visualizer ?? null,
        // --preset NAME starts on that preset, --no-preset on none; neither, on visualizer.preset
        ...(options.preset === undefined ? {} : { preset: options.preset === false ? null : options.preset }),
        // --monitor-presets JSON: the monitors' own presets in force before (backdrop restart)
        ...(options.monitorPresets === undefined ? {} : { monitorPresets: parseMonitorPresets(options.monitorPresets) }),
        // --visualizer-live JSON: the menu's changes not saved (backdrop restart)
        ...(options.visualizerLive === undefined ? {} : { live: parseLive(options.visualizerLive) }),
        // --monitors-off A,B: the monitors backdrop was off on (backdrop restart)
        ...(options.monitorsOff === undefined ? {} : { monitorsOff: options.monitorsOff.split(',').filter(Boolean) })
      });
  }

  // Without flags, starts the daemon with the wallpaper and, if visualizer.enabled, the visualizer.
  // --wallpaper/--visualizer start only those parts, or turn them on in a running daemon.
  async start(options = {}) {
    const { action, state, pid } = await this.service.start(options);
    if (action === 'running') out.info(`Already running (pid ${state.pid})`);
    else if (action === 'starting') {
      out.info(`Still starting (pid ${pid ?? 'unknown'}); backdrop status shows it once its monitors run`);
      out.detail(`Slow starts are logged in ${displayPath(this.config.get().paths.logfile)}`);
    }
    else if (action === 'monitor') this.printMonitors(state, options.monitor, false);
    else if (action === 'changed') this.printParts(state);
    else out.success(`Started (pid ${state.pid}) on ${state.monitors.map(m => m.name).join(', ')}: ${this.describeParts(state)}`);
  }

  // Without flags, stops the daemon. --wallpaper/--visualizer turn only those parts off; the daemon stops
  // itself when neither is left on.
  async stop(options = {}) {
    const result = await this.service.stop(options);
    if (result.action === 'reaped') {
      const names = result.orphans.map(({ command, pid }) => `${command} (pid ${pid})`).join(', ');
      out.success(`Stopped ${names}, left running by a daemon that exited without stopping`);
    } else if (result.action === 'not-running') {
      out.info('Not running');
    } else if (result.action === 'stopping') {
      out.info(`Still starting (pid ${result.pid}); it stops as soon as its start is done`);
    } else if (result.action === 'changed') {
      this.printParts(result.state);
    } else if (result.action === 'monitor') {
      this.printMonitors(result.state, options.monitor, true);
    } else {
      out.success('Stopped');
    }
  }

  // What is on after a part was switched, or that the daemon stopped because nothing was left on
  printParts(state) {
    if (!state) out.success('Stopped: the wallpaper and visualizer are both off');
    else out.success(this.describeParts(state));
  }

  // After start -m or stop -m: the monitors backdrop is off on
  printMonitors(state, monitor, off) {
    const others = (state?.monitors_off ?? []).filter(name => name !== monitor);
    out.success(`${off ? `Backdrop off on ${monitor}` : `Backdrop on again on ${monitor}`}${others.length ? fmt.dim(`  (still off on ${others.join(', ')})`) : ''}`);
  }

  // `backdrop span [on | off | toggle | reset]`
  async span(value, options = {}) {
    const result = await this.service.span(value);
    if (wantsJson(options)) {
      out.json(result);
      return;
    }
    const { chosen, spanning, wide, mode, monitors, running } = result;
    if (spanning) {
      out.success(`Span on: one wallpaper over ${spanning.monitors.join(', ')} (${spanning.width}x${spanning.height}), ${wide} ${mode === 'image' ? 'images' : 'videos'} wide enough`);
    } else if (!chosen) {
      out.info(`Span off: a wallpaper on each monitor${wide ? fmt.dim(`  (${wide} ${mode === 'image' ? 'images' : 'videos'} are wide enough to span ${monitors.join(', ')})`) : ''}`);
    } else if (!running) {
      out.info('Span chosen; it starts with the daemon (backdrop start)');
    } else if (monitors.length < 2) {
      out.warn('Span chosen, waiting for a second monitor');
    } else {
      out.warn(`Span chosen, waiting: no ${mode === 'image' ? 'image' : 'video'} is about as wide as ${monitors.join(', ')} together`);
    }
  }

  // `backdrop retry [MONITOR] [--hung]`
  async retry(monitor, options = {}) {
    let state;
    if (options.hung) {
      const result = await this.service.retry(monitor ?? null, { hung: true });
      state = result.state;
      if (result.hung.length) out.success(`${result.hung.map(id => `#${id}`).join(', ')} ${result.hung.length === 1 ? 'plays' : 'play'} again`);
      else out.info('No item was left out for hanging mpv');
      if (!monitor) return;
    } else {
      state = await this.service.retry(monitor ?? null);
    }
    const tried = (state?.monitors ?? []).filter(item => !monitor || item.name === monitor);
    const still = tried.filter(item => item.given_up);
    const running = tried.filter(item => item.socket && !item.given_up).map(item => item.name);
    if (running.length) out.success(`Wallpaper running again on ${running.join(', ')}`);
    for (const item of still) out.warn(`${item.name} failed again; tried next at ${clockTime(item.given_up.retry_at)}`);
    if (still.length) process.exitCode = 1;
  }

  // `backdrop restack`, for programs that draw overlays: run when their window maps or changes between
  // above and below. The daemon's X watcher finds those itself since 3.33.0, so it is for overlay programs written
  // for an older backdrop, and by hand. Reports the overlays found on each monitor.
  async restack(options = {}) {
    const monitors = await this.service.restack();
    if (wantsJson(options)) {
      out.json({ monitors });
      return;
    }
    const found = monitors.flatMap(monitor => monitor.overlays.map(overlay => ({ monitor: monitor.name, ...overlay })));
    if (!found.length) {
      out.success('Restacked; no overlay windows found');
      return;
    }
    out.success(`Restacked with ${found.length} overlay${found.length === 1 ? '' : 's'}`);
    for (const overlay of found) out.field('info', `${overlay.monitor}: ${this.describeOverlay(overlay)}`);
  }

  // e.g. 'overlay "sleeve" above the visualizer at 2560x1440+0+0, background #1a2b3c'
  describeOverlay({ name, position, geometry, colors }) {
    const title = name ? ` "${name}"` : '';
    const background = colors?.background ? `, background ${colors.background}` : '';
    return `overlay${title} ${position} the visualizer at ${geometry}${background}`;
  }

  // e.g. "wallpaper on, visualizer off"
  describeParts(state) {
    const visualizer = state.visualizer?.enabled && !state.visualizer.error;
    const held = state.load?.level === 'off' ? ' (held by load)' : '';
    const hidden = hiddenOn(state);
    const off = state.monitors_off?.length ? `, off on ${state.monitors_off.join(', ')}` : '';
    return [
      `wallpaper ${state.wallpaper === false ? 'off' : held ? `off${held}` : hidden.startsWith(' on ') ? `on, off${hidden}` : `${hidden ? 'off' : 'on'}${hidden}`}`,
      `visualizer ${visualizer ? `${held ? 'off' : 'on'}${held}` : 'off'}`
    ].join(', ') + off;
  }

  // e.g. "images only at 1.90 a CPU, videos back under 1.12 (1 min average, 8 CPUs)"
  describeLoad({ level, value, window, limit, resume_below: resume, cpus }) {
    const load = `${Number(value).toFixed(2)} a CPU`;
    const average = `(${window} min average${cpus ? `, ${cpus} CPUs` : ''})`;
    if (level === 'off') return `${fmt.yellow(`off at ${load}`)}, back under ${resume} ${average}`;
    if (level === 'image') return `${fmt.yellow(`images only at ${load}`)}, videos back under ${resume} ${average}`;
    return `${load}, limit ${limit} ${average}`;
  }

  async status(options = {}) {
    if (wantsJson(options)) {
      out.json(await this.statusJson());
      return;
    }
    const state = await readState(this.runtimeDir);
    const chosen = getChosenMode(this.database);
    const shown = getMode(this.database);
    const preset = getWallpaperPreset(this.database);
    const held = state?.power?.images && state.load?.level !== 'image' && state.load?.level !== 'off' ? 'held back on battery' : 'held back by the system load';
    const why = getModeHold(this.database) ? held : `set aside for the wallpaper preset ${preset?.name}`;
    out.row('Mode', `${fmt.cyan(shown)}${shown === chosen ? '' : fmt.dim(` (${chosen} ${why})`)}`);
    // A visualizer preset's wallpaper plays in place of the user's own filter while that preset is in force
    if (preset) out.row('Wallpaper', `${preset.name} ${fmt.dim(`(${describePlaylistFilter(preset.filter) ?? 'everything'}; from the visualizer preset)`)}`);
    if (state?.span) out.row('Span', `${state.span.monitors.join(', ')} ${fmt.dim(`(${state.span.width}x${state.span.height}, one wallpaper; backdrop span)`)}`);
    else if (state?.span_chosen) out.row('Span', fmt.dim('chosen, waiting for something wide enough (backdrop span)'));
    const scheduled = getScheduled(this.database);
    if (scheduled) {
      out.row('Schedule', `${describePlaylistFilter(scheduled.filter)} ${fmt.dim(`(display.schedule, ${scheduled.time}${preset ? '; set aside for the wallpaper preset' : ''})`)}`);
    }
    const filter = getPlaylistFilter(this.database);
    if (filter) {
      out.row('Playlist', `${describePlaylistFilter(filter)} ${fmt.dim(preset || scheduled ? '(yours, set aside meanwhile)' : '(backdrop playlist --clear for everything)')}`);
    }
    for (const warning of this.config.warnings ?? []) out.row('Config', fmt.yellow(warning));
    // Without the token: `backdrop web --open` opens it with one
    const web = await readWebInfo(this.runtimeDir);
    if (web) out.row('Web', `${webAddress(web.port)} ${fmt.dim(`(pid ${web.pid}; backdrop web --open)`)}`);
    // The workers here for other machines, the offload switches, and the hosts this daemon asked
    const offload = await this.offloadService.status().catch(error => {
      this.logger?.warn?.('Failed to read the offload status', { error: error.message });
      return null;
    });
    const offloadRows = offload ? describeOffload(offload, this.config.get(), { daemon: Boolean(state) }) : [];
    if (!state) {
      out.row('Daemon', fmt.yellow('not running'));
      printRows(offloadRows);
      return;
    }

    out.row('Daemon', `${fmt.green('running')} ${fmt.dim(`(pid ${state.pid}; ${this.describeParts(state)})`)}`);
    if (state.load) out.row('Load', this.describeLoad(state.load));
    if (state.power?.on_battery) {
      const parts = [state.power.images && 'images only', state.power.visualizer_off && 'visualizer off'].filter(Boolean);
      out.row('Power', `${fmt.yellow(`on battery${parts.length ? `: ${parts.join(', ')}` : ''}`)} ${fmt.dim('(power section; back on AC power ends it)')}`);
    }
    if (state.screensaver) out.row('Screensaver', this.describeScreensaver(state.screensaver));
    if (state.smoothing?.fallback) out.row('Smoothing', this.describeSmoothing(state.smoothing));
    const waiting = this.describeIdleWait(state.smoothing, state.power?.on_battery);
    if (waiting) out.row('Smoothing', waiting);
    const reversing = this.describeIdleWait(state.bounce, state.power?.on_battery);
    if (reversing) out.row('Bounce', reversing);
    printRows(offloadRows);
    const busy = busyWith(state);
    if (busy) out.row('Daemon', fmt.yellow(`${busy}: requests wait behind it`));
    if (state.dropped?.length) {
      out.row('Left out', fmt.yellow(`${state.dropped.map(id => `#${id}`).join(', ')}: mpv hung on ${state.dropped.length === 1 ? 'it' : 'them'} ${fmt.dim('(backdrop retry --hung)')}`));
    }
    if (state.visualizer?.error) out.row('Visualizer', fmt.yellow(`off: ${state.visualizer.error}`));
    if (state.visualizer?.enabled && state.visualizer.compositor === false) {
      out.row('Visualizer', fmt.yellow('no compositor runs: the area around the bars shows black (start picom or another compositor)'));
    }
    else if (state.visualizer?.enabled && (state.visualizer.preset || state.visualizer.silenced)) {
      out.row('Visualizer', [state.visualizer.preset && `preset ${state.visualizer.preset}`, state.visualizer.silenced && 'waiting for sound']
        .filter(Boolean).join(', '));
    }
    const next = this.describeNextFilters(await readNextFilters(this.runtimeDir));
    if (next) out.row('Next', `${next} ${fmt.dim('(next --clear to drop)')}`);
    if (!state.monitors.length) {
      out.field('info', fmt.yellow('waiting for the monitors in display.monitors to become active'));
      return;
    }
    const { allow_upscale: allowUpscale } = this.config.get().display;
    for (const monitor of state.monitors) {
      if (!monitor.socket) {
        if (monitor.given_up) {
          out.field('info', fmt.yellow(`${monitor.name}: wallpaper given up at ${clockTime(monitor.given_up.at)}, retried at ${clockTime(monitor.given_up.retry_at)} (backdrop retry ${monitor.name} tries now)`));
          continue;
        }
        const why = monitor.off ? `on this monitor (backdrop start -m ${monitor.name})` : state.wallpaper === false ? '(backdrop start --wallpaper)'
          : state.load?.level === 'off' ? 'until the system load falls' : hidesWallpaperOn(state, monitor.name) ? 'while the preset hides it' : '(starting, or failed to start: the log says more)';
        out.field('info', fmt.yellow(`${monitor.name}: wallpaper off ${why}`));
        for (const item of monitor.visualizers ?? []) out.field('info', this.describeVisualizer(item));
        continue;
      }
      const mode = displayMode(this.database, monitor, { allowUpscale });
      const { path, media } = await this.control.current(monitor.name).catch(() => ({}));
      const { media: eligibleItems, fallback } = playlistMatch(this.database, mode, monitor, { allowUpscale, exclude: state.dropped });
      const eligible = eligibleItems.length;
      const details = [formatResolution(monitor.width, monitor.height), `${eligible} ${mode}s ${filter && !fallback ? 'in the playlist' : 'eligible'}`];
      // Recent average from the daemon's samples, once it has two
      if (Number.isFinite(monitor.cpu)) details.push(`cpu ${formatCpu(monitor.cpu)}${monitor.hwdec ? ` ${formatDecoder(monitor.hwdec)}` : ''}`);
      if (Number.isFinite(monitor.gpuMemory)) details.push(`gpu ${formatBytes(monitor.gpuMemory)}`);
      out.print(`  ${icon('monitor')}${fmt.bold(monitor.name)} ${fmt.dim(details.join(', '))}`);
      if (fallback) out.field('info', fmt.yellow(`the playlist matches no ${mode} for this monitor; playing every ${mode}`));
      for (const item of monitor.visualizers ?? (monitor.visualizer ? [monitor.visualizer] : [])) out.field('info', this.describeVisualizer(item));
      for (const overlay of monitor.overlays ?? []) out.field('info', this.describeOverlay(overlay));
      if (!path) {
        out.field('info', fmt.yellow('nothing playing'));
        out.detail(this.blankReason(mode, monitor, eligible, allowUpscale));
        continue;
      }
      if (media) {
        const reversing = bounceState(media, this.config.get()) === 'reversing' ? fmt.yellow('  reversing for bounce') : '';
        out.field(media.kind, `${fmt.bold(`#${media.id}`)}  ${describeMedia(media)}${this.adjustments(media)}${reversing}`);
      }
      out.field('path', displayPath(path));
    }
  }

  // The daemon's screensaver state for status: what started it and since when, or off
  describeScreensaver({ active, trigger, since }) {
    if (!active) return fmt.dim('off');
    const how = { key: 'by key', idle: 'after idle' }[trigger] ?? trigger;
    const at = Number.isFinite(since) ? `, since ${new Date(since).toTimeString().slice(0, 5)}` : '';
    return `${fmt.green('on')} ${fmt.dim(`(${how}${at}; backdrop screensaver off)`)}`;
  }

  // Only when a GPU job moved to the CPU: what happened, and that a restart tries the GPU again
  describeSmoothing({ gpu, fallback }) {
    const at = Number.isFinite(fallback.at) ? ` since ${new Date(fallback.at).toTimeString().slice(0, 5)}` : '';
    return `${fmt.yellow(`on the CPU${at}`)} ${fmt.dim(`(${fallback.reason}; restart the daemon to try GPU ${gpu} again)`)}`;
  }

  // While `backdrop encodes force` holds the gates off: that it does. While videos wait for an idle gate
  // (src/display/IdleGate.js; state.json smoothing or bounce) to open: how loaded
  // the machine is, and how long it has been idle enough. With an offload host (state.json host) the gate does not
  // hold them: where they are made instead.
  // battery: on battery nothing is made here until the power is back.
  describeIdleWait(queue, battery = false) {
    const gate = queue?.gate;
    if (queue?.forced && queue.enabled !== false && (queue.waiting || queue.encoding)) {
      const videos = queue.waiting ? `${queue.waiting} ${queue.waiting === 1 ? 'video waits' : 'videos wait'}` : 'none waits';
      return `${fmt.yellow('forced')} ${fmt.dim(`(whatever the load ${forceLasts(queue)}; ${queue.encoding ? `#${queue.encoding} now; ` : ''}${videos})`)}`;
    }
    if (queue?.host && queue.enabled !== false && (queue.waiting || queue.encoding)) {
      const videos = queue.waiting ? `${queue.waiting} ${queue.waiting === 1 ? 'video waits' : 'videos wait'}` : 'none waits';
      return `${fmt.green(`on ${queue.host}`)} ${fmt.dim(`(${queue.encoding ? `#${queue.encoding} now; ` : ''}${videos})`)}`;
    }
    if (battery && queue?.enabled !== false && queue?.waiting) {
      return `${fmt.yellow('waiting for AC power')} ${fmt.dim(`(${queue.waiting} ${queue.waiting === 1 ? 'video waits' : 'videos wait'})`)}`;
    }
    if (!queue || queue.enabled === false || !queue.waiting || !gate || gate.open || gate.idle_load === null) return null;
    const perCpu = gate.load ? `load ${gate.load.five.toFixed(2)} a CPU` : 'load not read yet';
    const low = Number.isFinite(gate.low_since) ? `, under it since ${new Date(gate.low_since).toTimeString().slice(0, 5)}` : '';
    const videos = `${queue.waiting} ${queue.waiting === 1 ? 'video waits' : 'videos wait'}`;
    return `${fmt.yellow('waiting for an idle machine')} ${fmt.dim(`(${videos}; ${perCpu}${low}; starts after ${gate.idle_minutes} min under ${gate.idle_load})`)}`;
  }

  // status --json (DisplayService.status)
  statusJson() {
    return this.service.status();
  }

  // colors are the ones piped from the wallpaper (or the config, until it is sampled); opaque ones lose their alpha
  // error: the stopped instance's last output line (state.json from backdrop 3.36.0; older states have none)
  describeVisualizer({ instance, module, geometry, running, colors, error }) {
    const name = instance && instance !== 'main' ? ` ${instance}` : '';
    const shown = colorText(colors) ? `, colors ${colorText(colors)}` : '';
    const why = error ? `stopped: ${error}` : 'gave up after repeated exits';
    return `visualizer${name} ${module} at ${geometry}${shown}${running ? '' : fmt.yellow(` (${why}; backdrop visualizer reload)`)}`;
  }

  // Filters and order next keeps using, e.g. 'random, query "clouds", tags sky'
  describeNextFilters({ random, query, tag, keywords, where, image_duration: image, video_duration: video }) {
    const parts = [];
    if (random !== undefined) parts.push(random ? 'random' : 'in order');
    if (query?.length) parts.push(`query ${query.map(text => `"${text}"`).join(', ')}`);
    if (tag?.length) parts.push(`tags ${tag.join(', ')}`);
    if (keywords?.length) parts.push(`words ${keywords.join(', ')}`);
    if (where?.length) parts.push(where.join(', '));
    if (image !== undefined) parts.push(`images ${formatSetting(image)}`);
    if (video !== undefined) parts.push(`videos ${formatSetting(video)}`);
    return parts.join(', ');
  }

  adjustments(media) {
    const text = formatAdjustments(media);
    return text ? fmt.dim(`  ${text}`) : '';
  }

  // Why a monitor shows nothing, with the likely fix
  blankReason(mode, monitor, eligible, allowUpscale) {
    if (eligible) {
      return `${eligible} ${mode}s fit but none loaded; check the log for unplayable files, or run \`backdrop mode ${mode}\` to reload`;
    }
    if (allowUpscale) {
      return `No ${mode}s in the library; import or download some, or switch with \`backdrop mode\``;
    }
    return `No ${mode}s at least ${monitor.width}x${monitor.height}; download for this size, `
      + 'switch with `backdrop mode`, or set display.allow_upscale';
  }

  async current(options) {
    const json = wantsJson(options);
    const { monitor, path, media, rating } = await this.control.current(options.monitor);
    if (json) {
      out.json(playingJson(this.database, { monitor, media, rating }, { config: this.config.get() }));
      return;
    }
    if (!path) {
      out.info(`${monitor.name}: nothing playing`);
      return;
    }

    if ((options.line || options.header) && media) {
      if (options.header) out.print(formatMediaHeader());
      out.print(formatMediaLine(media, { rating }));
      return;
    }
    // The first line stays the bare path (full when piped) for scripts
    out.print(displayPath(path));
    if (!media) return;
    printMedia(this.database, media, { rating, path: false, extra: [this.adjustments(media)] });
    const cost = formatPlaybackCost(this.database.getPlaybackStats(media.id));
    if (cost) out.field('cpu', fmt.dim(cost));
    if (bounceState(media, this.config.get()) === 'reversing') out.field('info', fmt.yellow('bounces once its reversed copy is made'));
  }

  // --query, --tag, --keywords and --where jump to a matching item instead; the playlist itself stays as it was
  // Filters and order given here stay in effect until next --clear or a daemon restart
  async next(options = {}) {
    const { playing, options: resolved } = await this.service.next(options);
    printPlaying(this.database, playing, resolved, { config: this.config.get() });
  }

  async prev(options = {}) {
    const { playing } = await this.service.prev(options);
    printPlaying(this.database, playing, options, { config: this.config.get() });
  }

  async speed(value, options) {
    const { monitor, speed } = await this.service.speed(value, options);
    out.print(`${monitor.name}: speed ${fmt.cyan(speed)}`);
  }

  async dim(value, options) {
    const { monitor, dim, shown = dim } = await this.service.dim(value, options);
    out.print(`${monitor.name}: dim ${fmt.cyan(dim)}${shown > dim ? fmt.dim(` (${shown} while music plays)`) : ''}`);
  }

  async bounce(value, options) {
    const { monitor, media, bounce, bouncing } = await this.service.bounce(value, options);
    const source = bounce === null ? fmt.dim(' (display.video_loop)') : '';
    // The reversed copy is made in the background; once it is there the video switches at the end of a pass
    const state = bouncing ? bounceState({ ...media, bounce }, this.config.get()) : 'off';
    const when = state === 'reversing' ? fmt.yellow(', reversing in the background; it bounces once that is done')
      : state === 'ready' ? fmt.dim(', from the end of this pass') : '';
    out.print(`${monitor.name}: bounce ${fmt.cyan(bouncing ? 'on' : 'off')}${source}${when}`);
  }

  // With the daemon running, the reload also shows what the target monitor now plays
  // `backdrop restart [--if-stale]`: the daemon and a running `backdrop web` on this checkout's code
  async restart(options = {}) {
    const { daemon, web } = await this.service.restart({ ifStale: Boolean(options.ifStale), version: this.version });
    const say = (name, outcome) => {
      if (outcome === 'not-running') out.row(name, fmt.dim('not running'));
      else if (outcome === 'current') out.row(name, `${fmt.dim('already on')} ${this.version}`);
      else out.row(name, `${fmt.green('restarted')} ${outcome.from ? `${outcome.from} -> ` : ''}${this.version}`);
    };
    say('Daemon', daemon);
    say('Web', web);
  }

  // `backdrop playlist`: sets the playlist filter with a saved playlist's name or --query/--tag/--keywords/--where/--min-rating/--kind,
  // drops it with --clear, and shows it and the saved ones with neither; each monitor's count, and a warning for one the
  // filter leaves empty (it plays everything). --save keeps the filters given, or the one in force, by a name, without playing
  // them; --remove drops a saved one.
  async playlist(name, { save, remove, replace = false, minRating, ...options } = {}) {
    const { playlists } = this.service;
    if (minRating !== undefined) options.stars = positiveInteger(minRating, 'Minimum rating', 3);
    if (options.kind !== undefined && !MODES.includes(options.kind)) throw new Error(`--kind accepts ${MODES.join(' or ')}`);
    if (save !== undefined || remove !== undefined) {
      if (name || options.clear || (save !== undefined && remove !== undefined)) throw new Error('Give --save or --remove alone, with filters to save');
      if (remove !== undefined) {
        await playlists.remove(remove);
        if (wantsJson(options)) out.json({ playlists: playlists.list() });
        else out.success(`Removed the playlist "${remove}"`);
        return;
      }
      const given = Object.fromEntries([...FILTER_FIELDS, 'stars', 'kind'].filter(key => options[key] !== undefined).map(key => [key, options[key]]));
      const { name: _name, ...inForce } = getPlaylistFilter(this.database) ?? {};
      const saved = await playlists.save(save, Object.keys(given).length ? given : inForce, { replace });
      if (wantsJson(options)) out.json({ playlists: playlists.list() });
      else out.success(`Saved "${saved.name}": ${[saved.mode && `${saved.mode}s`, describePlaylistFilter(saved.filter)].filter(Boolean).join(' · ')} (backdrop playlist "${saved.name}" plays it)`);
      return;
    }
    const { filter, mode, changed, running, monitors } = await this.service.playlist({ ...options, ...(name ? { name } : {}) });
    const saved = playlists?.list() ?? [];
    if (wantsJson(options)) {
      out.json({ filter, monitors, playlists: saved });
      return;
    }
    out.row('Playlist', filter ? describePlaylistFilter(filter) : fmt.dim(mode ? `every ${mode}` : changed ? 'everything (filter cleared)' : 'everything (no filter)'));
    if (!changed && saved.length) out.row('Saved', saved.map(item => `${item.name} ${fmt.dim(`(${item.count})`)}`).join(', '));
    const scheduled = getScheduled(this.database);
    if (scheduled) out.detail(`display.schedule plays ${describePlaylistFilter(scheduled.filter)} until ${scheduled.time.split('-')[1]}, in place of this`);
    if (!running) {
      out.detail(changed ? 'The daemon is not running; its next start plays this playlist' : 'The daemon is not running');
      return;
    }
    for (const [name, { count, fallback }] of Object.entries(monitors)) {
      out.print(`  ${fmt.bold(name)}: ${fallback ? fmt.yellow(`nothing matches here; playing all ${count} eligible items`) : `${count} items`}`);
    }
  }

  async mode(requested, options = {}) {
    const { mode, held, counts, running, playing } = await this.service.mode(requested, options);
    // --json: the new mode and what the target monitor now plays, or a null monitor when stopped
    if (wantsJson(options)) {
      out.json({ mode, ...(held ? { held } : {}), ...(playing ? playingJson(this.database, playing, { config: this.config.get() }) : { monitor: null, item: null }) });
      return;
    }
    out.row('Mode', `${fmt.cyan(mode)}${held ? fmt.dim(` (showing ${held}s until the system load falls)`) : ''}`);
    for (const [name, count] of Object.entries(running ? counts : {})) {
      out.print(`  ${fmt.bold(name)}: ${count ? `${count} items` : fmt.yellow(`no ${mode}s at this resolution`)}`);
    }
    if (playing) printPlaying(this.database, playing, options, { config: this.config.get() });
  }
}
