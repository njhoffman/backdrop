import fs from 'fs-extra';
import { levelDim, levelSample } from '../evening.js';
import path from 'path';
import { coverPaletteColors, hex, mainColors, paletteColors, shownAverage, stripPixels, veilBackground, VEIL_KINDS, lyricColors } from '../../visualizer/palette.js';
import { resolveArea } from '../../visualizer/settings.js';

const sizeOf = monitor => (monitor ? `${monitor.width}x${monitor.height}` : '');

// Visualizer colors from the wallpaper (visualizer.palette.source: wallpaper): each monitor's item is
// sampled once per load and every instance takes its colors from the strip under it; for a Daemon (passed in).
export class WallpaperColors {
  constructor(daemon) {
    this.daemon = daemon;
  }

  // A visualizer instance's colors from the item its monitor shows, or null (its configured colors) while
  // nothing is known: no wallpaper runs, or the item is not sampled yet, in which case sampling starts and
  // the instance is recolored once it is done
  colorsFor(monitor, instance, geometry) {
    // sleeve picks its own text colors from what is behind the lyrics, in the shape an overlay gets
    if (instance.engine === 'sleeve') {
      const { lyricsArea } = instance.sleeve;
      return this.overlayColors(monitor, lyricsArea ? resolveArea(lyricsArea, geometry) : geometry);
    }
    // A fixed palette pipes its own colors
    const source = instance.palette?.source ?? 'wallpaper';
    if (source !== 'wallpaper' && source !== 'cover') return null;
    // The song's cover, kept readable over the wallpaper when that is sampled; without a cover, the wallpaper's colors
    const cover = source === 'cover' ? this.daemon.nowPlaying?.coverColors : null;
    if (cover?.length) {
      try {
        return coverPaletteColors(cover, instance, this.backgroundUnder(monitor, geometry));
      } catch (error) {
        this.daemon.logger.warn('Visualizer colors failed', { monitor: monitor.name, instance: instance.name, error: error.message });
        return null;
      }
    }
    const key = this.shownKey(monitor.name);
    if (key === null) return null;
    const cached = this.sampleOn(monitor.name);
    if (cached?.mediaId !== key) {
      this.sampleScreen(monitor.name);
      return null;
    }
    const sample = { ...this.shownSample(monitor, cached), dim: this.shownDim(monitor, cached) };
    try {
      return paletteColors(sample, this.areaOf(monitor), geometry, instance);
    } catch (error) {
      this.daemon.logger.warn('Visualizer colors failed', { monitor: monitor.name, instance: instance.name, error: error.message });
      return null;
    }
  }

  // The average the wallpaper shows under a window now ([r, g, b]), or null while it is not sampled
  backgroundUnder(monitor, geometry) {
    const key = this.shownKey(monitor.name);
    const cached = this.sampleOn(monitor.name);
    if (key === null || cached?.mediaId !== key) return null;
    const pixels = stripPixels(this.shownSample(monitor, cached), this.areaOf(monitor), geometry);
    return pixels.length ? shownAverage(pixels, this.shownDim(monitor, cached)) : null;
  }

  // What an overlay window has behind it, for the program drawing it to pick readable colors:
  // { background, main: [{ color, share }] }, background being the average shown under the window (after the
  // current dim) and main the wallpaper's main colors there, largest share first, as #rrggbb. null while
  // nothing is known, as for colorsFor (sampling starts and the state is written again once it is done).
  overlayColors(monitor, geometry) {
    const key = this.shownKey(monitor.name);
    if (key === null) return null;
    const cached = this.sampleOn(monitor.name);
    if (cached?.mediaId !== key) {
      this.sampleScreen(monitor.name);
      return null;
    }
    const dim = this.shownDim(monitor, cached);
    const pixels = stripPixels(this.shownSample(monitor, cached), this.areaOf(monitor), geometry);
    if (!pixels.length) return null;
    return {
      background: hex(shownAverage(pixels, dim)),
      main: mainColors(pixels).map(({ color, share }) => ({ color: hex(color), share: Math.round(share * 1000) / 1000 }))
    };
  }

  // The lyric colors a sleeve page's `wallpaper` values take (palette.lyricColors), from what is under its lyrics seen
  // through its veil, or null while nothing is known (sampling starts) or the wallpaper has no color to give
  lyricColorsFor(monitor, geometry, lyricsArea = null, veil = null) {
    const overlay = this.overlayColors(monitor, lyricsArea ? resolveArea(lyricsArea, geometry) : geometry);
    return overlay ? lyricColors(overlay, veil) : null;
  }

  // A monitor's sample as it shows, evened out (display.even_out)
  shownSample(monitor, cached) {
    return levelSample(cached.sample, this.screenOn(monitor.name)?.level);
  }

  // The dim mpv shows now (the item's, `backdrop dim` since, or the music dim); the sample's own is the item's
  // dim when it loaded
  shownDim(monitor, cached) {
    const contrast = this.screenOn(monitor.name)?.contrast;
    return levelDim(typeof contrast === 'number' ? Math.max(0, -contrast) : cached.sample.dim, this.screenOn(monitor.name)?.level);
  }

