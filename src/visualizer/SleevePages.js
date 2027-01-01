import { DEFAULT_VEIL, LYRIC_ROLES, scaleVeil, veilKind, veilStrength, wallpaperLyrics } from './palette.js';
import { coverLevel } from './coverLevel.js';
import { versionAtLeast } from './SleeveVisualizer.js';

// How long `sleeve ctl display` may take before it is given up: past sleeve's own limits (from 0.93.0, 10 s for the
// greeting and 30 s for the reply), so its exit 1 and the reason it gives are what gets logged
const CTL_TIMEOUT_MS = 45000;

// sleeve's pages as VisualizerManager runs them: what each shows (`sleeve ctl display`), the veil worked out from
// the wallpaper for a `background: auto`, a still color for a cover while the system is busy, and hiding the lyrics
// in silence unless sleeved says a song plays (on another device). Given the manager, whose state (entries,
// lightened, songPlaying, sleeved) stays on it; its methods forward here.

// What sleeve can change on a running page; an option set at its start and now unset cannot be, since a
// reset goes back to the start options
const SLEEVE_LOOK = ['now', 'nowPosition', 'lyricsAlign', 'lyricsDirection', 'lyricsWords', 'lyricsWordEase', 'lyricsWordEffects', 'lyricsArea', 'nowArea', 'background', 'lyricsBackground'];
// style is a map that sleeve merges name by name: compared by its content, and each name a start option of its own
const sameStyle = (from, to) => JSON.stringify(Object.entries(from ?? {}).sort()) === JSON.stringify(Object.entries(to ?? {}).sort());
export const changedLook = (from, to) => SLEEVE_LOOK.some(key => from?.[key] !== to?.[key]) || !sameStyle(from?.style, to?.style);
// A setting the last change set and the next one leaves unset: a change that leaves it out keeps it on the page, so
// the page is reset to its start options and given the whole look
export const droppedLook = (from, to) => SLEEVE_LOOK.some(key => from?.[key] && !to?.[key]);
export const lostStartOption = (started, next) => SLEEVE_LOOK.some(key => started?.[key] && !next?.[key])
  || Object.keys(started?.style ?? {}).some(name => !next?.style?.[name]);
// The style to send for a change from one look to the next: the next one's, and an empty value for each name it drops,
// since sleeve keeps a name an earlier change set until told otherwise
export function styleChange(from, to) {
  const dropped = Object.keys(from ?? {}).filter(name => !(name in (to ?? {})));
  const style = { ...Object.fromEntries(dropped.map(name => [name, ''])), ...to };
  return Object.keys(style).length ? style : null;
}

// What a cover becomes while the system is loaded: a moving cover can cost a sixth of the GPU, a color a fraction of that
const STILL_BACKGROUND = '#0a0f1a';
// A background that draws a picture: the cover, or the artist's in its place (sleeve 0.110.0)
export const isPicture = background => typeof background === 'string' && /^(?:cover|artist)(?:@|$)/.test(background);
// The picture a page draws: its window's background, else the one behind its lyrics, which takes the window's settings; null for none
export const pictureOf = sleeve => [sleeve?.background, sleeve?.lyricsBackground].find(isPicture) ?? null;
export function stillBackground(background) {
  const blend = /^(?:cover|artist)@(.+)$/.exec(background ?? '');
  if (blend) return `${STILL_BACKGROUND}${Math.round(Number(blend[1]) * 255).toString(16).padStart(2, '0')}`;
  return background === 'cover' || background === 'artist' ? STILL_BACKGROUND : background;
}

export class SleevePages {
  constructor(manager) {
    this.manager = manager;
  }

  get sleeveEntries() {
    return [...this.manager.entries.values()].filter(entry => entry.instance.engine === 'sleeve');
  }

  // An instance's sleeve settings as they should show now
  shownLook(sleeve, entry) {
    const shown = this.shownBackground(sleeve, entry);
    entry.coverLevel = this.levelOf(sleeve);
    if (!wallpaperLyrics(sleeve) && !Object.keys(entry.coverLevel).length) return shown;
    return { ...shown, style: { ...this.lyricStyle(sleeve.style, entry), ...entry.coverLevel } };
  }

  // The style that evens out a page's cover for the song playing (coverLevel.js); empty without one
  levelOf(sleeve) {
    const picture = pictureOf(sleeve);
    const percent = this.manager.evenOut();
    if (!picture || !(percent > 0)) return {};
    return coverLevel(sleeve, this.manager.coverBrightness({ artist: picture.startsWith('artist') }), percent);
  }

  // The look for a change of a running page's settings: style is what changed of its own (styleChange), to which the
  // cover's level is added, and what the last level set and this one does not goes back to the page's own
  changedLook(sleeve, style, entry) {
    const before = entry.coverLevel ?? {};
    const shown = this.shownLook(sleeve, entry);
    const level = { ...this.ownStyle(sleeve, before), ...entry.coverLevel };
    const own = style && this.lyricStyle(style, entry);
    return { ...shown, style: Object.keys(level).length ? { ...own, ...level } : own };
  }

