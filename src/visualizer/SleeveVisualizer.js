import fs from 'fs/promises';
import path from 'path';
import { run } from '../display/Monitors.js';
import { DEFAULT_VEIL, scaleVeil, veilStrength } from './palette.js';
import { SLEEVE_BACKGROUND_STYLE, SLEEVE_LATER_EFFECTS, SLEEVE_NO_LYRICS, SLEEVE_SUNG_STYLE, SLEEVE_TEXT_STYLE, SLEEVE_WORD_STYLE, wordEffectsOf } from './settings.js';
import { ARTIST_SINCE, HORIZONTAL_SINCE, SLEEVE_STYLE_SINCE } from './slots.js';

// The first sleeve with --lyrics-area, --now-area, --background and --map-below
const LAYER_VERSION = [0, 36];
// The first sleeve with --style; an older one is not sent it, since it only changes how the page looks
const STYLE_VERSION = [0, 46];
// The first sleeve that takes the now-playing panel's --now-scale and --now-margin in --style; an older one refuses
// them, and the page would not start, so they are left out for it (the panel shows at its own size)
const NOW_STYLE_VERSION = [0, 49];
const NOW_STYLE_NAME = /^--now-/;
// The first sleeve with the card and strip panels and the center position; an older one refuses them and the page would
// not start, so it is given the nearest it has (OLDER_LAYOUT)
const LAYOUT_VERSION = [0, 53];
const OLDER_LAYOUT = { card: 'full', strip: 'minimal', center: 'center-left' };
// The first sleeve that leaves the lyrics out for a lyrics area of none; an older one refuses it, so the option is left
// out for it and its lyrics fill the window
const NO_LYRICS_VERSION = [0, 54];
// The first sleeve that takes the lyric text's names in --style (SLEEVE_TEXT_STYLE); an older one refuses them
const TEXT_STYLE_VERSION = [0, 56];
// The first sleeve with --lyrics-background and its names in --style (SLEEVE_BACKGROUND_STYLE); an older one refuses
// them, and the page would not start
const LYRICS_BACKGROUND_VERSION = [0, 57];
// The first sleeve with --lyrics-words, the words being sung lit whole, popping or underlined; the first with the sung
// words' color and glow in --style (SLEEVE_SUNG_STYLE); the first with --lyrics-word-ease. An older one refuses each,
// and the page would not start, so it is left out for it (the words fill as before)
const WORDS_VERSION = [0, 67];
const SUNG_STYLE_VERSION = [0, 68];
const WORD_EASE_VERSION = [0, 69];
// The first with --lyrics-word-effects and the current line's and the word's own looks in --style (SLEEVE_WORD_STYLE)
const WORD_LOOKS_VERSION = [0, 77];
// The first with SLEEVE_LATER_EFFECTS among its word effects
export const LATER_EFFECTS_SINCE = [0, 101];
// The first shell with --socket: it asks the sleeved there for the token that sleeved's WebSocket wants, so a page
// loaded through the relay's forward gets the server's token. A newer sleeved refuses a page without its token.
export const SOCKET_SINCE = [0, 105];
// The first whose display change can stand in for a page's start options (--replace) rather than only add to them
const REPLACE_VERSION = [0, 94];

// What tells one install of a program from the next: the file the command runs and the package it belongs to (an upgrade
// of a checkout may change only that), with their times; null when it cannot be told
export async function fileStamp(command, { searchPath = process.env.PATH ?? '' } = {}) {
  const places = command.includes('/') ? [command] : searchPath.split(path.delimiter).filter(Boolean).map(dir => path.join(dir, command));
  for (const place of places) {
    const file = await fs.realpath(place).catch(() => null);
    if (!file) continue;
    const stamped = [file];
    for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) stamped.push(path.join(dir, 'package.json'));
    const times = await Promise.all(stamped.map(async one => {
      const stat = await fs.stat(one).catch(() => null);
      return stat && `${one} ${stat.mtimeMs} ${stat.size}`;
    }));
    return times.filter(Boolean).join('\n');
  }
  return null;
}

const parts = version => (/^\d+\.\d+/.test(version ?? '') ? version.split('.').map(Number) : null);
const atLeast = (version, [major, minor]) => {
  const [a, b] = parts(version);
  return a > major || (a === major && b >= minor);
};
// Whether a version ('0.58.1') is the given one ([0, 58]) or later; false for an unknown one
export const versionAtLeast = (version, since) => Boolean(parts(version)) && atLeast(version, since);
// The older of two versions, either of which may be unknown (null)
export function olderVersion(one, other) {
  const [a, b] = [parts(one), parts(other)];
  if (!a) return b ? other : null;
  if (!b) return one;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0) ? one : other;
  }
  return one;
}

