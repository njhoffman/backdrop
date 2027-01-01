import { veilShare } from '../display/veil.js';
import { SLEEVE_COVERS } from './settings.js';

// The veil over a sleeve page's cover (display.veil): the black over a song's cover, or an artist's picture, that takes what its
// look shows of it down to the veil's limit. A dark one shows as the look has it.

// What each look shows, as the average brightness of the window, of covers this bright: measured in sleeve 0.118.0's page on
// 2027-01-01 over three pictures, for the copies turning at several moments. Not in proportion: the copies are
// blended in different ways
const COVERS = [0.06, 0.15, 0.3, 0.45, 0.6, 0.85];
const SHOWN = {
  blurred: [0.02, 0.08, 0.11, 0.2, 0.22, 0.31],
  flow: [0.03, 0.08, 0.11, 0.2, 0.22, 0.31],
  swirl: [0.04, 0.08, 0.23, 0.34, 0.41, 0.48],
  sharp: [0.05, 0.13, 0.23, 0.37, 0.45, 0.66],
  'slow-swirl': [0.05, 0.18, 0.27, 0.4, 0.43, 0.5],
  sunamu: [0.04, 0.07, 0.14, 0.19, 0.29, 0.38],
  'sunamu-tinted': [0.04, 0.06, 0.15, 0.19, 0.29, 0.33],
  soft: [0.07, 0.15, 0.27, 0.36, 0.37, 0.4],
  'soft-tinted': [0.06, 0.09, 0.18, 0.24, 0.37, 0.37],
  offset: [0.04, 0.08, 0.16, 0.24, 0.29, 0.39],
  vivid: [0.05, 0.1, 0.19, 0.23, 0.3, 0.38],
  'focus-pull': [0.07, 0.21, 0.3, 0.34, 0.45, 0.42],
  'focus-trade': [0.05, 0.14, 0.27, 0.47, 0.5, 0.72],
  'sharp-over-soft': [0, 0.08, 0.11, 0.26, 0.63, 0.85],
  'sharp-in-haze': [0.07, 0.18, 0.36, 0.56, 0.59, 0.77],
  'sharp-in-shadow': [0, 0.03, 0.06, 0.14, 0.41, 0.73],
  bokeh: [0.09, 0.27, 0.34, 0.6, 0.55, 0.76],
  'focus-rim': [0.03, 0.1, 0.21, 0.25, 0.46, 0.7],
  'focus-lens': [0.04, 0.18, 0.28, 0.52, 0.56, 0.82],
  'focus-sweep': [0.04, 0.17, 0.27, 0.5, 0.55, 0.81],
  develop: [0.04, 0.16, 0.27, 0.49, 0.55, 0.81]
};
// The brightness of sleeve's own color under a cover that is not opaque (--bg)
const BASE = 0.07;
// The most black over the cover
const MOST_DIM = 0.85;
// Closer than this to what is wanted is left alone
const NEAR = 0.05;
// The blends where a copy's brightness counts twice: each darkens by the other
const SQUARED = ['multiply', 'overlay'];

// Two sharp copies blended by exclusion show a white cover about as dark as a black one: nothing to darken
const EVEN_ALREADY = ['sharp-tinted', 'collage', 'collage-tinted', 'duotone'];

export const COVER_LEVEL_NAMES = ['--art-dim'];

const number = (value, fallback) => (Number.isFinite(Number.parseFloat(value)) ? Number.parseFloat(value) : fallback);
const rounded = value => String(Math.round(value * 100) / 100);

// The look a page's settings have: its cover's, unless its own style moves or blurs the cover another way (the sunamu presets),
// then the nearest one that does. sleeve's own default is blurred
export function coverLook({ cover, style } = {}) {
  const own = SLEEVE_COVERS[cover];
  if (own && ['--art-animation', '--swirl-blur'].every(name => (style?.[name] ?? own[name]) === own[name])) return cover;
  const animation = String(style?.['--art-animation'] ?? own?.['--art-animation'] ?? '');
  if (animation.startsWith('sleeve-art-swirl-css')) {
    const blur = number(style?.['--swirl-blur'], 180);
    if (blur < 10) return 'collage';
    const tinted = style?.['--swirl-tint'] && style['--swirl-tint'] !== 'none' ? '-tinted' : '';
    return `${blur < 100 ? 'soft' : 'sunamu'}${tinted}`;
  }
  if (animation.startsWith('sleeve-art-swirl')) return 'swirl';
  return animation.startsWith('sleeve-art-flow') ? 'flow' : 'blurred';
}

function between(values, brightness) {
  const at = COVERS.findIndex(value => value >= brightness);
  if (at === 0) return values[0];
  if (at === -1) return values.at(-1);
  const share = (brightness - COVERS[at - 1]) / (COVERS[at] - COVERS[at - 1]);
  return values[at - 1] + (values[at] - values[at - 1]) * share;
}

const laid = (drawn, { dim, opacity }) => (drawn * opacity + BASE * (1 - opacity)) * (1 - dim);

// The style a page's cover takes for a picture this bright (0 to 1): the names of COVER_LEVEL_NAMES that change, and none when
// it is close already, nothing is known of it, or the veil is off or lets it through. veil: its level
export function coverLevel(sleeve, brightness, veil = 'off') {
  if (!Number.isFinite(brightness)) return {};
  const look = coverLook(sleeve);
  if (EVEN_ALREADY.includes(look)) return {};
  const own = SLEEVE_COVERS[look];
  const settings = style => ({ dim: number(style['--art-dim'], 0.45), opacity: number(style['--art-opacity'], 0.6), bright: number(style['--swirl-brightness'], 0.5) });
  const measured = settings(own);
  const style = { ...own, ...sleeve.style };
  const has = settings(style);
  const turning = String(style['--art-animation']).startsWith('sleeve-art-swirl');
  const power = SQUARED.includes(style['--swirl-blend']) ? 2 : 1;
  // What is drawn of a cover before the page's opacity and dim, which may not be the look's own
  const drawnOf = value => {
    const drawn = (between(SHOWN[look], value) / (1 - measured.dim) - BASE * (1 - measured.opacity)) / measured.opacity;
    return Math.min(1, Math.max(0.005, drawn) * (turning ? (has.bright / measured.bright) ** power : 1));
  };
  const drawn = drawnOf(brightness);
  const shown = laid(drawn, has);
  const share = veilShare(shown, veil);
  return share > 1 - NEAR ? {} : { '--art-dim': rounded(Math.max(has.dim, Math.min(MOST_DIM, 1 - (1 - has.dim) * share))) };
}