  // A page's own values of a level's names; empty: sleeve's own
  ownStyle(sleeve, level) {
    return Object.fromEntries(Object.keys(level).map(name => [name, sleeve.style?.[name] ?? '']));
  }

  // Works out a running page's cover level again, for a new song or another strength. sleeve fades it with the cover
  relevel(entry) {
    const { sleeve } = entry.instance;
    const before = entry.coverLevel ?? {};
    const level = this.levelOf(sleeve);
    if (JSON.stringify(level) === JSON.stringify(before)) return;
    entry.coverLevel = level;
    this.manager.logger.info('Visualizer cover level', { monitor: entry.monitor.name, instance: entry.instance.name, style: level });
    this.display(entry, { look: { style: { ...this.ownStyle(sleeve, before), ...level } } });
  }

  shownBackground(sleeve, entry) {
    const strength = veilStrength(sleeve.background);
    const { lightened } = this.manager;
    // A cover behind the lyrics goes still under load as the window's does
    const lyrics = lightened && sleeve.lyricsBackground ? { lyricsBackground: stillBackground(sleeve.lyricsBackground) } : {};
    if (strength !== null) return { ...sleeve, ...lyrics, background: scaleVeil(entry.veil ?? DEFAULT_VEIL, strength) };
    return lightened ? { ...sleeve, ...lyrics, background: stillBackground(sleeve.background) } : sleeve;
  }

  // The system load turned the lightened state on or off: covers become a still color, or move again
  lighten(on) {
    for (const entry of this.manager.entries.values()) {
      const { background, lyricsBackground } = entry.instance.sleeve ?? {};
      const look = {
        ...(isPicture(background) ? { background: on ? stillBackground(background) : background } : {}),
        ...(isPicture(lyricsBackground) ? { lyricsBackground: on ? stillBackground(lyricsBackground) : lyricsBackground } : {})
      };
      if (Object.keys(look).length) this.display(entry, { look });
    }
  }

  // Watches sleeved while a sleeve instance can run, or the look for a song on another device shows (which need not
  // have one, and ends with the song): when it restarts it has forgotten what it was told
  watch() {
    const manager = this.manager;
    const wanted = manager.active && !manager.stopping
      && ((manager.settings?.instances ?? []).some(instance => instance.engine === 'sleeve') || manager.elsewhere);
    if (!wanted) {
      manager.sleeved?.stop();
      manager.songPlaying = false;
      return;
    }
    manager.sleeved ??= manager.sleevedWatcher({
      ...(manager.sleevedRoute ? { socket: manager.sleevedRoute.socket } : {}),
      onHello: version => manager.helloFrom(version), logger: manager.logger,
      onMessage: message => {
        if (message?.type === 'playback') manager.noteSong(message.playback?.state === 'playing');
      },
      onClose: () => manager.noteSong(false)
    });
    manager.sleeved.start();
  }

  // sleeved said whether a song plays: in silence that shows or hides the lyrics
  noteSong(playing) {
    if (playing === this.manager.songPlaying) return;
    this.manager.songPlaying = playing;
    if (this.manager.followsSilence) this.show();
    void this.manager.followElsewhere();
  }

  // Shows or hides every running sleeve page for sleeveShown, when that changed since it was last told
  show() {
    for (const entry of this.sleeveEntries) {
      const shown = this.manager.sleeveShownFor(entry.instance);
      if (entry.shown === shown) continue;
      entry.shown = shown;
      this.display(entry, { visible: shown });
    }
  }

  // Sends sleeved what it should know of each running page: the look, which it forgets on a restart, and hidden for
  // silence. Harmless when it has forgotten nothing, as at the first hello.
  remind() {
    for (const entry of this.sleeveEntries) {
      entry.shown = this.manager.sleeveShownFor(entry.instance);
      this.display(entry, { ...(entry.replaced ? { replace: true } : {}), look: this.shownLook(entry.instance.sleeve, entry), ...(entry.shown ? {} : { visible: false }) });
    }
  }

  // Gives a running page a look that leaves out what it was started with, for a sleeve that can (replaces): the whole
  // look, in place of the start options, and the page hidden again if it was. Every later change of the look goes so.
  replace(entry) {
    entry.replaced = true;
    this.display(entry, { replace: true, look: this.shownLook(entry.instance.sleeve, entry), ...(entry.shown === false ? { visible: false } : {}) });
  }

