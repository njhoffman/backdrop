import fsExtra from 'fs-extra';
import path from 'path';
import { MpvClient } from '../display/MpvClient.js';

// The bars' color when the config gives the instance none (GLava's bars default)
export const LAVFI_DEFAULT_COLOR = '#33aacc';

// An FFmpeg visualizer (lavfi) played by mpv from the PulseAudio monitor, in a transparent xwinwrap window: the engine
// for when GLava cannot run (docs/specs/visualizer.md, "lavfi"). FFmpeg draws on the CPU, so it draws one column per
// bar and one empty column between bars, at renderScale of the window's height, and mpv scales that up with nearest
// neighbour, which keeps the bars' edges sharp. Its colors are fixed at the start (palette.source config only).
//
// xwinwrap mangles a filter graph in mpv's arguments, so the graph goes in a file of mpv options (--include). Neither
// xwinwrap's window nor mpv's in it has a title or a pid to find, so the window comes from mpv's window-id over its
// IPC socket (windowOf), as the wallpaper's does.
export class LavfiVisualizer {
  constructor(settings, instance, { root, fs = fsExtra, connect = MpvClient.connect } = {}) {
    this.settings = settings;
    this.instance = instance;
    this.root = root;
    this.fs = fs;
    this.connect = connect;
  }

  title(monitor) {
    return `backdrop lavfi ${monitor.name}`;
  }

  socketPath(monitor) {
    return path.join(this.root, `${monitor.name}.sock`);
  }

  optionsPath(monitor) {
    return path.join(this.root, `${monitor.name}.conf`);
  }

  async prepare() {
    await this.fs.remove(this.root);
    await this.fs.ensureDir(this.root);
  }

  // The FFmpeg graph from mpv's first audio track to its video: mono, then showfreqs' bars at one column each with a
  // transparent column after each (drawgrid), height rows high
  filterGraph(height) {
    const { bars, fps } = this.instance.lavfi;
    const color = (this.instance.paletteColors?.[0] ?? LAVFI_DEFAULT_COLOR).replace('#', '0x');
    return [
      'aformat=channel_layouts=mono',
      `showfreqs=s=${bars * 2}x${height}:rate=${fps}:mode=bar:ascale=log:fscale=log:win_size=1024:averaging=2:colors=${color}`,
      'format=rgba',
      // Every odd column cleared to transparent (5% of a core at 96x135, where geq's per-pixel expression took 24%)
      'drawgrid=x=1:w=2:h=0:t=1:c=black@0:replace=1'
    ].join(',');
  }

  // The PulseAudio source: the section's (the audio relay's while this machine listens to another), a one-speaker remap
  // source, or the default output's monitor
  source() {
    if (this.channelSource) return this.channelSource;
    return !this.settings.source || this.settings.source === 'auto' ? '@DEFAULT_MONITOR@' : this.settings.source;
  }

  // geometry is absolute in the root window: { x, y, width, height }. The options file is written here, before the start.
  command(monitor, { x, y, width, height }, env = process.env) {
    const { command, xwinwrap, renderScale, args } = this.instance.lavfi;
    const rows = Math.max(16, Math.round(height * renderScale));
    this.fs.outputFileSync(this.optionsPath(monitor), `lavfi-complex=[aid1]${this.filterGraph(rows)}[vo]\n`);
    return {
      file: xwinwrap,
      args: [
        '-ov', '-argb', '-ni', '-g', `${width}x${height}+${x}+${y}`, '--',
        command, '-wid', 'WID', '--no-config', `--include=${this.optionsPath(monitor)}`,
        `--input-ipc-server=${this.socketPath(monitor)}`,
        // A 32-bit visual, so what the bars leave is see-through (with a compositor)
        '--vo=gpu', '--gpu-context=x11egl', '--background=none',
        // Capture to screen in 25-40 ms (probed 2026-12-05): no cache, small reads, frames shown as they come
        // The profile's nostreams probing finds no format in silence, which a visualizer starts in: probe once at the start
        '--profile=low-latency', '--demuxer-lavf-probe-info=auto', '--cache=no', '--untimed', '--demuxer-lavf-o=fragment_size=1024',
        '--keepaspect=no', '--scale=nearest',
        '--no-osc', '--no-osd-bar', '--no-input-default-bindings', '--no-stop-screensaver', '--quiet', '--msg-level=all=warn',
        ...args,
        `av://pulse:${this.source()}`
      ],
      env: {
        ...env,
        // Its capture would otherwise pull the PipeWire graph to a small quantum (visualizer.latency_ms)
        ...(this.settings.latencyMs ? { PULSE_LATENCY_MSEC: String(this.settings.latencyMs) } : {})
      }
    };
  }

  // mpv's window, once its IPC socket answers; the manager takes its top-level window (xwinwrap's) to place and stack
  async windowOf(monitor) {
    let client;
    try {
      client = await this.connect(this.socketPath(monitor), { attempts: 1, timeout: 1000 });
      return Number(await client.getProperty('window-id', { timeout: 1000 })) || null;
    } catch {
      return null;
    } finally {
      client?.close();
    }
  }
}
