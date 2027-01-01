// GLava's module settings beyond the instance menu's, as data for the rofi menu's settings submenu and the web Visualizer
// page: what each is, which glava brought it, and the values it takes. A new one goes here (and in settings.js, which
// checks it) once.
import { GLAVA_FEATURES, glavaAtLeast } from './GlavaVisualizer.js';
import { MODULES, RING_CENTERS, SPECTRUM_MODULES } from './settings.js';

// Fixed gradients for the swatches, base color first (bars run from the first to the second)
export const SWATCHES = {
  ocean: ['#003a5c', '#33aacc'], ember: ['#3d0c02', '#ff7a33'], forest: ['#0b3d20', '#7ad151'],
  violet: ['#2a0a4a', '#b07cff'], gold: ['#4a3200', '#ffd166'], mono: ['#202020', '#e0e0e0']
};

// The settings: GLava's beyond the instance menu's, each [option, kind, the
// GLAVA_FEATURES entry that brought it (null: any glava with the module), what it does, and the shader's default where
// a step starts from one other than 0]. Kinds: flag (toggled in
// place), a list of choices, steps (fraction, pixels, alias), color or tint (a color, or none for tint)
const SHARED_SETTINGS = [
  ['beat_flash', 'fraction', 'beatFlash', 'how far the colors flash toward white on a beat (0 off)'],
  ['drift', ['random', 'palette'], 'paletteDrift', 'with palette mode drift: vivid random colors, or the palette\'s own'],
  ['bloom_color', 'tint', 'moduleExtras', 'a color to tint the glow with (none keeps the colors drawn)']
];
// glava 1.46's, of the modules around a ring
const CENTER_SETTINGS = [
  ['center', RING_CENTERS, 'ringEffects', 'what fills the inside of the ring (a change reloads)'],
  ['center_color', 'color', 'ringEffects', 'the fill\'s color'],
  ['center_opacity', 'fraction', 'ringEffects', 'how solid the fill is', 0.8],
  ['center_amplify', 'factor', 'ringEffects', 'how tall the wave, scope or minibars are', 1],
  ['beat_ring', 'percent', 'ringEffects', 'a ring thrown off on each beat (0 off; a change reloads)']
];
const bassSwell = what => ['bass_swell', 'fraction', 'ringEffects', `how much ${what} at full bass`];
// The ring's size and place, of radial, circle and halo (negative values are a pick list: a leading - is a step)
const OFFSETS = [-200, -100, -50, 0, 50, 100, 200];
const ringShape = (what, offsets = null, line = 2) => [
  ['radius', 'radius', null, `the ${what}'s radius`, 128], ['line', 'line', null, `the ${what}'s line`, line],
  ['rotate', 'degrees', null, 'degrees it turns: 90 puts the low end at the bottom', 90],
  ['offset_x', OFFSETS, offsets, 'pixels it moves right of the window\'s center'], ['offset_y', OFFSETS, offsets, 'pixels it moves up from the window\'s center']
];
const SWAPPED = 'the left and right channels swapped';
export const MODULE_SETTINGS = {
  bars: [['width', 'bar', null, 'each bar\'s width', 20], ['gap', 'gap', null, 'the gap between bars', 1], ['outline', 'gap', null, 'the outline\'s width (0 none)', 0],
    ['direction', ['inward', 'outward'], null, 'which way the bars face'], ['flip', 'flag', null, 'the bars grow from the other edge'],
    ['swap_channels', 'flag', null, SWAPPED],
    ['outline_color', 'color', null, 'the outline\'s color, with an outline width set'], ['keep_stereo', 'flag', null, 'two halves with a mono mirror'], bassSwell('taller the bars grow')],
  graph: [['direction', ['inward', 'outward'], null, 'which way the graph faces'], ['outline', 'flag', null, 'a line along the graph\'s edge'],
    ['highlight', 'flag', null, 'a bright line along its top'], ['anti_alias', 'flag', null, 'smoothed edges'],
    ['join_channels', 'flag', null, 'the two channels drawn as one graph'], ['flip', 'flag', null, SWAPPED],
    ['keep_stereo', 'flag', 'moduleExtras', 'two halves with a mono mirror'], bassSwell('taller the graph grows')],
  radial: [...ringShape('center'), ['bars', 'nbars', null, 'how many bars round the ring', 160], ['width', 'barwidth', null, 'each bar\'s width', 4.5],
    ['flip', 'flag', null, SWAPPED],
    ['bass_pulse', 'pixels', 'beatFlash', 'how far the center grows with the bass'],
    ['bar_alias', 'alias', null, 'the bars\' edges: higher is sharper and more jagged'], ['ring_alias', 'alias', null, 'the ring\'s edges: higher is sharper'],
    bassSwell('taller the bars grow, and further the particles go,'), ...CENTER_SETTINGS,
    ['particles', 'particles', 'ringEffects', 'sparks at each place on the ring (0 off; a change reloads)'],
    ['sectors', 'sectors', 'ringEffects', 'places on the ring sparks rise from (a change reloads)', 72],
    ['particle_lift', 'fraction', 'ringEffects', 'where the sparks start: 0 the ring, 1 the bars\' tips', 0.6],
    ['spread', 'distance', 'ringEffects', 'how far the sparks, smoke and beat rings go', 140],
    ['particle_size', 'particle', 'ringEffects', 'a spark\'s size', 5], ['particle_life', 'seconds', 'ringEffects', 'the seconds a spark lasts', 2],
    ['particle_gain', 'brightness', 'ringEffects', 'how bright the spectrum makes the sparks', 10],
    ['beat_swell', 'fraction', 'ringEffects', 'how much the beat swells the sparks', 0.6],
    ['particle_shape', ['dot', 'streak'], 'ringEffects', 'round sparks, or streaks (a change reloads)'],
    ['particle_color', 'color', 'ringEffects', 'the sparks\' color'],
    ['smoke', 'percent', 'ringEffects', 'smoke drifting off the ring (0 off; a change reloads)'], ['smoke_color', 'color', 'ringEffects', 'the smoke\'s color'],
    ['smoke_speed', 'speed', 'ringEffects', 'how fast the smoke drifts (0 holds it still)', 1], ['smoke_scale', 'puff', 'ringEffects', 'the size of the smoke\'s puffs', 46]],
  circle: [...ringShape('ring', 'moduleExtras', 1.5), ['fill', 'flag', null, 'the space between the line and the ring filled'],
    ['smooth', 'flag', null, 'a smoothing pass over the line (off costs less)'], ['flip', 'flag', null, SWAPPED],
    ['bass_pulse', 'pixels', 'moduleExtras', 'how far the ring grows with the bass'], ['inner', 'color', 'circleInner', 'the inside of the ring'],
    bassSwell('further the line reaches out'), ...CENTER_SETTINGS,
    ['spread', 'distance', 'ringEffects', 'how far a beat ring goes', 120], ['particle_size', 'particle', 'ringEffects', 'the size of the center\'s sparks', 5]],
  wave: [['min_thickness', 'thickness', null, 'the line\'s width in silence', 1], ['max_thickness', 'thickness', null, 'the line\'s width at its loudest', 6],
    ['draws', ['left', 'right', 'mix'], 'moduleExtras', 'the channel the line follows: mix averages both'], bassSwell('taller the wave grows'),
    ['brighten', 'brighten', 'waveBrighten', 'how much each pixel from the middle brightens the line (0 keeps one color)', 0.02]],
  vu: [['style', ['needle', 'leds'], null, 'analog dials, or LED ladders colored along the palette (a change restarts)'],
    ['reference', [-24, -20, -18, -14, -12], null, 'the level in dBFS that reads 0 VU'], ['gap', 'pixels', null, 'the gap between the two meters', 12],
    ['peak_lamp', [-6, -3, -1, 0], null, 'dials: the peak lamp lights at this level, dBFS'],
    ['scale_width', 'line', null, 'dials: the scale\'s line', 2], ['needle_width', 'line', null, 'dials: the needle\'s line', 2.5],
    ['segments', 'segments', null, 'LEDs: how many segments', 24], ['segment_gap', 'gap', null, 'LEDs: the gap between segments', 2],
    ['floor', [-40, -30, -24, -18], null, 'LEDs: the lowest level shown, VU'], ['layout', ['auto', 'side', 'stack'], 'moduleExtras', 'the two meters side by side or stacked; auto by the window and style'],
    ['peak_needle', 'flag', 'moduleExtras', 'dials: a thin needle at the held peak'], ['red_zone', 'color', null, 'dials: the red zone'],
    ['peak_color', 'color', null, 'dials: the peak needle and lamp'], ['scale_color', 'color', null, 'dials: the scale'],
    ['led_off', 'fraction', null, 'LEDs: how bright an unlit segment is'], ['flip', 'flag', null, 'LEDs: the ladders run from the top (or the right)'],
    ['keep_stereo', 'flag', 'moduleExtras', 'two meters with a mono mirror']],
  halo: [...ringShape('ring'), ['sectors', 'sectors', null, 'places on the ring particles rise from (a change reloads)', 72],
    ['particles', 'particles', null, 'particles at each place (a change reloads)', 4], ['fit', 'flag', 'haloFit', 'the ring and the rise drawn smaller to fit a small window (on unless set)'],
    ['amplify', 'brightness', null, 'how bright the spectrum makes the particles', 10],
    ['bass_pulse', 'pixels', null, 'how far the ring grows with the bass', 10], ['beat_swell', 'fraction', null, 'how much the beat swells the particles', 0.6],
    ['spread', 'distance', null, 'how far a particle rises before it is gone', 170], ['particle_size', 'particle', null, 'a particle\'s size at the ring', 5.5],
    ['particle_life', 'seconds', null, 'the seconds a particle takes to rise', 2.4], ['smoke', 'percent', null, 'smoke drifting off the ring (0 off; a change reloads)', 60],
    ['smoke_color', 'color', null, 'the smoke\'s color'], ['ring_color', 'color', null, 'the ring\'s color'], ['flip', 'flag', null, 'left and right swapped'],
    ['rise', ['outward', 'inward'], 'haloMotion', 'which way the particles go: off the ring, or toward its center (a change reloads)'],
    ['particle_shape', ['dot', 'streak'], 'haloMotion', 'round particles, or streaks along the way they go (a change reloads)'],
    ['smoke_speed', 'speed', 'haloMotion', 'how fast the smoke drifts (0 holds it still)', 1],
    ['smoke_scale', 'puff', 'haloMotion', 'the size of the smoke\'s puffs', 46],
    ['ring_amplify', 'reach', 'ringEffects', 'how far the spectrum pushes the ring\'s line out (0 a plain ring)'], bassSwell('further the particles go'), ...CENTER_SETTINGS],
  waterfall: [['scroll', 'scroll', null, 'how fast the history moves, pixels a second', 60],
    ['flip', 'flag', null, 'the newest sound at the bottom, the history rising (sideways: the newest on the left)'],
    ['direction', ['low_first', 'high_first'], null, 'which notes come first, from the left (sideways: from the bottom)'],
    ['draws', ['left', 'right', 'mix'], null, 'the channel it draws: mix averages both'],
    ['gain', 'factor', null, 'how loud the sound counts: higher brightens quiet sounds', 1.5],
    ['floor', 'percent', null, 'levels up to this many percent are left clear', 4],
    ['fade', 'percent', null, 'how far the oldest sound has faded, in percent', 40]]
};
// glava 1.57's, in the modules that draw the spectrum
for (const module of SPECTRUM_MODULES) {
  MODULE_SETTINGS[module].push(
    ['low_hz', 'lowHertz', 'frequencyRange', 'the lowest frequency shown, in Hz (0 no limit; a change reloads)', 0],
    ['high_hz', 'highHertz', 'frequencyRange', 'the highest frequency shown, in Hz (0 no limit; a change reloads)', 0]);
}
// How GLava follows the sound, in every module: instance options rather than the module's (each carries its scope and
// key there: autogain.level, sound.gravity_step), sent as requests live or at the next reload (GlavaVisualizer.requestLines)
const SOUND_SETTINGS = [
  ['autogain', 'fraction', 'autogain', 'scales the sound so quiet and loud tracks fill the window alike (0 off)', 0, { scope: 'autogain', key: 'level' }],
  ['autogain_attack', 'attack', 'autogain', 'seconds the gain takes to fall when the sound gets louder', 0.1, { scope: 'autogain', key: 'attack' }],
  ['autogain_release', 'release', 'autogain', 'seconds the gain takes to rise when the sound gets quieter', 4, { scope: 'autogain', key: 'release' }],
  ['gravity_step', 'gravity', null, 'how fast the bars fall: lower falls slower', 4.2, { scope: 'sound', key: 'gravity_step' }],
  ['smooth_factor', 'smoothing', null, 'how much neighbours blur into each other', 0.025, { scope: 'sound', key: 'smooth_factor' }],
  ['avg_frames', 'frames', null, 'frames averaged: more is steadier and slower', 5, { scope: 'sound', key: 'avg_frames' }],
  ['mirror', 'flag', null, 'both channels averaged and mirrored (keep stereo then keeps two halves)', 0, { scope: 'sound', key: 'mirror' }]
];

