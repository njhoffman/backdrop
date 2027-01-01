import { checkSetting } from '../config/schema.js';
import { execFile, spawn } from 'child_process';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { DisplayService } from '../services/DisplayService.js';
import { RatingService } from '../services/RatingService.js';
import { PRESET_NAME, VisualizerService } from '../services/VisualizerService.js';
import { describeWhen, IMAGE_TAGS, sameWhen, viewOf } from '../visualizer/autoRules.js';
import { DISPLAY_STATUSES, MODE_KINDS, describePlaylistFilter, getChosenMode, getModeHold, getPlaylistFilter, otherMode, randomOrder } from '../display/Playlist.js';
import { bounceState, bounces } from '../display/bounce.js';
import { readNextFilters, resolveNextFilters } from '../display/nextFilters.js';
import { matchFilters } from '../library/match.js';
import { thumbnailFor } from '../library/thumbnail.js';
import { describeNotification, escapeMarkup, notifyError } from '../utils/notify.js';
import { formatAdjustments, mediaJson } from '../utils/mediaView.js';
import { formatSetting } from '../utils/output.js';
import { enterWorkspace, workspaceName } from '../utils/workspace.js';
import { sendControl } from '../display/control.js';
import { strengthOf, withStrength } from '../visualizer/palette.js';
import { SETTING_COLORS, SETTING_STEPS, STEP_LIMITS, SWATCHES, moduleSettings, settingChange, settingShown, settingValue } from '../visualizer/moduleSettings.js';
import { styleFields } from '../visualizer/styleFields.js';
import { ANCHORS, MODULES, MODULE_FEATURES, PALETTE_PICKS, PROJECTM_TRAITS, SLEEVE_ALIGNS, SLEEVE_COVERS, SLEEVE_NOW, SLEEVE_POSITIONS, SLEEVE_LATER_EFFECTS, SLEEVE_WORD_EFFECTS, coverShown, wordEffectsOf, instanceLook, instanceRaw, LOOK_KEY, lookInstances, lookWallpaper, PRESET_KINDS, PRESET_KIND_WORDS, presetKind, presetsOf, presetSummary, mainLive, monitorLive, deepMerge } from '../visualizer/settings.js';
import { byLayout, LAYOUTS, presetLayout } from '../visualizer/layouts.js';
import { LOOK_PREFIX } from '../library/looks.js';
import { fontAbout, fontFace, installedFonts } from '../visualizer/fonts.js';
import { rateLook, ratingsOf } from '../visualizer/lookRatings.js';
import { RATINGS, pickRated, ratePreset, readRatings } from '../visualizer/presetRatings.js';
import { RANDOM_FROM, RANDOM_FROM_WORDS, RANDOM_CHOICES, randomModeOf, randomModes, randomName, randomThing, randomWords } from '../visualizer/random.js';
import { lyricLookChanges, lyricLookOf, lyricLooks } from '../visualizer/lyricLooks.js';
import { evenWords } from '../display/evening.js';
import { detailEntries, lookSections, mediaSections } from './details.js';
import { PERIOD_MODES, fixedPalette, paletteModes, readStyles, styleChanges, styleOf } from '../visualizer/paletteStyles.js';
import { presetChanges, presetOf, readPresets } from '../visualizer/galleryPresets.js';
import { regionAbout, regionMap } from '../visualizer/regions.js';
import { presetNames, presetPictures, projectmFolders, projectmPlaylists } from '../visualizer/projectmPresets.js';
import { projectmPresetPath } from '../visualizer/ProjectmVisualizer.js';
import { wallpapersOf } from '../display/wallpapers.js';
import { ARTIST_SINCE, CONTAINERS_SINCE, TEXT_STYLE_SINCE, LYRIC_GRADIENTS_SINCE, WORD_LOOKS_SINCE, PART_OPACITIES, PART_OPACITIES_SINCE, partFallback, partOpacity, SOFT_BACKINGS_SINCE, NOW_STYLE_SINCE, NOW_BACKGROUNDS, LYRICS_SHAPES, LYRICS_BLURS, LYRICS_HALOS, REGIONS, VEILS, choiceName, colorStops, regionOf, slotInstance, slotName, slotOn, slotsOf, veilOf } from '../visualizer/slots.js';
import { STYLE_KINDS, STYLE_KIND_HELP, backgroundStyle, hardToRead, readLyricStyles, setOf, styleSets, styleWords, stylesIn } from '../visualizer/styles.js';
import { readState } from '../display/state.js';
import { GLAVA_FEATURES, glavaAtLeast, readGlavaVersion } from '../visualizer/GlavaVisualizer.js';
import { pageSleeveVersion, readStyleDefaults, sleeveCommand } from '../visualizer/sleeveVersion.js';
import { LATER_EFFECTS_SINCE, versionAtLeast } from '../visualizer/SleeveVisualizer.js';
import { readWebInfo, webAddress } from '../web/info.js';