  // A page just started: sleeved outlives its pages and remembers changes by their name, which would win over the
  // start options, so it is reset, hidden in silence, and given a still cover while the system is busy
  started(entry) {
    const { instance } = entry;
    const covered = this.manager.lightened && (isPicture(instance.sleeve.background) || isPicture(instance.sleeve.lyricsBackground));
    // Lyric colors from the wallpaper are not in the start options (they are not known by name there)
    const colored = wallpaperLyrics(instance.sleeve);
    if (colored) this.relyric(entry, { send: false });
    const levelled = Object.keys(this.levelOf(instance.sleeve)).length > 0;
    entry.coverLevel = {};
    entry.shown = this.manager.sleeveShownFor(instance);
    this.display(entry, { reset: true, ...(entry.shown ? {} : { visible: false }), ...(covered || colored || levelled ? { look: this.shownLook(instance.sleeve, entry) } : {}) });
  }

  // Tells a running sleeve page about a change. In the background and best effort: without sleeved there is
  // nothing on the page to change (status 3 from sleeve 0.87.0, 2 before, when 2 was also its usage error), and it
  // starts with the start options when sleeved appears. One at a
  // time per page, in the order sent: sleeved's hello and the playing song arrive together, and a --hide from the
  // first landing after the --show from the second would leave the lyrics hidden through the song.
  // Over the watch's open connection to sleeved when it has one (a `display` command, about 0.4 s and 100 MB less
  // than a `sleeve ctl` process each), else through `sleeve ctl display`.
  display(entry, change) {
    const send = async () => {
      const sleeved = this.manager.sleeved;
      if (sleeved?.ready && entry.adapter.displayChange) {
        try {
          await sleeved.request({ type: 'display', ...entry.adapter.displayChange(entry.monitor, change) });
          return;
        } catch (error) {
          // Gone meanwhile, or no answer in time (the change may never have landed): the old way, which says whether
          // sleeved runs. A change sleeved refused is not tried again.
          if (error.code !== 'ENOTCONN' && error.code !== 'ETIMEDOUT') throw error;
          this.manager.logger.debug('sleeved display request failed, using sleeve ctl', { instance: entry.instance.name, error: error.message });
        }
      }
      const { file, args } = entry.adapter.display(entry.monitor, change);
      // Bounded: a sleeved that greets but never replies would hold every later change of the page behind it (the
      // greeting alone may take 10 s since sleeve 0.90.0)
      await this.manager.exec(file, args, { timeout: CTL_TIMEOUT_MS });
    };
    entry.displaying = (entry.displaying ?? Promise.resolve()).then(send).catch(error => {
      const notRunning = versionAtLeast(entry.adapter.version, [0, 87]) ? 3 : 2;
      if (error.code === notRunning) this.manager.logger.debug('sleeved is not running', { instance: entry.instance.name });
      else this.manager.logger.warn('sleeve ctl display failed', { instance: entry.instance.name, error: error.message });
    });
    return entry.displaying;
  }

  // style with each `wallpaper` lyric color as the page's colors give it, or empty (sleeve's own) while none are known
  lyricStyle(style, entry) {
    if (!style) return style;
    return Object.fromEntries(Object.entries(style).map(([name, value]) => (value === 'wallpaper' && LYRIC_ROLES[name]
      ? [name, entry.lyricColors?.[LYRIC_ROLES[name].role] ?? '']
      : [name, value])));
  }

  // Works out a page's `wallpaper` lyric colors again, against its veil; a list of what to wait for, empty when they
  // stay as they are. send: false only records them, for a caller that sends the look itself
  relyric(entry, { send = true } = {}) {
    const sleeve = entry.instance.sleeve;
    if (!wallpaperLyrics(sleeve)) return [];
    const veil = veilStrength(sleeve.background) === null ? null : scaleVeil(entry.veil ?? DEFAULT_VEIL, veilStrength(sleeve.background));
    const colors = this.manager.lyricColorsFor(entry.monitor, entry.geometry, sleeve.lyricsArea, veil);
    if (JSON.stringify(colors ?? null) === JSON.stringify(entry.lyricColors ?? null)) return [];
    entry.lyricColors = colors;
    if (!send) return [];
    this.manager.logger.info('Visualizer lyric colors', { monitor: entry.monitor.name, instance: entry.instance.name, colors });
    const style = Object.fromEntries(Object.entries(sleeve.style ?? {}).filter(([name, value]) => value === 'wallpaper' && LYRIC_ROLES[name]));
    return [this.display(entry, { look: { style: this.lyricStyle(style, entry) } })];
  }

  // Works out a sleeve `auto` background again; a list of what to wait for, empty when it stays as it is
  reveil(entry) {
    const strength = veilStrength(entry.instance.sleeve?.background);
    if (strength === null) return [];
    const kind = veilKind(entry.instance.sleeve.background);
    const veil = this.manager.veilFor(entry.monitor, entry.geometry, entry.instance.sleeve.lyricsArea, kind);
    if (!veil || veil === entry.veil) return [];
    entry.veil = veil;
    entry.veilKind = kind;
    this.manager.logger.info('Visualizer veil', { monitor: entry.monitor.name, instance: entry.instance.name, veil });
    return [this.display(entry, { look: { background: scaleVeil(veil, strength) } })];
  }
}