  // A sleeve `auto` background for a window, from what it covers and most of all what is under its lyrics, or null
  // while nothing is known, as for colorsFor
  // kind: one of palette.VEIL_KINDS (palette.veilKind)
  veilFor(monitor, geometry, lyricsArea = null, kind = 'auto') {
    const key = this.shownKey(monitor.name);
    if (key === null) return null;
    const cached = this.sampleOn(monitor.name);
    if (cached?.mediaId !== key) {
      this.sampleScreen(monitor.name);
      return null;
    }
    // A playing video's frame by now (VeilFrames), else the sample of its load
    const sample = levelSample(cached.frame ?? cached.sample, this.screenOn(monitor.name)?.level);
    const pixels = stripPixels(sample, this.areaOf(monitor), geometry);
    const area = lyricsArea ? stripPixels(sample, this.areaOf(monitor), resolveArea(lyricsArea, geometry)) : pixels;
    return veilBackground(pixels, this.shownDim(monitor, cached), area, VEIL_KINDS[kind] ?? {});
  }

  // The screen showing a monitor, the span's while one spans them
  screenOn(name) {
    return this.daemon.screenOn?.(name) ?? this.daemon.screens.get(name);
  }

  // The last sample of the screen showing a monitor: { mediaId, sample }. Kept by screen, so a span is sampled once
  // for its monitors, and of no use once the screen has another size
  sampleOn(name) {
    const monitor = this.screenOn(name)?.monitor;
    const cached = this.daemon.samples.get(monitor?.name ?? name);
    // Cropped for the size the monitor had: taken again once that changes
    return cached?.size && cached.size !== sizeOf(monitor) ? undefined : cached;
  }

  // The area a monitor's sample covers: the monitor, or the span's bounding box, of which a window there covers its part
  areaOf(monitor) {
    return this.screenOn(monitor.name)?.monitor ?? monitor;
  }

  // What a monitor shows, as the samples are keyed: its library item's id, a wallpaper preset's stream (stream:URL),
  // or null for nothing known
  shownKey(name) {
    const screen = this.screenOn(name);
    if (screen?.media) return screen.media.id;
    return screen?.stream?.url ? `stream:${screen.stream.url}` : null;
  }

  // Samples what a monitor shows (in the background, once per item) and recolors the visualizers over it. A wallpaper preset's
  // stream has no file to read: mpv's own picture of its window is sampled, once per stream. An item that failed is
  // not sampled again while it shows (one undecodable file would run ffmpeg on every lyrics or music event); the next
  // item, or the same one loaded again later, tries afresh.
  sampleScreen(monitor) {
    const screen = this.screenOn(monitor);
    const key = this.shownKey(monitor);
    const name = screen?.monitor?.name ?? monitor;
    const size = sizeOf(screen?.monitor);
    this.failed ??= new Map();
    if (this.failed.has(name) && this.failed.get(name) !== key) this.failed.delete(name);
    if (key === null || this.failed.get(name) === key || this.sampleOn(monitor)?.mediaId === key || this.isSampling(name, key, size)) {
      return this.daemon.sampling.get(name)?.done ?? Promise.resolve();
    }
    const media = screen.media;
    const done = (async () => {
      try {
        const sample = media ? await this.daemon.samplePalette(media, screen.monitor) : await this.sampleStream(screen);
        // A newer item may have loaded meanwhile; its own sampling recolors
        if (this.shownKey(monitor) !== key || sizeOf(this.screenOn(monitor)?.monitor) !== size) return;
        this.daemon.samples.set(name, { mediaId: key, size, sample });
        // The fade started, not waited for: the automatic preset waits for the sample in the queue, not the fade
        for (const shown of screen.monitor?.monitors ?? [name]) {
          Promise.resolve(this.daemon.visualizers.recolor?.(shown))
            .catch(error => this.daemon.logger.warn('Visualizer recolor failed', { monitor: shown, error: error.message }));
        }
        await this.daemon.writeState();
      } catch (error) {
        if (this.shownKey(monitor) === key) this.failed.set(name, key);
        this.daemon.logger.warn('Sampling the wallpaper for visualizer colors failed', { monitor: name, mediaId: key, error: error.message });
      } finally {
        if (this.isSampling(name, key, size)) this.daemon.sampling.delete(name);
      }
    })();
    this.daemon.sampling.set(name, { mediaId: key, size, done });
    return done;
  }

  isSampling(name, key, size) {
    const running = this.daemon.sampling.get(name);
    return running?.mediaId === key && running.size === size;
  }

  // A stream's frame as the monitor shows it: mpv's screenshot of its window (scaled and cropped as drawn), sampled as
  // an image the monitor's size, then removed
  async sampleStream(screen) {
    const { monitor } = screen;
    const file = path.join(this.daemon.config.get().paths.runtime, `sample-${monitor.name}.png`);
    try {
      await screen.client.command('screenshot-to-file', file, 'window');
      return await this.daemon.samplePalette({ kind: 'image', path: file, width: monitor.width, height: monitor.height, dim: 0 }, monitor);
    } finally {
      await fs.remove(file).catch(() => {});
    }
  }
}