// Opens an address in the desktop's browser, without waiting for it
function openInBrowser(url) {
  const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

// Starts `backdrop web --open` on its own, so it serves after the menu closes and opens the page when it listens
function startWebServer() {
  const child = spawn(process.execPath, [ENTRY_POINT, 'web', '--open'], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

export { MENU_STYLES } from '../config/schema.js';
export const PANEL_THEME = fileURLToPath(new URL('../../share/rofi/backdrop-panel.rasi', import.meta.url));
export const FORK_THEME = fileURLToPath(new URL('../../share/rofi/backdrop-fork.rasi', import.meta.url));
// The banner for a preset without a screenshot yet, the shape of one, so the window keeps its size as the highlight moves
export const NO_SHOT = fileURLToPath(new URL('../../share/rofi/no-shot.png', import.meta.url));
// The banner for a button with no picture to come (random, only this folder) in a menu whose others have one
export const NO_PICTURE = fileURLToPath(new URL('../../share/rofi/no-picture.png', import.meta.url));

// The rofi fork's (njhoffman/rofi) build that has everything forkView uses: per-row details (nh.16), breadcrumbs (nh.17),
// per-row previews (nh.18), row steps (nh.22), disabled rows (nh.23), and details kept while the pointer is over a
// button (nh.31). An older build, or rofi itself, gets panelView.
export const FORK_SINCE = 31;
// The fork's build whose control socket rebuilds an open menu's widgets (layout, nh.42) and rebinds its keys (keys,
// nh.41): from it the kept rofi stays open for menus of every shape
export const LAYOUT_SINCE = 42;
// From nh.49 typing puts the buttons that start with the typed text first, the rest keeping the menu's order
// (-sort -sorting-method prefix); with nothing typed the order is the menu's, so a grid's buttons stay where they are
export const PREFIX_SORT_SINCE = 49;
// From nh.50 rofi runs -on-menu-closed once its window is gone (on any close, the deliberate ones too)
export const CLOSED_HOOK_SINCE = 50;
// From nh.51 a list can take several rows (-multi-select: Shift+Return checks one, Enter takes the checked ones). It
// is a flag rofi takes when it starts and would mark the rows of every menu a kept rofi draws, so a menu marked multi
// opens a rofi of its own, the kept one closed first and opened again for the next menu
export const MULTI_SELECT_SINCE = 51;
// From nh.57 the socket's multi command turns that on and off in an open rofi, and an accepted event ends the rows an
// Enter took, so such a menu is drawn in the kept rofi too
export const MULTI_KEPT_SINCE = 57;
// From nh.47 the kept rofi writes what is typed (-persist-events input), so a menu can answer it with rows of its own
// in the open window: a preset's name is typed there rather than in a text prompt of its own
export const INPUT_SINCE = 47;
// From nh.55 a kept rofi flashes the row picked with Enter or the mouse, and any other on its socket's flash command.
// nh.54 flashed too, but could carry it over to a button of the menu drawn next
export const FLASH_SINCE = 55;
// From nh.61 rofi scrolls a row at a time as the highlight passes the edge (-scroll-method 2), where by pages the next
// row would jump to the top, and shows the scrollbar, to scale, only while rows are out of sight
export const EDGE_SCROLL_SINCE = 61;
// rofi's name for /, which starts filtering a list menu (menu.filter)
const FILTER_KEY = 'slash';

// A word as GLib's shell parser (rofi's for hook commands) takes it: single quotes, a ' inside as '\''
const shellWord = text => `'${String(text).replace(/'/g, "'\\''")}'`;

// The kept rofi's -on-menu-closed hook bringing back the i3 workspaces the menu left (command, enterWorkspace's), only
// once the menu's process (pid) is gone: a backdrop SIGKILLed or crashed with the menu open, which rofi outlives just
// long enough (nh.43 closes it then). While the menu runs, a close is one of its own (a new theme, a text prompt, the
// end), and the menu restores the workspace itself when it ends.
export function closedHookArgs(command, pid = process.pid) {
  if (!command) return [];
  const script = 'kill -0 "$1" 2>/dev/null || exec i3-msg "$2"';
  return ['-on-menu-closed', ['sh', '-c', shellWord(script), 'backdrop-menu', String(pid), shellWord(command)].join(' ')];
}

// The fork's build number from `rofi -version` (its version ends in +nh.N), or 0 for any other rofi
export function rofiFork(output) {
  const match = /\+nh\.(\d+)/.exec(String(output ?? ''));
  return match ? Number(match[1]) : 0;
}

// The installed rofi's fork build (rofiFork), 0 when rofi is not the fork or cannot be run
export function readRofiFork() {
  return new Promise(resolve => {
    execFile('rofi', ['-version'], { timeout: 5000 }, (error, stdout) => resolve(error ? 0 : rofiFork(stdout)));
  });
}

// Speeds from 0.4 to 2, and steps of 0.1 either way (see stepMenu)
const SPEEDS = ['0.4', '0.5', '0.65', '0.75', '0.85', '1', '1.25', '1.5', '2', '-0.1', '+0.1'];
// Two rows of six: the slow speeds and 1, then the fast ones, the steps and bounce
const SPEED_COLUMNS = 6;
// +0.1 stops at the fastest button
const MAX_STEP_SPEED = 2;
const DIMS = ['0', '20', '40', '60', '+10', '-10'];

// What a button that opens or steps a setting says about it, as { about, text }: about is its details (markup), the value
// in force, then what the setting does, then how to step it, a line each; text is what it does alone, which the menu of
// its choices keeps in view (pickMenu, visualizerStep)
const faint = markup => `<span alpha="60%">${markup}</span>`;
// A description starts with a capital, but for a name written small
const capital = about => (/^(projectM|sleeve|http)/.test(about ?? '') ? about : sentence(about));
const sentence = text => text && `${text[0].toUpperCase()}${text.slice(1)}`;
const currently = value => `${faint('current')}  <b>${escapeMarkup(value)}</b>`;
export function setting(current, words) {
  // "What it does. Shift+H and Shift+L step it by 0.1. A note": the middle sentence goes on the last line
  const [, before, steps, after = ''] = /^([\s\S]*?)[.;]? ?(Shift\+H and Shift\+L .*?)(?:\. ([A-Z][\s\S]*)|\.?$)/.exec(words) ?? [null, words];
  const text = [before, after].filter(Boolean).map(sentence).join('. ');
  return { text, about: [currently(current), escapeMarkup(text), ...(steps ? [faint(escapeMarkup(steps))] : [])].filter(Boolean).join('\n') };
}

// Nerd Font glyphs (Font Awesome code points), as in the CLI's nerd symbol set. The star is the plain
// Unicode one: fonts without Nerd glyphs map U+F005 to something else entirely.
const ICONS = {
  keep: '★', skip: '', undo: '', prev: '', next: '', random: '',
  speed: '', dim: '', video: '', image: '', monitor: '',
  // Arrows both ways: forwards to the end, then backwards (U+F0EC, Font Awesome's exchange)
  bounce: '\u{f0ec}',
  // Font Awesome's tag and its list
  tag: '\u{f02b}', everything: '\u{f03a}', playlist: '\u{f0cb}',
  // Font Awesome's history (clock turning back)
  history: '\u{f1da}'
};

// Keys every menu answers besides its buttons': q closes the menu from anywhere, Tab opens the monitor picker
const QUIT_KEY = 'q';
// The details window's: the settings at their default too, or only the ones changed; and its rows
const VERBOSE_KEY = 'v';
const DETAIL_ROWS = 24;
const RANDOM_KEY = 'r';
const MONITOR_KEY = 'Tab';
// z opens the visualizer menu from the main one (while the wallpaper is off, next turns it on instead)
const VISUALIZER_KEY = 'z';
// o opens the web interface's Now playing page: the running `backdrop web`'s, or a new one started for it
const WEB_KEY = 'o';
// Steps how far the backgrounds are evened out, in customize
const EVEN_KEY = 'e';
const EVEN_STEPS = [0, 25, 50, 75, 100];
// Between the presets that are a visualizer only and the ones with lyrics
const KIND_KEY = 't';
// The list of the lyrics presets' layouts
const LAYOUT_KEY = 'g';
// t opens the playlist menu: the most used tags, one of which becomes the playlist
const PLAYLIST_KEY = 't';
const PLAYLIST_TAGS = 20;
// In the monitor picker (Tab): b turns backdrop off on the highlighted monitor, or on there again. The main menu has no
// room for it: a kept rofi binds 15 keys, and its 10 buttons take 10.
const OFF_KEY = 'b';
// In the playlist menu (t): r opens the history, what the monitor played lately, one of which plays again
const HISTORY_KEY = 'r';
const HISTORY_PLAYS = 15;
const ENTRY_POINT = fileURLToPath(new URL('../index.js', import.meta.url));
// In the load menu: delete a preset saved in the config
const DELETE_KEY = 'x';
// In the load menu: show the preset under the cursor in full
const INSPECT_KEY = 'i';

// Font Awesome glyphs for the visualizer menu: power, image, list, cube, adjust, volume, arrows, brush, undo, save
export const VISUALIZER_ICONS = {
  power: '\uf011', wallpaper: '\uf03e', preset: '\uf07c', module: '\uf1b2', opacity: '\uf042', amplify: '\uf028',
  position: '\uf047', colors: '\uf1fc', reset: '\uf0e2', save: '\uf0c7', instance: '\uf001', fps: '\uf0e4', duration: '\uf017',
  auto: '\uf0d0', prefer: '\uf0ec', customize: '\uf1de', look: '\uf03a', rule: '\uf0e7', view: '\uf2d2', lyrics: '\uf130',
  music: '\uf001', image: '\uf1c5', veil: '\uf0c2', projectm: '\uf0eb', glava: '\uf080',
  next: '\uf051', previous: '\uf048', lock: '\uf023', monitor: '\uf108',
  // One per kind of setting, so alike buttons look alike: every color, tint and glow the paintbrush (colors), sizes and
  // widths a pair of arrows outward, times and speeds a clock (duration), switches a toggle, text and fonts a letter,
  // corners, edges, shapes and masks a square, blurs and backings a cloud (veil), effects a wand (auto)
  random: '\uf074', even: '\uf042',
  size: '\uf065', toggle: '\uf205', text: '\uf031', shape: '\uf0c8'
};

// The icon for a setting by its name (a field's id or a module setting's), so alike settings share one; the first
// kind that matches wins (a glow's color is a color, a text's size a size), null for none
const ICON_KINDS = [
  [/colou?r|tint|glow|gradient|swatch|pulse/, 'colors'],
  [/opacity|alpha|strength|transparen|see-through/, 'opacity'],
  [/size|scale|width|height|spacing|gap|padding|margin|lift|swell|amplify|bars|radius|spread|count$/, 'size'],
  [/corner|edge|shape|mask|falloff|border|outline/, 'shape'],
  [/blur|backing|veil|scrim|shadow|halo|plate|vignette|background|behind|smoke/, 'veil'],
  [/font|weight|case|style|text|title|letter/, 'text'],
  [/fade|ease|time|duration|speed|period|spin|count|decay|rate|fps|frame/, 'duration'],
  [/position|align|anchor|direction|tilt|region|place|center|rotat/, 'position'],
  [/effect|particle|beat/, 'auto']
];
export function kindIcon(name, fallback = null) {
  const words = String(name).toLowerCase().replace(/_/g, ' ');
  const kind = ICON_KINDS.find(([pattern]) => pattern.test(words))?.[1];
  return kind ? VISUALIZER_ICONS[kind] : fallback;
}

// Gives the buttons without a key a letter of their name, else another free one, while rofi has bindings left (the
// fork binds BACK_KEY - 1 at most, the menu's own keys among them); a button with key: null keeps none
export function keyed(entries, reserved = [QUIT_KEY], most = BACK_KEY - 1) {
  const taken = new Set([...reserved, ...NAV_KEYS, ...entries.map(entry => entry.key).filter(Boolean)]);
  let left = most - new Set([...reserved, ...entries.map(entry => entry.key).filter(Boolean)]).size;
  return entries.map(entry => {
    if (entry.key || entry.key === null || left <= 0) return entry;
    const name = String(entry.caption ?? entry.label).toLowerCase();
    const letter = [...name, ...'abcdefgimnoprstuvwxyz0123456789'].find(char => /[a-z0-9]/.test(char) && !taken.has(char));
    if (!letter) return entry;
    taken.add(letter);
    left -= 1;
    return { ...entry, key: letter };
  });
}

// The monitor load preset starts on: the one under the pointer when every monitor has a preset of its own, else none (all)
const ownTarget = (state, monitor) => {
  const own = state.visualizer?.monitorPresets ?? {};
  const names = (state.monitors ?? []).map(item => item.name);
  return names.includes(monitor) && names.every(name => own[name] !== undefined) ? monitor : null;
};

// What the visualizer menu's save keeps, from state: the look on the monitor under the pointer (monitor) when it has
// changes, else the first other look that has: the one for every monitor, then each monitor's own preset in order. With
// none changed, the pointer's. own is the monitor's own preset when the look is one, target that monitor.
export function savingLook(state, monitor) {
  const visualizer = state.visualizer ?? {};
  const live = visualizer.live ?? {};
  const main = { saving: { preset: visualizer.preset ?? null, live: mainLive(live) ?? {}, ...stylesIn(visualizer) }, own: null, target: null };
  const ownLook = item => ({ saving: { preset: item.preset, live: monitorLive(live, item.name) ?? {}, ...stylesIn(visualizer), monitor: item.name }, own: item.preset, target: item.name });
  const monitors = state.monitors ?? [];
  const pointer = monitors.find(item => item.name === monitor);
  const first = pointer?.preset ? ownLook(pointer) : { ...main, target: monitor };
  const others = [...(pointer?.preset ? [main] : []), ...monitors.filter(item => item.preset && item.name !== monitor).map(ownLook)];
  const changed = look => Object.keys(look.saving.live).length > 0;
  const look = [first, ...others].find(changed) ?? first;
  return { ...look, target: look.target ?? monitor, unsaved: changed(look) };
}

// The look's wallpaper in words: disabled, the user's own playlist, or a wallpaper preset's name
function wallpaperWords(value) {
  return value === false ? 'disabled' : value === true || value === undefined ? 'my playlist' : value;
}

// A slot's icon in customize
function slotIcon(slot) {
  return slot.engine === 'glava' ? VISUALIZER_ICONS.glava : slot.slot === 'veil' ? VISUALIZER_ICONS.veil : slot.slot === 'lyrics' ? VISUALIZER_ICONS.lyrics : VISUALIZER_ICONS.projectm;
}

// The small line under a slot that shows: the veil's name, the lyrics' panel, or what draws where
function slotDetail(slot, look) {
  if (slot.slot === 'veil') return veilOf(look.sleeve);
  if (slot.slot === 'lyrics') return look.sleeve?.now === 'lyrics' ? 'lyrics only' : `panel ${look.sleeve?.now}`;
  const where = regionOf(look.rect) ?? (look.rect ? 'own area' : look.anchor);
  return slot.engine === 'projectm' ? where : `${look.module} · ${where}`;
}

// A sleeve slot's added instance with sleeve settings laid over its own
function deepMergeSleeve(instance, sleeve) {
  return { ...instance, sleeve: { ...instance.sleeve, ...sleeve } };
}

// A visualizer menu's title: the path to it, until rofi can show it as breadcrumbs
export function crumbs(...parts) {
  return ['visualizer', ...parts].join('  ›  ');
}

const VIEW_WORDS = { screensaver: 'screensaver', desktop: 'desktop', empty: 'empty workspace' };
// save auto's one lyrics button: its values and the rule conditions each gives (lines only: no word times)
const LYRICS_CHOICES = {
  none: { words: 'no lyrics', when: { lyrics: false } },
  timed: { words: 'timed (lines or words)', when: { lyrics: true } },
  lines: { words: 'lines only', when: { lyrics: true, words: false } },
  words: { words: 'word times', when: { lyrics: true, words: true } }
};
const MONITOR_WORDS = { primary: 'primary monitor', secondary: 'secondary monitor' };

// What each customize slot holds, for its details
const SLOT_ABOUT = {
  veil: "sleeve's page behind the visualizer: a tint from the wallpaper, or the song's cover, blurred, moving or sharp",
  lyrics: "the song's synced lyrics and the song panel (title, artist, cover, progress), from sleeve",
  projectm: "projectM's MilkDrop presets, changing as they go"
};
const GLAVA_ABOUT = 'a GLava visualizer: bars, graph, radial, circle, wave, vu, halo or waterfall, in a region of the monitor';

// The veils, for their details
const VEIL_ABOUT = {
  disabled: 'no veil: the wallpaper shows through as it is',
  'follows brightness': 'a veil as dark or light as the wallpaper needs for the visualizer to stand out',
  muting: 'a neutral veil over a vivid wallpaper, a tint of its hue over a muted one',
  'neutral shade': 'a gray shade, as strong as the wallpaper\'s brightness needs, with none of its hue',
  'rich tint': 'a deeper, more colorful tint of the wallpaper\'s hue, as strong as its brightness needs',
  'complement tint': 'a tint of the hue opposite the wallpaper\'s, which calms its colors',
  adaptive: 'the wallpaper\'s hue over a dark wallpaper, going neutral as it gets brighter, its strength following',
  'deep shade': 'darker than follows brightness throughout, for busy or bright wallpapers',
  'gentle shade': 'lighter than follows brightness, keeping more of the wallpaper',
  'light shade': 'a fixed light black shade', dark: 'a fixed dark shade', black: 'nearly black',
  'cover blurred': "the song's cover, blurred, filling the monitor",
  'cover sharp': "the song's cover itself, sharp and still",
  'cover swirl': 'two copies of the cover turning opposite ways, their colors mixing',
  'cover flow': 'the blurred cover warping slowly',
  'cover slow-swirl': 'the swirl turning once a minute, calmer',
  'cover sunamu': "Sunamu's background: two copies of the cover, heavily blurred, turning slowly; an even, drifting wash",
  'cover sunamu-tinted': "Sunamu's background in one rich tone of the cover's dark accent",
  'cover soft': 'soft patches of the cover\'s colors with edges that keep forming; the liveliest blurred look',
  'cover soft-tinted': 'the soft look in one rich tone of the cover\'s dark accent',
  'cover offset': "Sunamu's background with the second copy half a turn behind, for stronger colors where they meet",
  'cover vivid': "Sunamu's background with the colors pushed richer, for pale covers",
  'artist blurred': 'a wide picture of the artist, blurred, filling the monitor; the cover when there is none',
  'artist sharp': 'a wide picture of the artist itself, sharp and still; the cover when there is none',
  'artist swirl': 'two copies of a picture of the artist turning opposite ways; the cover when there is none',
  'artist flow': 'a blurred picture of the artist warping slowly; the cover when there is none',
  'cover sharp-tinted': "unblurred copies turning evenly in the cover's dark accent: its shapes, faint, in deep fields",
  'cover collage': 'unblurred bright copies: a busy, patterned collage of the cover; better as a screensaver',
  'cover collage-tinted': 'the collage calmed toward one tone of the cover',
  'cover duotone': 'unblurred copies in a fixed steel blue',
  'cover focus-pull': 'the turning cover coming into focus and melting into color again, every 40 s (sleeve 0.116+)',
  'cover focus-trade': 'two copies trading focus: one sharpens as the other melts (sleeve 0.116+)',
  'cover sharp-over-soft': 'a sharp copy turning over a soft one, deep and contrasty (sleeve 0.116+)',
  'cover sharp-in-haze': 'a sharp copy showing faintly through the light of a soft one (sleeve 0.116+)',
  'cover sharp-in-shadow': 'a sharp copy lit and shaded by a soft one; the darkest of them (sleeve 0.116+)',
  'cover bokeh': 'a sharp copy with the lights of a soft one glowing over it (sleeve 0.116+)',
  'cover focus-rim': 'sharp around the edges, soft in the middle under the lyrics (sleeve 0.116+)',
  'cover focus-lens': 'sharp in the middle, soft around it; better with the lyrics to a side (sleeve 0.116+)',
  'cover focus-sweep': 'a band of focus drifting across the soft cover (sleeve 0.116+)',
  'cover develop': "each song's cover developing like a photograph, from its colors to sharp in 15 s (sleeve 0.116+)"
};

// The choices of the pick menus, for their details: by the menu's name, then the value
const PICK_ABOUT = {
  // GLava's own palette (glava 1.24, drift 1.31), over the fixed colors
  'palette mode': {
    off: 'the colors as they are piped: the gradient between the first two', height: 'a gradient along each bar through every color',
    spectrum: 'each bar a color by its place from low to high', level: 'each bar one color, by how high it is',
    cycle: 'every bar the same color, moving through them once a period', hue: 'the height gradient with its hue turned round once a period',
    drift: 'every bar the same color, easing to a new random one each period',
    flow: 'the colors moving along the bars, once through them a period', pulse: 'every bar one color, from the first with no bass to the last at full bass',
    channels: 'the left channel in the first half of the colors, the right in the second'
  },
  layout: {
    lyrics: 'no panel: the lyrics alone', minimal: 'the title and artist, small', full: 'the cover, title, artist, album and progress',
    card: 'a card with the cover and the title', strip: 'one line across the monitor with the cover and progress'
  },
  module: {
    bars: 'bars rising with each band', graph: 'a filled graph of the spectrum', radial: 'bars around a circle',
    circle: 'a ring that swells with the sound', wave: 'the waveform as a line',
    vu: 'left and right VU meters, dials or LED ladders (glava 1.34)',
    halo: 'particles rising off a ring, bright with the spectrum, over drifting smoke (glava 1.42)',
    waterfall: 'the history of the sound scrolling away, bright where it was loud (glava 1.58)'
  },
  cover: {
    blurred: 'the cover blurred and dimmed', flow: 'the blurred cover warping slowly', swirl: 'two copies turning opposite ways',
    sharp: 'the cover itself, sharp and still'
  },
  'word style': {
    fill: 'a sweep of color through each word as it is sung', word: 'each word lit whole as it starts: easiest to read at a glance',
    pop: 'each word lit whole, the one being sung lifting and brightening', underline: 'the line keeps its color and a bar sweeps under it',
    none: 'whole lines only, even where the lyrics time each word'
  },
  'word ease': {
    linear: 'the fill moves at an even pace', 'ease-out': 'quick at first, then slowing to the end of the word',
    'ease-in-out': 'slow at both ends of the word', steps: 'a jump every two letters'
  }
};

// The icon of a pick menu's choices, by its name; the rest (panel, align, position, region) are places
// What each word effect does, as sleeve's README says (0.77.0)
const WORD_EFFECT_ABOUT = {
  pulse: 'the word flashes to the word color with a glow as it starts, then settles to the sung color',
  ripple: 'an echo of the word in the word color spreads out from it and fades',
  wave: 'the word\'s letters rise and settle one after another while it is sung',
  swell: 'a word held long grows while it is held; a quick one does not',
  spotlight: 'the other lines dim and blur, and the line\'s other words dim while one is sung (the costliest on a weak GPU)',
  bounce: 'a ball hops over the line, landing on each word as it starts',
  rise: 'the words still to come sit lower and fainter, and rise into place as each starts',
  trail: 'the words just sung keep a glow that fades after them',
  flicker: 'the word catches like a neon tube as it starts',
  jitter: 'the word shakes while it is sung',
  type: 'the words come in as they are sung; with the ease steps, letter by letter as if typed',
  focus: 'lines blur the further they are from the one sung'
};
const PICK_ICONS = {
  module: 'module', 'palette mode': 'colors', style: 'colors', layout: 'module', cover: 'module', 'lyrics background': 'veil', 'text color': 'colors', 'sung color': 'colors',
  'coming color': 'colors', 'line color': 'colors', 'word color': 'colors', 'word glow': 'lyrics', 'word size': 'lyrics', 'word lift': 'lyrics', 'panel size': 'lyrics', 'panel margin': 'position', edge: 'veil', corners: 'veil', 'text size': 'lyrics', glow: 'lyrics', 'sung glow': 'lyrics', 'word style': 'lyrics', 'word ease': 'duration'
};

// The palette picks, for their details
const PICK_WORDS = { vivid: 'its most vivid colors', dominant: 'the colors most of it has', complement: 'colors opposite its own, to stand out' };

// A preset's details after its name: what it looks like, what it is made of, dimmed, and whether it has a screenshot yet.
// Its notes and how its cover moves only with full (the inspection, i): on the fork Shift+I shows them
function presetAbout(name, info, { full = false } = {}) {
  const lines = [escapeMarkup(info.description ?? info.summary ?? '')];
  if (info.description && info.summary) lines.push(`<span alpha="70%">${escapeMarkup(info.summary)}</span>`);
  if (full && info.animation) lines.push(faint(escapeMarkup(info.animation)));
  if (full) lines.push(...(info.details ?? []).map(escapeMarkup));
  if (!info.shot) lines.push(`<span alpha="70%">${escapeMarkup(name === null ? 'No screenshot of no preset' : 'No screenshot yet')}</span>`);
  return lines.join('\n');
}

// The choice a step moves to from current in a list: the next or the one before, stopping at the ends; an unknown
// current starts from the first
function stepChoice(list, current, delta) {
  const index = list.indexOf(current);
  if (index === -1) return list[0];
  return list[Math.max(0, Math.min(list.length - 1, index + delta))];
}
const AUTO_VIEWS = Object.keys(VIEW_WORDS);
const AUTO_VIEW_WORDS = VIEW_WORDS;


// The style variables behind the song panel's text and cover menus, and how many of a list a look sets, for their buttons
const PANEL_TEXT_STYLES = ['text-scale', 'color', 'color-dim', 'glow', 'weight', 'title-weight', 'halo', 'halo-size', 'font', 'letter-spacing'].map(name => `--now-${name}`);
const PANEL_COVER_STYLES = ['cover-scale', 'art', 'cover-radius', 'cover-shadow', 'cover-spin'].map(name => `--now-${name}`);
function setCount(style, names) {
  const count = names.filter(name => style[name] !== undefined).length;
  return count ? `${count} set` : 'default';
}

// What a monitor shows in a few words: off, its own preset (by hand, or the automatic preset's), or as all
function monitorWords(state, monitor) {
  if (monitor.off) return 'off';
  const byHand = state.visualizer?.monitorPresets?.[monitor.name];
  const byAuto = state.visualizer?.autoMonitorPresets?.[monitor.name];
  return byHand ?? (byAuto ? `${byAuto} (auto)` : 'as all');
}

// Every monitor's, for the monitors button: "DP-0 still, HDMI-0 as all"
function monitorsWords(state) {
  return (state.monitors ?? []).map(monitor => `${monitor.name} ${monitorWords(state, monitor)}`).join(', ');
}

// What the automatic preset saw and picked, as message lines: the preset, the rule that matched, and the moment
export function autoLines(auto) {
  const field = (name, value) => `${name}  <b>${escapeMarkup(value)}</b>`;
  const lines = [field('auto preset', auto.preset ?? 'choosing')];
  if (auto.preset) lines.push(field('because', auto.reason ?? 'a rule in visualizer.auto.rules'));
  const moment = auto.moment;
  if (moment) {
    const lyrics = moment.lyrics === true ? 'timed lyrics' : moment.lyrics === false ? 'no timed lyrics' : 'lyrics unknown';
    const image = moment.image?.length ? `${moment.prefer ?? auto.prefer} ${moment.image.join(', ')}` : `${moment.prefer ?? auto.prefer}, not sampled`;
    const music = moment.music === true ? 'music playing' : moment.music === false ? 'silent' : null;
    lines.push(field('saw', [VIEW_WORDS[viewOf(moment.view)] ?? moment.view, lyrics, music, image].filter(Boolean).join('  ·  ')));
  }
  const own = Object.entries(auto.monitors ?? {});
  if (own.length) lines.push(field('apart', own.map(([monitor, name]) => `${name} on ${monitor}`).join(', ')));
  if (auto.held) lines.push(field('held', `${auto.held} (kept in load, until the next song or view)`));
  return lines;
}
const OPACITIES = ['0.2', '0.4', '0.6', '0.8', '1', '-0.1', '+0.1'];
const AMPLIFIES = ['100', '150', '200', '300', '400', '500', '-50', '+50'];
const FPS_STEPS = ['15', '24', '30', '45', '60', '-5', '+5'];
const BLOOM_STEPS = ['0', '20', '40', '60', '80', '-10', '+10'];

// A color as a dot in menu markup
const dot = color => `<span foreground="${color}">\u25cf</span>`;
const LAVFI_BARS = ['24', '32', '48', '64', '96', '128', '-8', '+8'];
// The rows a long list (the projectM presets) shows at once
const LIST_ROWS = 12;
const UNIT_STEPS = ['0', '0.25', '0.5', '0.75', '1', '-0.1', '+0.1'];
const SCALE_STEPS = ['0.25', '0.5', '0.75', '1', '-0.1', '+0.1'];
const BLEND_STEPS = ['0', '1', '3', '5', '10', '-1', '+1'];
const PRESET_DURATIONS = ['10', '20', '30', '60', '120', '-10', '+10'];
// palette.period's steps, seconds
const PALETTE_PERIODS = ['5', '10', '30', '60', '120', '-5', '+5'];

// The colors the daemon last sent an instance, as #rrggbb: GLava's values, or sleeve's background and the picture's
// main colors ({ background, main: [{ color, share }] })
export function sentShades(sent) {
  return Object.values(sent).flatMap(value => (Array.isArray(value) ? value.map(item => item?.color) : [value]))
    .filter(value => typeof value === 'string').map(value => value.slice(0, 7));
}

// A step value applied to current: an absolute value, or +/- a step, kept within min and max
export function stepValue(value, current, { min = -Infinity, max = Infinity, digits = 2 } = {}) {
  const next = /^[+-]/.test(value) ? current + Number(value) : Number(value);
  const factor = 10 ** digits;
  return Math.min(max, Math.max(min, Math.round(next * factor) / factor));
}

// Asks for a line of text with rofi; resolves to it, or null when dismissed or empty. With choices (lines to pick
// from, or to start typing from) it resolves to { text, picked }, picked telling a listed line from typed text.
export function askText(extraArgs = [], spawnProcess = spawn) {
  return (prompt, message, choices = null) => new Promise((resolve, reject) => {
    const listed = Array.isArray(choices);
    const child = spawnProcess('rofi', ['-dmenu', '-p', prompt, ...(message ? ['-mesg', message] : []), ...(listed ? ['-i', '-format', 'i s'] : []), ...extraArgs],
      { stdio: ['pipe', 'pipe', 'ignore'] });
    // Ended with the menu, like runRofi's: a prompt left open holds the keyboard
    openRofis.add(child);
    child.on('close', () => openRofis.delete(child));
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.on('error', error => reject(error.code === 'ENOENT' ? new Error('rofi is not installed') : error));
    child.on('close', code => {
      const line = output.replace(/\n$/, '');
      if (code !== 0 || !line.trim()) return resolve(null);
      if (!listed) return resolve(line.trim());
      // -format 'i s': the line's index (-1 for typed text), a space, the text
      const [, index, text] = line.match(/^(-?\d+) ([\s\S]*)$/) ?? [null, '-1', line];
      return resolve(text.trim() ? { text: text.trim(), picked: Number(index) >= 0 } : null);
    });
    child.stdin.end(listed ? choices.map(choice => `${choice}\n`).join('') : '');
  });
}

// The main menu is a fixed grid of this many columns, so buttons and their keys never move
const MAIN_COLUMNS = 5;

// The fork's exit codes: a click on a breadcrumb (the theme's action, kb-custom-17), and a step down or up (Shift+H
// and Shift+L, kb-custom-18 and -19, with the highlighted row's index); menu keys use kb-custom-1 to -16
const CRUMB_EXIT = 26;
const STEP_DOWN_EXIT = 27;
const STEP_UP_EXIT = 28;
const MAX_KEYS = 16;
// h j k l move through the grid like the arrows (rofi's row keys keep their defaults too), so no menu binds them; on
// the fork Shift+H and Shift+L step the highlighted button's setting (kb-custom-18 and -19, exits 27 and 28)
const NAV_KEYS = ['h', 'j', 'k', 'l'];
const NAV_ARGS = ['-kb-row-left', 'Control+Page_Up,h', '-kb-row-right', 'Control+Page_Down,l',
  '-kb-row-up', 'Up,Control+p,Control+P,k', '-kb-row-down', 'Down,Control+n,j'];
// Shift+I opens the details window (MenuCommand.detailsMenu)
const INSPECT_EXIT = 29;
const STEP_ARGS = ['-kb-custom-18', 'H', '-kb-custom-19', 'L', '-kb-custom-20', 'I'];
// A menu that takes typed text (nh.47's menu.input) moves with the arrows only and steps nothing, so every letter types
const TYPING_NAV_ARGS = ['-kb-row-left', 'Control+Page_Up', '-kb-row-right', 'Control+Page_Down',
  '-kb-row-up', 'Up,Control+p,Control+P', '-kb-row-down', 'Down,Control+n'];
const TYPING_STEP_ARGS = ['-kb-custom-18', '', '-kb-custom-19', '', '-kb-custom-20', ''];

// Runs rofi -dmenu on the given input and resolves to the picked index, { key } for one of keys, or null
// when dismissed. -format i returns the index, so labels never have to be parsed back; -no-custom rejects
// typed text. keys are bound to kb-custom-1.., which make rofi exit with 10..; Tab moves between entries
// by default, so it is unbound first. A single click runs an entry: rofi's default selects on click and
// accepts on double click. With fork, -format 'i v' adds the value of what closed the menu: the crumb clicked
// ({ crumb }) or the row step ({ step, index }).
function keyArgsFor(keys, { fork = false, most = MAX_KEYS, typing = false } = {}) {
  if (keys.length > most) throw new Error(`A menu binds at most ${most} keys, not ${keys.length}`);
  const taken = keys.filter(key => NAV_KEYS.includes(key));
  if (taken.length) throw new Error(`${taken.join(', ')} move through the menu and cannot be a button's key`);
  const keyArgs = ['-me-select-entry', '', '-me-accept-entry', 'MousePrimary', ...(typing ? TYPING_NAV_ARGS : NAV_ARGS),
    ...(fork ? (typing ? TYPING_STEP_ARGS : STEP_ARGS) : []),
    ...keys.flatMap((key, index) => [`-kb-custom-${index + 1}`, key])];
  if (keys.includes('Tab')) keyArgs.unshift('-kb-element-next', '');
  return keyArgs;
}

// The rofi processes runRofi and askText have open, ended with the menu when it is killed (MenuCommand.onSignal)
export const openRofis = new Set();

// With multi, Enter resolves to { checked } with the indexes of the rows checked (the highlighted one when none is)
function runRofi(args, input, spawnProcess, keys = [], { fork = false, multi = false } = {}) {
  const keyArgs = keyArgsFor(keys, { fork });
  return new Promise((resolve, reject) => {
    const child = spawnProcess('rofi', ['-dmenu', '-i', '-no-custom', '-format', fork ? 'i v' : 'i', ...keyArgs, ...args],
      { stdio: ['pipe', 'pipe', 'ignore'] });
    openRofis.add(child);
    child.on('close', () => openRofis.delete(child));
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.on('error', error => reject(error.code === 'ENOENT' ? new Error('rofi is not installed') : error));
    child.on('close', code => {
      const [first = '', value = ''] = output.replace(/\n$/, '').split(' ');
      const index = /^\d+$/.test(first) ? Number(first) : null;
      // rofi exits 1 when dismissed with Escape
      if (code === 1) resolve(null);
      else if (fork && code === CRUMB_EXIT && /^\d+$/.test(value)) resolve({ crumb: Number(value) });
      else if (fork && (code === STEP_DOWN_EXIT || code === STEP_UP_EXIT) && index !== null) resolve({ step: code === STEP_UP_EXIT ? 1 : -1, index });
      else if (fork && code === INSPECT_EXIT) resolve({ inspect: index });
      // rofi prints the entry under the cursor with a key too, for a key acting on it (the preset menu's inspect)
      else if (code >= 10 && code < 10 + keys.length) resolve(index !== null ? { key: keys[code - 10], index } : { key: keys[code - 10] });
      else if (code === 0 && multi) resolve({ checked: output.split('\n').map(line => line.split(' ')[0]).filter(first => /^\d+$/.test(first)).map(Number) });
      else if (code === 0 && index !== null) resolve(index);
      else reject(new Error(`rofi exited with code ${code}`));
    });
    child.stdin.end(input);
  });
}

// A menu's title: its own, else the path to it
function menuTitle(menu) {
  return menu.title ?? (menu.path ? menu.path.join('  ›  ') : menu.prompt);
}

// Keys to bind for a menu: its buttons' keys, then the menu-wide ones
export function menuKeys(menu) {
  return [...new Set([...menu.entries.map(entry => entry.key).filter(Boolean), ...(menu.keys ?? [])])];
}

// A button that does something in a grid of looks to pick (tool: random, randomize, the monitor) has a color of its own in
// the panel themes: rofi's urgent state, which backdrop uses for nothing else
function toolArgs(menu) {
  const tools = menu.entries.flatMap((entry, index) => (entry.tool ? [index] : []));
  return tools.length ? ['-u', tools.join(',')] : [];
}

function activeArgs(menu) {
  const active = menu.entries.flatMap((entry, index) => (entry.active ? [index] : []));
  return [...(active.length ? ['-a', active.join(',')] : []), ...(Number.isInteger(menu.selected) ? ['-selected-row', String(menu.selected)] : [])];
}

// A rasi string literal
function rasiString(text) {
  return `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// A rasi string literal holding Pango markup. rasi rejects a string holding a line break or a quoted part,
// escaped or not, so lines are joined with its \n escape, the markup can use only attribute-free tags
// such as <b>, and quotes and backslashes in the text become entities.
function rasiMarkup(text) {
  const escaped = String(text).replace(/\\/g, '&#92;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  return `"${escaped.replace(/\n/g, '\\n')}"`;
}

// Text without its Pango markup, for the minimal view, whose rows are plain (a color's swatch keeps its glyphs)
const plainText = text => String(text).replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// A color as Pango markup: a dot for one color, and for a gradient blocks colored along its stops (width blocks)
const hexRgb = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
function stopAt(stops, t) {
  const at = t * (stops.length - 1);
  const index = Math.min(Math.floor(at), stops.length - 2);
  const [from, to] = [hexRgb(stops[index]), hexRgb(stops[index + 1])];
  return `#${from.map((channel, i) => Math.round(channel + (to[i] - channel) * (at - index)).toString(16).padStart(2, '0')).join('')}`;
}
export function colorSwatch(value, width = 4) {
  const stops = colorStops(value);
  if (!stops) return null;
  if (stops.length === 1) return `<span foreground="${stops[0]}">\u25cf</span>`;
  return Array.from({ length: width }, (_, i) => `<span foreground="${stopAt(stops, i / (width - 1))}">\u2588</span>`).join('');
}

// One line per entry, icon and key first, under the item's summary; the status goes last in the message
export function minimalView(extraArgs = [], spawnProcess = spawn) {
  return menu => {
    const message = [menu.message, menu.status?.join('  ·  ')].filter(Boolean).join('\n');
    const input = menu.entries.map(entry => [entry.icon && plainText(entry.icon), entry.key, entry.label, entry.detail && `- ${entry.detail}`].filter(Boolean).join('  ')).join('\n');
    return runRofi([
      '-p', menu.prompt, ...(message ? ['-mesg', message] : []), ...activeArgs(menu), ...extraArgs
    ], `${input}\n`, spawnProcess, menuKeys(menu));
  };
}

// Buttons per row at most in submenus
const PANEL_COLUMNS = 7;

// A button's markup: a large icon over its key (dimmed) and caption, then a small dimmed detail line when it has one.
// A button with an image (drawn by rofi as the entry's icon) has no glyph line. Highlighted buttons have a bold
// caption, and ones that do not apply to the item are drawn faded. The icon is markup itself (a glyph, or a
// colored swatch span), so it is not escaped.
function buttonMarkup(entry, { faded = true } = {}) {
  // A row written whole (the details window's)
  if (entry.markup) return entry.markup.replace(/\|/g, '¦');
  const clean = text => escapeMarkup(text).replace(/\|/g, '¦');
  const caption = clean(entry.caption ?? entry.label);
  const key = entry.key ? `<span alpha="55%">${escapeMarkup(entry.key)}</span>  ` : '';
  // No glyph line for an entry with a picture, or one that leaves out its icon (plain: one line, the fork's preset names);
  // an inline icon goes before the caption at its size, so the button stays one line
  const inline = Boolean(entry.inlineIcon && entry.icon);
  const glyph = entry.image || entry.icon === null || inline ? '' : `<span font_size="x-large">${entry.icon || ' '}</span>\n`;
  const detail = entry.detail ? `\n<span font_size="small" alpha="70%">${clean(entry.detail)}</span>` : '';
  const text = `${glyph}${inline ? `${entry.icon}  ` : ''}${key}${entry.active ? `<b>${caption}</b>` : caption}${detail}`;
  return entry.disabled && faded ? `<span alpha="35%">${text}</span>` : text;
}

// An entry's markup with its image as rofi's icon (a row option: \0icon\x1f<path>)
function buttonRow(entry) {
  return entry.image ? `${buttonMarkup(entry)}\0icon\x1f${entry.image}` : buttonMarkup(entry);
}

// How large rofi draws entry images: a 16:9 screenshot comes out 112x63
const IMAGE_SIZE = '112px';
// The banner's height with banner: 'tall', for a 16:9 picture across the window's 728 px: padding is half of it
const TALL_BANNER = '205px';

// Text for a row option of the fork (\0name\x1fvalue): rows are split on |, and options on \0 and \x1f
function rowText(text) {
  return String(text).replace(/\|/g, '¦').replace(/[\0\x1f]/g, '');
}

// A menu's grid. One too long for the screen says how many rows show at once (menu.rows), and rofi scrolls the rest.
function gridOf(menu) {
  const all = Math.ceil(menu.entries.length / Math.min(menu.columns ?? PANEL_COLUMNS, menu.most ?? PANEL_COLUMNS));
  return { lines: Math.min(all, menu.rows ?? all), columns: Math.ceil(menu.entries.length / all) };
}

// The details for a button: its full label in bold and what it says about itself (markup), then the menu's own text,
// dimmed; padded to lines, so every button's details take the same height and the window stays still
function detailsMarkup(entry, message, lines = 0) {
  const about = capital(entry.about ?? defaultAbout(entry));
  const own = `<b>${escapeMarkup(entry.label.replace(/ ▸$/, ''))}</b>${about ? `  ${about}` : ''}`;
  // Line by line, each of the message's dimmed on its own, so cutting it short leaves no tag open
  const all = [...own.split('\n'), ...(message ? message.split('\n').map(line => `<span alpha="60%">${line}</span>`) : [])];
  const shown = lines ? all.slice(0, lines) : all;
  return [...shown, ...Array(Math.max(0, lines - shown.length)).fill('')].join('\n');
}

// What a button without its own about says: its value (detail, or a caption other than its label), that Enter opens its
// choices (a label ending in ▸), and that Shift+H and Shift+L step it
function defaultAbout(entry) {
  const name = entry.label.replace(/ ▸$/, '');
  const value = entry.detail ?? (entry.caption && entry.caption !== name ? entry.caption : null);
  const parts = [
    ...(value ? [currently(value)] : []),
    ...(entry.label.endsWith(' ▸') ? ['Enter opens its choices'] : []),
    ...(entry.step && !entry.disabled ? ['Shift+H and Shift+L step it'] : [])
  ];
  return parts.join('  ·  ');
}

// A button as the fork's row: its markup, then its details, the picture to show while it is highlighted, and whether
// it is disabled. No \0step: rofi gives a row with one Left, Right and the wheel, which stay for moving through the grid
// (with multi, entry.checked starts it checked)
function forkRow(entry, { details, preview, multi = false, info = null }) {
  const options = [['details', details], ...(info ? [['info', info]] : []), ...(preview ? [['preview', preview]] : []), ...(entry.image ? [['icon', entry.image]] : []),
    ...(entry.disabled ? [['disabled', 'true']] : []), ...(entry.active ? [['active', 'true']] : []), ...(entry.tool ? [['urgent', 'true']] : []), ...(multi && entry.checked ? [['selected', 'true']] : [])];
  return `${buttonMarkup(entry, { faded: false })}\0${options.map(([name, value]) => `${name}\x1f${rowText(value)}`).join('\x1f')}`;
}

// What rofi knows a button by across draws (its info): its menu and its key, or its label without one, so a flash goes
// on when the button's caption changes and ends when another menu is drawn
const rowInfo = (menu, entry) => `${(menu.ids ?? menu.path ?? [menuTitle(menu)]).join('/')}/${entry.key ?? entry.label}`;

// How many lines the details take at least, to fit most buttons without the window growing
const DETAILS_LINES = 4;
const DETAILS_MAX = 8;

// The panel on the rofi fork (FORK_THEME): as panelView, but the info box shows the highlighted button's details
// (detailsMarkup) with the menu's message under them, the path to the menu is a breadcrumb a click goes back along
// ({ crumb }), the status is a line under it, disabled buttons are rofi's, and buttons with a step change with Left
// and Right ({ step, index }). A menu whose buttons have pictures of their own (entry.preview, a preset's screenshot)
// shows the highlighted one's as its banner, for those without the menu's (menu.preview) or NO_PICTURE, so the window
// keeps its size; else the banner is the item's picture.
export function forkView(extraArgs = [], spawnProcess = spawn, theme = FORK_THEME, { persist = false, relayout = false, prefixSort = false, inputEvents = false, multiSelect = false, multiKept = false, flash = false, edgeScroll = false, closedHook = () => [], connect, socketPath, resignal } = {}) {
  const keptRofi = persist ? new KeptRofi({ spawnProcess, connect, socketPath, resignal }) : null;
  const view = menu => {
    // A menu taking several rows opens a rofi of its own (MULTI_SELECT_SINCE), drawn as one not kept, unless the kept
    // one can take them (MULTI_KEPT_SINCE)
    const multi = Boolean(multiSelect && menu.multi);
    const ownRofi = multi && !(multiKept && relayout);
    if (ownRofi) keptRofi?.close();
    const kept = ownRofi ? null : keptRofi;
    const { lines, columns } = gridOf(menu);
    const images = menu.entries.some(entry => entry.image);
    // Lines a button takes: its glyph (unless every one leaves it out), key and caption, and its detail line
    const glyphs = menu.entries.some(entry => entry.icon !== null && !entry.inlineIcon);
    const height = (glyphs ? 3 : 1) + (menu.entries.some(entry => entry.detail) ? 1 : 0) - (images && menu.entries.every(entry => entry.image) ? 1 : 0);
    const pictures = menu.entries.some(entry => entry.preview);
    const message = menu.message?.trim() ? menu.message : null;
    // The details take the lines of the longest, up to DETAILS_MAX: one longer is cut short rather than the window growing
    const detailLines = Math.min(DETAILS_MAX, Math.max(DETAILS_LINES, ...menu.entries.map(entry => detailsMarkup(entry, message).split('\n').length)));
    // Typed text reaches rofi only through an entry, which a kept rofi adds by its layout (nh.42): for a menu that
    // answers it (menu.input, nh.47's input events) or one rofi filters (menu.typing)
    const typing = Boolean(kept && ((inputEvents && menu.input) || (relayout && menu.typing)));
    const flashes = Boolean(kept && flash);
    const rowsOf = () => menu.entries.map(entry => forkRow(entry, {
      multi,
      info: flashes ? rowInfo(menu, entry) : null,
      details: detailsMarkup(entry, message, detailLines),
      preview: pictures ? entry.preview ?? menu.preview ?? NO_PICTURE : null
    }));
    const rows = rowsOf();
    const path = (menu.path ?? [menuTitle(menu)]).map(part => String(part).replace(/\//g, '∕')).join('/');
    // The banner: the highlighted button's picture (the preview widget), the item's (box-banner, tall for a 16:9 one), or
    // none; the item's picture itself is not part of the layout
    const bannerKind = pictures ? 'pictures' : menu.preview ? (menu.banner === 'tall' ? 'tall' : 'banner') : 'none';
    // The layout, every part set each time: a layout sent to an open rofi adds to the ones before (forkLayout)
    const layout = {
      eh: height, icons: images,
      rasi: [
        // A scrollbar says there are rows out of sight: rofi shows it, to scale, only while some are (EDGE_SCROLL_SINCE),
        // those menu.rows leaves out or those a window taller than the screen does
        `listview { columns: ${columns}; lines: ${lines}; scrollbar: ${edgeScroll}; spacing: ${menu.list ? 1 : 8}px; }`,
        `element-icon { size: ${IMAGE_SIZE}; }`,
        // Buttons are centered, the details window's rows begin at the left
        `element-text { horizontal-align: ${menu.list ? 0 : 0.5}; }`,
        `element { padding: ${menu.list ? '1px 6px' : '4px'}; background-color: ${menu.list ? 'transparent' : '@background-alt'}; }`,
        // Its rows have colors of their own, which the buttons' bright highlight would drown
        `element selected.normal { background-color: ${menu.list ? '#3b4454' : '@selected'}; }`,
        `mainbox { children: [ ${[...(BANNER_WIDGET[bannerKind] ? [BANNER_WIDGET[bannerKind]] : []), 'inputbar', 'info', 'listview'].map(name => `"${name}"`).join(', ')} ]; }`,
        `box-banner { padding: ${bannerKind === 'tall' ? TALL_BANNER : BANNER_PADDING} 0px; }`,
        // The theme has no entry: a menu that takes typed text (menu.input, or filtering: menu.typing) shows one under the
        // breadcrumb
        typing
          ? `inputbar { children: [ "breadcrumb", "entry", "textbox-status" ]; } entry { placeholder: ${rasiString(menu.placeholder ?? 'type')}; }`
          : 'inputbar { children: [ "breadcrumb", "textbox-status" ]; }'
      ]
    };
    const status = `textbox-status { content: ${rasiMarkup(menu.status?.join('  ·  ') || ' ')}; }`;
    const picture = bannerKind === 'banner' || bannerKind === 'tall' ? `box-banner { background-image: url(${rasiString(menu.preview)}, width); }` : null;
    // What rofi takes when it opens: the theme and the config's own arguments, and the layout
    const base = ['-markup-rows', '-sep', '|', ...(prefixSort ? ['-sort', '-sorting-method', 'prefix'] : []), ...(edgeScroll ? ['-scroll-method', '2'] : []),
      ...(kept && inputEvents ? ['-persist-events', 'input'] : []), ...(kept ? closedHook() : []), '-theme', theme, ...extraArgs];
    const fixed = [...base, '-eh', String(height), ...(images ? ['-show-icons'] : []), ...layout.rasi.flatMap(rasi => ['-theme-str', rasi])];
    const live = ['-theme-str', status, ...(picture ? ['-theme-str', picture] : []), '-breadcrumb', path, '-p', menuTitle(menu),
      ...(Number.isInteger(menu.selected) ? ['-selected-row', String(menu.selected)] : [])];
    const keys = menuKeys(menu);
    if (!kept) return runRofi([...fixed, ...live, ...(multi ? ['-multi-select'] : [])], rows.join('|'), spawnProcess, keys, { fork: true, multi });
    // A menu that answers typing (menu.input) changes its entries in place for the typed text, and is drawn again
    const onInput = inputEvents && menu.input ? text => ({ selected: menu.input(text), rows: rowsOf() }) : null;
    // The button a key of its own picks, which rofi cannot know: none for a key of the menu's, or a disabled button's
    const buttonOf = flashes ? key => menu.entries.findIndex(entry => entry.key === key && !entry.disabled) : null;
    return kept.draw({ fixed, live, rows, keys, base: relayout ? base : null, layout, onInput, typing, buttonOf, multi,
      update: { prompt: menuTitle(menu), path, status, picture, selected: menu.selected } });
  };
  // Whether menus can take typed text in the open window (menu.input), and be filtered by it (menu.typing)
  view.typing = Boolean(keptRofi && inputEvents);
  view.filters = Boolean(keptRofi && relayout);
  // Whether a menu can take several rows (menu.multi)
  view.multi = Boolean(multiSelect);
  // Closes a kept rofi: before another window takes the keyboard (a text prompt), and when the menu ends
  view.close = () => keptRofi?.close();
  return view;
}

// The widget each banner kind shows above the rest, and box-banner's padding as the theme has it
const BANNER_WIDGET = { pictures: 'preview', banner: 'box-banner', tall: 'box-banner', none: null };
const BANNER_PADDING = '100px';

// A layout as the fork's `layout` command takes it: the buttons' height and icons, then the rest of the theme
export function forkLayout({ eh, icons, rasi }) {
  return [`configuration { show-icons: ${icons}; eh: ${eh}; }`, ...rasi].join(' ');
}

// A menu's keys as the fork's `keys` command takes it, the whole set: kb-custom-1.. take the menu's keys, the rest none,
// and Tab moves between buttons unless the menu binds it
// The row and step keys are named every time, since a binding left out goes back to its startup keys, which are the
// typing ones in a rofi started for a menu that takes typed text
export function forkKeys(keys, { typing = false } = {}) {
  const custom = Array.from({ length: BACK_KEY - 1 }, (_, index) => `kb-custom-${index + 1}=${keys[index] ?? ''}`);
  const pairs = args => Array.from({ length: args.length / 2 }, (_, index) => `${args[2 * index].slice(1)}=${args[2 * index + 1]}`);
  const moves = pairs([...(typing ? TYPING_NAV_ARGS : NAV_ARGS), ...(typing ? TYPING_STEP_ARGS : STEP_ARGS)]);
  return ['keys', ...custom, `kb-element-next=${keys.includes('Tab') ? '' : 'Tab'}`, ...moves].join(' ');
}

// In a kept rofi, Escape is the last key a menu may bind (kb-custom-16): an event that goes back, not an exit, so the
// menu it goes back to is drawn in the same window. Control+g still closes it, as rofi's cancel.
const BACK_KEY = MAX_KEYS;

// The signals that end a menu with its kept rofi
const KEPT_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'];
const MENU_SIGNALS = KEPT_SIGNALS;

// Socket rows are one line each: a line break in a button's markup or details goes as Pango's character reference
const socketRow = row => row.replace(/\r?\n/g, '&#10;');

// The fork's rofi kept open (-persist, -control-socket) across the menus drawn in it: a menu of the same shape (what
// rofi fixes on opening: the grid, the buttons' height and icons, the banner, the theme and the keys) replaces the
// rows, prompt, path, status and banner picture of the open one over the socket, with no new window; one of another
// shape closes it and opens a new one. Each event resolves the menu being drawn, as runRofi's exits do; one that comes
// while no menu is drawn (an action running) is dropped, since it was meant for the rows shown before.
export class KeptRofi {
  constructor({ spawnProcess = spawn, connect = socketPath => net.createConnection(socketPath), socketPath,
    resignal = signal => process.kill(process.pid, signal) } = {}) {
    this.spawnProcess = spawnProcess;
    this.connect = connect;
    this.socketPath = socketPath ?? path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), `backdrop-menu-${process.pid}.sock`);
    this.run = null;
    this.onExit = () => this.close();
    // rofi outlives a menu ended by a signal, and with Escape taken it would hold the keyboard until Control+g (it
    // goes on when its stdout's reader is gone): closed first, then the signal is raised again for its usual end
    this.onSignal = signal => {
      this.close();
      resignal(signal);
    };
  }

  // base: with the fork's layout and keys commands (LAYOUT_SINCE), what only a new rofi can change (the theme and the
  // config's arguments), so a menu of another layout or keys is drawn in the open one too; null without them
  // multi: Enter takes every row checked ({ checked }), turned on and off over the socket (MULTI_KEPT_SINCE)
  // buttonOf: the index of the button a key picks (-1 for none), flashed as it is picked (FLASH_SINCE); null without
  draw({ fixed, live, rows, keys, update, base = null, layout = null, onInput = null, typing = Boolean(onInput), buttonOf = null, multi = false }) {
    const shape = JSON.stringify(base ? [base] : [fixed, keys, typing]);
    const reuse = this.run && this.run.shape === shape;
    keyArgsFor(keys, { fork: true, most: BACK_KEY - 1 });
    if (!reuse) {
      this.close();
      this.start(shape, [...fixed, ...live, ...(multi ? ['-multi-select'] : [])], rows.join('|'), keys, typing);
      this.run.layout = JSON.stringify(layout);
      this.run.multi = multi;
    }
    const { run } = this;
    const multiChanged = multi !== run.multi;
    run.multi = multi;
    run.checked = [];
    // What is typed from now on is this menu's
    run.onInput = onInput;
    run.buttonOf = buttonOf;
    const drawn = new Promise((resolve, reject) => { run.waiting = { resolve, reject }; });
    if (reuse) {
      const changed = base && JSON.stringify(layout) !== run.layout;
      const rekeyed = base && (JSON.stringify(keys) !== JSON.stringify(run.keys) || typing !== run.typing);
      run.typing = typing;
      run.layout = JSON.stringify(layout);
      // Events from now on are for this menu's keys
      run.keys = keys;
      this.send(run, [
        `prompt ${update.prompt.replace(/\\/g, '\\\\')}`,
        `breadcrumb ${update.path}`,
        `theme ${update.status}`,
        ...(update.picture ? [`theme ${update.picture}`] : []),
        ...(rekeyed ? [forkKeys(keys, { typing })] : []),
        ...(multiChanged ? [`multi ${multi ? 'on' : 'off'}`] : []),
        // The rows before the layout: rofi makes its first rows from the ones it has, and does not place their text again
        // when that changes, so a button's three lines would leave the details window's first rows cut off
        `rows ${rows.length}`, ...rows.map(socketRow),
        ...(changed ? [`layout ${forkLayout(layout)}`] : []),
        ...(Number.isInteger(update.selected) ? [`select ${update.selected}`] : [])
      ]);
    }
    return drawn;
  }

  start(shape, args, input, keys, typing = false) {
    const keyArgs = keyArgsFor(keys, { fork: true, most: BACK_KEY - 1, typing });
    const child = this.spawnProcess('rofi', ['-dmenu', '-i', '-no-custom', '-format', 'i v', '-persist', '-control-socket', this.socketPath,
      '-kb-cancel', 'Control+g,Control+bracketleft', `-kb-custom-${BACK_KEY}`, 'Escape', ...keyArgs, ...args], { stdio: ['pipe', 'pipe', 'ignore'] });
    const run = { child, shape, keys, typing, waiting: null, socket: null, buffer: '' };
    this.run = run;
    process.once('exit', this.onExit);
    for (const signal of KEPT_SIGNALS) process.once(signal, this.onSignal);
    const settle = (how, value) => {
      const { waiting } = run;
      run.waiting = null;
      waiting?.[how](value);
    };
    child.stdout.on('data', chunk => {
      run.buffer += chunk;
      let at;
      while ((at = run.buffer.indexOf('\n')) !== -1) {
        const line = run.buffer.slice(0, at);
        run.buffer = run.buffer.slice(at + 1);
        if (line.startsWith('input\t')) {
          this.answerInput(run, line.slice('input\t'.length));
          continue;
        }
        // The rows an Enter took, then how many they were
        if (run.multi && line.startsWith('accepted\t')) {
          settle('resolve', { checked: run.checked });
          run.checked = [];
          continue;
        }
        const picked = keptEvent(line, run.keys);
        if (picked === undefined) continue;
        if (run.multi && Number.isInteger(picked)) {
          run.checked.push(picked);
          continue;
        }
        const button = run.waiting && picked?.key ? run.buttonOf?.(picked.key) ?? -1 : -1;
        if (button >= 0) this.send(run, [`flash ${button}`]);
        settle('resolve', picked);
      }
    });
    child.on('error', error => settle('reject', error.code === 'ENOENT' ? new Error('rofi is not installed') : error));
    child.on('close', code => {
      if (this.run === run) this.drop();
      // Closed with Control+g (exit 1) is a dismissal, as Escape is in a rofi that is not kept
      if (code === 1) settle('resolve', null);
      else settle('reject', new Error(`rofi exited with code ${code}`));
    });
    child.stdin.end(input);
  }

  // Typed text (nh.47's input event) for a menu that answers it: its rows again, the one it names highlighted
  answerInput(run, text) {
    if (!run.onInput || !run.waiting) return;
    const { rows, selected } = run.onInput(text);
    this.send(run, [`rows ${rows.length}`, ...rows.map(socketRow), ...(Number.isInteger(selected) ? [`select ${selected}`] : [])]);
  }

  // Commands for the open rofi; the socket is opened on the first, once rofi has drawn a menu and made it
  send(run, lines) {
    if (!run.socket) {
      run.socket = this.connect(this.socketPath);
      run.socket.on('error', error => {
        const { waiting } = run;
        run.waiting = null;
        waiting?.reject(new Error(`Cannot update the open menu: ${error.message}`));
      });
    }
    run.socket.write(`${lines.join('\n')}\n`);
  }

  drop() {
    const { run } = this;
    this.run = null;
    process.removeListener('exit', this.onExit);
    for (const signal of KEPT_SIGNALS) process.removeListener(signal, this.onSignal);
    run?.socket?.destroy();
    return run;
  }

  close() {
    const run = this.drop();
    if (!run) return;
    run.child.kill('SIGTERM');
    // A menu still drawn when it is closed is dismissed
    const { waiting } = run;
    run.waiting = null;
    waiting?.resolve(null);
  }
}

// What a kept rofi's event line ("event<TAB>index value") picks, as runRofi resolves an exit; undefined for one
// backdrop does not use (a row's own step: its rows carry none)
export function keptEvent(line, keys) {
  const [event, rest = ''] = line.split('\t');
  const [first = '', value = ''] = rest.split(' ');
  const index = /^\d+$/.test(first) ? Number(first) : null;
  if (event === 'accept') return index ?? undefined;
  const custom = /^kb-custom-(\d+)$/.exec(event);
  if (!custom) return undefined;
  const number = Number(custom[1]);
  if (number === BACK_KEY) return null;
  if (number === 17) return /^\d+$/.test(value) ? { crumb: Number(value) } : undefined;
  if (number === 18 || number === 19) return index !== null ? { step: number === 19 ? 1 : -1, index } : undefined;
  if (number === 20) return { inspect: index };
  const key = keys[number - 1];
  if (!key) return undefined;
  return index !== null ? { key, index } : { key };
}

// A grid of buttons under a preview banner, titled with the item's file name, with the item's details and
// the menu's status side by side. Entries hold a line break, so they are separated by | instead; three
// lines of height fit the large icon and caption.
export function panelView(extraArgs = [], spawnProcess = spawn, theme = PANEL_THEME) {
  return menu => {
    const { lines, columns } = gridOf(menu);
    const images = menu.entries.some(entry => entry.image);
    // A glyph or image, the key and caption, and a detail line when any button has one
    const height = 3 + (menu.entries.some(entry => entry.detail) ? 1 : 0) - (images && menu.entries.every(entry => entry.image) ? 1 : 0);
    return runRofi([
      '-markup-rows', '-sep', '|', '-eh', String(height), '-theme', theme,
      ...(images ? ['-show-icons', '-theme-str', `element-icon { size: ${IMAGE_SIZE}; }`] : []),
      '-theme-str', `listview { columns: ${columns}; lines: ${lines}; }`,
      '-theme-str', `textbox-status { content: ${rasiMarkup(menu.status?.join('\n') || ' ')}; }`,
      ...(menu.preview ? ['-theme-str', `preview { background-image: url(${rasiString(menu.preview)}, width); }`] : []),
      ...(menu.banner === 'tall' ? ['-theme-str', `preview { padding: ${TALL_BANNER} 0px; }`] : []),
      '-p', menuTitle(menu), '-mesg', menu.message || ' ', ...activeArgs(menu), ...toolArgs(menu), ...extraArgs
    ], menu.entries.map(buttonRow).join('|'), spawnProcess, menuKeys(menu));
  };
}

// A rofi menu over the playback and rating commands for the monitor under the pointer (or --monitor).
// It stays open after each action until q, or Escape on the main menu; Escape in a submenu goes back.
// --random/--no-random and --query/--tag/--keywords/--where are stored like next's (see nextFilters.js), apply to
// next and to the advance after skip, and are shown beside the item's details. With i3 the menu
// shows an empty workspace (menu.workspace) while open, so the wallpaper is in full view.
// An action's result is the menu's next state ({ quit }, { monitor }), so a service's own result is dropped, except
// for the playlist warnings of a rating (RatingService), which attempt() shows
async function done(action) {
  const { warnings } = (await action) ?? {};
  return warnings?.length ? { warnings } : {};
}

// Menus are built as { prompt, title, message, status, preview, banner ('tall' for a 16:9 preview), selected (the row
// to start on), entries: [{ icon, image (a picture for the panel's button), label, caption, detail (a small line
// under it), key, active, disabled }], keys } and drawn by a view, which resolves to an entry index, { key, index }
// (index: the entry under the cursor) or null.
// How long a menu is open before it reads sleeve's version for the details window
const READ_AHEAD_MS = 300;

// Why a monitor shows no wallpaper, from the daemon's state: part says what turns it on again ('monitor' after `stop -m`,
// 'retry' for one given up on, 'wallpaper' when it is off everywhere), held what has to end first (then part is null)
function offReason(state, target) {
  if (target?.off) return { part: 'monitor', about: `backdrop is off on ${target.name}: turns it on again` };
  if (state?.wallpaper === false || !target) return { part: 'wallpaper', about: 'the wallpaper is off: turns it on again' };
  if (target.given_up) return { part: 'retry', about: 'the wallpaper kept failing here and was given up: tries it again now' };
  if (state?.load?.level === 'off') return { part: null, held: 'until the system load falls' };
  if (state?.visualizer?.hidesWallpaper || target.preset) return { part: null, held: 'while the preset hides it' };
  return { part: 'wallpaper', about: 'the wallpaper is off: turns it on again' };
}

export class MenuCommand {
  constructor(config, database, logger, {
    display, rating, view, thumbnail = thumbnailFor, workspace = enterWorkspace, ask, control = sendControl,
    resignal = signal => process.kill(process.pid, signal),
    openUrl = openInBrowser, startWeb = startWebServer, webInfo = runtimeDir => readWebInfo(runtimeDir), rofiVersion = readRofiFork, fork,
    sleeveVersion = null,
    // sleeve's own default of each style variable (`sleeve styles --json`, from sleeve 0.102.0), given its version
    sleeveDefaults = null,
    // sleeve's styles of the lyric text given its version (styles.js), null before 0.118.0
    lyricStyles = null,
    // The installed glava's version, read once when a GLava instance's menu opens: bloom needs 1.34
    glavaVersion = () => readGlavaVersion((file, args) => new Promise((resolve, reject) => execFile(file, args, { timeout: 5000 }, (error, stdout) => (error ? reject(error) : resolve(stdout))))),
    // The color styles it draws (paletteStyles.js), and its gallery's presets (galleryPresets.js)
    glavaStyles = readStyles,
    glavaPresets = readPresets,
    // Read the config file's visualizer section again before each visualizer change: the menu stays open (the kept
    // rofi), and a preset saved meanwhile, here or on the web page, must be known (tests that set it in memory: false)
    reloadVisualizer = true
  } = {}) {
    this.reloadVisualizer = reloadVisualizer;
    this.resignal = resignal;
    this.readGlavaVersion = glavaVersion;
    this.readStyles = glavaStyles;
    this.readPresets = glavaPresets;
    // The sleeve version the pages take options by (the configured sleeve's, or the older of it and a relay server's
    // sleeved), read once when the lyrics slot opens: its word options need 0.67.0 to 0.69.0
    this.readSleeveVersion = sleeveVersion ?? (() => pageSleeveVersion(this.config.get().visualizer ?? {}, this.config.get().paths?.runtime));
    this.sleeveVersion = undefined;
    this.readSleeveDefaults = sleeveDefaults ?? (version => readStyleDefaults(sleeveCommand(this.config.get().visualizer ?? {}), version));
    this.sleeveDefaults = null;
    this.readLyricStyles = lyricStyles ?? (version => readLyricStyles(sleeveCommand(this.config.get().visualizer ?? {}), version));
    this.lyricStyles = null;
    // The font families installed, read with the two
    this.fonts = null;
    // The rofi fork's build (rofiFork), read when the menu opens: from FORK_SINCE the panel is forkView
    this.rofiVersion = rofiVersion;
    // fork: whether the menus are built for the fork's view (details, previews, steps), for an injected view
    this.forkOption = fork;
    this.fork = false;
    this.forkBuild = 0;
    // The menus open (show), the crumb clicked to go back to, and the button last highlighted in each menu
    this.stack = [];
    // customize's target: null for the look on every monitor, or a monitor with a preset of its own, whose instances'
    // changes go out as NAME@MONITOR (lookOptions, targetName); keyed says the last look read was that monitor's
    this.customTarget = null;
    this.customKeyed = false;
    this.unwindTo = null;
    this.selection = new Map();
    this.opened = null;
    this.openUrl = openUrl;
    this.startWeb = startWeb;
    this.webInfo = webInfo;
    this.config = config;
    // A text prompt is a rofi of its own, which cannot take the keyboard while the menu's kept rofi has it
    const asking = ask ?? askText(config.get().menu?.rofi_args ?? []);
    this.ask = (...args) => {
      this.closeView();
      return asking(...args);
    };
    this.sendControl = control;
    this.database = database;
    this.logger = logger;
    // The services the CLI's commands print for; the menu shows their results by drawing itself again
    this.display = display ?? new DisplayService({ config, database, logger });
    this.rating = rating ?? new RatingService({ config, database, logger, control: this.display.control });
    this.view = view;
    this.thumbnail = thumbnail;
    this.workspace = workspace;
  }

  get control() {
    return this.display.control;
  }

  // Made on first use, from the display's control and the injected sendControl
  get visualizer() {
    this.visualizerService ??= new VisualizerService({ config: this.config, logger: this.logger, control: this.control, send: this.sendControl, reload: this.reloadVisualizer });
    return this.visualizerService;
  }

  style(requested) {
    return checkSetting('menu.style', requested ?? this.config.get().menu?.style ?? 'panel');
  }

  viewFor(style) {
    if (this.view) return this.view;
    const args = this.config.get().menu?.rofi_args ?? [];
    if (style !== 'panel') return minimalView(args);
    // On the fork one rofi stays open while the menus drawn in it keep its shape (forkView's persist)
    return this.fork
      ? forkView(args, spawn, FORK_THEME, {
        persist: true, relayout: this.forkBuild >= LAYOUT_SINCE, prefixSort: this.forkBuild >= PREFIX_SORT_SINCE, inputEvents: this.forkBuild >= INPUT_SINCE,
        multiSelect: this.forkBuild >= MULTI_SELECT_SINCE, multiKept: this.forkBuild >= MULTI_KEPT_SINCE, flash: this.forkBuild >= FLASH_SINCE,
        edgeScroll: this.forkBuild >= EDGE_SCROLL_SINCE,
        // The workspace the menu left, read on each new rofi: a monitor change closes it and enters another
        closedHook: () => (this.forkBuild >= CLOSED_HOOK_SINCE ? closedHookArgs(this.leaving?.command) : [])
      })
      : panelView(args);
  }

  // Closes the menus' kept rofi, if the view keeps one
  closeView() {
    (this.current?.show ?? this.view)?.close?.();
  }

  // Each menu resolves to { quit: true }, { monitor } to retarget, or {} to show the main menu again.
  // Opened from a keybinding there is no terminal to read an error from, so errors are sent as
  // notifications. A failed action leaves the menu open; failing to read what plays closes it, since
  // every redraw would fail the same way.
  async open(options = {}) {
    let monitor;
    let leave;
    let enter;
    try {
      const style = this.style(options.style);
      const workspace = workspaceName(this.config.get().menu?.workspace);
      // The filters are checked here, so a mistyped query fails before the menu opens or is stored
      matchFilters(this.database, options);
      this.forkBuild = this.forkOption === undefined && !this.view && style === 'panel' ? await this.rofiVersion() : 0;
      this.fork = this.forkOption ?? this.forkBuild >= FORK_SINCE;
      this.current = { style, show: this.viewFor(style) };
      monitor = (await this.control.targetMonitor(options.monitor)).name;
      await resolveNextFilters(this.config.get().paths.runtime, options, { persist: true });
      // In screensaver mode the screen already shows nothing but the wallpaper
      const saver = (await readState(this.config.get().paths.runtime).catch(() => null))?.screensaver?.active;
      enter = target => this.workspace(saver ? null : workspace, target, { logger: this.logger });
      leave = await enter(monitor);
      this.leaving = leave;
    } catch (error) {
      await notifyError(error.message, { logger: this.logger });
      throw error;
    }
    // Killed while open (a keybinding pressed again, a session ending), the menu would leave the empty workspace focused
    // and a rofi holding the keyboard: rofi is ended and the workspace given back first, then the signal raised again.
    // Taken over a kept rofi's own handlers too, whose raised signal finds this one waiting and so ends nothing early.
    let ending = false;
    const onSignal = signal => {
      if (ending) return;
      ending = true;
      for (const child of openRofis) child.kill('SIGTERM');
      this.closeView();
      const restored = this.leaving ?? leave;
      Promise.resolve(restored?.()).catch(() => {}).finally(() => {
        for (const name of MENU_SIGNALS) process.off(name, onSignal);
        this.resignal(signal);
      });
    };
    for (const name of MENU_SIGNALS) process.on(name, onSignal);
    const callOff = this.readAhead();
    try {
      // `backdrop menu visualizer`: only the visualizer menu, closed by Escape
      if (options.page === 'visualizer') {
        try {
          await this.visualizerMenu(monitor);
        } catch (error) {
          await notifyError(error.message, { logger: this.logger });
          throw error;
        }
        return;
      }
      for (;;) {
        let result;
        try {
          result = await this.mainMenu(monitor);
        } catch (error) {
          await notifyError(error.message, { logger: this.logger });
          throw error;
        }
        if (result.quit) return;
        if (result.monitor && result.monitor !== monitor) {
          monitor = result.monitor;
          // rofi opens on the monitor under the pointer: the next menu opens a new one there
          this.closeView();
          // The picked monitor is the one to clear now, and the one it left gets its windows back
          await leave();
          leave = await enter(monitor);
          this.leaving = leave;
        }
      }
    } finally {
      callOff();
      if (!ending) {
        for (const name of MENU_SIGNALS) process.off(name, onSignal);
        this.closeView();
        await leave();
      }
    }
  }

  // Runs a picked action; an error is announced and the menu stays open. So are the playlist warnings of a rating,
  // whether it went through or failed after the rating was saved (error.done)
  async attempt(action) {
    try {
      const { warnings = [], ...result } = (await action()) ?? {};
      await this.warn(warnings);
      return result;
    } catch (error) {
      await this.warn(error.done?.warnings ?? []);
      await notifyError(error.message, { logger: this.logger });
      return {};
    }
  }

  async warn(warnings) {
    for (const warning of warnings) await notifyError(warning, { logger: this.logger });
  }

  // The playing item: title (its file name), message (summary and details, Pango markup) and, for the
  // panel, a preview banner. e.g. "#412  video  3840x2160\n0:18 · 25 fps · ★★☆ · DP-1\nocean, waves"
  // With the wallpaper off (the monitor has no mpv socket) there is nothing to ask mpv: wallpaperOff is set
  async describe(monitorName) {
    const state = await this.control.state();
    const target = state.monitors?.find(item => item.name === monitorName);
    if (target && target.socket === null) {
      return { media: null, rating: null, wallpaperOff: true, title: monitorName, message: escapeMarkup(`${monitorName}: wallpaper off${offReason(state, target).held ? `, ${offReason(state, target).held}` : ''}`) };
    }
    let selected;
    try {
      selected = await this.control.selected(monitorName);
    } catch (error) {
      // The wallpaper went off while the menu read the state, as a preset that hides it does
      if (!error.wallpaperOff) throw error;
      const name = target?.name ?? monitorName;
      return { media: null, rating: null, wallpaperOff: true, title: name, message: escapeMarkup(`${name}: wallpaper off`) };
    }
    const { monitor, media, rating } = selected;
    if (!media) {
      return { media: null, rating: null, title: monitor.name, message: escapeMarkup(`${monitor.name}: nothing from the library playing`) };
    }
    const { summary, body } = describeNotification({ monitor, media, rating, tags: this.database.getTags(media.id) }, { bold: true });
    const adjustments = formatAdjustments(media);
    const name = media.source === 'local' && media.original_name ? media.original_name : path.basename(media.path);
    const preview = this.current.style === 'panel'
      ? await this.thumbnail(media, this.config.get().paths.thumbnails, { logger: this.logger })
      : null;
    return {
      media, rating, preview, title: name,
      message: [summary, body, adjustments && `<b>${escapeMarkup(adjustments)}</b>`].filter(Boolean).join('\n')
    };
  }

  // Order and filters for next as stored now (next can change them while the menu is open), and the
  // target monitor when there is more than one, as Pango markup lines without attributes (see
  // rasiMarkup): the name, then the value in bold
  async status(monitor, monitors) {
    const filters = await readNextFilters(this.config.get().paths.runtime);
    const random = randomOrder(this.config.get().display, filters.random);
    const field = (name, value) => `${name}  <b>${escapeMarkup(value)}</b>`;
    const lines = [field('random', random ? 'on' : 'off')];
    lines.push(`${field('playlist', describePlaylistFilter(getPlaylistFilter(this.database)) ?? 'everything')}  (${PLAYLIST_KEY}, ${HISTORY_KEY} there for history)`);
    if (filters.query?.length) lines.push(field('query', filters.query.map(query => `"${query}"`).join(', ')));
    if (filters.tag?.length) lines.push(field('tags', filters.tag.join(', ')));
    if (filters.keywords?.length) lines.push(field('words', filters.keywords.join(', ')));
    if (filters.where?.length) lines.push(field('looks', filters.where.join(', ')));
    if (filters.image_duration !== undefined) lines.push(field('images', formatSetting(filters.image_duration)));
    if (filters.video_duration !== undefined) lines.push(field('videos', formatSetting(filters.video_duration)));
    lines.push(`${field('visualizer', 'menu')}  (${VISUALIZER_KEY})${this.fork ? `  ${field('details', 'Shift+I')}` : ''}`);
    const web = await this.webInfo(this.config.get().paths.runtime);
    lines.push(`${field('web', web ? `port ${web.port}` : 'off')}  (${WEB_KEY} opens it)`);
    if (monitors.length > 1) {
      const off = monitors.find(item => item.name === monitor)?.off;
      lines.push(`${field('monitor', off ? `${monitor}, backdrop off` : monitor)}  (Tab, ${OFF_KEY} there turns backdrop ${off ? 'on' : 'off'})`);
    }
    if (monitors.find(item => item.name === monitor)?.socket === null) lines.unshift(`${field('wallpaper', 'off')}  (n turns it on)`);
    return lines;
  }

  // Draws a menu and resolves to what was picked: an index, { key, index? }, null when dismissed, or { again: true } when
  // the menu is to be drawn again, after a button's step ran or its own breadcrumb was clicked.
  // The menus open from one another, so the path to this one is a stack of menus by id (menu.id, else its prompt): one
  // drawn again cuts what was above it, a new one goes on top; menu.crumb names it in the path (else its prompt).
  // A click on an earlier crumb closes this menu as Escape does, and every menu drawn after it until that crumb's, so
  // the menus go back there whatever they do on Escape.
  // The highlight starts on the button picked or stepped last in a menu of the same id, unless the menu names its own.
  async show(menu) {
    const id = menu.id ?? menu.prompt;
    const found = this.stack.findIndex(level => level.id === id);
    const depth = found === -1 ? this.stack.length : found;
    this.stack.length = depth;
    if (this.unwindTo !== null && depth > this.unwindTo) return null;
    this.unwindTo = null;
    this.stack.push({ id, crumb: String(menu.crumb ?? menu.prompt) });
    const remembered = this.selection.get(id);
    if (menu.selected === undefined && Number.isInteger(remembered) && remembered < menu.entries.length) menu = { ...menu, selected: remembered };
    const path = this.stack.map(level => level.crumb);
    const ids = this.stack.map(level => level.id);
    // A list menu (menu.filter) on a kept rofi that rebuilds its layout: / shows an entry and rofi filters by what is
    // typed (buttons starting with it first), letters typing rather than acting; Escape leaves the filter
    const filters = Boolean(menu.filter && this.current?.show?.filters);
    let picked;
    for (let filtering = false; ;) {
      picked = await this.current.show(filtering
        ? { ...menu, path, ids, typing: true, keys: [], placeholder: 'filter', entries: menu.entries.map(({ key, step, ...entry }) => entry) }
        : { ...menu, path, ids, ...(filters ? { keys: [...(menu.keys ?? []), FILTER_KEY], message: `${menu.message ?? ''}${menu.message ? '  ·  ' : ''}/ filters` } : {}) });
      if (picked?.inspect !== undefined) {
        // The details window over this menu, which is drawn again after it with the same entry highlighted
        const result = await this.attempt(() => this.detailsMenu(picked.inspect, menu));
        if (this.unwindTo !== null && depth > this.unwindTo) return null;
        this.unwindTo = null;
        this.stack.length = depth + 1;
        if (result.quit) return { key: QUIT_KEY };
        if (Number.isInteger(picked.inspect)) menu = { ...menu, selected: picked.inspect };
        continue;
      }
      if (filters && !filtering && picked?.key === FILTER_KEY) {
        filtering = true;
        continue;
      }
      if (filtering && picked === null) {
        filtering = false;
        continue;
      }
      break;
    }
    const index = Number.isInteger(picked) ? picked : picked?.index;
    if (Number.isInteger(index)) this.selection.set(id, index);
    // The button picked, whose text the menu it opens keeps in view (settingMessage)
    this.opened = Number.isInteger(picked) ? menu.entries[picked] : menu.entries.find(entry => picked?.key && entry.key === picked.key);
    if (picked?.crumb !== undefined) {
      if (picked.crumb >= depth) return { again: true };
      this.unwindTo = picked.crumb;
      return null;
    }
    if (picked?.step) {
      const entry = menu.entries[picked.index];
      if (entry?.step && !entry.disabled) await this.attempt(() => done(entry.step(picked.step)));
      return { again: true };
    }
    return picked;
  }

  // The details window (Shift+I in any menu, on the rofi fork): what the highlighted preset or gallery look sets
  // (menu.details, which answers null for a button that is neither), else what the menu's monitor plays and shows. A
  // row per setting, aligned, with what differs from its default, v adding the rest in gray; the highlighted one
  // says what it is for. Enter on a heading opens its part alone, / filters the rows.
  async detailsMenu(index, menu) {
    const { title, sections, about = null } = (Number.isInteger(index) ? await menu.details?.(index) : null) ?? await this.playingDetails();
    this.changedOnly = true;
    const result = await this.detailsPart({ title, sections, about });
    return result.quit ? result : {};
  }

  async detailsPart({ title, sections, about = null, part = null }) {
    const id = part ? 'details-part' : 'details';
    this.selection.delete(id);
    for (;;) {
      const { entries, hidden } = detailEntries(part ? [part] : sections, { changed: this.changedOnly });
      const hint = [this.changedOnly ? `v shows ${hidden} more at their default` : 'v leaves only what differs from its default', part ? null : 'Enter on a heading opens that part'].filter(Boolean).join('  ·  ');
      const shown = entries.length ? entries : [{ label: 'nothing differs', about: escapeMarkup('everything is at its default: v shows it') }];
      const picked = await this.show({ prompt: 'details', id, title: part ? crumbs(title, part.name) : title, columns: 1, rows: DETAIL_ROWS, list: true, filter: true, details: () => null,
        message: [about && escapeMarkup(about), escapeMarkup(hint)].filter(Boolean).join('\n'),
        status: [`<b>${escapeMarkup(part?.name ?? title)}</b>`], keys: [VERBOSE_KEY, QUIT_KEY],
        entries: shown.map(({ section, ...entry }) => ({ icon: null, ...entry })) });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.key === VERBOSE_KEY) {
        this.changedOnly = !this.changedOnly;
        this.selection.delete(id);
      } else if (Number.isInteger(picked) && shown[picked]?.section && !part) {
        const result = await this.detailsPart({ title, about, part: shown[picked].section });
        if (result.quit) return result;
      }
    }
  }

  // What reads a look's settings takes: the installed versions, and GLava's gallery
  async detailTools(section, options) {
    const engines = lookInstances(section, options).map(item => item.engine);
    await Promise.all([...(engines.includes('sleeve') ? [this.readSleeve()] : []), this.readGlava()]);
    return { sleeveVersion: this.sleeveVersion, sleeveDefaults: this.sleeveDefaults, fonts: this.fonts, glavaVersion: this.glavaVersion, gallery: this.galleryPresets };
  }

  // The item playing on the menu's monitor, and the look there
  async playingDetails() {
    const state = await this.control.state();
    const monitor = this.monitor;
    const { media } = await this.describe(monitor);
    const visualizer = state.visualizer ?? {};
    const own = (state.monitors ?? []).find(item => item.name === monitor)?.preset ?? null;
    const options = own ? { preset: own, live: monitorLive(visualizer.live ?? {}, monitor) ?? {}, ...stylesIn(visualizer) } : { preset: visualizer.preset ?? null, live: visualizer.live ?? {}, ...stylesIn(visualizer) };
    const section = this.config.get().visualizer;
    const look = visualizer.enabled ? lookSections(section, options, await this.detailTools(section, options)) : [];
    return { title: monitor ?? 'details', sections: [...mediaSections(media ? mediaJson(this.database, media) : null), ...look] };
  }

  // A preset's: its description and notes above, its settings below
  async presetDetailsOf(name, info) {
    const section = this.config.get().visualizer;
    const options = { preset: name, live: {} };
    return { title: name ?? 'no preset', about: [info.description, ...(info.details ?? [])].filter(Boolean).join('\n'),
      sections: lookSections(section, options, await this.detailTools(section, options), { heading: false }) };
  }

  // The two buttons of a gallery's random looks: one picks another at once, the other says when it does so by itself
  // (src/display/daemon/Randomizer.js), stepped through off, every song and every few minutes.
  // monitor: one monitor's own preset
  randomEntries(state, gallery, { words, run, monitor = null }) {
    const what = randomName(gallery);
    const modes = randomModes(state.random);
    const mode = randomModeOf(modes, what, monitor);
    const group = modes.from === 'shown' ? 'of the group of the one shown (visualizer only or with lyrics)' : modes.from === 'all' ? 'of all of them' : `of the ${RANDOM_FROM_WORDS[modes.from]}`;
    const step = async delta => {
      const choices = RANDOM_CHOICES.includes(mode) ? RANDOM_CHOICES : [...RANDOM_CHOICES, mode];
      return this.sendVisualizer(state, { random: { what, value: choices[(choices.indexOf(mode) + delta + choices.length) % choices.length], ...(monitor ? { monitor } : {}) } });
    };
    return [
      { icon: VISUALIZER_ICONS.random, inlineIcon: this.fork, tool: true, label: 'random', caption: 'random now', key: RANDOM_KEY, about: escapeMarkup(`Another ${words}${what === 'presets' ? ' of the same group' : ''} at once`), run },
      { icon: VISUALIZER_ICONS.duration, inlineIcon: this.fork, tool: true, label: 'randomize', caption: `randomize: ${randomWords(mode)}`, key: 'z', active: mode !== 'off',
        ...setting(randomWords(mode), `changes to another ${words}${what === 'presets' ? ` ${group}` : ''}${monitor ? ` on ${monitor} alone` : ''} by itself, with every song or every few minutes, in place of what else did${what === 'presets' ? ' and of the automatic preset' : ''}. Enter goes on to the next choice, Shift+H and Shift+L step it: off, every song, every 1 to 60 minutes`),
        step, run: () => step(1) }
    ];
  }

  // What changes by itself, in a few words for the visualizer menu's button: 'lyrics presets'
  randomSummary(state) {
    const modes = randomModes(state.random);
    const what = randomThing(modes);
    return what === 'presets' ? (modes.from === 'shown' ? 'presets' : RANDOM_FROM_WORDS[modes.from]) : what === 'glava' ? 'GLava' : what ?? 'off';
  }

  // Everything that can change by itself, one at a time, each with a button of its own: the backdrop presets and which of them, GLava's
  // presets and the styles of the lyric text. Enter and Shift+L go on to the next choice, Shift+H back.
  randomizeEntry(state, monitor) {
    const summary = this.randomSummary(state);
    return { icon: VISUALIZER_ICONS.random, label: 'randomize ▸', caption: 'randomize', detail: summary, key: 'z', active: summary !== 'off',
      ...setting(summary, 'changes the look by itself, with every song or every few minutes: the presets, GLava\'s presets or the styles of the lyrics, one at a time'),
      run: () => this.randomizeMenu(monitor) };
  }

  // monitor: the one under the pointer, whose presets these are when it has one of its own, as the keys do
  async randomizeMenu(monitor) {
    for (;;) {
      const state = await this.control.state();
      const modes = randomModes(state.random);
      const target = state.visualizer?.monitorPresets?.[monitor] || modes.monitors[monitor] ? monitor : null;
      const stepped = (what, words, label, icon, key, own = null) => {
        const { caption: _caption, inlineIcon: _inline, tool: _tool, ...entry } = this.randomEntries(state, what, { words, monitor: own })[1];
        return { ...entry, icon, label, key, detail: randomWords(randomModeOf(modes, what, own)) };
      };
      const from = async delta => this.sendVisualizer(state, { random: { what: 'from', value: RANDOM_FROM[(RANDOM_FROM.indexOf(modes.from) + delta + RANDOM_FROM.length) % RANDOM_FROM.length] } });
      const styles = stepped('styles', 'style of each kind (colors, lettering and words)', 'styles', VISUALIZER_ICONS.lyrics, 's');
      const entries = [
        stepped('presets', 'backdrop preset', target ? `presets on ${target}` : 'presets', VISUALIZER_ICONS.preset, 'p', target),
        { icon: VISUALIZER_ICONS.look, label: 'presets from', detail: RANDOM_FROM_WORDS[modes.from], key: 'f', active: modes.from !== 'shown',
          ...setting(RANDOM_FROM_WORDS[modes.from], 'which presets the random ones are: of the group of the one shown, those with lyrics, those with a visualizer only, or all'),
          step: from, run: () => from(1) },
        stepped('glava', 'GLava preset', 'GLava presets', VISUALIZER_ICONS.glava, 'g'),
        styles
      ];
      const own = Object.entries(modes.monitors).map(([name, mode]) => `${name}: presets ${randomWords(mode)}`);
      const choice = await this.show({ prompt: 'randomize', title: crumbs('randomize'), columns: 4, entries, keys: [QUIT_KEY],
        message: [`<b>randomize</b>  ${currently(this.randomSummary(state))}`, ...own.map(escapeMarkup)].join('\n') });
      if (choice === null) return {};
      if (choice.key === QUIT_KEY) return { quit: true };
      if (choice.again) continue;
      const entry = choice.key ? entries.find(candidate => candidate.key === choice.key) : entries[choice];
      if (!entry || entry.disabled) continue;
      const result = await this.attempt(() => done(entry.run()));
      if (result.quit) return result;
    }
  }

  // randomize for the presets of one monitor as a button of its page, its value under it
  randomizeMonitorEntry(state, monitor) {
    const { caption: _caption, inlineIcon: _inline, tool: _tool, ...entry } = this.randomEntries(state, 'presets', { words: 'preset', monitor })[1];
    return { ...entry, label: 'randomize preset', detail: randomWords(randomModeOf(randomModes(state.random), 'presets', monitor)) };
  }

  // The web interface's Now playing page in the browser: the running server's address (with its token, which the page
  // swaps for a cookie), or a server started for it. The menu closes, since the browser takes the focus.
  async openWeb() {
    const web = await this.webInfo(this.config.get().paths.runtime);
    if (web) this.openUrl(webAddress(web.port, web.token));
    else this.startWeb();
    return { quit: true };
  }

  // Two fixed rows: next, keep 1-3, speed over prev, skip, undo, mode, dim, with keys n 1 2 3 v and
  // p s u m d. Buttons that do not apply to the item stay in place, faded, and do nothing. Keep rates the
  // item and leaves it playing; skip moves on to the next item, with the stored filters and order like next.
  async mainMenu(monitor) {
    this.monitor = monitor;
    const item = await this.describe(monitor);
    const { media } = item;
    const state = await this.control.state();
    const { monitors } = state;
    const target = { monitor };
    // The item shown: a rating, speed or dim is for it, and refused when the daemon moved on while the menu was open
    const shown = { monitor, expect: media?.id };
    const video = Boolean(media && MODE_KINDS.video.includes(media.kind));
    // Buttons that need mpv stay in place, faded, while the wallpaper is off
    const off = Boolean(item.wallpaperOff);
    const why = off ? offReason(state, state?.monitors?.find(each => each.name === monitor)) : null;
    // What shows but for the load's hold (a look's wallpaper preset may play the other kind than the one chosen): during
    // a hold the choice is what the button changes, and the caption says what holds it
    const chosen = this.control.switchedMode?.(state, monitor) ?? getChosenMode(this.database);
    const other = otherMode(chosen);
    const hold = getModeHold(this.database);
    const held = Boolean(hold && hold !== chosen);
    const stars = value => `${value} star${value === 1 ? '' : 's'}`;
    const none = 'nothing from the library plays here';
    const keep = value => ({
      icon: ICONS.keep, label: `keep ${value}`, key: String(value), disabled: !media, active: item.rating?.rating === value,
      about: escapeMarkup(!media ? none : item.rating?.rating === value ? `its current rating: ${stars(value)}` : `rates it ${stars(value)} and keeps it in the library`),
      run: () => done(this.rating.keep(value, shown))
    });
    const speed = video ? media.speed : null;
    const entries = [
      off
        ? { icon: ICONS.image, label: 'wallpaper on', key: 'n', disabled: Boolean(why.held),
          about: escapeMarkup(why.held ? `the wallpaper is off ${why.held}` : why.about),
          run: () => done(why.part === 'monitor' ? this.display.start({ monitor }) : why.part === 'retry' ? this.display.retry(monitor) : this.display.start({ wallpaper: true })) }
        : { icon: ICONS.next, label: 'next', key: 'n', about: escapeMarkup(`plays the next item on ${monitor}, by the playlist and order`),
          run: () => done(this.display.next(target)) },
      keep(1), keep(2), keep(3),
      { icon: ICONS.speed, label: 'speed ▸', caption: video && media.speed !== 1 ? `speed ${media.speed}` : 'speed', key: 'v',
        disabled: !video, active: video && media.speed !== 1,
        about: escapeMarkup(video ? `the video's speed: ${speed}. Shift+H and Shift+L step it by 0.1, Enter opens the speeds and bounce` : 'only a video has a speed'),
        step: delta => this.display.speed(this.step('speed', delta > 0 ? '+0.1' : '-0.1', speed), shown),
        run: () => this.stepMenu(monitor, 'speed', SPEEDS) },
      { icon: ICONS.prev, label: 'prev', key: 'p', disabled: off, about: escapeMarkup(off ? 'the wallpaper is off (n turns it on)' : `goes back to the item before on ${monitor}`),
        run: () => done(this.display.prev({ monitor })) },
      { icon: ICONS.skip, label: 'skip', key: 's', disabled: !media, about: escapeMarkup(media ? 'rates it skipped, its file going to the trash, and plays the next' : none),
        run: () => done(this.rating.skip(shown)) },
      { icon: ICONS.undo, label: 'undo', key: 'u', about: escapeMarkup('undoes the last rating, moving its file back'), run: () => done(this.rating.undo()) },
      { icon: ICONS[other], label: `mode: switch to ${other}s`, caption: held ? `mode, held: ${hold}s` : 'mode', key: 'm', active: held,
        about: escapeMarkup(`plays only ${other}s on every monitor${held ? `; the load holds ${hold}s for now` : `, instead of ${chosen}s`}`),
        run: () => done(this.display.mode(other, { monitor })) },
      { icon: ICONS.dim, label: 'dim ▸', caption: media?.dim ? `dim ${media.dim}` : 'dim', key: 'd',
        disabled: !media, active: Boolean(media?.dim),
        about: escapeMarkup(media ? `darkens this item: ${media.dim ?? 0}%. Shift+H and Shift+L step it by 10, Enter opens the levels` : none),
        step: delta => this.display.dim(delta > 0 ? '+10' : '-10', shown),
        run: () => this.stepMenu(monitor, 'dim', DIMS) }
    ];
    const keys = [QUIT_KEY, VISUALIZER_KEY, WEB_KEY, ...(monitors.length > 1 ? [MONITOR_KEY] : []), PLAYLIST_KEY];

    const picked = await this.show({ prompt: 'backdrop', id: 'backdrop', title: item.title, message: item.message, preview: item.preview,
      status: await this.status(monitor, monitors), entries, keys, columns: MAIN_COLUMNS, crumb: item.title });
    if (picked === null || picked.key === QUIT_KEY) return { quit: true };
    if (picked.again) return {};
    if (picked.key === MONITOR_KEY) return this.attempt(() => this.monitorMenu(monitor));
    if (picked.key === VISUALIZER_KEY) return this.attempt(() => this.visualizerMenu(monitor));
    if (picked.key === WEB_KEY) return this.attempt(() => this.openWeb());
    if (picked.key === PLAYLIST_KEY) return this.attempt(() => this.playlistMenu(monitor));
    const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
    if (!entry || entry.disabled) return {};
    return this.attempt(entry.run);
  }

  // Applies values until Escape, which goes back to the main menu, showing the new value each time
  async stepMenu(monitor, kind, values) {
    for (;;) {
      const item = await this.describe(monitor);
      if (!item.media) return {};
      const current = kind === 'speed' ? item.media.speed ?? 1 : item.media.dim ?? 0;
      const prompt = `${kind} ${current}`;
      // Shift+H and Shift+L on any of them step the value: by 0.1 for the speed, 10 for the dim
      const [down, up] = kind === 'speed' ? ['-0.1', '+0.1'] : ['-10', '+10'];
      // For the item shown, refused when another plays now (the menu then shows that one)
      const shown = { monitor, expect: item.media.id };
      const step = delta => this.display[kind](this.step(kind, delta > 0 ? up : down, current), shown);
      const about = value => {
        if (/^[+-]/.test(value)) return `${Number(value) > 0 ? 'raises' : 'lowers'} it by ${value.slice(1)}${kind === 'dim' ? '%' : ''}`;
        if (Number(value) === current) return `the current ${kind}`;
        return kind === 'speed' ? `plays the video at ${value} times its speed` : Number(value) ? `darkens the item by ${value}%` : 'shows the item undimmed';
      };
      const entries = values.map(value => ({
        icon: ICONS[kind], label: value, active: Number(value) === current && !/^[+-]/.test(value), step,
        about: escapeMarkup(`${about(value)}   (current ${current}; Shift+H and Shift+L step it)`)
      }));
      // The speed panel also turns the video's bounce on and off (backwards at its end, then forwards)
      const bouncing = kind === 'speed' && bounces(item.media, this.config.get().display);
      // While its reversed copy is made, the caption says so
      const reversing = bouncing && bounceState(item.media, this.config.get()) === 'reversing';
      if (kind === 'speed') {
        entries.push({ icon: ICONS.bounce, label: 'bounce', caption: reversing ? 'reversing' : 'bounce', active: bouncing,
          about: escapeMarkup(bouncing
            ? `on${reversing ? ', its reversed copy being made' : ''}: the video plays backwards at its end, then forwards again. Enter turns it off`
            : 'off: plays the video backwards at its end, then forwards again (a reversed copy is made first)') });
      }
      const picked = await this.show({ prompt, id: kind, crumb: `${kind} ${current}`, title: `${item.title}  ·  ${prompt}`, message: item.message, preview: item.preview,
        entries, keys: [QUIT_KEY], columns: kind === 'speed' ? SPEED_COLUMNS : entries.length });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      if (picked === values.length) {
        await this.attempt(() => this.display.bounce(bouncing ? 'off' : 'on', shown));
        continue;
      }
      await this.attempt(() => this.display[kind](this.step(kind, values[picked], current), shown));
    }
  }

  // +0.1 on speed stops at the fastest button
  step(kind, value, current) {
    if (kind !== 'speed' || value !== '+0.1') return value;
    return Math.round(current * 100) + 10 > MAX_STEP_SPEED * 100 ? String(MAX_STEP_SPEED) : value;
  }

  // The playlist (`backdrop playlist`): everything, or the most used tags of the items that can play, each with its
  // count; a pick sets it and goes back to the main menu. On the rofi fork from nh.51 (view.multi) several tags can be
  // checked (Shift+Return), the ones in force checked from the start, and Enter plays the items with all of them;
  // elsewhere a pick is one tag. The saved playlists come first, each picked alone. A filter set elsewhere with a query or words shows in the message, and picking tags
  // replaces it. A monitor the tags leave empty plays everything, which a notification says.
  async playlistMenu(monitor) {
    const filter = getPlaylistFilter(this.database);
    const multi = Boolean(this.current?.show?.multi);
    // The tags in force, when tags are all the filter holds: what a pick that changes nothing would be
    const inForce = filter && Object.keys(filter).length === 1 && filter.tag?.length ? filter.tag : [];
    const saved = (this.display.playlists?.list() ?? []).filter(item => item.saved);
    const tags = [...this.database.getTagCounts(PLAYLIST_TAGS, { statuses: DISPLAY_STATUSES, looks: false }), ...this.database.getTagCounts(null, { statuses: DISPLAY_STATUSES, prefix: LOOK_PREFIX })];
    const plays = tag => inForce.includes(tag) && (multi || inForce.length === 1);
    const entries = [
      { icon: ICONS.everything, label: 'everything', active: !filter, about: escapeMarkup(!filter ? 'playing now: every item that fits the monitors' : 'plays every item again, dropping the filter') },
      ...saved.map(({ name, kind, count, active }) => ({ icon: ICONS.playlist, label: name, caption: `${name}  ${count}`, active,
        about: escapeMarkup(`${active ? 'playing now: ' : 'plays '}your playlist of ${count} ${kind ?? 'item'}${count === 1 ? '' : 's'}`) })),
      ...tags.map(({ tag, count }) => ({ icon: ICONS.tag, label: tag, caption: `${tag}  ${count}`, active: plays(tag), checked: inForce.includes(tag),
        about: escapeMarkup(`${plays(tag) ? 'playing now: ' : 'plays only '}the ${count} item${count === 1 ? '' : 's'} tagged ${tag}${multi ? '; Shift+Return checks it with others' : ''}`) }))
    ];
    const how = `${multi ? 'Shift+Return checks several tags, Enter plays the items with all of them' : 'a tag plays only items with it; backdrop playlist combines them'}; ${HISTORY_KEY}: what played lately`;
    const message = escapeMarkup(`playlist: ${describePlaylistFilter(filter) ?? 'everything'}  (${how})`);
    const picked = await this.show({ prompt: 'playlist', title: `playlist  ·  play only ${multi ? 'some tags' : 'one tag'}`, message,
      columns: Math.min(entries.length, 5), entries, keys: [QUIT_KEY, ...(monitor ? [HISTORY_KEY] : [])], ...(multi ? { multi: true } : { filter: true }) });
    if (picked === null || picked.again) return {};
    if (picked.key === QUIT_KEY) return { quit: true };
    if (picked.key === HISTORY_KEY) return this.historyMenu(monitor);
    const indexes = picked.checked ?? (Number.isInteger(picked) ? [picked] : []);
    if (!indexes.length) return {};
    // A saved playlist among the checked ones goes alone
    const playlist = saved[indexes.find(index => index >= 1 && index <= saved.length) - 1];
    if (playlist) {
      if (playlist.active && (!playlist.kind || playlist.kind === getChosenMode(this.database))) return {};
      const { monitors } = await this.display.playlist({ name: playlist.name });
      const empty = Object.entries(monitors).filter(([, monitor]) => monitor.fallback).map(([name]) => name);
      return empty.length ? { warnings: [`Nothing of ${playlist.name} fits ${empty.join(', ')}, which play everything`] } : {};
    }
    // everything among the checked ones drops the filter
    const chosen = indexes.includes(0) ? [] : [...new Set(indexes.map(index => tags[index - 1 - saved.length]?.tag).filter(Boolean))];
    if (!chosen.length) {
      if (!filter) return {};
      await this.display.playlist({ clear: true });
      return {};
    }
    if (chosen.length === inForce.length && chosen.every(tag => inForce.includes(tag))) return {};
    const { monitors } = await this.display.playlist({ tag: chosen });
    const empty = Object.entries(monitors).filter(([, monitor]) => monitor.fallback).map(([name]) => name);
    return empty.length ? { warnings: [`Nothing tagged ${chosen.join(' and ')} fits ${empty.join(', ')}, which play everything`] } : {};
  }

  // What the monitor played lately (backdrop history), newest first, each item once; one picked plays again there
  async historyMenu(monitor) {
    const seen = new Set();
    const plays = this.database.recentPlays({ monitor, limit: HISTORY_PLAYS * 4 })
      .filter(play => !seen.has(play.media_id) && seen.add(play.media_id) && play.media.path).slice(0, HISTORY_PLAYS);
    const time = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const stars = rating => (rating > 0 ? '★'.repeat(rating) : rating === 0 ? 'skipped' : 'unrated');
    const entries = plays.map((play, index) => ({
      icon: ICONS[play.media.kind === 'image' ? 'image' : 'video'] ?? ICONS.history, label: `#${play.media_id}`,
      caption: `#${play.media_id}`, detail: `${time(play.started_at)}  ${stars(play.rating)}`, active: index === 0 && play.seconds === null,
      about: escapeMarkup(`${play.seconds === null ? 'playing now' : `played at ${time(play.started_at)} for ${Math.round(play.seconds)} s`}; ${play.media.kind} ${play.media.width}x${play.media.height}, ${stars(play.rating)}; Enter plays it again on ${monitor}`)
    }));
    if (!entries.length) return { warnings: [`Nothing played on ${monitor} yet`] };
    const picked = await this.show({ prompt: 'history', title: `history  ·  ${monitor}`, message: escapeMarkup(`played lately on ${monitor}, newest first (backdrop history)`),
      columns: Math.min(entries.length, 5), entries, keys: [QUIT_KEY] });
    if (picked === null || picked.again) return {};
    if (picked.key === QUIT_KEY) return { quit: true };
    const play = plays[picked];
    if (!play) return {};
    return done(this.control.next(monitor, { matches: [play.media] }));
  }

  async monitorMenu(current) {
    const { monitors } = await this.control.state();
    const message = escapeMarkup(`Target for the menu's actions: ${current}  (${OFF_KEY} turns backdrop off or on again on the highlighted monitor)`);
    const picked = await this.show({ prompt: 'monitor', title: 'monitor', message, columns: monitors.length,
      selected: Math.max(0, monitors.findIndex(monitor => monitor.name === current)),
      entries: monitors.map(monitor => ({ icon: ICONS.monitor, label: monitor.name, active: monitor.name === current,
        about: escapeMarkup(`${monitor.name === current ? 'the current target' : 'makes it the target'}${monitor.width ? `: ${monitor.width}x${monitor.height}` : ''}${monitor.off ? ', backdrop off' : monitor.socket === null ? ', wallpaper off' : ''}`) })),
      keys: [QUIT_KEY, OFF_KEY] });
    if (picked === null || picked.again) return {};
    if (picked.key === QUIT_KEY) return { quit: true };
    if (picked.key === OFF_KEY) {
      const target = monitors[Number.isInteger(picked.index) ? picked.index : monitors.findIndex(monitor => monitor.name === current)];
      if (!target) return {};
      const state = await this.control.state();
      return done(this.display.setMonitorOff(state, target.name, !target.off));
    }
    return { monitor: monitors[picked].name };
  }

  // The visualizer: on/off, the wallpaper under it on/off, load (a preset), reset and save, applied live through
  // control requests (visualizer_set) and kept until the daemon restarts; save writes the look into the config as a
  // preset. With one instance its settings (module, opacity, amplify, position, colors, or sleeve's and projectM's)
  // sit in this menu; with several each instance has an entry opening its own menu, which can also hide it, and
  // Escape there comes back here. Resolves like the other menus: { quit: true } for q, {} for Escape.
  async visualizerMenu(monitor) {
    this.monitor = monitor;
    for (;;) {
      const state = await this.control.state();
      const visualizer = state.visualizer ?? {};
      const section = this.config.get().visualizer;
      const options = { preset: visualizer.preset ?? null, live: visualizer.live ?? {}, ...stylesIn(visualizer) };
      const on = Boolean(visualizer.enabled);
      const changed = Object.keys(options.live).length > 0;
      // What save keeps: the look the monitor under the pointer shows (its own preset with its changes when it has one),
      // else the first look with changes not saved: the one for every monitor, or another monitor's own preset (changed
      // through monitors or customize's monitor)
      const { saving, own, unsaved, target: saveTarget } = savingLook(state, monitor);
      // The automatic preset (backdrop visualizer auto), off by default
      const auto = state.auto ?? { enabled: false, prefer: 'wallpaper' };
      const entries = [
        { icon: VISUALIZER_ICONS.power, label: on ? 'turn off' : 'turn on', caption: on ? 'on' : 'off', detail: 'visualizer', key: 'e', active: on,
          about: escapeMarkup(on ? 'stops the visualizer on every monitor; the wallpaper keeps playing' : 'starts the visualizer over the wallpaper, with the preset below'),
          run: () => this.sendVisualizer(state, { visualizer: !on }) },
        { icon: VISUALIZER_ICONS.preset, label: 'load preset ▸', caption: 'load preset', detail: options.preset ?? 'none', key: 'p', active: Boolean(options.preset),
          ...setting(options.preset ?? 'none', 'tries each preset as you pick it, with its screenshot and what it shows'),
          run: () => this.presetMenu(state, section, options.preset, { target: ownTarget(state, monitor) }) },
        this.randomizeEntry(state, monitor),
        { icon: VISUALIZER_ICONS.auto, label: auto.enabled ? 'auto preset off' : 'auto preset on', caption: 'auto preset',
          detail: auto.enabled ? auto.preset ?? 'choosing' : 'off', key: 'u', active: Boolean(auto.enabled),
          about: escapeMarkup(auto.enabled
            ? `on, showing ${auto.preset ?? 'nothing yet'}: picks the preset in the screensaver from lyrics, music and the picture (bars on the desktop). Enter turns it off`
            : 'picks the preset by itself in the screensaver from lyrics, music and the picture (bars on the desktop), by the rules'),
          run: () => this.sendVisualizer(state, { auto: !auto.enabled }) },
        { icon: VISUALIZER_ICONS.reset, label: 'reset preset', key: 'r', disabled: !changed,
          about: escapeMarkup(changed ? `drops the changes made here, back to ${options.preset ?? 'the config'} as saved` : 'nothing changed from the preset'),
          run: () => this.sendVisualizer(state, { visualizer_reset: true }) },
        { icon: VISUALIZER_ICONS.save, label: 'save preset ▸', caption: 'save preset', key: 's', disabled: !unsaved, ...(own ? { detail: saveTarget } : {}),
          about: escapeMarkup(!unsaved ? `nothing changed to save${own ? ` in ${own} on ${saveTarget}` : ''}`
            : own ? `writes ${own} on ${saveTarget} with its changes into the config as a preset, and gives ${saveTarget} that preset`
              : 'writes the look with its changes into the config as a preset, under its name or a new one'),
          run: () => this.savePreset(state, section, saving) },
        // A rule for the automatic preset: only a preset that is saved as it shows
        { icon: VISUALIZER_ICONS.rule, label: 'save auto ▸', caption: 'save auto', detail: options.preset ?? undefined, key: 'a',
          disabled: !options.preset || changed,
          about: escapeMarkup(!options.preset ? 'load a preset first' : changed ? 'save or reset the changes first: a rule gives a saved preset' : `a rule for the automatic preset: when to show ${options.preset}`),
          run: () => this.saveAutoMenu(state, options.preset) },
        { icon: VISUALIZER_ICONS.customize, label: 'customize ▸', caption: 'customize', key: 'c',
          about: escapeMarkup('changes the look live: the wallpaper, the visualizer, lyrics, veil and the rest, slot by slot'),
          run: () => this.customizeMenu(monitor) },
        // Each monitor apart: backdrop off or on there, its own preset, and customize for it
        ...((state.monitors ?? []).length > 1 ? [{ icon: VISUALIZER_ICONS.monitor, label: 'monitors ▸', caption: 'monitors', key: 'm',
          detail: monitorsWords(state), about: escapeMarkup('each monitor apart: backdrop off or on there, a preset of its own, and customize for that preset'),
          run: () => this.monitorsMenu(monitor) }] : [])
      ];
      const item = await this.describe(monitor);
      const message = visualizer.error
        ? `<b>visualizer off:</b> ${escapeMarkup(visualizer.error)}`
        : [...(auto.enabled ? autoLines(auto) : []), item.message].filter(Boolean).join('\n');
      const picked = await this.show({ prompt: 'visualizer', title: crumbs(), message, preview: item.preview,
        status: this.presetStatus(options), entries, keys: [QUIT_KEY], columns: entries.length > 8 ? 5 : entries.length });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry || entry.disabled) continue;
      const result = await this.attempt(entry.run);
      if (result.quit) return result;
    }
  }

  // How far wallpapers, projectM presets and sleeve's covers are evened out (display.even_out), kept in the config file, which the daemon follows
  evenEntry() {
    const percent = this.config.get().display?.even_out ?? 0;
    const step = async delta => {
      const at = EVEN_STEPS.findIndex(value => value >= percent);
      const next = EVEN_STEPS[(at + delta + EVEN_STEPS.length) % EVEN_STEPS.length];
      await this.config.setInFile(['display', 'even_out'], next);
      this.config.set('display.even_out', next);
      return {};
    };
    return { icon: VISUALIZER_ICONS.even, label: 'even out', detail: evenWords(percent), key: EVEN_KEY, active: percent > 0,
      ...setting(evenWords(percent), 'takes every wallpaper and projectM preset toward the same brightness and color, and every cover toward what its look shows of a middling one, this far; a veil goes over that. Shift+H and Shift+L step it'),
      step, run: () => step(1) };
  }

  // Every monitor, each a button with what it shows (off, its own preset, or as all), opening its own menu
  async monitorsMenu(monitor) {
    for (;;) {
      const state = await this.control.state();
      const monitors = state.monitors ?? [];
      const entries = keyed(monitors.map(item => ({
        icon: VISUALIZER_ICONS.monitor, label: `${item.name} ▸`, caption: item.name, detail: monitorWords(state, item), active: item.name === monitor,
        about: escapeMarkup(`${item.name}${item.name === monitor ? ' (under the pointer)' : ''}: ${monitorWords(state, item)}`),
        run: () => this.oneMonitorMenu(monitor, item.name)
      })));
      const picked = await this.show({ prompt: 'monitors', title: crumbs('monitors'), message: escapeMarkup(`monitors: ${monitorsWords(state)}`),
        entries, keys: [QUIT_KEY], columns: Math.min(entries.length, 5) });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry) continue;
      const result = await this.attempt(entry.run);
      if (result.quit) return result;
    }
  }

  // One monitor: backdrop off or on there, its own preset (load with it as the target), the one for every monitor
  // again, and customize for its own preset
  async oneMonitorMenu(monitor, name) {
    for (;;) {
      const state = await this.control.state();
      const shown = (state.monitors ?? []).find(item => item.name === name);
      if (!shown) return {};
      const visualizer = state.visualizer ?? {};
      const section = this.config.get().visualizer;
      const off = Boolean(shown.off);
      const byHand = visualizer.monitorPresets?.[name] ?? null;
      const byAuto = visualizer.autoMonitorPresets?.[name] ?? null;
      const own = byHand ?? byAuto;
      const saving = { preset: own, live: monitorLive(visualizer.live ?? {}, name) ?? {}, ...stylesIn(visualizer), monitor: name };
      const unsaved = Boolean(own) && Object.keys(saving.live).length > 0;
      const entries = [
        { icon: VISUALIZER_ICONS.power, label: off ? 'turn on here' : 'turn off here', caption: 'backdrop', detail: off ? 'off' : 'on', key: 'b', active: !off,
          about: escapeMarkup(off ? `starts the wallpaper and the visualizer on ${name} again` : `stops the wallpaper and the visualizer on ${name} alone (backdrop stop -m ${name})`),
          run: () => done(this.display.setMonitorOff(state, name, !off)) },
        { icon: VISUALIZER_ICONS.preset, label: 'own preset ▸', caption: 'own preset', detail: byHand ?? (byAuto ? `${byAuto} (auto)` : 'none'), key: 'p', active: Boolean(byHand),
          about: escapeMarkup(`a preset for ${name} alone, kept until the daemon restarts (visualizer.monitor_presets keeps one for good)`),
          run: () => this.presetMenu(state, section, visualizer.preset ?? null, { target: name }) },
        this.randomizeMonitorEntry(state, name),
        { icon: VISUALIZER_ICONS.reset, label: 'as all', caption: 'as all', detail: visualizer.preset ?? 'none', key: 'a', disabled: !byHand,
          about: escapeMarkup(byHand ? `${name} shows the preset for every monitor again` : `${name} has no preset of its own given by hand`),
          run: () => this.visualizer.setMonitorPreset(name, null) },
        { icon: VISUALIZER_ICONS.customize, label: 'customize ▸', caption: 'customize', detail: own ?? 'as all', key: 'c', disabled: !own,
          about: escapeMarkup(own ? `changes ${own} on ${name} live, apart from the other monitors` : `give ${name} a preset of its own first`),
          run: () => this.customizeMenu(monitor, { target: name }) },
        { icon: VISUALIZER_ICONS.save, label: 'save preset ▸', caption: 'save preset', key: 's', disabled: !unsaved,
          about: escapeMarkup(!own ? `${name} has no preset of its own to save` : !unsaved ? `nothing changed to save in ${own} on ${name}`
            : `writes ${own} on ${name} with its changes into the config as a preset, and gives ${name} that preset`),
          run: () => this.savePreset(state, section, saving) }
      ];
      const picked = await this.show({ prompt: name, title: crumbs('monitors', name), message: escapeMarkup(`${name}: ${monitorWords(state, shown)}`),
        entries, keys: [QUIT_KEY], columns: entries.length });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry || entry.disabled) continue;
      const result = await this.attempt(entry.run);
      if (result.quit) return result;
    }
  }

  // The preset in force, changed live: the wallpaper and the image the automatic preset follows, then the instances'
  // settings (one instance's in place, several as a button each); Escape goes back to the visualizer menu
  // target: a monitor with its own preset to start on (the monitors menu); without one, the monitor under the pointer
  // when it has its own preset (its look is the one in sight), else the look for every monitor
  async customizeMenu(monitor, { target = null } = {}) {
    this.customTarget = target ?? await this.ownPresetMonitor(monitor);
    try {
      return await this.customizeLoop(monitor);
    } finally {
      this.customTarget = null;
      this.customKeyed = false;
    }
  }

  async customizeLoop(monitor) {
    for (;;) {
      const state = await this.control.state();
      const visualizer = state.visualizer ?? {};
      const section = this.config.get().visualizer;
      const options = this.lookOptions(state);
      const wallpaper = state.wallpaper !== false;
      const follows = state.auto?.prefer === 'cover' ? 'cover' : 'wallpaper';
      const instances = lookInstances(section, options);
      const slots = slotsOf(instances);
      const slotted = new Set(slots.map(slot => slot.instance).filter(Boolean));
      // The monitors with a preset of their own, each a target besides every monitor (null)
      const targets = [null, ...(state.monitors ?? []).filter(item => item.preset).map(item => item.name)];
      const stepTarget = delta => { this.customTarget = targets[(targets.indexOf(this.customTarget) + delta + targets.length) % targets.length]; };
      const entries = [
        ...(targets.length > 1 ? [{ icon: VISUALIZER_ICONS.monitor, label: `monitor: ${this.customTarget ?? 'all'}`, caption: 'monitor', key: 'm',
          detail: this.customTarget ? `${this.customTarget}: ${options.preset}` : 'all', active: this.customKeyed, target: true,
          about: escapeMarkup(`changes ${this.customTarget ? `${this.customTarget}'s own preset, ${options.preset}` : 'the look on every monitor but those with their own'}; Shift+H and Shift+L (or Enter) step through all, ${targets.slice(1).join(', ')}`),
          step: delta => stepTarget(delta), run: async () => { stepTarget(1); return {}; } }] : []),
        // The look's wallpaper: none, the user's own playlist, or a wallpaper preset (display.wallpapers). The daemon's
        // own wallpaper switch is `backdrop start|stop --wallpaper`; here a stopped one says so.
        { icon: VISUALIZER_ICONS.wallpaper, label: 'wallpaper ▸', caption: 'wallpaper', key: 'w',
          detail: wallpaper ? wallpaperWords(lookWallpaper(section, options)) : 'stopped', active: wallpaper && lookWallpaper(section, options) !== false,
          ...(wallpaper ? setting(wallpaperWords(lookWallpaper(section, options)), 'what plays under the visualizer with this look: none, your playlist, or a wallpaper preset')
            : { about: escapeMarkup('The wallpaper is stopped (backdrop start --wallpaper)') }),
          run: () => this.wallpaperMenu(state) },
        { icon: VISUALIZER_ICONS.prefer, label: follows === 'cover' ? 'follow wallpaper' : 'follow cover', caption: 'auto follows', detail: follows, key: 'f',
          ...setting(follows, `the automatic preset and the colors go by the ${follows === 'cover' ? "song's cover" : 'wallpaper'}; Enter switches to the ${follows === 'cover' ? 'wallpaper' : 'cover'}`),
          run: () => this.sendVisualizer(state, { prefer: follows === 'cover' ? 'wallpaper' : 'cover' }) },
        ...slots.map(slot => {
          const look = slot.instance ? instanceLook(section, options, slot.instance) : null;
          const shown = slotOn(slot, look);
          return { icon: slotIcon(slot), label: `${slot.label} ▸`, caption: slot.label, detail: shown ? slotDetail(slot, look) : 'disabled', active: shown,
            ...setting(shown ? slotDetail(slot, look) : 'disabled', SLOT_ABOUT[slot.slot] ?? GLAVA_ABOUT),
            key: slot.key, run: () => this.slotMenu(monitor, slot.slot) };
        }),
        // Instances no slot holds (a second sleeve or projectM, a fifth GLava): their own menus, as before
        ...instances.filter(item => !slotted.has(item.name)).map(item => ({
          icon: VISUALIZER_ICONS.instance, label: `${item.name} ▸`, caption: item.name, detail: item.visible ? item.module : 'hidden', active: item.visible,
          about: escapeMarkup(`${item.visible ? `shown, ${item.module}` : 'hidden'}: an instance no slot holds; Enter opens its own settings`),
          run: () => this.instanceMenu(monitor, item.name)
        })),
        this.evenEntry()
      ];
      const item = await this.describe(monitor);
      const picked = await this.show({ prompt: 'customize', title: crumbs('customize', this.customKeyed ? `${options.preset} on ${this.customTarget}` : options.preset ?? 'none'), message: item.message, preview: item.preview,
        status: this.presetStatus(options), entries, keys: [QUIT_KEY], columns: 5 });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry || entry.disabled) continue;
      const result = await this.attempt(entry.run);
      if (result.quit) return result;
    }
  }

  // The look's wallpaper, applied at once: disabled (the look needs none), the user's own playlist, or a wallpaper preset
  // laid over it while the look is in force (daemon/WallpaperPresets.js); kept until reset or saved with the preset
  async wallpaperMenu(state) {
    const visualizer = state.visualizer ?? {};
    const options = this.lookOptions(state);
    const current = lookWallpaper(this.config.get().visualizer, options);
    const choices = [false, true, ...Object.keys(wallpapersOf(this.config.get().display))];
    const picked = await this.show({ prompt: 'wallpaper', title: crumbs('customize', 'wallpaper'),
      message: escapeMarkup(`wallpaper: ${wallpaperWords(current)}`), columns: 4, keys: [QUIT_KEY],
      entries: choices.map(value => ({ icon: VISUALIZER_ICONS.wallpaper, label: wallpaperWords(value), active: value === current,
        about: escapeMarkup(`${value === current ? 'in force: ' : ''}${value === false ? 'no wallpaper under the visualizer while this look is in force' : value === true ? 'your own playlist under the visualizer' : `the ${value} wallpaper preset (display.wallpapers) while this look is in force`}`) })) });
    if (picked === null || picked.again) return {};
    if (picked.key === QUIT_KEY) return { quit: true };
    if (choices[picked] === current) return {};
    return this.changeVisualizer(LOOK_KEY, { wallpaper: choices[picked] });
  }

  // One slot of customize (src/visualizer/slots.js). The veil is a choice of sleeve backgrounds, disabled first; the
  // others start with a disabled/enabled switch, then the settings of the instance behind them: sleeve's lyrics and
  // panel, projectM's and GLava's own with a region for position. Turning on an empty slot adds an instance.
  async slotMenu(monitor, name) {
    for (;;) {
      const state = await this.control.state();
      const visualizer = state.visualizer ?? {};
      const section = this.config.get().visualizer;
      const options = this.lookOptions(state);
      const instances = lookInstances(section, options);
      const slot = slotsOf(instances).find(item => item.slot === name);
      const look = slot.instance ? instanceLook(section, options, slot.instance) : null;
      const on = slotOn(slot, look);
      const context = { slot, look, on, instances, section, options };
      if (slot.slot === 'lyrics' || slot.slot === 'veil') await this.readSleeve();
      if (slot.engine === 'glava') await this.readGlava();
      const entries = keyed(slot.slot === 'veil' ? this.veilEntries(context) : [
        { icon: VISUALIZER_ICONS.power, label: on ? 'disable' : 'enable', caption: slot.label, detail: on ? 'enabled' : 'disabled', key: 'e', active: on,
          about: escapeMarkup(on ? `hides the ${slot.label} for this look` : slot.instance ? `shows the ${slot.label} again` : `adds the ${slot.label} to this look`),
          run: () => (on ? this.disableSlot(context) : this.enableSlot(context)) },
        ...(on ? this.slotEntries(slot, look, state, monitor) : [])
      ]);
      const item = await this.describe(monitor);
      const status = look ? this.visualizerStatus(state, slot.instance, look, options) : this.presetStatus(options);
      const picked = await this.show({ prompt: slot.label, title: crumbs('customize', slot.label), message: item.message, preview: item.preview,
        status, entries, keys: [QUIT_KEY], columns: Math.min(entries.length, slot.slot === 'lyrics' ? 5 : 6) });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry || entry.disabled) continue;
      const result = await this.attempt(entry.run);
      if (result.quit) return result;
    }
  }

  // The veil's choices: each a sleeve background, applied at once; disabled leaves the page see-through, and hides it
  // when the lyrics are off too
  // A strength entry comes first while a veil shows: its opacity, kept when another veil worked out from the wallpaper or
  // another cover is picked
  veilEntries({ slot, look, instances }) {
    const current = look && look.visible !== false ? veilOf(look.sleeve) : 'disabled';
    const lyricsOn = Boolean(look) && look.sleeve?.lyrics_area !== 'none';
    const strength = current === 'disabled' ? null : strengthOf(look.sleeve?.background);
    const strengthEntry = strength === null ? [] : [{
      icon: VISUALIZER_ICONS.opacity, label: 'strength ▸', caption: 'strength', detail: String(strength), key: 's',
      ...setting(strength, 'how strongly the veil shows, 0.05 to 1 (its opacity, apart from the page\'s). Shift+H and Shift+L step it by 0.1'),
      step: delta => this.changeVisualizer(slot.instance, { sleeve: { background: withStrength(look.sleeve.background, stepValue(delta > 0 ? '+0.1' : '-0.1', strength, { min: 0.05, max: 1 })) } }),
      run: () => this.visualizerStep(slot.instance, 'strength', OPACITIES, now => strengthOf(now.sleeve?.background) ?? 1,
        (value, now, nowLook) => ({ sleeve: { background: withStrength(nowLook.sleeve.background, stepValue(value, now, { min: 0.05, max: 1 })) } }))
    }];
    // A worked-out veil or cover keeps the strength set; a fixed shade is its own alpha
    const keep = sleeve => (strength !== null && strength !== 1 && !/^#/.test(sleeve.background) && sleeve.background !== 'transparent'
      ? { ...sleeve, background: withStrength(sleeve.background, strength) } : sleeve);
    // The artist's pictures need sleeve 0.110.0 (an older one shows the cover in their place)
    const needsArtist = label => label.startsWith('artist ') && !versionAtLeast(this.sleeveVersion, ARTIST_SINCE)
      ? `needs sleeve ${ARTIST_SINCE.join('.')}.0 or later${this.sleeveVersion ? ` (found ${this.sleeveVersion})` : ''}` : null;
    return [...strengthEntry, ...Object.entries(VEILS).map(([key, value]) => [key, keep(value)]).map(([label, sleeve]) => ({
      icon: VISUALIZER_ICONS.veil, label, active: label === current, key: label === 'disabled' ? 'e' : undefined,
      ...(needsArtist(label) ? { disabled: true } : {}),
      about: escapeMarkup(needsArtist(label) ?? `${label === current ? 'in force: ' : ''}${VEIL_ABOUT[label] ?? `sleeve's ${label} background behind the visualizer`}`),
      run: () => {
        if (label === 'disabled') return look ? this.changeVisualizer(slot.instance, { sleeve, ...(lyricsOn ? {} : { visible: false }) }) : {};
        if (!slot.instance) return this.changeVisualizer(slotName(slot, instances), deepMergeSleeve(slotInstance(slot, { what: 'veil' }), sleeve));
        return this.changeVisualizer(slot.instance, { visible: true, sleeve });
      }
    }))];
  }

  // Turns a slot on: adds an instance for an empty one, else shows its instance (for the lyrics, their area and panel
  // as the preset has them)
  enableSlot({ slot, look, instances, section, options }) {
    if (!slot.instance) return this.changeVisualizer(slotName(slot, instances), slotInstance(slot));
    if (slot.slot !== 'lyrics') return this.changeVisualizer(slot.instance, { visible: true });
    const own = instanceRaw(section, { preset: options.preset, live: {} }, slot.instance).sleeve ?? {};
    const area = own.lyrics_area && own.lyrics_area !== 'none' ? own.lyrics_area : null;
    const now = area || own.now !== 'lyrics' ? own.now ?? null : 'minimal';
    return this.changeVisualizer(slot.instance, { visible: true, sleeve: { lyrics_area: area, now } });
  }

  // Turns a slot off by hiding its instance; the lyrics leave sleeve's page to the veil while one shows
  disableSlot({ slot, look }) {
    if (slot.slot !== 'lyrics') return this.changeVisualizer(slot.instance, { visible: false });
    const veilOn = veilOf(look.sleeve) !== 'disabled';
    return this.changeVisualizer(slot.instance, { sleeve: { lyrics_area: 'none', now: 'lyrics' }, ...(veilOn ? {} : { visible: false }) });
  }

  // A slot's settings: instanceEntries for its engine, with a region for position (GLava and projectM) and without
  // position and colors for the lyrics, which fill the page
  slotEntries(slot, look, state, monitor) {
    const entries = this.instanceEntries(slot.instance, look, state, monitor);
    if (slot.slot === 'lyrics') return [...entries.filter(entry => entry.key !== 'r' && entry.key !== 'c'), ...this.lyricsEntries(slot.instance, look)];
    const anchors = ANCHORS.map(anchor => `anchored ${anchor}`);
    const current = regionOf(look.rect) ?? (look.rect ? 'own area' : `anchored ${look.anchor}`);
    return entries.map(entry => (entry.key !== 'r' ? entry : {
      icon: VISUALIZER_ICONS.position, label: 'region ▸', caption: 'region', detail: current, key: 'r',
      ...setting(current, 'where on the monitor it draws: a region of the screen, or anchored to an edge or corner'),
      run: () => this.pickMenu(slot.instance, 'region', [...Object.keys(REGIONS), ...anchors], current,
        value => (REGIONS[value] ? { rect: REGIONS[value] } : { rect: null, placement: { anchor: value.replace('anchored ', '') } }),
        // Where each is, with a small map of the screen
        { columns: 6, about: value => (REGIONS[value] ? `${escapeMarkup(sentence(regionAbout(REGIONS[value])))}\n${regionMap(REGIONS[value]).join('\n')}`
          : escapeMarkup(`At its own size, ${value === 'anchored fill' ? 'filling the monitor' : value === 'anchored center' ? 'in the middle' : `against the ${value.replace('anchored ', '')} edge`}`)) })
    }));
  }

  // The song panel's settings, a menu of their own in two rows: how it stands on the page, then its parts, each with a
  // menu of its own
  songPanelMenu(instance) {
    return this.fieldsMenu(instance, { prompt: 'song panel', title: crumbs('customize', 'song panel'), columns: 4,
      message: (style, look) => `song panel: ${look.sleeve.now ?? 'default'}, ${look.sleeve.now_position ?? 'top-left'}`,
      entriesOf: (fields, look) => this.songPanelEntries(instance, look, fields) });
  }

  songPanelEntries(instance, look, fields) {
    const style = look.sleeve.style ?? {};
    const now = look.sleeve.now ?? null;
    const position = look.sleeve.now_position ?? 'top-left';
    const stepped = (choices, current, toChanges) => delta => this.changeVisualizer(instance, toChanges(stepChoice(choices, current, delta)));
    // The layout lyrics shows no panel: nothing to size or move. Options the installed sleeve does not take yet stay in
    // place, disabled, saying which sleeve they need
    const panel = (entry, version = null) => {
      if (now === 'lyrics') return { ...entry, disabled: true, step: undefined, about: escapeMarkup(`${entry.text}. The layout lyrics shows no panel`) };
      return version ? this.lyricsKit(instance, look).gated(entry, version) : entry;
    };
    return [
      { icon: VISUALIZER_ICONS.module, label: 'layout ▸', caption: 'layout', detail: now ?? 'default', key: 'm',
        ...setting(now ?? 'default', 'what the song panel shows, from nothing to a card with the cover. Shift+H and Shift+L step it'),
        step: stepped(SLEEVE_NOW, now ?? SLEEVE_NOW[0], next => ({ sleeve: { now: next } })),
        run: () => this.pickMenu(instance, 'layout', SLEEVE_NOW, now, next => ({ sleeve: { now: next } })) },
      panel({ icon: VISUALIZER_ICONS.position, label: 'position ▸', caption: 'position', detail: position, key: 'p',
        ...setting(position, 'where the song panel stands on the page. Shift+H and Shift+L step it'),
        step: stepped(SLEEVE_POSITIONS, position, next => ({ sleeve: { now_position: next } })),
        run: () => this.pickMenu(instance, 'panel', SLEEVE_POSITIONS, position, next => ({ sleeve: { now_position: next } })) }),
      this.fieldEntry(instance, fields.now_size, { key: 's', caption: 'size', pick: 'panel size' }),
      this.fieldEntry(instance, fields.now_margin, { key: 'g', icon: VISUALIZER_ICONS.position, caption: 'margin', pick: 'panel margin' }),
      panel({ icon: VISUALIZER_ICONS.text, label: 'text ▸', caption: 'text', detail: setCount(style, PANEL_TEXT_STYLES), key: 't',
        ...setting(setCount(style, PANEL_TEXT_STYLES), 'the panel\'s text: its size, colors, font, weights, glow and halo'),
        run: () => this.panelTextMenu(instance) }, NOW_STYLE_SINCE),
      panel({ icon: VISUALIZER_ICONS.image, label: 'cover ▸', caption: 'cover', detail: setCount(style, PANEL_COVER_STYLES), key: 'c',
        ...setting(setCount(style, PANEL_COVER_STYLES), 'the panel\'s cover: its size, picture, corners, shadow, and whether it turns like a record'),
        run: () => this.panelCoverMenu(instance) }, NOW_STYLE_SINCE),
      panel({ icon: VISUALIZER_ICONS.veil, label: 'backing ▸', caption: 'backing', detail: fields.now_backing.current, key: 'b',
        ...setting(fields.now_backing.current, 'what is behind the panel: its color, padding, corners, edge, shape and more'),
        run: () => this.panelBackingMenu(instance) }, NOW_STYLE_SINCE),
      panel({ icon: VISUALIZER_ICONS.opacity, label: 'opacity ▸', caption: 'opacity', detail: this.opacitySummary(style, true), key: 'o',
        ...setting(this.opacitySummary(style, true), 'how strongly the panel shows: as a whole, its cover, its text, and each part of it'),
        run: () => this.opacityMenu(instance, true) }, PART_OPACITIES_SINCE)
    ];
  }

  // The panel's text (sleeve 0.80.0; the halo 0.82.0, the font and spacing 0.100.0)
  panelTextMenu(instance) {
    const choice = (fields, id, key, caption, swatches = false) => this.fieldEntry(instance, fields[id], { key, caption, pick: `panel ${fields[id].label.toLowerCase()}`, swatches });
    return this.fieldsMenu(instance, {
      prompt: 'panel text', title: crumbs('customize', 'song panel', 'text'), columns: 5, message: () => 'the song panel\'s text',
      entriesOf: fields => [
        choice(fields, 'now_text_size', 's', 'size'), choice(fields, 'now_color', 'r', 'color', true), choice(fields, 'now_dim_color', 'd', 'dim color', true),
        choice(fields, 'now_font', 'f', 'font'), choice(fields, 'now_letter_spacing', 'n', 'spacing'),
        choice(fields, 'now_weight', 'e', 'weight'), choice(fields, 'now_title_weight', 'i', 'title weight'), choice(fields, 'now_glow', 'w', 'glow', true),
        choice(fields, 'now_halo', 'a', 'halo'), choice(fields, 'now_halo_size', 'z', 'halo size')
      ]
    });
  }

  // The sleeve version the pages take options by and its style defaults, read once a menu
  async readSleeve() {
    this.readingSleeve ??= (async () => {
      const version = await this.readSleeveVersion();
      [this.sleeveDefaults, this.fonts, this.lyricStyles] = await Promise.all([this.readSleeveDefaults(version).catch(() => null), installedFonts(), this.readLyricStyles(version).catch(() => null)]);
      this.sleeveVersion = version;
    })();
    await this.readingSleeve;
  }

  // Reads it ahead of the first Shift+I, which would wait half a second for it, once the menu has been open a moment:
  // one closed at once by a key starts nothing. Returns what calls it off.
  readAhead() {
    if (!this.fork || this.forkOption !== undefined) return () => {};
    const timer = setTimeout(() => this.readSleeve().catch(() => {}), READ_AHEAD_MS);
    return () => clearTimeout(timer);
  }

  // A sleeve instance's settings as styleFields gives them (src/visualizer/styleFields.js), by id: the value in force,
  // the choices with their changes, and why one is disabled; the web Visualizer page draws the same
  fieldsOf(look) {
    return Object.fromEntries(styleFields(look, this.sleeveVersion, this.sleeveDefaults, this.fonts).map(item => [item.id, item]));
  }

  // A menu entry from one of those fields, saying what the field does (FIELD_HELP), with this menu's own touches: its key,
  // icon, label (the field's, lowercase, by default), caption, a note after the field's text (or one for the value in
  // force), the pick menu's title, and swatches for colors. Shift+H and Shift+L step through the choices. A field
  // disabled for the sleeve's version says so as it is; another reason follows what the field does.
  fieldEntry(instance, field, { key, icon, label, caption, note = '', pick, swatches = false, step = true }) {
    const name = typeof caption === 'string' ? caption : label ?? field.label.toLowerCase();
    icon = kindIcon(`${field.id} ${name}`, icon);
    const current = field.current;
    const usable = field.choices.filter(choice => choice.changes);
    const names = usable.map(choice => choice.name);
    const choiceOf = name => usable.find(choice => choice.name === name);
    const swatchLook = { icon: name => colorSwatch(choiceOf(name)?.value),
      about: name => (colorStops(choiceOf(name)?.value) ? `${colorSwatch(choiceOf(name).value, 16)}  ${choiceOf(name).value}` : null) };
    // A font's choices are drawn in it
    const face = name => `face="${escapeMarkup(fontFace(choiceOf(name)?.value ?? 'inherit'))}"`;
    const fontLook = { columns: 5, icon: name => `<span ${face(name)}>Aa</span>`,
      about: name => `<span ${face(name)} font_size="x-large">The words as they are sung</span>${fontAbout(name) ? `\n${escapeMarkup(fontAbout(name))}` : ''}` };
    const look = field.id === 'font' || field.id === 'now_font' ? fontLook : swatches ? swatchLook : {};
    const more = typeof note === 'function' ? note(current) : note;
    const entry = {
      icon, label: `${label ?? field.label.toLowerCase()} ▸`, caption: name, detail: current, key,
      ...setting(current, `${field.about}${more ? `. ${more}` : ''}${step ? '. Shift+H and Shift+L step it' : ''}`),
      step: step ? delta => this.changeVisualizer(instance, choiceOf(stepChoice(names, current, delta)).changes) : undefined,
      run: () => this.pickMenu(instance, pick, names, current, name => choiceOf(name).changes, look)
    };
    if (!field.disabled) return entry;
    return { ...entry, disabled: true, step: undefined, about: escapeMarkup(field.needs ? field.disabled : `${field.about}. ${sentence(field.disabled)}`) };
  }

  // The lyrics' own background and text (sleeve 0.56.0 and 0.57.0), each a pick sent live
  // What the lyrics menu and the words menu share besides the fields: the look's style, a note on gradients, a button's
  // value line and a button gated on a sleeve version
  lyricsKit(instance, look) {
    const style = look.sleeve.style ?? {};
    // Gradients for the colors from sleeve 0.76.0 (the fields offer them only then)
    const gradients = versionAtLeast(this.sleeveVersion, LYRIC_GRADIENTS_SINCE);
    const gradientNote = gradients ? '' : ` Gradients need sleeve ${LYRIC_GRADIENTS_SINCE.join('.')}.0 or later.`;
    // Options the installed sleeve does not take yet stay in place, disabled, saying which sleeve they need
    const needs = since => (versionAtLeast(this.sleeveVersion, since) ? null : `needs sleeve ${since.join('.')}.0 or later${this.sleeveVersion ? ` (found ${this.sleeveVersion})` : ''}`);
    const gated = (entry, since) => {
      const missing = needs(since);
      return missing ? { ...entry, disabled: true, about: escapeMarkup(missing), step: undefined } : entry;
    };
    return { style, gated, gradientNote };
  }

  lyricsEntries(instance, look) {
    const { style, gated, gradientNote } = this.lyricsKit(instance, look);
    const fields = this.fieldsOf(look);
    const backgroundStrength = strengthOf(look.sleeve.lyrics_background);
    const words = look.sleeve.lyrics_words ?? 'fill';
    const opacity = { icon: VISUALIZER_ICONS.opacity, label: 'background opacity ▸', caption: 'background opacity', detail: String(backgroundStrength ?? 1),
      ...setting(backgroundStrength ?? 1, `${fields.background_opacity.about}. Shift+H and Shift+L step it by 0.1`),
      step: delta => this.changeVisualizer(instance, { sleeve: { lyrics_background: withStrength(look.sleeve.lyrics_background, stepValue(delta > 0 ? '+0.1' : '-0.1', backgroundStrength ?? 1, { min: 0.05, max: 1 })) } }),
      run: () => this.visualizerStep(instance, 'opacity', OPACITIES, now => strengthOf(now.sleeve?.lyrics_background) ?? 1,
        (picked, now, nowLook) => ({ sleeve: { lyrics_background: withStrength(nowLook.sleeve.lyrics_background, stepValue(picked, now, { min: 0.05, max: 1 })) } })) };
    const field = (id, caption, key, pick, options = {}) => this.fieldEntry(instance, fields[id], { key, caption, pick, ...options });
    const colors = { swatches: true, note: gradientNote };
    // Those without a key: the slot's menu has the 15 a kept rofi binds already (the arrows and h j k l reach the rest)
    return [
      this.lyricStyles ? this.stylesEntry(instance) : this.lyricGalleryEntry(instance),
      // The text and its colors
      field('text_size', 'text size', 's', 'text size'),
      field('text_color', 'text color', 't', 'text color', colors),
      field('coming_color', 'coming color', 'c', 'coming color', colors),
      field('line_color', 'line color', 'i', 'line color', colors),
      field('glow', 'glow', 'a', 'glow', { swatches: true }),
      gated({ icon: VISUALIZER_ICONS.lyrics, label: 'words ▸', caption: 'words', detail: words, key: 'w',
        ...setting(words, 'the words being sung: their style, colors, glow, size and effects. Shift+H and Shift+L step the style'),
        step: this.fieldEntry(instance, fields.words, { caption: 'words' }).step,
        run: () => this.wordsMenu(instance) }, [0, 67]),
      gated({ icon: VISUALIZER_ICONS.text, label: 'lettering ▸', caption: 'lettering', detail: this.letteringSummary(style),
        ...setting(this.letteringSummary(style), 'the font, case, spacing and outline, how the other lines look, and a tilt'),
        run: () => this.letteringMenu(instance) }, CONTAINERS_SINCE),
      gated({ icon: VISUALIZER_ICONS.text, label: 'weights and fades ▸', caption: 'weights and fades', detail: this.textSummary(style),
        ...setting(this.textSummary(style), 'how bold the lines are, how they fade out at the top and bottom, the count-in and the backing vocals'),
        run: () => this.textMenu(instance) }, TEXT_STYLE_SINCE),
      // How the lines run
      field('direction', 'direction', undefined, 'lyrics direction', { icon: VISUALIZER_ICONS.position }),
      field('song_fade', 'song fade', undefined, 'song fade'),
      // What is behind them
      field('lyrics_background', 'background', 'u', 'lyrics background', { swatches: true }),
      fields.background_opacity.disabled
        ? { ...opacity, disabled: true, step: undefined, about: escapeMarkup(`${fields.background_opacity.about}. ${sentence(fields.background_opacity.disabled)}`) } : opacity,
      field('edge', 'background edge', undefined, 'edge', { swatches: true }),
      field('corners', 'background corners', undefined, 'corners', { swatches: true }),
      gated({ icon: VISUALIZER_ICONS.veil, label: 'backing ▸', caption: 'backing', detail: this.backingSummary(style),
        ...setting(this.backingSummary(style), 'more for the background: its shape, blur, gradient, shadow and border, and a halo behind the words'),
        run: () => this.backingMenu(instance) }, SOFT_BACKINGS_SINCE),
      gated({ icon: VISUALIZER_ICONS.opacity, label: 'part opacity ▸', caption: 'part opacity', detail: this.opacitySummary(style, false),
        ...setting(this.opacitySummary(style, false), 'how strongly each part shows: the lyrics, the current, coming and past lines, the glow and the page'),
        run: () => this.opacityMenu(instance, false) }, PART_OPACITIES_SINCE)
    ];
  }

  // A menu of one instance's fields: entriesOf gives its entries from the look in force, and message what it says above
  async fieldsMenu(instance, { prompt, title, columns, message, entriesOf }) {
    for (;;) {
      const state = await this.control.state();
      const options = this.lookOptions(state);
      const look = instanceLook(this.config.get().visualizer, options, instance);
      const entries = keyed(entriesOf(this.fieldsOf(look), look));
      const picked = await this.show({ prompt, title, message: escapeMarkup(message(look.sleeve.style ?? {}, look)), columns, entries, keys: [QUIT_KEY] });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry || entry.disabled) continue;
      const result = await this.attempt(entry.run);
      if (result.quit) return result;
    }
  }

  // The panel's cover (its size sleeve 0.80.0, the rest 0.100.0, the artist's portrait 0.110.0)
  panelCoverMenu(instance) {
    const choice = (fields, id, key, caption) => this.fieldEntry(instance, fields[id], { key, label: caption, caption, icon: VISUALIZER_ICONS.module, pick: `cover ${caption}` });
    return this.fieldsMenu(instance, {
      prompt: 'panel cover', title: crumbs('customize', 'song panel', 'cover'), columns: 5, message: () => 'the song panel\'s cover',
      entriesOf: fields => [
        choice(fields, 'now_cover_size', 'c', 'size'), choice(fields, 'now_art', 'p', 'picture'), choice(fields, 'now_cover_corners', 'n', 'corners'),
        choice(fields, 'now_cover_shadow', 'd', 'shadow'), choice(fields, 'now_cover_spin', 's', 'spin')
      ]
    });
  }

  // The lettering changed from sleeve's own, e.g. "font serif, tilt slight"; "plain" for none
  letteringSummary(style) {
    const names = ['font', 'font-style', 'case', 'letter-spacing', 'line-gap', 'outline', 'rest-scale', 'rest-blur', 'current-background', 'tilt', 'margin', 'anchor'];
    const set = names.filter(name => style[`--lyrics-${name}`] !== undefined).map(name => (name === 'current-background' ? 'plate' : name.replace('-', ' ')));
    return set.length ? set.join(', ') : 'plain';
  }

  // The lyrics' lettering (sleeve 0.100.0): fonts and spacing, the lines not being sung, and where the lines stand
  letteringMenu(instance) {
    const choice = (fields, id, key, caption) => this.fieldEntry(instance, fields[id], { key, icon: VISUALIZER_ICONS.text, caption, pick: fields[id].label.toLowerCase() });
    return this.fieldsMenu(instance, {
      prompt: 'lettering', title: crumbs('customize', 'lyrics', 'lettering'), columns: 4, message: style => `lettering: ${this.letteringSummary(style)}`,
      entriesOf: fields => [
        choice(fields, 'font', 'f', 'font'), choice(fields, 'font_style', 'i', 'style'), choice(fields, 'case', 'c', 'case'), choice(fields, 'letter_spacing', 's', 'spacing'),
        choice(fields, 'outline', 'o', 'outline'), choice(fields, 'plate', 'p', 'plate'), choice(fields, 'rest_scale', 'z', 'other lines'), choice(fields, 'rest_blur', 'b', 'others\' blur'),
        choice(fields, 'line_gap', 'g', 'line gap'), choice(fields, 'margin', 'm', 'margin'), choice(fields, 'anchor', 'a', 'height'), choice(fields, 'tilt', 't', 'tilt')
      ]
    });
  }

  // The song panel's backing (sleeve 0.80.0, from the gradient on 0.100.0): its color and reach, its outline, then what
  // is drawn on and through it
  panelBackingMenu(instance) {
    const choice = (fields, id, key, caption, swatches = false) => this.fieldEntry(instance, fields[id], { key, icon: VISUALIZER_ICONS.veil, label: caption, caption, pick: `panel ${caption}`, swatches });
    return this.fieldsMenu(instance, {
      prompt: 'panel backing', title: crumbs('customize', 'song panel', 'backing'), columns: 5, message: style => `backing: ${choiceName(NOW_BACKGROUNDS, style['--now-background'], 'none')}`,
      entriesOf: fields => [
        choice(fields, 'now_backing', 'u', 'color', true), choice(fields, 'now_backing_gradient', 'g', 'gradient'), choice(fields, 'now_backing_padding', 'a', 'padding'),
        choice(fields, 'now_backing_shape', 's', 'shape'), choice(fields, 'now_backing_corners', 'n', 'corners'),
        choice(fields, 'now_backing_edge', 'f', 'edge'), choice(fields, 'now_backing_falloff', 'w', 'falloff'), choice(fields, 'now_backing_mask', 'm', 'mask'),
        choice(fields, 'now_backing_border', 'o', 'border'), choice(fields, 'now_backing_shadow', 'd', 'shadow'), choice(fields, 'now_backing_inner_shadow', 'i', 'inner shadow'),
        choice(fields, 'now_backing_blur', 'b', 'blur'), choice(fields, 'now_backing_saturate', undefined, 'blur saturation'), choice(fields, 'now_backing_brightness', undefined, 'blur brightness')
      ]
    });
  }

  // The soft backing in a few words: its shape, blur and halo when set, e.g. "ellipse, halo soft"; "plain" for none
  backingSummary(style) {
    const shape = choiceName(LYRICS_SHAPES, style['--lyrics-background-shape'], 'rectangle');
    const blur = choiceName(LYRICS_BLURS, style['--lyrics-background-blur'], 'none');
    const halo = choiceName(LYRICS_HALOS, style['--lyrics-halo'], 'off');
    const parts = [shape !== 'rectangle' && shape, blur !== 'none' && `blur ${blur}`, halo !== 'off' && `halo ${halo}`].filter(Boolean);
    return parts.length ? parts.join(', ') : 'plain';
  }

  // Softer lyrics backings (sleeve 0.79.0; from the gradient on 0.100.0, the blend 0.101.0): the background's outline,
  // what is drawn on and through it, then the halo and how the lyrics fade with it
  backingMenu(instance) {
    const choice = (fields, id, key, caption = fields[id].label.toLowerCase()) => this.fieldEntry(instance, fields[id], { key, icon: VISUALIZER_ICONS.veil, caption, pick: fields[id].label.toLowerCase() });
    return this.fieldsMenu(instance, {
      prompt: 'backing', title: crumbs('customize', 'lyrics', 'backing'), columns: 5, message: style => `backing: ${this.backingSummary(style)}`,
      entriesOf: fields => [
        choice(fields, 'shape', 's'), choice(fields, 'falloff', 'f'), choice(fields, 'mask', 'm'), choice(fields, 'border', 'o'), choice(fields, 'gradient', 'g'),
        choice(fields, 'shadow', 'd'), choice(fields, 'inner_shadow', 'i'), choice(fields, 'blend', 'e'), choice(fields, 'blur', 'b'), choice(fields, 'saturate', undefined),
        choice(fields, 'brightness', undefined), choice(fields, 'halo', 'a'), choice(fields, 'halo_size', 'z'),
        choice(fields, 'lyrics_mask', 't'), choice(fields, 'lyrics_mask_edge', 'w', 'mask edge'), choice(fields, 'vignette', 'v', 'vignette')
      ]
    });
  }

  // The lyric text's settings in a few words: its weight and those changed from sleeve's own, e.g. "700, fades long"
  textSummary(style) {
    const weight = String(style['--lyrics-weight'] ?? '700');
    const changed = [['fade', style['--lyrics-fade-top'] ?? style['--lyrics-fade-bottom']], ['count-in', style['--lyrics-count-in']],
      ['scrim', style['--lyrics-scrim-blur'] ?? style['--lyrics-scrim-edge']], ['backing', style['--lyrics-backing-size'] ?? style['--lyrics-backing-opacity']]]
      .filter(([, set]) => set !== undefined).map(([name]) => name);
    return [weight, ...changed].join(', ');
  }

  // The lyric text's own settings: how bold it is, how it fades, the scrim behind it, then count-in and backing vocals
  textMenu(instance) {
    const choice = (fields, id, key, caption) => this.fieldEntry(instance, fields[id], { key, icon: VISUALIZER_ICONS.text, caption, pick: fields[id].label.toLowerCase() });
    return this.fieldsMenu(instance, {
      prompt: 'lyrics text', title: crumbs('customize', 'lyrics', 'text'), columns: 5, message: style => `text: ${this.textSummary(style)}`,
      entriesOf: fields => [
        choice(fields, 'weight', 'w', 'weight'), choice(fields, 'current_weight', 'c', 'current weight'), choice(fields, 'fade_top', 't', 'fade top'),
        choice(fields, 'fade_bottom', 'b', 'fade bottom'), choice(fields, 'clear_top', 'a', 'clear above'),
        choice(fields, 'clear_bottom', 'e', 'clear below'), choice(fields, 'row_gap', 'g', 'row gap'), choice(fields, 'fade_side', 'f', 'fade sides'),
        choice(fields, 'scrim_blur', 's', 'scrim blur'), choice(fields, 'scrim_edge', 'd', 'scrim edge'),
        choice(fields, 'count_in', 'n', 'count-in'), choice(fields, 'backing_size', 'v', 'vocals size'), choice(fields, 'backing_opacity', 'o', 'vocals opacity'),
        choice(fields, 'swell_size', 'r', 'swell'),
        // Without a key: a kept rofi binds 15, Escape taking the 16th, and q is one of them
        choice(fields, 'pulse_glow', null, 'pulse')
      ]
    });
  }

  // The parts' opacities that are not 1, e.g. "past lines 0.5, glow 0.6", or "all 1"
  opacitySummary(style, now) {
    const set = PART_OPACITIES.filter(part => Boolean(part.now) === now && partOpacity(style[part.variable], partFallback(part, this.sleeveDefaults)) !== Number(partFallback(part, this.sleeveDefaults)))
      .map(part => `${part.name} ${partOpacity(style[part.variable], partFallback(part, this.sleeveDefaults))}`);
    return set.length ? set.join(', ') : 'all 1';
  }

  // An opacity for each part of the lyrics page (now false) or of the song panel (now true), from sleeve 0.78.0: each a
  // step menu, and Shift+H and Shift+L step the highlighted one by 0.1
  async opacityMenu(instance, now) {
    await this.readSleeve();
    for (;;) {
      const state = await this.control.state();
      const options = this.lookOptions(state);
      const look = instanceLook(this.config.get().visualizer, options, instance);
      const style = look.sleeve.style ?? {};
      const toChanges = variable => (picked, current) => ({ sleeve: { style: { [variable]: String(stepValue(picked, current, { min: 0, max: 1 })) } } });
      const entries = keyed(PART_OPACITIES.filter(part => Boolean(part.now) === now).map(part => {
        const fallback = partFallback(part, this.sleeveDefaults);
        const current = partOpacity(style[part.variable], fallback);
        const entry = {
          icon: VISUALIZER_ICONS.opacity, label: `${part.name} ▸`, caption: part.name, detail: String(current),
          ...setting(current, `${part.about}, 0 to 1. Shift+H and Shift+L step it by 0.1`),
          step: delta => this.changeVisualizer(instance, toChanges(part.variable)(delta > 0 ? '+0.1' : '-0.1', current)),
          run: () => this.visualizerStep(instance, 'opacity', OPACITIES, nowLook => partOpacity(nowLook.sleeve.style?.[part.variable], fallback), toChanges(part.variable))
        };
        return this.lyricsKit(instance, look).gated(entry, part.since ?? PART_OPACITIES_SINCE);
      }));
      const where = now ? 'song panel' : 'lyrics';
      const picked = await this.show({ prompt: 'opacity', title: crumbs('customize', where, 'opacity'),
        message: escapeMarkup(`opacity: ${this.opacitySummary(style, now)}`), columns: 5, entries, keys: [QUIT_KEY] });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry || entry.disabled) continue;
      const result = await this.attempt(entry.run);
      if (result.quit) return result;
    }
  }

  // The words being sung, a menu of their own: their style and ease, sung color and glow, and from sleeve 0.77.0 the
  // word's own color, glow, size, lift and effects
  wordsMenu(instance) {
    return this.fieldsMenu(instance, { prompt: 'words', title: crumbs('customize', 'lyrics', 'words'), columns: 5,
      message: (style, look) => `words: ${look.sleeve.lyrics_words ?? 'fill'}`, entriesOf: (fields, look) => this.wordsEntries(instance, look, fields) });
  }

  wordsEntries(instance, look, fields) {
    const { gated, gradientNote } = this.lyricsKit(instance, look);
    const effects = wordEffectsOf(look.sleeve.lyrics_word_effects).join(' ') || 'none';
    const word = (id, key, caption, options = {}) => this.fieldEntry(instance, fields[id], { key, caption, pick: fields[id].label.toLowerCase(), ...options });
    const colors = { swatches: true, note: gradientNote };
    const kind = (pick, current) => PICK_ABOUT[pick][current] && `${sentence(current)}: ${PICK_ABOUT[pick][current]}`;
    return [
      word('words', 'w', 'style', { pick: 'word style', icon: VISUALIZER_ICONS.lyrics, note: current => kind('word style', current) }),
      word('word_ease', 'e', 'ease', { pick: 'word ease', icon: VISUALIZER_ICONS.duration, note: current => kind('word ease', current) }),
      gated({ icon: VISUALIZER_ICONS.auto, label: 'effects ▸', caption: 'effects', detail: effects, key: 'x',
        ...setting(effects, 'effects over the word style, any of them together: pick each to turn it on or off'),
        run: () => this.wordEffectsMenu(instance) }, WORD_LOOKS_SINCE),
      word('word_size', 's', 'word size'), word('word_lift', 'f', 'word lift', { swatches: true }),
      word('sung_color', 'c', 'sung color', colors), word('sung_glow', 'g', 'sung glow', { swatches: true }),
      word('word_color', 'o', 'word color', colors), word('word_glow', 'u', 'word glow', { swatches: true })
    ];
  }

  // Word effects, any of them at once: each pick turns one on or off and the menu stays; none turns them all off
  async wordEffectsMenu(instance) {
    for (;;) {
      const state = await this.control.state();
      const options = this.lookOptions(state);
      const look = instanceLook(this.config.get().visualizer, options, instance);
      const on = wordEffectsOf(look.sleeve.lyrics_word_effects);
      const { gated } = this.lyricsKit(instance, look);
      const entries = [
        { icon: VISUALIZER_ICONS.power, label: 'none', active: !on.length, effects: [],
          about: escapeMarkup(on.length ? 'turns every effect off' : 'in force: no effects, the word style alone') },
        ...SLEEVE_WORD_EFFECTS.map(effect => gated({
          icon: VISUALIZER_ICONS.module, label: effect, active: on.includes(effect),
          effects: on.includes(effect) ? on.filter(name => name !== effect) : [...on, effect],
          about: `${on.includes(effect) ? '<b>on</b>' : 'off'}  ·  ${escapeMarkup(WORD_EFFECT_ABOUT[effect])}`
        }, SLEEVE_LATER_EFFECTS.includes(effect) ? LATER_EFFECTS_SINCE : WORD_LOOKS_SINCE))
      ];
      const picked = await this.show({ prompt: 'effects', title: crumbs('customize', 'lyrics', 'words', 'effects'),
        message: escapeMarkup(`effects: ${on.join(' ') || 'none'}`), columns: 5, entries, keys: [QUIT_KEY] });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again || !Number.isInteger(picked) || !entries[picked] || entries[picked].disabled) continue;
      const next = SLEEVE_WORD_EFFECTS.filter(name => entries[picked].effects.includes(name)).join(' ') || 'none';
      await this.changeVisualizer(instance, { sleeve: { lyrics_word_effects: next } });
    }
  }

  // One instance's own menu, with several: shown or hidden, then its settings; Escape goes back to the visualizer menu
  async instanceMenu(monitor, instance) {
    for (;;) {
      const state = await this.control.state();
      const visualizer = state.visualizer ?? {};
      if (!(visualizer.instances ?? []).includes(instance)) return {};
      const options = this.lookOptions(state);
      const look = instanceLook(this.config.get().visualizer, options, instance);
      const item = await this.describe(monitor);
      await this.readGlava();
      const entries = keyed([
        { icon: VISUALIZER_ICONS.power, label: look.visible ? 'hide' : 'show', caption: instance, detail: look.visible ? 'shown' : 'hidden', key: 'e', active: look.visible,
          about: escapeMarkup(look.visible ? `hides ${instance} for this look` : `shows ${instance} again`),
          run: () => this.changeVisualizer(instance, { visible: !look.visible }) },
        ...this.instanceEntries(instance, look, state, monitor)
      ]);
      const picked = await this.show({ prompt: instance, title: crumbs('customize', instance), message: item.message, preview: item.preview,
        status: this.visualizerStatus(state, instance, look, options), entries, keys: [QUIT_KEY], columns: 5 });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry || entry.disabled) continue;
      const result = await this.attempt(entry.run);
      if (result.quit) return result;
    }
  }

  // An instance's settings for its engine: sleeve's song panel and alignment, projectM's frame rate and
  // preset time, or GLava's module and amplify; then opacity, position and colors
  // The installed glava's version and its gallery's presets, read once a menu
  async readGlava() {
    if (this.glavaVersion === undefined) this.glavaVersion = await this.readGlavaVersion();
    if (this.galleryPresets === undefined) this.galleryPresets = await this.readPresets(this.glavaVersion ?? null).catch(() => []);
  }

  // Whether the installed glava has a feature (GLAVA_FEATURES), as read for this menu
  glavaHas(feature) {
    return glavaAtLeast(this.glavaVersion ?? null, GLAVA_FEATURES[feature]);
  }

  // The modules this glava draws (vu from 1.34)
  glavaModules() {
    return MODULES.filter(module => !MODULE_FEATURES[module] || this.glavaHas(MODULE_FEATURES[module]));
  }

  instanceEntries(instance, look, state = {}, monitor = null) {
    const isGlava = !['sleeve', 'projectm', 'lavfi'].includes(look.engine);
    return [
      ...(look.engine === 'sleeve' ? [
        { icon: VISUALIZER_ICONS.music, label: 'song panel ▸', caption: 'song panel', detail: look.sleeve.now ?? 'default', key: 'n',
          ...setting(look.sleeve.now ?? 'default', 'the panel naming the song: its title, artist, cover and progress, apart from the lyrics'),
          run: () => this.songPanelMenu(instance) },
        { icon: VISUALIZER_ICONS.position, label: 'align ▸', caption: 'align', detail: look.sleeve.lyrics_align ?? 'default', key: 'g',
          ...setting(look.sleeve.lyrics_align ?? 'default', 'which side of their area the lyrics line up on'),
          run: () => this.pickMenu(instance, 'align', SLEEVE_ALIGNS, look.sleeve.lyrics_align, align => ({ sleeve: { lyrics_align: align } })) },
        // How the cover is drawn, only where the background is the cover: a veil or a see-through page shows none
        ...(coverShown(look) ? [{ icon: VISUALIZER_ICONS.module, label: 'cover ▸', caption: 'cover', detail: look.sleeve.cover ?? 'default', key: 'b',
          ...setting(look.sleeve.cover ?? 'default', 'how the song\'s cover is drawn as the page\'s background'),
          run: () => this.pickMenu(instance, 'cover', Object.keys(SLEEVE_COVERS), look.sleeve.cover, cover => ({ sleeve: { cover } })) }] : [])
      ] : look.engine === 'lavfi' ? [
        // lavfi's bars: how many (FFmpeg draws a column each) and the frame rate; its one color is fixed in the config
        { icon: VISUALIZER_ICONS.size, label: 'bars ▸', caption: 'bars', detail: String(look.lavfi.bars), key: 'm',
          ...setting(look.lavfi.bars, 'how many bars across. Shift+H and Shift+L step it by 8'),
          step: delta => this.changeVisualizer(instance, { lavfi: { bars: stepValue(delta > 0 ? '+8' : '-8', look.lavfi.bars, { min: 8, max: 512, digits: 0 }) } }),
          run: () => this.visualizerStep(instance, 'bars', LAVFI_BARS, current => current.lavfi.bars,
            (value, current) => ({ lavfi: { bars: stepValue(value, current, { min: 8, max: 512, digits: 0 }) } })) },
        { icon: VISUALIZER_ICONS.fps, label: 'fps ▸', caption: 'fps', detail: String(look.lavfi.fps), key: 'n',
          ...setting(look.lavfi.fps, 'frames a second. Shift+H and Shift+L step it by 10'),
          step: delta => this.changeVisualizer(instance, { lavfi: { fps: stepValue(delta > 0 ? '+10' : '-10', look.lavfi.fps, { min: 10, max: 240, digits: 0 }) } }),
          run: () => this.visualizerStep(instance, 'fps', FPS_STEPS, current => current.lavfi.fps,
            (value, current) => ({ lavfi: { fps: stepValue(value, current, { min: 10, max: 240, digits: 0 }) } })) }
      ] : look.engine === 'projectm' ? [
        // projectM draws its own presets: its frame rate (its main cost) and how long each preset shows
        { icon: VISUALIZER_ICONS.fps, label: 'fps ▸', caption: 'fps', detail: String(look.projectm.fps), key: 'm',
          ...setting(look.projectm.fps, "frames a second, projectM's main cost. Shift+H and Shift+L step it by 5"),
          step: delta => this.changeVisualizer(instance, { projectm: { fps: stepValue(delta > 0 ? '+5' : '-5', look.projectm.fps, { min: 1, digits: 0 }) } }),
          run: () => this.visualizerStep(instance, 'fps', FPS_STEPS, current => current.projectm.fps,
            (value, current) => ({ projectm: { fps: stepValue(value, current, { min: 1, digits: 0 }) } })) },
        ...this.projectmLooks(state, instance, monitor) ? [{ icon: VISUALIZER_ICONS.look, label: 'look ▸', caption: 'look', detail: 'how it draws', key: 'n',
          about: escapeMarkup('transparency, tint, blending, how long each preset shows and which are dealt'), run: () => this.projectmLookMenu(instance) }] : [this.presetTimeEntry(instance, look)],
        ...this.projectmEntries(state, instance, monitor)
      ] : [
        { icon: VISUALIZER_ICONS.module, label: 'module ▸', caption: 'module', detail: look.module, key: 'm',
          ...setting(look.module, `${PICK_ABOUT.module[look.module] ?? 'its own module'}. Shift+H and Shift+L step through the modules`),
          step: delta => this.changeVisualizer(instance, { module: stepChoice(this.glavaModules(), look.module, delta) }),
          run: () => this.pickMenu(instance, 'module', this.glavaModules(), look.module, module => ({ module })) },
        // A look from glava's gallery: its module, settings and colors at once
        ...(this.galleryPresets?.length ? [this.galleryEntry(instance, look)] : [])
      ]),
      { icon: VISUALIZER_ICONS.opacity, label: 'opacity ▸', caption: 'opacity', detail: String(look.opacity), key: 'o',
        ...setting(look.opacity, 'how much of it shows over the wallpaper, 0.05 to 1. Shift+H and Shift+L step it by 0.1'),
        step: delta => this.changeVisualizer(instance, { opacity: stepValue(delta > 0 ? '+0.1' : '-0.1', look.opacity, { min: 0.05, max: 1 }) }),
        run: () => this.visualizerStep(instance, 'opacity', OPACITIES, current => current.opacity,
          (value, current) => ({ opacity: stepValue(value, current, { min: 0.05, max: 1 }) })) },
      ...(look.engine === 'sleeve' || look.engine === 'projectm' || look.engine === 'lavfi' || look.amplify === undefined ? [] : [
        { icon: VISUALIZER_ICONS.amplify, label: 'amplify ▸', caption: 'amplify', detail: String(look.amplify), key: 'a',
          ...setting(look.amplify, 'how high the sound drives it. Shift+H and Shift+L step it by 25'),
          step: delta => this.changeVisualizer(instance, { [look.module]: { amplify: stepValue(delta > 0 ? '+25' : '-25', look.amplify, { min: 10, digits: 0 }) } }),
          run: () => this.visualizerStep(instance, 'amplify', AMPLIFIES, current => current.amplify,
            (value, current, now) => ({ [now.module]: { amplify: stepValue(value, current, { min: 10, digits: 0 }) } })) }
      ]),
      // Along the window's height: bars in every glava, graph and wave from 1.34
      ...(isGlava && ['bars', 'graph', 'wave', 'waterfall'].includes(look.module) && (look.module === 'bars' || this.glavaHas('mirrorYX')) ? [
        { icon: VISUALIZER_ICONS.toggle, label: 'vertical', caption: 'vertical', detail: look.vertical ? 'on' : 'off', key: 'v', active: look.vertical,
          about: escapeMarkup(look.vertical ? 'drawn across the window again' : look.module === 'waterfall' ? 'the history runs sideways, low notes at the bottom' : `drawn down the window's height, for a placement along the left or right edge${look.module === 'wave' ? '' : ' (flip puts it on the right)'}`),
          run: () => this.changeVisualizer(instance, { [look.module]: { vertical: !look.vertical } }) }
      ] : []),
      // glava 1.34's glow around what it draws: one more pass a frame
      ...(isGlava && MODULES.includes(look.module) && this.glavaHas('bloom') ? [
        { icon: VISUALIZER_ICONS.colors, label: 'bloom ▸', caption: 'bloom', detail: look.bloom ? `${look.bloom}%` : 'off', key: 'g',
          ...setting(`${look.bloom ? `${look.bloom}%` : 'off'}`, 'a glow around what GLava draws, which costs one more pass a frame. Shift+H and Shift+L step it by 10'),
          step: delta => this.changeVisualizer(instance, { [look.module]: { bloom: stepValue(delta > 0 ? '+10' : '-10', look.bloom, { min: 0, max: 100, digits: 0 }) } }),
          run: () => this.visualizerStep(instance, 'bloom', BLOOM_STEPS, current => current.bloom,
            (value, current, now) => ({ [now.module]: { bloom: stepValue(value, current, { min: 0, max: 100, digits: 0 }) } })) }
      ] : []),
      // The module's other settings this glava has (MODULE_SETTINGS)
      ...(isGlava && this.moduleSettings(look).length ? [
        { icon: VISUALIZER_ICONS.customize, label: 'settings ▸', caption: 'settings', detail: `${this.moduleSettings(look).length} more`, key: 'x',
          about: escapeMarkup(`More for the ${look.module}: ${this.moduleSettings(look).slice(0, 4).map(([name]) => name.replace(/_/g, ' ')).join(', ')} and ${Math.max(0, this.moduleSettings(look).length - 4)} others`),
          run: () => this.moduleSettingsMenu(instance) }
      ] : []),
      { icon: VISUALIZER_ICONS.position, label: 'position ▸', caption: 'position', detail: look.anchor, key: 'r',
        ...setting(look.anchor, 'the edge or corner of the monitor it is anchored to'),
        run: () => this.pickMenu(instance, 'position', ANCHORS, look.anchor, anchor => ({ placement: { anchor } })) },
      ...(look.engine === 'projectm' || look.engine === 'lavfi' ? [] : [
        { icon: VISUALIZER_ICONS.colors, label: 'colors ▸', caption: 'colors', detail: look.palette.source === 'wallpaper' ? `wall ${look.palette.pick}` : look.palette.source === 'cover' ? `cover ${look.palette.pick}` : look.palette.source === 'cycle' ? 'cycling' : 'fixed colors',
          key: 'c', active: look.palette.source === 'wallpaper' || look.palette.source === 'cover',
          ...setting(look.palette.source === 'config' ? 'fixed' : `from the ${look.palette.source}`, 'where its colors come from: fixed ones, the wallpaper, or the song\'s cover'), run: () => this.colorsMenu(instance) }
      ])
    ];
  }

  // glava's gallery presets (galleryPresets.js), picked as a whole look: a preset with colors of its own sets them,
  // whatever the colors came from before
  galleryEntry(instance, look) {
    const presets = this.galleryPresets;
    const shown = presetOf(look, presets);
    const named = name => presets.find(item => item.name === name);
    const ratings = () => ratingsOf(this.database, 'glava');
    return { icon: VISUALIZER_ICONS.look, label: 'gallery ▸', caption: 'gallery', detail: shown?.name ?? 'none', key: 'p',
      ...setting(shown?.title ?? 'none', `one of GLava's ${presets.length} gallery looks: its module, settings and colors`),
      run: () => this.galleryMenu(instance, { what: 'gallery', prompt: 'gallery', words: 'gallery look', ratings, rate: (name, rating) => rateLook(this.database, 'glava', name, rating),
        read: (section, options) => {
          const current = instanceLook(section, options, instance);
          return { current: presetOf(current, presets)?.name ?? null, changes: name => presetChanges(named(name), current, presets) };
        },
        looks: () => presets.map(item => ({ name: item.name, about: `<b>${escapeMarkup(item.title)}</b>${item.shows ? `  ${escapeMarkup(item.shows)}` : ''}`, description: [item.title, item.shows].filter(Boolean).join(': ') })) }) };
  }

  // The styles of the lyric text (styles.js), which stay when the preset changes
  stylesEntry(instance) {
    const shown = styleWords(this.stylesPicked) ?? 'as preset';
    return { icon: VISUALIZER_ICONS.look, label: 'styles ▸', caption: 'styles', detail: shown, key: 'p', active: shown !== 'as preset',
      ...setting(shown, 'the look of the text, picked apart from the preset: its colors, its lettering and how the words move. They stay when the preset changes'),
      run: () => this.stylesMenu(instance) };
  }

  // The three pickers, a few styles under one name, and the looks saved here. Each pick applies at once and the grid stays.
  async stylesMenu(instance) {
    for (;;) {
      const state = await this.control.state();
      this.lookOptions(state);
      const picked = this.stylesPicked;
      const set = setOf(picked);
      const catalog = this.lyricStyles;
      const pick = styles => this.visualizer.setStyles(styles);
      const names = kind => [null, ...catalog.styles[kind].map(style => style.name)];
      const step = (kind, delta) => pick({ [kind]: names(kind)[(Math.max(0, names(kind).indexOf(picked[kind] ?? null)) + delta + names(kind).length) % names(kind).length] });
      const pickers = STYLE_KINDS.map(kind => {
        const style = catalog.styles[kind].find(item => item.name === picked[kind]);
        return { icon: VISUALIZER_ICONS[kind === 'colors' ? 'colors' : kind === 'words' ? 'lyrics' : 'text'], label: `${kind} ▸`, caption: kind, detail: style?.name ?? 'as preset', key: { colors: 'c', lettering: 'e', words: 'w' }[kind], active: Boolean(style),
          ...setting(style?.name ?? 'as preset', `${STYLE_KIND_HELP[kind]}${style ? ` (${style.summary})` : ''}. Enter lists ${catalog.styles[kind].length}, Shift+H and Shift+L step through them`),
          step: delta => step(kind, delta), run: () => this.styleMenu(instance, kind) };
      });
      const entries = [
        ...pickers,
        ...this.randomEntries(state, 'styles', { words: 'style of each kind', run: () => pick('random') }),
        { icon: VISUALIZER_ICONS.reset, inlineIcon: this.fork, tool: true, label: 'as preset', active: !styleWords(picked), about: escapeMarkup('Each preset\'s own text again, without the styles picked'),
          run: () => pick(Object.fromEntries(STYLE_KINDS.map(kind => [kind, null]))) },
        { ...this.lyricGalleryEntry(instance), key: 's' },
        ...styleSets(catalog).map(({ name, description, picked: styles }) => ({ icon: this.fork ? null : VISUALIZER_ICONS.look, label: name, active: name === set,
          about: `${escapeMarkup(description)}\n${faint(escapeMarkup(STYLE_KINDS.map(kind => `${kind} ${styles[kind]}`).join(', ')))}`, run: () => pick(styles) }))
      ];
      const choice = await this.show({ prompt: 'styles', title: crumbs('customize', 'lyrics', 'styles'), columns: 5, entries, keys: [QUIT_KEY],
        message: `<b>styles</b>  ${currently(styleWords(picked) ?? 'as preset')}\n${escapeMarkup('for the text of every preset with lyrics, until changed')}`,
        details: () => null });
      if (choice === null) return {};
      if (choice.key === QUIT_KEY) return { quit: true };
      if (choice.again) continue;
      const entry = choice.key ? entries.find(candidate => candidate.key === choice.key) : entries[choice];
      if (!entry || entry.disabled) continue;
      const result = await this.attempt(() => done(entry.run()));
      if (result.quit) return result;
    }
  }

  // The styles of one kind, the preset's own first; picking the one in force, or Escape, goes back
  async styleMenu(instance, kind) {
    for (;;) {
      const options = this.lookOptions(await this.control.state());
      const catalog = this.lyricStyles;
      const current = this.stylesPicked[kind] ?? null;
      const background = backgroundStyle(catalog, instanceRaw(this.config.get().visualizer, options, instance).sleeve);
      const values = [{ name: null, summary: 'What each preset says itself' }, ...catalog.styles[kind]];
      const entries = values.map(style => {
        const hard = kind === 'colors' && style.name !== null && hardToRead(catalog, style, background);
        return { icon: this.fork ? null : VISUALIZER_ICONS.look, label: style.name ?? 'as preset', active: style.name === current, tool: style.name === null, ...(hard ? { detail: 'hard to read here' } : {}),
          about: `${escapeMarkup(style.summary)}${hard ? `. ${escapeMarkup('Hard to read on this preset\'s background')}` : ''}\n${faint(escapeMarkup(style.name === current ? 'The current one: Enter goes back' : 'Enter shows it at once'))}` };
      });
      const picked = await this.show({ prompt: kind, id: `style ${kind}`, title: crumbs('customize', 'lyrics', 'styles', kind), columns: 5, entries, keys: [QUIT_KEY], filter: true,
        message: this.settingMessage(kind, current ?? 'as preset', `${STYLE_KIND_HELP[kind]}, for every preset`) });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again || picked.key) continue;
      if (values[picked].name === current) return {};
      await this.attempt(() => done(this.visualizer.setStyles({ [kind]: values[picked].name })));
    }
  }

  // The looks saved here for the lyric text (lyricLooks.js)
  lyricGalleryEntry(instance) {
    const section = this.config.get().visualizer;
    const shown = lyricLookOf(section, this.lookInForce, instance) ?? 'as preset';
    const looks = () => lyricLooks(this.config.get().visualizer);
    return { icon: VISUALIZER_ICONS.look, label: 'saved looks ▸', caption: 'saved looks', detail: shown, key: 'p',
      ...setting(shown, `your own looks for the lyric text, ${looks().length} saved: its font, colors, glow, word effects and backing`),
      run: () => this.galleryMenu(instance, { what: 'lyrics', prompt: 'saved looks', words: 'lyrics look',
        read: (now, options) => ({ current: lyricLookOf(now, options, instance), changes: name => lyricLookChanges(looks().find(look => look.name === name)) }),
        looks: () => looks().map(look => ({ name: look.name, about: escapeMarkup(look.description), description: look.description })),
        extra: ({ current, options }) => [
          { icon: VISUALIZER_ICONS.reset, inlineIcon: this.fork, tool: current !== null, label: 'as preset', active: current === null, about: escapeMarkup('The preset\'s own text again, without the changes made to it'),
            run: async () => { await this.visualizer.setLyricLook(this.targetName(instance), null); return {}; } },
          { icon: VISUALIZER_ICONS.save, inlineIcon: this.fork, tool: true, label: 'save look ▸', caption: 'save look', key: 's', about: escapeMarkup('Writes the lyric text as it is now into the config as a look of this gallery'),
            run: () => this.saveLyricLook(instance, options, current) }
        ] }) };
  }

  // A gallery of looks for one instance: each pick applies at once and the grid stays, to try the next; picking the one
  // in force, or Escape, goes back. First its random buttons and the gallery's own (extra). With rate, 0 to 3 rate the one under
  // the cursor, the same again taking it away.
  async galleryMenu(instance, { what, prompt, words, read, looks, extra = () => [], ratings = () => ({}), rate = null }) {
    let highlighted = null;
    for (;;) {
      const state = await this.control.state();
      const rated = ratings();
      const section = this.config.get().visualizer;
      const options = this.lookOptions(state);
      const { current, changes } = read(section, options);
      const shown = looks();
      const apply = name => this.changeVisualizer(instance, changes(name));
      const first = [
        // Random lyrics are of the styles (stylesMenu), not of the looks saved
        ...(what === 'lyrics' ? [] : this.randomEntries(state, what, { words, run: () => { const name = pickRated(shown.map(look => look.name), current, rated); return name ? apply(name) : {}; } })),
        ...extra({ current, options })
      ];
      const entries = [...first, ...shown.map(look => ({ icon: this.fork ? null : VISUALIZER_ICONS.look, label: look.name, active: look.name === current, look,
        ...(rated[look.name] === undefined ? {} : { caption: `${look.name} ${rated[look.name] ? '★'.repeat(rated[look.name]) : '✕'}` }),
        about: `${look.about}\n${faint(escapeMarkup(look.name === current ? 'The current look: Enter goes back' : 'Enter shows it at once'))}`, run: () => apply(look.name) }))];
      const picked = await this.show({ prompt, title: crumbs('customize', prompt), columns: 5, entries, keys: [QUIT_KEY, ...(rate ? RATINGS.map(String) : [])], filter: true,
        ...(highlighted === null ? {} : { selected: entries.findIndex(entry => entry.look?.name === highlighted) }),
        message: `<b>${escapeMarkup(prompt)}</b>  ${currently(current ?? (what === 'lyrics' ? 'as preset' : 'none'))}${rate ? faint('  (0 to 3 rate one, 0 never at random)') : ''}`,
        details: async index => {
          const look = entries[index]?.look;
          if (!look) return null;
          const live = deepMerge(options.live ?? {}, { [instance]: changes(look.name) });
          return { title: look.name, about: look.description, sections: lookSections(section, { ...options, live }, await this.detailTools(section, options), { only: instance, heading: false }) };
        } });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      if (rate && RATINGS.map(String).includes(picked.key)) {
        const look = entries[picked.index]?.look;
        if (look) {
          highlighted = look.name;
          rate(look.name, rated[look.name] === Number(picked.key) ? null : Number(picked.key));
        }
        continue;
      }
      highlighted = null;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry || entry.disabled) continue;
      if (entry.look && entry.look.name === current) return {};
      const result = await this.attempt(() => done(entry.run()));
      if (result.quit) return result;
    }
  }

  // The lyric text as a look of the gallery, under a name typed or one of the saved ones
  async saveLyricLook(instance, options, current) {
    const saved = Object.keys(this.config.get().visualizer?.lyric_looks ?? {});
    const answer = this.current?.show?.typing ? await this.typePresetName(saved, { preset: current }, { prompt: 'save look', noun: 'look' })
      : await this.ask('save look', escapeMarkup('Pick a look to replace, or type a new name (letters, digits, - and _)'), saved);
    if (answer === null) return {};
    const { text: name, picked } = typeof answer === 'string' ? { text: answer, picked: saved.includes(answer) } : answer;
    if (!picked && saved.includes(name)) {
      const stays = await this.confirmReplace(name, 'save look', 'look');
      if (stays) return stays;
    }
    await this.visualizer.saveLyricLook(name, options, instance, { replace: picked || saved.includes(name) });
    return {};
  }

  // How long each projectM preset shows
  presetTimeEntry(instance, look) {
    return { icon: VISUALIZER_ICONS.duration, label: 'preset time ▸', caption: 'preset time', detail: `${look.projectm.preset_duration}s each`, key: 'n',
      ...setting(`${look.projectm.preset_duration}s`, 'how long each projectM preset shows. Shift+H and Shift+L step it by 10 s'),
      step: delta => this.changeVisualizer(instance, { projectm: { preset_duration: stepValue(delta > 0 ? '+10' : '-10', look.projectm.preset_duration, { min: 2, digits: 0 }) } }),
      run: () => this.visualizerStep(instance, 'duration', PRESET_DURATIONS, current => current.projectm.preset_duration,
        (value, current) => ({ projectm: { preset_duration: stepValue(value, current, { min: 2, digits: 0 }) } })) };
  }

  // A running projectM's state.json projectm: the one on the menu's monitor, else on the first with any
  projectmShown(state, instance, monitor) {
    const monitors = state.monitors ?? [];
    const here = monitors.filter(item => item.name === monitor);
    return [...here, ...monitors].flatMap(item => item.visualizers ?? []).find(item => item.instance === instance && item.running && item.projectm)?.projectm;
  }

  // Whether it is a milkglass with a look to set (0.3.0)
  projectmLooks(state, instance, monitor) {
    return Boolean(this.projectmShown(state, instance, monitor)?.looks);
  }

  // How a milkglass (0.3.0) draws: each a step or a pick sent live
  async projectmLookMenu(instance) {
    for (;;) {
      const state = await this.control.state();
      const options = this.lookOptions(state);
      const look = instanceLook(this.config.get().visualizer, options, instance);
      const shown = this.projectmShown(state, instance, null);
      const entries = keyed(this.projectmLookEntries(instance, look, shown?.scales, shown?.deals, shown?.retries ? () => this.sendVisualizer(state, { projectm: { instance: this.targetName(instance), command: 'retry-slow' } }) : null, shown?.plays));
      const picked = await this.show({ prompt: 'look', title: crumbs('customize', 'projectM', 'look'), message: escapeMarkup('how projectM draws, and which presets it deals'),
        columns: entries.length, entries, keys: [QUIT_KEY] });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry || entry.disabled) continue;
      const result = await this.attempt(entry.run);
      if (result.quit) return result;
    }
  }

  projectmLookEntries(instance, look, scales = false, deals = false, retry = null, plays = false) {
    const { projectm } = look;
    const step = (name, label, icon, key, about, values, limits, by) => ({
      icon, label: `${label} ▸`, caption: label, detail: String(projectm[name] || 'off'), key,
      ...setting(projectm[name] || 'off', `${about}. Shift+H and Shift+L step it by ${by}`),
      step: delta => this.changeVisualizer(instance, { projectm: { [name]: stepValue(`${delta > 0 ? '+' : '-'}${by}`, projectm[name], limits) } }),
      run: () => this.visualizerStep(instance, label, values, current => current.projectm[name],
        (value, current) => ({ projectm: { [name]: stepValue(value, current, limits) } }))
    });
    const unit = { min: 0, max: 1 };
    const cover = look.palette.source === 'cover';
    return [
      step('transparency', 'see-through', VISUALIZER_ICONS.opacity, 't', 'how far the wallpaper shows through the dark parts, 0 to 1 (needs a compositor)', UNIT_STEPS, unit, 0.1),
      step('tint', 'tint', VISUALIZER_ICONS.colors, 'c', `how strongly it is pulled to the colors of the ${cover ? "song's cover" : 'wallpaper'}, 0 to 1`, UNIT_STEPS, unit, 0.1),
      { icon: VISUALIZER_ICONS.prefer, label: 'tint from', caption: 'tint from', detail: cover ? 'cover' : 'wallpaper', key: 'v', active: cover,
        about: escapeMarkup(`the tint's colors come from the ${cover ? 'wallpaper' : "song's cover"} instead`),
        run: () => this.changeVisualizer(instance, { palette: { source: cover ? 'wallpaper' : 'cover' } }) },
      step('blend', 'blend', VISUALIZER_ICONS.auto, 'b', 'seconds one preset takes to turn into the next', BLEND_STEPS, { min: 0, max: 60, digits: 0 }, 1),
      this.presetTimeEntry(instance, look),
      ...(scales ? [step('scale', 'scale', VISUALIZER_ICONS.module, 'a', 'the share of its size it draws at, stretched over the rest: smaller is cheaper and softer', SCALE_STEPS, { min: 0.1, max: 1 }, 0.1)] : []),
      { icon: ICONS.keep, label: 'rated ▸', caption: 'rated', detail: projectm.min_rating ? `${projectm.min_rating} or more` : 'any', key: 's',
        ...setting(projectm.min_rating ? `${projectm.min_rating} or more` : 'any', 'deals only presets rated this or higher; 0 for all but the skipped'),
        run: () => this.pickMenu(instance, 'rated', [0, 1, 2, 3].map(String), String(projectm.min_rating), value => ({ projectm: { min_rating: Number(value) } })) },
      ...(deals ? [
        { icon: VISUALIZER_ICONS.module, label: 'looks ▸', caption: 'looks', detail: projectm.traits.join(', ') || 'any', key: 'd',
          ...setting(projectm.traits.join(', ') || 'any', 'deals only presets that look so (after milkglass --analyze)'),
          run: () => this.projectmTraitsMenu(instance) },
        { icon: VISUALIZER_ICONS.colors, label: 'match colors', caption: 'match colors', detail: projectm.match_colors ? 'on' : 'off', key: 'm', active: projectm.match_colors,
          about: escapeMarkup(`deals only presets with a color near the ${cover ? "song's cover's" : "wallpaper's"}`),
          run: () => this.changeVisualizer(instance, { projectm: { match_colors: !projectm.match_colors } }) },
        { icon: VISUALIZER_ICONS.toggle, label: 'ripples', caption: 'ripples', detail: projectm.pointer === 'ripple' ? 'on' : 'off', key: 'p', active: projectm.pointer === 'ripple',
          about: escapeMarkup('the pointer leaves ripples where it moves over the picture'),
          run: () => this.changeVisualizer(instance, { projectm: { pointer: projectm.pointer === 'ripple' ? 'off' : 'ripple' } }) }
      ] : []),
      ...(plays ? [{ icon: VISUALIZER_ICONS.auto, label: 'playlist ▸', caption: 'playlist', detail: projectm.playlist ?? 'none', key: 'y', active: Boolean(projectm.playlist),
        ...setting(projectm.playlist ?? 'none', 'deals only the presets of a playlist made in milkglass-gallery'), run: () => this.projectmPlaylistMenu(instance) }] : []),
      ...(retry ? [{ icon: ICONS.undo, label: 'deal slow ones again', caption: 'slow ones', detail: 'deal again', key: 'w', about: escapeMarkup('deals the presets again that were too slow for this machine'), run: retry }] : [])
    ];
  }

  // The playlists made in milkglass-gallery: a pick plays it from its next preset on, and the list stays, to try another
  async projectmPlaylistMenu(instance) {
    for (;;) {
      const state = await this.control.state();
      const { playlist } = instanceLook(this.config.get().visualizer, this.lookOptions(state), instance).projectm;
      const playlists = await projectmPlaylists();
      if (!playlists.length && !playlist) return { warnings: ['No playlists yet: milkglass-gallery makes them, with alt-f and then alt-s'] };
      const play = async name => {
        const result = await this.changeVisualizer(instance, { projectm: { playlist: name } });
        // What shows may not be in it. One locked stays, as with any other change to what is dealt
        if (!this.projectmShown(state, instance, null)?.locked) await this.sendVisualizer(state, { projectm: { instance: this.targetName(instance), command: 'next' } });
        return result;
      };
      const entries = [
        { icon: null, label: 'every preset', active: !playlist, about: escapeMarkup('plays no playlist'), run: () => (playlist ? play('') : {}) },
        ...playlists.map(({ name, criteria, added }) => ({ icon: null, label: name, active: name === playlist,
          about: escapeMarkup([criteria, added ? `${added} put in by hand` : ''].filter(Boolean).join('; ') || 'empty'), run: () => play(name) }))
      ];
      const picked = await this.show({ prompt: 'playlist', title: crumbs('customize', 'projectM', 'look', 'playlist'), message: escapeMarkup(`playlist: ${playlist ?? 'none'}`),
        columns: 3, entries, keys: [QUIT_KEY], filter: true });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again || !entries[picked]) continue;
      const result = await this.attempt(entries[picked].run);
      if (result?.quit) return result;
    }
  }

  // The looks projectM deals presets by: each pick adds one or takes it back
  async projectmTraitsMenu(instance) {
    const opposite = trait => (trait.startsWith('-') ? trait.slice(1) : `-${trait}`);
    for (;;) {
      const state = await this.control.state();
      const options = this.lookOptions(state);
      const { traits } = instanceLook(this.config.get().visualizer, options, instance).projectm;
      const names = [...new Set([...PROJECTM_TRAITS.flatMap(name => (name === 'flashing' ? ['-flashing', name] : [name])), ...traits])];
      const choose = next => this.changeVisualizer(instance, { projectm: { traits: next } });
      const entries = [
        { icon: null, label: 'any', active: !traits.length, about: escapeMarkup('deals every preset again'), run: () => (traits.length ? choose([]) : {}) },
        ...names.map(name => ({ icon: null, label: name, active: traits.includes(name),
          about: escapeMarkup(traits.includes(name) ? 'takes it back' : name.startsWith('-') ? `leaves out those that are ${name.slice(1)}` : 'deals only those that look so, and as the others picked'),
          run: () => choose(traits.includes(name) ? traits.filter(trait => trait !== name) : [...traits.filter(trait => trait !== opposite(name)), name]) }))
      ];
      const picked = await this.show({ prompt: 'looks', title: crumbs('customize', 'projectM', 'look', 'looks'), message: escapeMarkup(`looks: ${traits.join(', ') || 'any'}`),
        columns: 5, entries, keys: [QUIT_KEY], filter: true });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again || !entries[picked]) continue;
      const result = await this.attempt(entries[picked].run);
      if (result.quit) return result;
    }
  }

  // The projectM presets' folders: picking one lists its presets (projectmPresetMenu)
  async projectmFolderMenu(instance, monitor) {
    for (;;) {
      const state = await this.control.state();
      const options = this.lookOptions(state);
      const { projectm } = instanceLook(this.config.get().visualizer, options, instance);
      const folders = await projectmFolders(projectmPresetPath(projectm.preset_path));
      if (!folders.length) return { warnings: [`No projectM presets in ${projectmPresetPath(projectm.preset_path)}`] };
      const entries = [
        { icon: null, label: 'all folders', caption: 'all folders', active: !projectm.folders.length, about: escapeMarkup('deals presets from every folder') },
        ...folders.map(folder => ({
          icon: null, label: folder.path, caption: `${folder.name}  ${folder.files.length}`, active: projectm.folders.includes(folder.name),
          about: escapeMarkup(`lists its ${folder.files.length} preset${folder.files.length === 1 ? '' : 's'}`)
        }))
      ];
      const picked = await this.show({ prompt: 'folder', title: crumbs('customize', 'projectM', 'folder'), message: escapeMarkup('projectM presets by folder; / filters'),
        columns: 3, rows: LIST_ROWS, entries, keys: [QUIT_KEY], filter: true });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again || !entries[picked]) continue;
      if (picked === 0) {
        if (projectm.folders.length) await this.changeVisualizer(instance, { projectm: { folders: [] } });
        continue;
      }
      const result = await this.projectmPresetMenu(instance, monitor, folders[picked - 1]);
      if (result.quit) return result;
    }
  }

  // One folder's presets: each pick shows one on the menu's monitor and the list stays, to try another
  async projectmPresetMenu(instance, monitor, folder) {
    // The rofi fork shows a button's picture as the banner
    const pictures = this.fork ? await presetPictures(folder.files) : null;
    const names = await presetNames(folder.files);
    const name = file => names.get(file) ?? path.basename(file).replace(/\.(milk|prjm)$/i, '');
    const files = [...folder.files].sort((a, b) => name(a).localeCompare(name(b)));
    for (;;) {
      const state = await this.control.state();
      const options = this.lookOptions(state);
      const { projectm } = instanceLook(this.config.get().visualizer, options, instance);
      const shown = this.projectmShown(state, instance, monitor);
      const only = projectm.folders.length === 1 && projectm.folders[0] === folder.name;
      const entries = [
        ...(shown?.looks && !/\|/.test(folder.name) ? [{ icon: null, label: 'only this folder', caption: 'only this folder', active: only,
          about: escapeMarkup(only ? 'deals presets from every folder again' : 'deals only the presets here, until changed'),
          run: () => this.changeVisualizer(instance, { projectm: { folders: only ? [] : [folder.name] } }) }] : []),
        ...files.map(file => ({ icon: null, label: name(file), active: file === shown?.file, about: escapeMarkup('shows it'),
          ...(pictures ? { preview: pictures.get(file) ?? NO_SHOT } : {}),
          run: () => this.sendVisualizer(state, { projectm: { instance: this.targetName(instance), command: 'preset', file, monitor: this.projectmOn(state, instance, monitor) } }) }))
      ];
      const picked = await this.show({ prompt: 'preset', title: crumbs('customize', 'projectM', folder.name), message: escapeMarkup(`${folder.path}: ${folder.files.length} presets; / filters`),
        columns: 3, rows: LIST_ROWS, entries, keys: [QUIT_KEY], filter: true });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again || !entries[picked]) continue;
      const result = await this.attempt(entries[picked].run);
      if (result.quit) return result;
    }
  }

  // The monitor a picked preset goes to: the menu's when the instance runs there, else undefined, for all of them
  projectmOn(state, instance, monitor) {
    return (state.monitors ?? []).find(item => item.name === monitor)?.visualizers?.some(item => item.instance === instance && item.running) ? monitor : undefined;
  }

  // Stepping through, staying on and (milkglass 0.2.0) rating a running projectM's presets, as state.json's projectm
  // has them: the one on the menu's monitor, else on the first with any
  projectmEntries(state, instance, monitor) {
    const shown = this.projectmShown(state, instance, monitor);
    if (!shown) return [];
    const showing = escapeMarkup([shown.preset ? `showing ${shown.preset}` : 'no preset yet', shown.problem].filter(Boolean).join('  ·  '));
    const tell = request => this.sendVisualizer(state, { projectm: { instance: this.targetName(instance), ...request } });
    const rate = rating => tell({ command: 'rate', rating, file: shown.file });
    const rated = shown.rating !== undefined && shown.file ? [
      { icon: ICONS.skip, label: 'skip preset', caption: 'never again', key: 'x', about: `${showing}\nnever shows it again, and goes on to another`, run: () => rate(0) },
      ...[1, 2, 3].map(stars => ({
        icon: ICONS.keep, label: `rate ${stars}`, caption: `${stars} star${stars > 1 ? 's' : ''}`, key: String(stars), active: shown.rating === stars,
        about: `${showing}\n${shown.rating === stars ? 'takes the rating back' : `rates it ${stars}`}`, run: () => rate(shown.rating === stars ? null : stars)
      }))
    ] : [];
    return [
      { icon: VISUALIZER_ICONS.next, label: 'next preset', caption: 'another', key: 'f', about: showing, run: () => tell({ command: 'next' }) },
      { icon: VISUALIZER_ICONS.previous, label: 'previous preset', caption: 'the one before', key: 'b', about: showing, run: () => tell({ command: 'previous' }) },
      { icon: VISUALIZER_ICONS.lock, label: 'stay on preset', caption: shown.locked ? 'staying' : 'changing', key: 'g', active: shown.locked,
        about: `${showing}\n${shown.locked ? 'lets it change again' : 'stays on it'}`, run: () => tell({ command: shown.locked ? 'unlock' : 'lock' }) },
      { icon: VISUALIZER_ICONS.preset, label: 'pick preset ▸', caption: 'from a list', key: 'p', about: `${showing}\na projectM preset by name, from its folder`, run: () => this.projectmFolderMenu(instance, monitor) },
      ...rated,
      ...(shown.undo ? [{ icon: ICONS.undo, label: 'undo rating', caption: 'the last one', key: 'u', about: escapeMarkup('takes back the last skip or rating'), run: () => tell({ command: 'undo' }) }] : [])
    ];
  }

  // A module's settings in the settings menu that this glava has and the look uses
  moduleSettings(look) {
    return moduleSettings(look, this.glavaVersion ?? null);
  }

  // The module settings menu: flags toggle in place, the rest open a pick or step menu
  async moduleSettingsMenu(instance) {
    for (;;) {
      const state = await this.control.state();
      const options = this.lookOptions(state);
      const section = this.config.get().visualizer;
      const look = instanceLook(section, options, instance);
      const settings = this.moduleSettings(look);
      if (!settings.length) return {};
      const entries = keyed(settings.map(item => {
        const [name, kind, , about, fallback = 0] = item;
        const set = value => this.changeVisualizer(instance, settingChange(look, item, value));
        const label = name.replace(/_/g, ' ');
        const value = settingValue(look, item);
        const shown = settingShown(look, item);
        const icon = kind === 'color' || kind === 'tint' ? VISUALIZER_ICONS.colors : kind === 'flag' ? VISUALIZER_ICONS.toggle : kindIcon(name, VISUALIZER_ICONS.customize);
        if (kind === 'flag') {
          return { icon, label, caption: label, detail: shown, active: Boolean(value),
            ...setting(shown, about), run: () => set(!value) };
        }
        const run = Array.isArray(kind)
          ? () => this.pickMenu(instance, label, kind, value ?? 'default', choice => settingChange(look, item, choice))
          : kind === 'color' || kind === 'tint'
            ? () => this.pickMenu(instance, label, [...(kind === 'tint' ? ['none'] : []), ...Object.keys(SETTING_COLORS)], shown,
              picked => settingChange(look, item, picked === 'none' ? 'none' : SETTING_COLORS[picked]),
              { icon: picked => (picked === 'none' ? VISUALIZER_ICONS.colors : dot(SETTING_COLORS[picked])) })
            : () => this.visualizerStep(instance, label, SETTING_STEPS[kind], current => settingValue(current, item) ?? fallback,
              (step, current, now) => settingChange(now, item, stepValue(step, current, STEP_LIMITS[kind])));
        return { icon, label: `${label} ▸`, caption: label, detail: shown, ...setting(shown, about), run };
      }));
      const picked = await this.show({ prompt: 'settings', title: crumbs('customize', instance, 'settings'), message: escapeMarkup(`${instance}: ${look.module}'s settings`),
        entries, keys: [QUIT_KEY], columns: 4 });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry) continue;
      const result = await this.attempt(entry.run);
      if (result.quit) return result;
    }
  }

  // The preset, and whether menu changes are in effect
  presetStatus(options) {
    const lines = [`preset  <b>${escapeMarkup(options.preset ?? 'none')}</b>`];
    if (Object.keys(options.live).length) lines.push('changed  <b>until restart (r resets)</b>');
    return lines;
  }

  // Status lines for one instance: the preset, the colors the daemon last sent (with palette.source: wallpaper or
  // cycle; sleeve's are the background under it and the picture's main colors), and whether menu changes are in effect
  visualizerStatus(state, instance, look, options) {
    const field = (name, value) => `${name}  <b>${escapeMarkup(value)}</b>`;
    const lines = [field('preset', options.preset ?? 'none')];
    const sent = state.monitors?.flatMap(monitor => monitor.visualizers ?? []).find(item => item.instance === this.targetName(instance))?.colors;
    const shades = sent ? sentShades(sent) : [];
    if (shades.length) lines.push(field('colors', shades.join(' to ')));
    else if (look.colors.length) lines.push(field('colors', look.colors.join(' to ')));
    if (options.live[instance]) lines.push(field('changed', 'until restart (r resets)'));
    return lines;
  }

  // Sends a control request to the daemon and waits for it; a visualizer_set the daemon refused shows as an error
  async sendVisualizer(state, change) {
    await this.visualizer.send(state, change);
    return {};
  }

  // Checks one instance's change against the section, preset and earlier changes, then sends it
  async changeVisualizer(instance, changes) {
    await this.visualizer.change(this.targetName(instance), changes);
    return {};
  }

  // The monitor's name when it shows a preset of its own, else null
  async ownPresetMonitor(monitor) {
    if (!monitor) return null;
    const state = await this.control.state().catch(() => null);
    return (state?.monitors ?? []).some(item => item.name === monitor && item.preset) ? monitor : null;
  }

  // The look customize changes: the one for every monitor, or the target monitor's own preset with its changes
  lookOptions(state) {
    this.stylesPicked = state.visualizer?.styles?.picked ?? {};
    const visualizer = state.visualizer ?? {};
    const own = this.customTarget ? (state.monitors ?? []).find(item => item.name === this.customTarget)?.preset ?? null : null;
    this.customKeyed = Boolean(own);
    this.lookInForce = own ? { preset: own, live: monitorLive(visualizer.live ?? {}, this.customTarget), ...stylesIn(visualizer) } : { preset: visualizer.preset ?? null, live: visualizer.live ?? {}, ...stylesIn(visualizer) };
    return this.lookInForce;
  }

  // An instance's name as the daemon runs it for customize's target: NAME@MONITOR for a monitor's own preset
  targetName(instance) {
    return this.customKeyed ? `${instance}@${this.customTarget}` : instance;
  }

  // What a menu of one setting's choices says above them: the setting, its value and what it does (text: the button's
  // that opened it, unless the caller gives one)
  settingMessage(name, current, text = this.opened?.text) {
    return [`<b>${escapeMarkup(name)}</b>  ${currently(current ?? 'default')}`, ...(text ? [escapeMarkup(text)] : [])].join('\n');
  }

  // One choice from values (modules, anchors), applied, then back to the visualizer menu
  // look: optional { icon(value), about(value), columns } giving a choice its own icon (markup) and words before its
  // details, and the grid's width
  async pickMenu(instance, name, values, current, toChanges, look = {}) {
    const about = value => {
      const words = PICK_ABOUT[name]?.[value];
      return [...(look.about?.(value) ? [look.about(value)] : []), ...(words ? [escapeMarkup(sentence(words))] : []),
        faint(escapeMarkup(value === current ? 'the current choice' : `Enter sets ${name} to ${value}`))].join('\n');
    };
    const picked = await this.show({ prompt: name, title: crumbs('customize', name), message: this.settingMessage(name, current),
      columns: look.columns ?? Math.min(values.length, 6), entries: values.map(value => ({ icon: look.icon?.(value) ?? VISUALIZER_ICONS[PICK_ICONS[name] ?? 'position'], label: String(value), active: value === current,
        about: about(value) })),
      keys: [QUIT_KEY], filter: true });
    if (picked === null || picked.again) return {};
    if (picked.key === QUIT_KEY) return { quit: true };
    // Only one of the values: anything else changes nothing
    if (!Number.isInteger(picked) || values[picked] === undefined || values[picked] === current) return {};
    return this.changeVisualizer(instance, toChanges(values[picked]));
  }

  // Steps like the speed and dim menus: each pick applies at once and the menu shows the new value
  async visualizerStep(instance, name, values, read, toChanges) {
    const text = this.opened?.text;
    for (;;) {
      const state = await this.control.state();
      const options = this.lookOptions(state);
      const look = instanceLook(this.config.get().visualizer, options, instance);
      const current = read(look);
      // Shift+H and Shift+L on any button apply its menu's smallest steps
      const [down, up] = [values.find(value => /^-/.test(value)), values.find(value => /^\+/.test(value))];
      const step = down && up ? delta => this.changeVisualizer(instance, toChanges(delta > 0 ? up : down, current, look)) : undefined;
      const does = value => (/^[+-]/.test(value) ? `${value[0] === '+' ? 'Raises' : 'Lowers'} it by ${value.slice(1)}` : Number(value) === current ? 'The current value' : `Sets it to ${value}`);
      const picked = await this.show({ prompt: `${name} ${current}`, id: `${instance} ${name}`, crumb: `${name} ${current}`,
        title: crumbs('customize', `${name} ${current}`), message: this.settingMessage(name, String(current), text),
        columns: values.length, entries: values.map(value => ({ icon: VISUALIZER_ICONS[name], label: value, active: Number(value) === current && !/^[+-]/.test(value), step,
          about: [escapeMarkup(does(value)), ...(step ? [faint(`Shift+H and Shift+L step it by ${up.slice(1)}`)] : [])].join('\n') })),
        keys: [QUIT_KEY] });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      // Only one of the values: anything else changes nothing
      if (!Number.isInteger(picked) || values[picked] === undefined) continue;
      const changes = toChanges(values[picked], current, look);
      await this.changeVisualizer(instance, changes);
    }
  }

  // Where the colors come from: fixed (the module's colors, or a swatch) or the wallpaper by a pick rule
  async colorsMenu(instance) {
    if (this.glavaVersion === undefined) this.glavaVersion = await this.readGlavaVersion();
    for (;;) {
      const state = await this.control.state();
      const options = this.lookOptions(state);
      const look = instanceLook(this.config.get().visualizer, options, instance);
      const drawn = MODULES.includes(look.module) && !['sleeve', 'projectm', 'lavfi'].includes(look.engine);
      const styles = drawn ? await this.readStyles(this.glavaVersion ?? null) : [];
      const style = styleOf(look, styles);
      const wallpaper = look.palette.source === 'wallpaper';
      const cover = look.palette.source === 'cover';
      const entries = [
        { icon: VISUALIZER_ICONS.colors, label: 'fixed', caption: 'fixed', detail: 'the look\'s own', key: 'f', active: !wallpaper && !cover, changes: { palette: { source: 'config' } },
          about: escapeMarkup(`the colors the look sets: ${look.colors.join(' to ') || 'the module\'s own'}`) },
        ...PALETTE_PICKS.map(pick => ({
          icon: VISUALIZER_ICONS.colors, label: `wallpaper ${pick}`, caption: `wall ${pick}`, detail: 'from the wallpaper', active: wallpaper && look.palette.pick === pick,
          about: escapeMarkup(`from each wallpaper as it loads: ${PICK_WORDS[pick]}`),
          changes: { palette: { source: 'wallpaper', pick } }
        })),
        // The song's cover (the wallpaper's colors while there is none)
        ...PALETTE_PICKS.map(pick => ({
          icon: VISUALIZER_ICONS.colors, label: `cover ${pick}`, caption: `cover ${pick}`, detail: 'from the cover', active: cover && look.palette.pick === pick,
          about: escapeMarkup(`from the song's cover (the wallpaper's while there is none): ${PICK_WORDS[pick]}`),
          changes: { palette: { source: 'cover', pick } }
        })),
        ...Object.entries(SWATCHES).map(([name, pair]) => {
          const colors = look.colors.length === 2 ? pair : [pair[1]];
          return {
            icon: colors.map(dot).join(''), label: name, caption: name, detail: 'swatch', active: !wallpaper && !cover && !look.palette.colors && JSON.stringify(look.colors) === JSON.stringify(colors),
            about: `${colors.map(color => `<span foreground="${color}">${color}</span>`).join(' to ')}  ·  ${escapeMarkup('fixed colors')}`,
            changes: { palette: fixedPalette(look), [look.module]: { [look.colorOption]: look.colors.length === 2 ? colors : colors[0] } }
          };
        }),
        // GLava's own color styles: a mode with its colors
        ...(styles.length ? [{ icon: style ? style.colors.map(dot).join('') : VISUALIZER_ICONS.colors, label: 'style ▸', caption: 'style', detail: style ? style.name : 'none', key: 's',
          ...setting(style?.title ?? 'none', 'one of GLava\'s color styles: several colors and how they move'),
          run: () => {
            const named = name => styles.find(item => item.name === name);
            return this.pickMenu(instance, 'style', styles.map(item => item.name), style?.name ?? 'none', name => styleChanges(named(name), look, styles),
              { icon: name => named(name).colors.map(dot).join(''), about: name => escapeMarkup(`${named(name).title} (${named(name).mode})`) });
          } }] : []),
        // GLava drawing the fixed colors itself (palette.mode, glava 1.24), and how long a turn takes for the modes that turn
        ...(!wallpaper && !cover && MODULES.includes(look.module) ? [
          { icon: VISUALIZER_ICONS.colors, label: 'mode ▸', caption: 'mode', detail: look.palette.mode ?? 'off', key: 'm',
            ...setting(look.palette.mode ?? 'off', `${PICK_ABOUT['palette mode'][look.palette.mode ?? 'off']}. GLava draws the fixed colors itself (glava 1.24)`),
            run: () => this.pickMenu(instance, 'palette mode', ['off', ...paletteModes(this.glavaVersion ?? null)], look.palette.mode ?? 'off',
              mode => ({ palette: { source: 'config', mode: mode === 'off' ? null : mode } })) },
          ...(PERIOD_MODES.includes(look.palette.mode) ? [{ icon: VISUALIZER_ICONS.duration, label: 'period ▸', caption: 'period', detail: `${look.palette.period ?? 30}s`, key: 'p',
            ...setting(`${look.palette.period ?? 30}s`, `how long ${look.palette.mode} takes to come round`),
            run: () => this.visualizerStep(instance, 'period', PALETTE_PERIODS, current => current.palette.period ?? 30,
              (value, current) => ({ palette: { period: stepValue(value, current, { min: 1, digits: 0 }) } })) }] : [])
        ] : [])
      ];
      const keyedEntries = keyed(entries);
      const picked = await this.show({ prompt: 'colors', title: crumbs('customize', 'colors'), message: escapeMarkup(`colors: ${wallpaper ? `from the wallpaper (${look.palette.pick})` : cover ? `from the song's cover (${look.palette.pick})` : look.colors.join(' to ')}`),
        columns: 5, entries: keyedEntries, keys: [QUIT_KEY] });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? keyedEntries.find(candidate => candidate.key === picked.key) : keyedEntries[picked];
      if (!entry) continue;
      if (entry.run) {
        if ((await entry.run())?.quit) return { quit: true };
        continue;
      }
      await this.changeVisualizer(instance, entry.changes);
    }
  }

  // Load: each pick switches to that preset at once and the list stays, to try the next; picking the preset in
  // force again, or keep, keeps it, and Escape goes back to the preset in force on opening. Each button shows the
  // preset's screenshot (PresetShots.js) and description; i on one shows it in full, the screenshot as the banner
  // and the grid without pictures, until Escape or i on it again. x lists the presets saved in the config to delete
  // one, when there is one besides the active.
  // With more than one monitor the first row is the target, stepped with Shift+H and Shift+L (or Enter) through all and
  // each monitor: for a monitor a pick gives it its own preset (VisualizerService.setMonitorPreset), and `as all` gives
  // it the one for every monitor again. Rows say which monitors have them. A switch of target keeps what was tried, and
  // Escape goes back to what the target had when it was taken.
  // The presets are in two groups, a visualizer only and with lyrics (presetKind): it opens on the one of the preset in force,
  // and the button after the target's goes to the other. The ones with lyrics are in layouts (byLayout): it opens on the
  // preset's, whose button steps through them or lists them all to pick one, which Escape then goes back to.
  // target: the monitor to start on (the monitors menu, and the one under the pointer with each having a preset of its own,
  // where one for every monitor would show nowhere), else every monitor. A pick for a monitor ends its random presets
  async presetMenu(state, section, active, { target: startTarget = null } = {}) {
    // The screensaver's own look only while it is on
    const reserved = this.visualizer.reserved(state);
    const everyName = Object.keys(presetsOf(section)).filter(name => !reserved.includes(name) || name === active);
    const kinds = Object.fromEntries(everyName.map(name => [name, presetKind(section, name)]));
    const layoutOf = Object.fromEntries(everyName.map(name => [name, presetLayout(section, name)]));
    const details = await this.visualizer.presetDetails();
    const none = { description: 'No preset: the visualizer section as the config file sets it', summary: presetSummary(section, null), shot: null };
    const asAll = { description: 'The preset for every monitor on this one too', summary: null, shot: null };
    // The monitors the daemon shows, each a target besides every monitor (null)
    const targets = [null, ...(state.monitors ?? []).map(monitor => monitor.name)];
    const assigned = { ...(state.visualizer?.monitorPresets ?? {}) };
    let target = startTarget;
    let all = active;
    // What the target had when it was taken, which Escape goes back to, and what it has now
    let opened = target ? assigned[target] ?? null : active;
    // The random presets a pick ended on the target, which Escape turns on again
    let endedRandom = null;
    // The styles before random dealt others with a preset, which Escape goes back to as well
    let current = opened;
    // The preset to highlight: the one shown, then the one tried. By name, since a try puts keep above the list and the
    // index show() remembers would then be one preset up; undefined leaves the highlight on the button picked last
    let highlighted = current;
    // The group shown, opening on the one of the preset in force
    let kind = kinds[current ?? all] ?? PRESET_KINDS[0];
    // Its layout, for the ones with lyrics: null lists the layouts, and listed is the one picked from that list
    let layout = layoutOf[current ?? all] ?? null;
    let listed = null;
    // The value under inspection (an index into values), or null for the grid of pictures
    let inspected = null;
    for (;;) {
      const grouped = everyName.filter(name => kinds[name] === kind);
      const layouts = kind === 'lyrics' ? byLayout(section, grouped) : [];
      const listing = kind === 'lyrics' && !layouts.some(([id]) => id === layout);
      const names = kind === 'lyrics' ? layouts.find(([id]) => id === layout)?.[1] ?? [] : grouped;
      const values = listing ? [] : [null, ...names];
      const ratings = readRatings(this.database);
      const starred = name => (ratings[name] === undefined ? {} : { caption: `${name} ${ratings[name] ? '★'.repeat(ratings[name]) : '✕'}` });
      const about = name => (name === null ? (target ? asAll : none) : details[name] ?? { description: null, summary: null, shot: null });
      const tried = current !== opened;
      const targeting = targets.length > 2;
      const pool = grouped.filter(name => presetsOf(section)[name].visible !== false);
      const random = this.randomEntries(state, 'presets', { words: 'preset', monitor: target });
      const randomMode = target ? randomModeOf(randomModes(state.random), 'presets', target) : 'off';
      const offset = (targeting ? 2 : 1) + (kind === 'lyrics' && !listing ? 1 : 0) + random.length + (tried ? 1 : 0);
      const deletable = Object.keys(section.presets ?? {}).filter(name => name !== current && name !== section.preset && !Object.values(assigned).includes(name));
      // On the rofi fork each button carries its preset's description as its details and its screenshot as the banner
      // while highlighted; elsewhere the names alone, and i shows one in full
      const described = name => (this.fork ? { about: presetAbout(name, about(name)), preview: about(name).shot?.path ?? NO_SHOT } : {});
      // The monitors with a preset of their own, by preset
      const holders = name => Object.keys(assigned).filter(monitor => assigned[monitor] === name).sort();
      const label = name => (name === null ? (target ? 'as all' : 'none') : name);
      const takeTarget = next => {
        target = next;
        opened = current = target ? assigned[target] ?? null : all;
        endedRandom = null;
        inspected = null;
        kind = kinds[current ?? all] ?? kind;
        layout = layoutOf[current ?? all] ?? null;
        listed = null;
      };
      const stepKind = () => {
        kind = PRESET_KINDS.find(other => other !== kind);
        layout = kind === 'lyrics' ? layoutOf[current] ?? null : null;
        listed = null;
        inspected = null;
      };
      const stepLayout = delta => {
        layout = layouts[(layouts.findIndex(([id]) => id === layout) + delta + layouts.length) % layouts.length][0];
        inspected = null;
      };
      const stepTarget = delta => takeTarget(targets[(targets.indexOf(target) + delta + targets.length) % targets.length]);
      const entries = [
        // Icon and value on one line: with a glyph line, a caption and a detail, every button of the grid would be four
        // lines tall and the grid would run off the screen
        ...(targeting ? [{ icon: VISUALIZER_ICONS.monitor, inlineIcon: this.fork, tool: true, label: `monitor: ${target ?? 'all'}`, caption: target ?? 'all', active: target !== null,
          about: escapeMarkup(`the preset for ${target ?? 'every monitor'}; Shift+H and Shift+L (or Enter) step through all, ${targets.slice(1).join(', ')}`),
          step: delta => stepTarget(delta), target: true }] : []),
        { icon: kind === 'lyrics' ? VISUALIZER_ICONS.lyrics : VISUALIZER_ICONS.glava, inlineIcon: this.fork, tool: true, label: `show: ${PRESET_KIND_WORDS[kind]}`, caption: `${PRESET_KIND_WORDS[kind]} (${grouped.length})`, key: KIND_KEY,
          about: escapeMarkup(`${kind === 'lyrics' ? 'the presets with lyrics' : 'the presets without lyrics'}; Enter, Shift+H and Shift+L go to the ${PRESET_KINDS.filter(other => other !== kind).map(other => `${everyName.filter(name => kinds[name] === other).length} ${PRESET_KIND_WORDS[other]}`)}. random now picks from ${kind === 'lyrics' ? 'all with lyrics' : 'them'}`),
          step: stepKind, kind: true },
        ...(kind === 'lyrics' && !listing ? [{ icon: VISUALIZER_ICONS.position, inlineIcon: this.fork, tool: true, label: `layout: ${LAYOUTS[layout].title}`, caption: `${LAYOUTS[layout].title} (${names.length})`, key: LAYOUT_KEY,
          about: escapeMarkup(`${LAYOUTS[layout].about}. Enter lists the ${layouts.length} layouts, Shift+H and Shift+L step through them`), step: stepLayout, layouts: true }] : []),
        ...random,
        ...(tried ? [{ icon: VISUALIZER_ICONS.save, inlineIcon: this.fork, tool: true, label: 'keep', caption: `keep ${label(current)}`, ...described(current),
          ...(this.fork && !target ? { about: `${escapeMarkup(`keeps ${current ?? 'none'}, which the automatic preset then holds`)}\n${presetAbout(current, about(current))}` } : {}) }] : []),
        ...(listing ? layouts.map(([id, group]) => ({ icon: this.fork ? null : VISUALIZER_ICONS.position, label: `${LAYOUTS[id].title} ▸`, caption: `${LAYOUTS[id].title} (${group.length})`, active: layoutOf[current] === id, layout: id,
          ...(this.fork ? { preview: group.map(name => about(name).shot?.path).find(Boolean) ?? NO_SHOT } : {}), about: `${escapeMarkup(LAYOUTS[id].about)}\n${faint(escapeMarkup(group.join(', ')))}` })) : []),
        // One line each on the fork, the picture being the banner's; else under the same icon
        ...values.map(name => {
          const on = name === null ? [] : holders(name);
          return { icon: this.fork ? null : VISUALIZER_ICONS.look, label: label(name), ...starred(name), active: name === current, tool: name === null && current !== null, ...(on.length ? { detail: on.join(', ') } : {}), ...described(name) };
        })
      ];
      const where = target ? ` on ${target}` : '';
      const hint = tried ? `trying ${label(current)}${where}: pick it again or keep to keep it, Escape for ${label(opened)}` : `preset${where}: ${label(opened)}${listing ? ', pick a layout' : ''}`;
      const ends = randomMode !== 'off' ? `\nrandom presets are on for ${target}, ${randomWords(randomMode)}: picking one turns them off` : endedRandom ? `\nrandom presets are off on ${target} now; Escape turns them on again` : '';
      const keys = listing ? '' : [...(this.fork ? [] : [`${INSPECT_KEY} describes the one under the cursor`]), '0 to 3 rate one, 0 never at random', ...(deletable.length ? [`${DELETE_KEY} deletes a saved one`] : [])].join(', ');
      const menu = { prompt: 'load', ...(listing ? { id: 'load layouts' } : {}), crumb: 'presets', title: crumbs('presets'), message: escapeMarkup(`${keys ? `${hint}  (${keys})` : hint}${ends}`),
        columns: Math.min(entries.length, 5), entries, keys: [QUIT_KEY, ...(this.fork ? [] : [INSPECT_KEY]), ...(deletable.length ? [DELETE_KEY] : []), ...RATINGS.map(String)], filter: true,
        details: index => (index >= offset && !listing ? this.presetDetailsOf(values[index - offset], about(values[index - offset])) : null) };
      // The buttons above the presets show the one in force
      if (this.fork) menu.preview = about(current ?? all).shot?.path ?? NO_SHOT;
      if (highlighted !== undefined) menu.selected = Math.max(0, values.indexOf(highlighted)) + offset;
      if (listing) menu.selected = Math.max(0, layouts.findIndex(([id]) => id === (listed ?? layoutOf[current]))) + offset;
      highlighted = undefined;
      if (inspected !== null) Object.assign(menu, this.inspection(values[inspected], about(values[inspected]), hint), { selected: inspected + offset });
      const picked = await this.show(menu);
      if (picked === null) {
        if (inspected !== null) {
          inspected = null;
          continue;
        }
        // Picked from the list of layouts: back to it
        if (listed !== null && !listing && kind === 'lyrics') {
          listed = layout;
          layout = null;
          continue;
        }
        if (tried) await this.applyPreset(target, opened, { picked: false });
        if (endedRandom) await this.sendVisualizer(await this.control.state(), { random: { what: 'presets', value: endedRandom, monitor: target } });
        return {};
      }
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) {
        // A step of the target row ran in show; what it took in is read here, and randomize's from the daemon
        state = await this.control.state();
        continue;
      }
      if (picked.key === DELETE_KEY) return this.deletePresetMenu(deletable);
      if (RATINGS.map(String).includes(picked.key)) {
        const name = Number.isInteger(picked.index) && picked.index >= offset ? values[picked.index - offset] : null;
        // The same again takes it away
        if (name) {
          ratePreset(this.database, name, ratings[name] === Number(picked.key) ? null : Number(picked.key));
          highlighted = name;
        }
        continue;
      }
      if (picked.key === INSPECT_KEY) {
        const index = Number.isInteger(picked.index) && !listing ? picked.index - offset : -1;
        if (index >= 0) inspected = index === inspected ? null : index;
        continue;
      }
      if (entries[picked]?.target) {
        stepTarget(1);
        continue;
      }
      if (picked.key === KIND_KEY || entries[picked]?.kind) {
        stepKind();
        continue;
      }
      if (entries[picked]?.layouts || (picked.key === LAYOUT_KEY && !listing)) {
        layout = null;
        inspected = null;
        continue;
      }
      if (entries[picked]?.layout) {
        listed = layout = entries[picked].layout;
        highlighted = layoutOf[current] === layout ? current : byLayout(section, grouped).find(([id]) => id === layout)[1][0];
        continue;
      }
      const button = picked.key ? random.find(entry => entry.key === picked.key) : random.find(entry => entry === entries[picked]);
      if (picked.key && !button) continue;
      if (button?.step) {
        await this.attempt(button.run);
        state = await this.control.state();
        continue;
      }
      const index = picked - offset;
      // random is a try like any other: Escape goes back to the preset before
      const name = button ? pickRated(pool, current, ratings) : tried && picked === offset - 1 ? current : values[index];
      if (button && name === null) continue;
      if (name === current) {
        // Kept: only now does the automatic preset hold it (a try is not a choice); it drives every monitor but the
        // ones with their own
        if (tried && name !== null && !target) await this.visualizer.holdPreset(name);
        return {};
      }
      await this.applyPreset(target, name, { picked: !button });
      if (target && !button && randomMode !== 'off') {
        endedRandom = randomMode;
        state = await this.control.state();
      }
      current = name;
      if (!button) highlighted = name;
      if (target) {
        if (name === null) delete assigned[target];
        else assigned[target] = name;
      } else {
        all = name;
      }
      // One dealt at random may be of another layout
      if (button && !listing && kind === 'lyrics') layout = layoutOf[name];
      // An inspection follows the pick, so what is tried is what is described
      if (inspected !== null) inspected = [null, ...(layouts.find(([id]) => id === layout)?.[1] ?? names)].indexOf(name);
    }
  }

  // The preset for every monitor (target null), or a monitor's own (name null: the one for every monitor there again)
  // picked: false for one that leaves the random presets there on
  applyPreset(target, name, { picked = true } = {}) {
    return target ? this.visualizer.setMonitorPreset(target, name, { picked }) : this.visualizer.setPreset(name);
  }

  // The preset menu's inspection of one preset: its name, description and summary as the message, then how its moving
  // cover is drawn and its notes, and its screenshot as a banner tall enough for all of it
  inspection(name, info, hint) {
    const lines = [`<b>${escapeMarkup(name ?? 'none')}</b>  ${presetAbout(name, info, { full: true })}`];
    lines.push(escapeMarkup(`${hint}  (${INSPECT_KEY} or Escape to go back to the list)`));
    return { title: crumbs('presets', name ?? 'none'), message: lines.join('\n'), ...(info.shot ? { preview: info.shot.path, banner: 'tall' } : {}) };
  }

  // A saved preset to delete, then a confirmation
  async deletePresetMenu(names) {
    const picked = await this.show({ prompt: 'delete preset', title: crumbs('presets', 'delete'),
      message: escapeMarkup('Removed from the config file; a preset saved over a built-in one goes back to the built-in'),
      columns: Math.min(names.length, 5), entries: names.map(name => ({ icon: VISUALIZER_ICONS.reset, label: name,
        about: escapeMarkup(`removes ${name} from the config file (a confirmation follows)`) })), keys: [QUIT_KEY] });
    if (picked === null || picked.again) return {};
    if (picked.key === QUIT_KEY) return { quit: true };
    const name = names[picked];
    const sure = await this.show({ prompt: 'delete?', title: `delete preset ${name}?`, message: escapeMarkup(`Delete ${name} from the config file?`),
      columns: 2, entries: [{ icon: VISUALIZER_ICONS.reset, label: 'delete', about: escapeMarkup(`deletes ${name} for good`) },
        { icon: VISUALIZER_ICONS.save, label: 'keep it', about: escapeMarkup('keeps it and goes back') }], keys: [QUIT_KEY] });
    if (sure !== 0) return sure?.key === QUIT_KEY ? { quit: true } : {};
    await this.visualizer.deletePreset(name);
    return {};
  }

  // save auto: the moment to give preset to, as a rule for the automatic preset. Each condition is a button cycling
  // through any and its values, starting from what the automatic preset saw last (any for what it did not know); save
  // rule writes it (VisualizerService.saveAutoRule), replacing a rule for the same moment
  async saveAutoMenu(state, preset) {
    const seen = state.auto?.moment ?? {};
    const known = (value, values) => (values.includes(value) ? value : null);
    // The menu's own conditions: lyrics is one button for the rule's lyrics and words (the word times the lyrics'
    // source gave, sleeve 0.88), started from timed or none, since most rules need not tell lines from words
    const when = {
      view: known(seen.view && viewOf(seen.view), AUTO_VIEWS), monitor: null, lyrics: seen.lyrics === true ? 'timed' : seen.lyrics === false ? 'none' : null,
      music: known(seen.music, [true, false]), prefer: known(seen.prefer, ['cover', 'wallpaper']), image: null
    };
    const conditions = [
      { name: 'view', key: 'v', icon: VISUALIZER_ICONS.view, values: AUTO_VIEWS, words: value => AUTO_VIEW_WORDS[value], about: 'Where the preset shows' },
      { name: 'monitor', key: 'o', icon: VISUALIZER_ICONS.monitor, values: Object.keys(MONITOR_WORDS), words: value => MONITOR_WORDS[value], any: 'any monitor', about: 'Which monitor it is for' },
      { name: 'lyrics', key: 'y', icon: VISUALIZER_ICONS.lyrics, values: Object.keys(LYRICS_CHOICES), words: value => LYRICS_CHOICES[value].words, about: 'What lyrics the song has' },
      { name: 'music', key: 'm', icon: VISUALIZER_ICONS.music, values: [true, false], words: value => (value ? 'playing' : 'silent'), about: 'Whether music plays' },
      { name: 'prefer', key: 'f', icon: VISUALIZER_ICONS.prefer, values: ['cover', 'wallpaper'], words: value => `follows ${value}`, caption: 'follows', about: 'Whether the automatic preset goes by the cover or the wallpaper' },
      { name: 'image', key: 'i', icon: VISUALIZER_ICONS.image, values: IMAGE_TAGS, words: value => value, about: 'What the picture followed is like' }
    ];
    const rules = this.config.get().visualizer?.auto?.rules ?? [];
    for (;;) {
      const { lyrics, ...others } = when;
      const chosen = { ...Object.fromEntries(Object.entries(others).filter(([, value]) => value !== null)), ...(lyrics ? LYRICS_CHOICES[lyrics].when : {}) };
      const same = rules.find(rule => sameWhen(rule.when ?? {}, chosen));
      const entries = [
        ...conditions.map(condition => ({
          icon: condition.icon, label: `${condition.name} ▸`, caption: condition.caption ?? condition.name, key: condition.key,
          detail: when[condition.name] === null ? condition.any ?? 'any' : condition.words(when[condition.name]), active: when[condition.name] !== null,
          ...setting(when[condition.name] === null ? condition.any ?? 'any' : condition.words(when[condition.name]), `${condition.about}. Enter steps through ${condition.any ?? 'any'}, ${condition.values.map(condition.words).join(', ')}`),
          run: () => {
            const cycle = [null, ...condition.values];
            when[condition.name] = cycle[(cycle.indexOf(when[condition.name]) + 1) % cycle.length];
          }
        })),
        { icon: VISUALIZER_ICONS.save, label: 'save rule', caption: 'save rule', detail: preset, key: 's', disabled: !Object.keys(chosen).length, save: true,
          about: escapeMarkup(Object.keys(chosen).length ? `gives ${preset} ${describeWhen(chosen)}` : 'pick at least one condition first') }
      ];
      const lines = [
        `<b>${escapeMarkup(preset)}</b>  when  <b>${escapeMarkup(Object.keys(chosen).length ? describeWhen(chosen) : 'pick at least one condition')}</b>`,
        same ? escapeMarkup(`replaces the rule giving it ${[same.preset].flat().join(', ')}`) : escapeMarkup('a new rule, tried before the others'),
        '<span alpha="70%">each button steps through any and its values; s saves</span>'
      ];
      const picked = await this.show({ prompt: 'save auto', title: crumbs('save auto', preset), message: lines.join('\n'), entries, keys: [QUIT_KEY], columns: entries.length });
      if (picked === null) return {};
      if (picked.key === QUIT_KEY) return { quit: true };
      if (picked.again) continue;
      const entry = picked.key ? entries.find(candidate => candidate.key === picked.key) : entries[picked];
      if (!entry || entry.disabled) continue;
      if (entry.save) {
        // A refused rule is notified and the menu stays, to change it
        if ((await this.attempt(() => this.visualizer.saveAutoRule(chosen, preset))).rule) return {};
        continue;
      }
      entry.run();
    }
  }

  // The preset's name typed in the open menu (rofi fork nh.47): the presets to replace, with the typed name first as a
  // new one while it is no preset's, faded while it is not a name. No letter keys, since letters are the name.
  async typePresetName(choices, options, { prompt = 'save preset', noun = 'preset' } = {}) {
    const entriesFor = text => {
      const typed = text.trim();
      // The caption is the name, since rofi matches what is typed against the button's text
      const shown = choices.map(name => ({ icon: VISUALIZER_ICONS.save, label: name, caption: name, detail: name === options.preset ? 'in force' : 'replace',
        about: escapeMarkup(`writes this look over ${name}`), name, picked: true }));
      if (!typed || choices.includes(typed)) return shown;
      const valid = PRESET_NAME.test(typed);
      return [{ icon: VISUALIZER_ICONS.save, label: typed, caption: typed, detail: valid ? 'new' : 'not a name', disabled: !valid, name: typed, picked: false,
        about: escapeMarkup(valid ? `saves this look as ${typed}` : `a ${noun} name is letters, digits, - and _`) }, ...shown];
    };
    const entries = entriesFor('');
    // What was typed last: a pick that is not it replaces a preset, which is confirmed (Enter can come before the
    // entries for the typed text are drawn, picking the first preset)
    let typed = '';
    const input = text => {
      typed = text.trim();
      entries.splice(0, entries.length, ...entriesFor(text));
      const exact = entries.findIndex(entry => entry.name === text.trim());
      return exact === -1 ? 0 : exact;
    };
    for (;;) {
      const picked = await this.show({ prompt, title: crumbs(prompt), entries, input, placeholder: 'a new name, or pick one to replace',
        message: escapeMarkup(`Type a new name (letters, digits, - and _), or pick a ${noun} to replace${options.preset ? `; in force: ${options.preset}` : ''}`) });
      if (picked === null) return null;
      if (picked.again) continue;
      const entry = entries[Number.isInteger(picked) ? picked : picked.index];
      if (entry && !entry.disabled) return { text: entry.name, picked: entry.picked && typed === entry.name };
    }
  }

  // Writes the active preset with the menu's changes into the config as a preset, keeping the file's other
  // lines and comments, then switches the daemon to it with the changes dropped, so nothing moves. The names offered
  // are the one in force and the saved ones: picking one replaces it; a typed name that exists is confirmed first.
  async savePreset(state, section, options) {
    const saved = Object.keys(section.presets ?? {});
    const choices = [...new Set([...(options.preset ? [options.preset] : []), ...saved])];
    const answer = this.current?.show?.typing ? await this.typePresetName(choices, options) : await this.ask('save preset', escapeMarkup(`Pick a preset to replace, or type a new name (letters, digits, - and _)${options.preset ? `; in force: ${options.preset}` : ''}`), choices);
    if (answer === null) return {};
    const { text: name, picked } = typeof answer === 'string' ? { text: answer, picked: false } : answer;
    if (!PRESET_NAME.test(name)) throw new Error(`A preset name is letters, digits, - and _, not "${name}"`);
    if (!picked && await this.visualizer.presetExists(name)) {
      const stays = await this.confirmReplace(name, 'save preset', 'preset');
      if (stays) return stays;
    }
    await this.visualizer.savePreset(name, { replace: true, monitor: options.monitor ?? null });
    return {};
  }

  // Asks before writing over a saved name: null to go on, else what the menu that asked returns
  async confirmReplace(name, crumb, noun) {
    const choice = await this.show({ prompt: 'replace?', title: crumbs(crumb, name), message: escapeMarkup(`A ${noun} named ${name} exists`),
      columns: 2, entries: [{ icon: VISUALIZER_ICONS.save, label: 'replace', about: escapeMarkup(`writes the look over ${name}`) },
        { icon: VISUALIZER_ICONS.reset, label: 'keep it', about: escapeMarkup(`leaves ${name} as it is`) }], keys: [QUIT_KEY] });
    if (choice === 0) return null;
    return choice?.key === QUIT_KEY ? { quit: true } : {};
  }
}