// sleeve's synced lyrics behind the visualizer adapter, for one instance of the visualizer section; the
// contract is docs/specs/sleeve.md. Only the options set are passed, since an option given wins over the
// user's ~/.config/sleeve/style.css. route gives the server's sleeved while the audio relay follows it
// ({ url, socket, page }, AudioRelay.useSleeved), or null for the one here. sleevedVersion gives the version the
// sleeved the page loads from said in its hello (null until it has): with the relay that is the server's, which
// takes the `ctl display` changes and serves the page, so what is sent is gated on the older of it and the shell here.
export class SleeveVisualizer {
  constructor(settings, instance, { exec = run, route = () => null, sleevedVersion = () => null, versions = null, stamp = fileStamp } = {}) {
    this.settings = settings;
    this.instance = instance;
    this.exec = exec;
    this.route = route;
    this.sleevedVersion = sleevedVersion;
    this.versions = versions;
    this.stamp = stamp;
    // `sleeve --version` here, from prepare; null until then or without an answer
    this.version = null;
  }

  // The version every option is gated on
  get versionInUse() {
    return olderVersion(this.version, this.sleevedVersion());
  }

  // Each feature by the version that brought it. Without a known version the options that only change the look are
  // left out (an older sleeve would refuse them and the page would not start), and what is set otherwise goes as it is.
  known(since) {
    const version = this.versionInUse;
    return Boolean(version) && atLeast(version, since);
  }

  assumed(since) {
    const version = this.versionInUse;
    return !version || atLeast(version, since);
  }

  get layer() { return this.known(LAYER_VERSION); }
  get styled() { return this.known(STYLE_VERSION); }
  get nowStyled() { return this.known(NOW_STYLE_VERSION); }
  get layouts() { return this.assumed(LAYOUT_VERSION); }
  get noLyrics() { return this.assumed(NO_LYRICS_VERSION); }
  get textStyled() { return this.known(TEXT_STYLE_VERSION); }
  get lyricsLayer() { return this.known(LYRICS_BACKGROUND_VERSION); }
  get words() { return this.known(WORDS_VERSION); }
  get sungStyled() { return this.known(SUNG_STYLE_VERSION); }
  get wordEase() { return this.known(WORD_EASE_VERSION); }
  get wordLooks() { return this.known(WORD_LOOKS_VERSION); }
  // --lyrics-direction: an older sleeve refuses it, so its lyrics stay a column
  get directs() { return this.known(HORIZONTAL_SINCE); }
  get replaces() { return this.known(REPLACE_VERSION); }

  // A background as this sleeve takes it: the artist's picture before 0.110.0 is the cover, which an older sleeve shows
  pictureOf(background) {
    return typeof background === 'string' && !this.known(ARTIST_SINCE) ? background.replace(/^artist(?=@|$)/, 'cover') : background;
  }

  // The word effects this sleeve takes: an older one refuses a list holding a later effect. Without one left, none, so
  // that the ones before do not stay
  wordEffects(effects) {
    if (!effects || this.known(LATER_EFFECTS_SINCE)) return effects;
    return wordEffectsOf(effects).filter(name => !SLEEVE_LATER_EFFECTS.includes(name)).join(' ') || 'none';
  }

  // What the gates give now, to tell whether a version learned later changes what a page was started with
  get features() {
    return [this.layer, this.styled, this.nowStyled, this.layouts, this.noLyrics, this.textStyled, this.lyricsLayer, this.words, this.sungStyled, this.wordEase, this.wordLooks, this.replaces, this.directs, this.known(LATER_EFFECTS_SINCE), this.known(ARTIST_SINCE),
      ...SLEEVE_STYLE_SINCE.map(([, since]) => this.known(since))].join();
  }

  // now, nowPosition and lyricsArea as this sleeve takes them
  fitted({ now, nowPosition, lyricsArea } = {}) {
    return {
      now: now && !this.layouts ? OLDER_LAYOUT[now] ?? now : now,
      nowPosition: nowPosition && !this.layouts ? OLDER_LAYOUT[nowPosition] ?? nowPosition : nowPosition,
      lyricsArea: lyricsArea === SLEEVE_NO_LYRICS && !this.noLyrics ? null : lyricsArea
    };
  }

  title(monitor) {
    return `backdrop-visualizer-${monitor.name}-${this.instance.name}`;
  }