// A setting's value in a look, and the live change that sets it
export function settingValue(look, [name, , , , , place]) {
  return place ? look[place.scope]?.[place.key] : look.settings?.[name];
}
export function settingChange(look, [name, , , , , place], value) {
  return place ? { [place.scope]: { [place.key]: value } } : { [look.module]: { [name]: value } };
}

// The settings that count for nothing while another is off: name -> whether the settings (with the module's own values
// for what is unset) use it. The menu and the web page leave the others out.
const MODULE_DEFAULTS = { halo: { particles: 4, smoke: 60 } };
const on = value => Number(value ?? 0) > 0;
const centered = settings => (settings.center ?? 'none') !== 'none';
const sparks = settings => on(settings.particles) || settings.center === 'sparks';
const SHOWN_WHEN = {
  center_color: centered, center_opacity: centered, center_amplify: settings => ['wave', 'scope', 'minibars'].includes(settings.center),
  spread: settings => on(settings.particles) || on(settings.smoke) || on(settings.beat_ring),
  sectors: sparks, particle_lift: settings => on(settings.particles), particle_size: sparks, particle_life: sparks, particle_gain: sparks,
  beat_swell: sparks, particle_shape: sparks, particle_color: sparks,
  smoke_color: settings => on(settings.smoke), smoke_speed: settings => on(settings.smoke), smoke_scale: settings => on(settings.smoke)
};
// The same for the sound's: autogain's pace while it is on
const SOUND_SHOWN_WHEN = { autogain_attack: look => on(look.autogain?.level), autogain_release: look => on(look.autogain?.level) };
export const SETTING_STEPS = {
  fraction: ['0', '0.2', '0.4', '0.6', '0.8', '1', '-0.1', '+0.1'],
  pixels: ['0', '5', '10', '20', '40', '-5', '+5'],
  alias: ['1', '1.2', '1.5', '1.8', '2.5', '-0.1', '+0.1'],
  brightness: ['5', '10', '15', '20', '30', '-1', '+1'],
  distance: ['80', '120', '170', '250', '350', '-10', '+10'],
  particle: ['3', '4', '5.5', '7', '10', '-0.5', '+0.5'],
  seconds: ['1', '1.5', '2.4', '3.5', '5', '-0.5', '+0.5'],
  percent: ['0', '20', '40', '60', '80', '100', '-10', '+10'],
  speed: ['0', '0.4', '1', '2', '3', '-0.1', '+0.1'],
  factor: ['0.5', '1', '1.5', '2', '3', '-0.1', '+0.1'],
  reach: ['0', '50', '90', '130', '200', '-10', '+10'],
  particles: ['0', '1', '2', '3', '4'],
  sectors: ['24', '48', '72', '96', '120', '-6', '+6'],
  puff: ['20', '32', '46', '70', '100', '-5', '+5'],
  attack: ['0.05', '0.1', '0.2', '0.5', '1', '-0.05', '+0.05'],
  release: ['1', '2', '4', '8', '15', '-1', '+1'],
  gravity: ['0.5', '1.2', '2.5', '4.2', '8', '-0.5', '+0.5'],
  smoothing: ['0', '0.01', '0.025', '0.05', '0.1', '-0.005', '+0.005'],
  frames: ['1', '2', '5', '10', '20', '-1', '+1'],
  bar: ['5', '10', '20', '30', '40', '-1', '+1'],
  gap: ['0', '1', '2', '4', '8', '-1', '+1'],
  radius: ['64', '96', '128', '160', '220', '-8', '+8'],
  line: ['0.5', '1', '1.5', '2', '3', '-0.5', '+0.5'],
  degrees: ['0', '45', '90', '180', '270', '-15', '+15'],
  nbars: ['60', '100', '160', '200', '240', '-10', '+10'],
  barwidth: ['1', '2', '4.5', '6', '10', '-0.5', '+0.5'],
  thickness: ['0.5', '1', '2', '4', '6', '10', '-0.5', '+0.5'],
  segments: ['12', '16', '24', '32', '48', '-2', '+2'],
  brighten: ['0', '0.005', '0.01', '0.02', '0.05', '-0.005', '+0.005'],
  scroll: ['15', '30', '60', '100', '160', '-10', '+10'],
  lowHertz: ['0', '30', '60', '150', '500', '-10', '+10'],
  highHertz: ['0', '250', '1000', '4000', '8000', '-100', '+100']
};
export const STEP_LIMITS = {
  fraction: { min: 0, max: 1 }, pixels: { min: 0, digits: 0 }, alias: { min: 0.1 }, brightness: { min: 1, digits: 0 },
  distance: { min: 0, digits: 0 }, particle: { min: 0.5, digits: 1 }, seconds: { min: 0.2, digits: 1 }, percent: { min: 0, max: 100, digits: 0 },
  factor: { min: 0 }, reach: { min: 0, digits: 0 }, particles: { min: 0, max: 4, digits: 0 }, sectors: { min: 1, digits: 0 }, speed: { min: 0 }, puff: { min: 5, digits: 0 },
  attack: { min: 0.01, digits: 2 }, release: { min: 0.1, digits: 1 }, gravity: { min: 0.1, digits: 1 }, smoothing: { min: 0, max: 1, digits: 3 },
  frames: { min: 1, digits: 0 }, bar: { min: 1, digits: 0 }, gap: { min: 0, digits: 0 }, radius: { min: 1, digits: 0 }, line: { min: 0.5, digits: 1 },
  degrees: { min: -360, max: 360, digits: 0 }, nbars: { min: 2, digits: 0 }, barwidth: { min: 0.5, digits: 1 }, thickness: { min: 0.5, digits: 1 },
  segments: { min: 1, digits: 0 }, brighten: { min: 0, digits: 3 }, scroll: { min: 0, digits: 0 },
  lowHertz: { min: 0, max: 48000, digits: 0 }, highHertz: { min: 0, max: 48000, digits: 0 }
};
// The colors a color setting picks from: the swatches' bright ones, white and red
export const SETTING_COLORS = { ...Object.fromEntries(Object.entries(SWATCHES).map(([name, pair]) => [name, pair[1]])), white: '#ffffff', red: '#e03030' };

