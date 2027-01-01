import os from 'node:os';

// How often a playing video is looked at again for the veils over it, in seconds of its own time and of the clock
export const VEIL_FRAME_SECONDS = 10;
// The 1-minute load per CPU over which it waits
const BUSY = 1;
// How far a frame's brightness must be from the one the veils stand for, as the average difference of a pixel (0 to 1)
export const VEIL_FRAME_CHANGE = 0.04;

const luma = (pixels, at) => (0.2126 * pixels[at] + 0.7152 * pixels[at + 1] + 0.0722 * pixels[at + 2]) / 255;

export function frameChange(a, b) {
  const count = Math.min(a.pixels.length, b.pixels.length) - 2;
  let sum = 0;
  for (let at = 0; at < count; at += 3) sum += Math.abs(luma(a.pixels, at) - luma(b.pixels, at));
  return count > 0 ? sum / Math.ceil(count / 3) : 0;
}

// Has the veils worked out from the wallpaper follow a video as it plays, for a Daemon (passed in): a keyframe near where it is,
// read from the file every VEIL_FRAME_SECONDS and kept with the item's sample, so a video that loops is read once. The
// veils take it (WallpaperColors.veilFor) when it differs enough; the visualizers' colors stay those of the load.
export class VeilFrames {
  constructor(daemon, { loadavg = os.loadavg, cpus = os.availableParallelism() } = {}) {
    Object.assign(this, { daemon, loadavg, cpus });
    this.running = false;
  }

  begin() {
    this.daemon.every(VEIL_FRAME_SECONDS * 1000, () => this.tick());
  }

  get allowed() {
    const { daemon } = this;
    return !this.running && !daemon.stopping && daemon.load.level === 'normal' && this.loadavg()[0] / this.cpus < BUSY;
  }

  async tick() {
    if (!this.allowed) return;
    this.running = true;
    try {
      for (const screen of [...this.daemon.screens.values()]) await this.follow(screen);
    } finally {
      this.running = false;
    }
  }

  async follow(screen) {
    const { daemon } = this;
    const { media, client, monitor } = screen;
    const names = daemon.shownOn(screen).filter(name => daemon.visualizers.wantsVeil?.(name));
    if (media?.kind !== 'video' || !client || !(media.duration > VEIL_FRAME_SECONDS) || (!names.length && (daemon.dims?.veil ?? 'off') === 'off')) return;
    const cached = daemon.wallpaperColors.sampleOn(monitor.name);
    if (cached?.mediaId !== media.id) return;
    const position = await client.getProperty('time-pos').catch(() => null);
    if (typeof position !== 'number') return;
    // The reversed half of a bouncing one runs back from the end
    const at = position > media.duration ? Math.max(0, 2 * media.duration - position) : position;
    const slot = Math.floor(at / VEIL_FRAME_SECONDS);
    cached.frames ??= new Map();
    if (!cached.frames.has(slot)) {
      // Of what is left of it: nothing is found past a file's last keyframe
      const middle = (slot * VEIL_FRAME_SECONDS + Math.min(media.duration, (slot + 1) * VEIL_FRAME_SECONDS)) / 2;
      const frame = await daemon.samplePalette(media, monitor, { at: middle }).catch(error => {
        daemon.logger.debug('No frame for the veils', { mediaId: media.id, at: middle, error: error.message });
        return null;
      });
      cached.frames.set(slot, frame);
    }
    const frame = cached.frames.get(slot);
    // Another item meanwhile
    if (!frame || screen.media?.id !== media.id || daemon.stopping) return;
    if (frameChange(frame, cached.frame ?? cached.sample) < VEIL_FRAME_CHANGE) return;
    cached.frame = frame;
    await daemon.dims?.reveil(screen);
    for (const name of names) await daemon.visualizers.recolor?.(name);
  }
}