  // Nothing to build, since the shell is installed apart from backdrop, but an older sleeve would exit 2 on
  // the options it does not know, so that is reported here by name. Without an answer (not installed) the start
  // reports it.
  async prepare() {
    const version = await this.knownVersion();
    const { lyricsArea, nowArea, background, mapBelow } = this.instance.sleeve;
    if (this.version && !atLeast(this.version, LAYER_VERSION) && (lyricsArea || nowArea || background || mapBelow)) {
      throw new Error(`visualizer.sleeve areas, background and map_below need sleeve ${LAYER_VERSION.join('.')}.0 or later (found ${version})`);
    }
  }

  // `sleeve --version`, which takes about 0.4 s, or what it said before while its files are as they were then
  async knownVersion() {
    const stamp = this.versions ? await this.stamp(this.file) : null;
    const said = stamp && this.versions.get(this.file);
    if (said && said.stamp === stamp) {
      this.version = said.version;
      return said.version;
    }
    const version = await this.readVersion();
    if (stamp && this.version) this.versions.set(this.file, { stamp, version });
    return version;
  }

  // `sleeve --version` again, kept as this.version when it answers with one: also after an upgrade, which a new
  // sleeved's hello tells (remindSleeved). Returns what it said.
  async readVersion() {
    const version = await Promise.resolve().then(() => this.exec(this.file, ['--version'])).then(text => text.trim(), () => null);
    this.version = parts(version) ? version : null;
    return version;
  }

  mapsBelow(monitor, { width, height }) {
    const { mapBelow } = this.instance.sleeve;
    return mapBelow ?? (this.layer && width === monitor.width && height === monitor.height);
  }

  // The name `sleeve ctl display --instance` knows this window by, unique across monitors, and with this machine's
  // name on the server's sleeved, whose own pages may have the same monitor and instance
  pageName(monitor) {
    const page = this.route()?.page;
    return `${page ? `${page}-` : ''}${monitor.name}-${this.instance.name}`;
  }

  get file() {
    return this.instance.sleeve.command ?? 'sleeve';
  }

  // geometry is absolute in the root window: { x, y, width, height }
  // veil: what an `auto` background is now at full strength, when known
  command(monitor, { x, y, width, height }, veil = null) {
    const { lyricsAlign, lyricsDirection, lyricsWords, lyricsWordEase, lyricsWordEffects, nowArea, style, noSandbox, lyricsBackground } = this.instance.sleeve;
    const { now, nowPosition, lyricsArea } = this.fitted(this.instance.sleeve);
    const strength = veilStrength(this.instance.sleeve.background);
    const background = strength === null ? this.pictureOf(this.instance.sleeve.background) : scaleVeil(veil ?? DEFAULT_VEIL, strength);
    const url = this.route()?.url;
    const socket = this.route()?.socket;
    // The shell here takes the switch, whatever version the server's sleeved is
    const asksSocket = Boolean(url && socket && this.version && atLeast(this.version, SOCKET_SINCE));
    return {
      file: this.file,
      args: [
        'shell', '--managed', '--geometry', `${width}x${height}+${x}+${y}`,
        ...(url ? ['--url', url] : []),
        ...(asksSocket ? ['--socket', socket] : []),
        '--title', this.title(monitor), '--instance', this.pageName(monitor),
        ...(now ? ['--now', now] : []),
        ...(nowPosition ? ['--now-position', nowPosition] : []),
        ...(lyricsAlign ? ['--lyrics-align', lyricsAlign] : []),
        ...(this.directs && lyricsDirection ? ['--lyrics-direction', lyricsDirection] : []),
        ...(this.words && lyricsWords ? ['--lyrics-words', lyricsWords] : []),
        ...(this.wordEase && lyricsWordEase ? ['--lyrics-word-ease', lyricsWordEase] : []),
        ...(this.wordLooks && lyricsWordEffects ? ['--lyrics-word-effects', this.wordEffects(lyricsWordEffects)] : []),
        ...(lyricsArea ? ['--lyrics-area', lyricsArea] : []),
        ...(nowArea ? ['--now-area', nowArea] : []),
        ...(background ? ['--background', background] : []),
        ...(this.lyricsLayer && lyricsBackground ? ['--lyrics-background', this.pictureOf(lyricsBackground)] : []),
        ...(this.styled ? Object.entries(styleOf(style, this.styleNames())).map(([name, value]) => `--style=${name}=${value}`) : []),
        ...(this.mapsBelow(monitor, { width, height }) ? ['--map-below'] : []),
        ...(noSandbox ? ['--no-sandbox'] : [])
      ]
    };
  }

  // sleeve takes the colors behind its window whole, one JSON object a line, and picks its text colors from them
  colorLines(colors) {
    return colors?.background ? [`${JSON.stringify(colors)}\n`] : [];
  }