// The settings of a look's module (instanceLook) that a glava of this version has and the look uses, as MODULE_SETTINGS
// gives them; the glow's tint only while the glow is on
export function moduleSettings(look, version) {
  const has = feature => glavaAtLeast(version, GLAVA_FEATURES[feature]);
  if (!MODULES.includes(look.module) || ['sleeve', 'projectm', 'lavfi'].includes(look.engine) || !has('bloom')) return [];
  const settings = { ...MODULE_DEFAULTS[look.module], ...look.settings };
  const ring = ['halo', 'radial', 'circle'].includes(look.module);
  const own = [...SHARED_SETTINGS, ...(MODULE_SETTINGS[look.module] ?? [])].filter(([name, , feature]) => (!feature || has(feature))
    && (name !== 'bloom_color' || look.bloom === undefined || look.bloom > 0)
    && (!ring || !SHOWN_WHEN[name] || SHOWN_WHEN[name](settings)));
  const sound = SOUND_SETTINGS.filter(([name, , feature]) => (!feature || has(feature)) && (!SOUND_SHOWN_WHEN[name] || SOUND_SHOWN_WHEN[name](look)));
  return [...own, ...sound];
}

const GROUPS = [['sound', /^(low|high)_hz$/], ['center', /^(center|beat_ring)/], ['particles and smoke', /^(particle|sectors|spread|smoke|rise|beat_swell)/]];
const groupOf = ([name, , , , , place]) => (place ? 'sound' : GROUPS.find(([, pattern]) => pattern.test(name))?.[0] ?? 'module settings');

