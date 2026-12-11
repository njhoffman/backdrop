// GLava's module settings beyond the instance menu's, as data for the rofi menu's settings submenu and the web Visualizer
// page: what each is, which glava brought it, and the values it takes. A new one goes here (and in settings.js, which
// checks it) once.
import { GLAVA_FEATURES, glavaAtLeast } from './GlavaVisualizer.js';
import { MODULES, RING_CENTERS } from './settings.js';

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
export const MODULE_SETTINGS = {
  bars: [['outline_color', 'color', null, 'the outline\'s color, with an outline width set'], ['keep_stereo', 'flag', null, 'two halves with a mono mirror'], bassSwell('taller the bars grow')],
  graph: [['keep_stereo', 'flag', 'moduleExtras', 'two halves with a mono mirror'], bassSwell('taller the graph grows')],
  radial: [['bass_pulse', 'pixels', 'beatFlash', 'how far the center grows with the bass'],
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
  circle: [['bass_pulse', 'pixels', 'moduleExtras', 'how far the ring grows with the bass'], ['inner', 'color', 'circleInner', 'the inside of the ring'],
    bassSwell('further the line reaches out'), ...CENTER_SETTINGS,
    ['spread', 'distance', 'ringEffects', 'how far a beat ring goes', 120], ['particle_size', 'particle', 'ringEffects', 'the size of the center\'s sparks', 5]],
  wave: [['draws', ['left', 'right', 'mix'], 'moduleExtras', 'the channel the line follows: mix averages both'], bassSwell('taller the wave grows')],
  vu: [['layout', ['auto', 'side', 'stack'], 'moduleExtras', 'the two meters side by side or stacked; auto by the window and style'],
    ['peak_needle', 'flag', 'moduleExtras', 'dials: a thin needle at the held peak'], ['red_zone', 'color', null, 'dials: the red zone'],
    ['peak_color', 'color', null, 'dials: the peak needle and lamp'], ['scale_color', 'color', null, 'dials: the scale'],
    ['led_off', 'fraction', null, 'LEDs: how bright an unlit segment is'], ['flip', 'flag', null, 'LEDs: the ladders run from the top (or the right)'],
    ['keep_stereo', 'flag', 'moduleExtras', 'two meters with a mono mirror']],
  halo: [['amplify', 'brightness', null, 'how bright the spectrum makes the particles', 10],
    ['bass_pulse', 'pixels', null, 'how far the ring grows with the bass', 10], ['beat_swell', 'fraction', null, 'how much the beat swells the particles', 0.6],
    ['spread', 'distance', null, 'how far a particle rises before it is gone', 170], ['particle_size', 'particle', null, 'a particle\'s size at the ring', 5.5],
    ['particle_life', 'seconds', null, 'the seconds a particle takes to rise', 2.4], ['smoke', 'percent', null, 'smoke drifting off the ring (0 off; a change reloads)', 60],
    ['smoke_color', 'color', null, 'the smoke\'s color'], ['ring_color', 'color', null, 'the ring\'s color'], ['flip', 'flag', null, 'left and right swapped'],
    ['rise', ['outward', 'inward'], 'haloMotion', 'which way the particles go: off the ring, or toward its center (a change reloads)'],
    ['particle_shape', ['dot', 'streak'], 'haloMotion', 'round particles, or streaks along the way they go (a change reloads)'],
    ['smoke_speed', 'speed', 'haloMotion', 'how fast the smoke drifts (0 holds it still)', 1],
    ['smoke_scale', 'puff', 'haloMotion', 'the size of the smoke\'s puffs', 46],
    ['ring_amplify', 'reach', 'ringEffects', 'how far the spectrum pushes the ring\'s line out (0 a plain ring)'], bassSwell('further the particles go'), ...CENTER_SETTINGS]
};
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
  puff: ['20', '32', '46', '70', '100', '-5', '+5']
};
export const STEP_LIMITS = {
  fraction: { min: 0, max: 1 }, pixels: { min: 0, digits: 0 }, alias: { min: 0.1 }, brightness: { min: 1, digits: 0 },
  distance: { min: 0, digits: 0 }, particle: { min: 0.5, digits: 1 }, seconds: { min: 0.2, digits: 1 }, percent: { min: 0, max: 100, digits: 0 },
  factor: { min: 0 }, reach: { min: 0, digits: 0 }, particles: { min: 0, max: 4, digits: 0 }, sectors: { min: 1, digits: 0 }, speed: { min: 0 }, puff: { min: 5, digits: 0 }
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
  return [...SHARED_SETTINGS, ...(MODULE_SETTINGS[look.module] ?? [])].filter(([name, , feature]) => (!feature || has(feature))
    && (name !== 'bloom_color' || look.bloom === undefined || look.bloom > 0)
    && (!ring || !SHOWN_WHEN[name] || SHOWN_WHEN[name](settings)));
}

const GROUPS = [['center', /^(center|beat_ring)/], ['particles and smoke', /^(particle|sectors|spread|smoke|rise|beat_swell)/]];
const groupOf = name => GROUPS.find(([, pattern]) => pattern.test(name))?.[0] ?? 'module settings';

// The same as fields for the web page, in styleFields' form: each a select of its values, with the live changes each sends
export function moduleFields(look, version) {
  return moduleSettings(look, version).map(([name, kind, , , fallback]) => {
    const value = look.settings?.[name];
    const values = Array.isArray(kind) ? kind.map(item => [item, item])
      : kind === 'flag' ? [['on', true], ['off', false]]
        : kind === 'color' || kind === 'tint' ? [...(kind === 'tint' ? [['none', 'none']] : []), ...Object.entries(SETTING_COLORS)]
          : SETTING_STEPS[kind].filter(step => !/^[+-]/.test(step)).map(step => [step, Number(step)]);
    const named = values.find(([, item]) => item === value)?.[0];
    const current = named ?? (value === undefined ? `glava's${fallback === undefined ? '' : ` (${fallback})`}` : String(value));
    const choices = values.map(([choice, item]) => ({ name: choice, value: item, changes: { [look.module]: { [name]: item } } }));
    if (named === undefined) choices.unshift({ name: current, value: null, changes: null });
    const label = name.replace(/_/g, ' ');
    return { group: groupOf(name), id: name, label: `${label[0].toUpperCase()}${label.slice(1)}`, current, choices, needs: null, disabled: null };
  });
}