  // Which of the later --style names this sleeve takes (styleOf)
  styleNames() {
    return {
      now: this.nowStyled, text: this.textStyled, background: this.lyricsLayer, sung: this.sungStyled, word: this.wordLooks,
      // The names of SLEEVE_STYLE_SINCE this sleeve is known to take
      since: name => SLEEVE_STYLE_SINCE.every(([pattern, version]) => !pattern.test(name) || this.known(version))
    };
  }

  // `sleeve ctl display` for the running page: reset forgets earlier changes for it, back to its start options;
  // visible hides or shows it. look is the instance's sleeve settings to send, for those that changed.
  // A display change for the page on monitor as sleeved's `display` command takes it ({ instance, preset, ... }),
  // with only what this sleeve takes
  // replace: the look stands in for the page's start options and any earlier change, until a reset
  displayChange(monitor, { reset = false, replace = false, visible, look } = {}) {
    const fitted = this.fitted(look);
    const style = this.styled ? styleOf(look?.style, this.styleNames()) : {};
    return {
      instance: this.pageName(monitor),
      ...(reset ? { reset: true } : {}),
      ...(replace ? { replace: true } : {}),
      ...(fitted.now ? { preset: fitted.now } : {}),
      ...(fitted.nowPosition ? { position: fitted.nowPosition } : {}),
      ...(look?.lyricsAlign ? { align: look.lyricsAlign } : {}),
      ...(this.directs && look?.lyricsDirection ? { direction: look.lyricsDirection } : {}),
      ...(this.words && look?.lyricsWords ? { words: look.lyricsWords } : {}),
      ...(this.wordEase && look?.lyricsWordEase ? { wordEase: look.lyricsWordEase } : {}),
      ...(this.wordLooks && look?.lyricsWordEffects ? { wordEffects: this.wordEffects(look.lyricsWordEffects) } : {}),
      ...(fitted.lyricsArea ? { lyricsArea: fitted.lyricsArea } : {}),
      ...(look?.nowArea ? { nowArea: look.nowArea } : {}),
      ...(look?.background ? { background: this.pictureOf(look.background) } : {}),
      ...(this.lyricsLayer && look?.lyricsBackground ? { lyricsBackground: this.pictureOf(look.lyricsBackground) } : {}),
      ...(Object.keys(style).length ? { style } : {}),
      ...(visible === undefined ? {} : { visible })
    };
  }

  // The same change as `sleeve ctl display` (to the routed sleeved's socket with the audio relay)
  display(monitor, options = {}) {
    const change = this.displayChange(monitor, options);
    const socket = this.route()?.socket;
    const flags = [['preset', '--preset'], ['position', '--position'], ['align', '--align'], ['direction', '--direction'], ['words', '--words'], ['wordEase', '--word-ease'],
      ['wordEffects', '--word-effects'], ['lyricsArea', '--lyrics-area'], ['nowArea', '--now-area'], ['background', '--background'],
      ['lyricsBackground', '--lyrics-background']];
    return {
      file: this.file,
      args: [
        'ctl', ...(socket ? ['--socket', socket] : []), 'display', '--instance', change.instance,
        ...(change.reset ? ['--reset'] : []),
        ...(change.replace ? ['--replace'] : []),
        ...flags.flatMap(([key, flag]) => (change[key] ? [flag, change[key]] : [])),
        ...Object.entries(change.style ?? {}).map(([name, value]) => `--style=${name}=${value}`),
        ...(change.visible === undefined ? [] : [change.visible ? '--show' : '--hide'])
      ]
    };
  }
}

// The style names this sleeve takes, by name: --style NAME=VALUE once for each; an empty value drops a name an earlier change set. now: whether this
// sleeve takes the panel's names (NOW_STYLE_VERSION)
// names: which of the later names this sleeve takes ({ now, text, background, sung, word }, and since for the names of
// SLEEVE_STYLE_SINCE); the rest are left out
function styleOf(style, { now = true, text = true, background = true, sung = true, word = true, since = () => true } = {}) {
  const taken = name => (now || !NOW_STYLE_NAME.test(name)) && (text || !SLEEVE_TEXT_STYLE.test(name))
    && (background || !SLEEVE_BACKGROUND_STYLE.test(name)) && (sung || !SLEEVE_SUNG_STYLE.test(name)) && (word || !SLEEVE_WORD_STYLE.test(name))
    && since(name);
  // A lyric color from the wallpaper is not a value sleeve knows: the manager sends the color once it is worked out
  return Object.fromEntries(Object.entries(style ?? {}).filter(([name, value]) => taken(name) && value !== 'wallpaper'));
}