// A setting's value in words, for the menu's button and the web page: a color by its name, else the value; unset, the
// word default with the shader's own value where it is known ("default (20)"; a flag is off)
export function settingShown(look, setting) {
  const [, kind, , , fallback] = setting;
  const value = settingValue(look, setting);
  if (value === undefined) {
    if (kind === 'flag') return 'off';
    return fallback === undefined ? 'default' : `default (${fallback})`;
  }
  if (kind === 'flag') return value ? 'on' : 'off';
  return Object.entries(SETTING_COLORS).find(([, hex]) => hex === value)?.[0] ?? String(value);
}

// The same as fields for the web page, in styleFields' form: each a select of its values, with the live changes each sends
export function moduleFields(look, version) {
  return moduleSettings(look, version).map(setting => {
    const [name, kind, , about, fallback] = setting;
    const value = settingValue(look, setting);
    const values = Array.isArray(kind) ? kind.map(item => [String(item), item])
      : kind === 'flag' ? [['on', true], ['off', false]]
        : kind === 'color' || kind === 'tint' ? [...(kind === 'tint' ? [['none', 'none']] : []), ...Object.entries(SETTING_COLORS)]
          : SETTING_STEPS[kind].filter(step => !/^[+-]/.test(step)).map(step => [step, Number(step)]);
    const named = values.find(([, item]) => item === value)?.[0];
    const current = named ?? settingShown(look, setting);
    const choices = values.map(([choice, item]) => ({ name: choice, value: item, changes: settingChange(look, setting, item) }));
    if (named === undefined) choices.unshift({ name: current, value: null, changes: null });
    const label = name.replace(/_/g, ' ');
    return { group: groupOf(setting), id: name, label: `${label[0].toUpperCase()}${label.slice(1)}`, about: `${about[0].toUpperCase()}${about.slice(1)}`, current, choices, needs: null, disabled: null };
  });
}
