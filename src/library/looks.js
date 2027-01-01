// The named looks: each a few conditions (where.js) under one word, kept as a tag (look:dark) on every item that meets them all, so that
// whatever takes a tag takes a look: --tag, the playlist, the lists, the menu, the web page and the wallpaper presets. The user's own are
// in the config (library.looks) and go over a built-in one of the same name. Those shared with milkglass's traits mean the same.
import { parseWhere } from './where.js';

export const LOOK_PREFIX = 'look:';
// As a tag: no spaces, which separate them
export const LOOK_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

// The limits are from a real library (2027-01-01): most hold the outer tenth to quarter of its items
export const LOOKS = {
  dark: { about: 'Dark on the whole', where: ['brightness<0.25'] },
  bright: { about: 'Bright on the whole', where: ['brightness>0.5'] },
  soft: { about: 'Its lights and darks close together', where: ['contrast<0.25'] },
  stark: { about: 'Deep darks beside bright lights', where: ['contrast>0.5'] },
  quiet: { about: 'Dark with little detail, easy behind windows', where: ['brightness<0.35', 'detail<0.04'] },
  plain: { about: 'Little detail, easy on windows and text over it', where: ['detail<0.025'] },
  busy: { about: 'Full of fine detail', where: ['detail>0.09'] },
  symmetric: { about: 'The left side much as the right', where: ['symmetry>0.65', 'contrast>0.05'] },
  gray: { about: 'Gray, or nearly', where: ['color<0.08'] },
  colorful: { about: 'Strong or varied colors', where: ['color>0.3'] },
  warm: { about: 'Mostly reds, oranges and yellows', where: ['warm>50%'] },
  cool: { about: 'Mostly greens, blues and violets', where: ['cool>75%'] },
  night: { about: 'Black and dark blue', where: ['dark blue + black>70%'] },
  earthy: { about: 'Clay, sand, olive and wood', where: ['earth>40%'] },
  muted: { about: 'Dusty colors', where: ['muted>40%'] },
  jewel: { about: 'Deep and rich colors', where: ['jewel>=20%'] },
  calm: { about: 'A video that hardly moves', where: ['motion<0.0015'] },
  smooth: { about: 'A video that moves evenly', where: ['motion>=0.0015', 'jerk<0.05'] },
  lively: { about: 'A video that moves a lot', where: ['motion>0.01'] },
  jerky: { about: 'A video that moves in jumps', where: ['motion>=0.0015', 'jerk>0.4'] },
  flashing: { about: 'A video that flashes twice a second or more', where: ['flashes>=2'] }
};

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const conditionsOf = value => [isObject(value) ? value.where : value].flat();

// The problem with one of library.looks, or null: a condition, a list of them, or { about, where }
export function lookProblem(name, value) {
  if (!LOOK_NAME.test(name)) return 'must be named in lowercase letters, digits and -';
  if (isObject(value)) {
    const unknown = Object.keys(value).find(key => !['about', 'where'].includes(key));
    if (unknown) return `has ${unknown}, not one of about, where`;
    if (value.about !== undefined && typeof value.about !== 'string') return 'about must be a line of text';
  }
  const conditions = conditionsOf(value);
  if (!conditions.length || !conditions.every(text => typeof text === 'string' && text.trim())) return 'needs conditions such as [brightness<0.3, dark blue>30%]';
  try {
    conditions.forEach(parseWhere);
  } catch (error) {
    return error.message;
  }
  return null;
}

// Every look by name, { about, where, own }: the user's first
export function looksWith(own = {}) {
  const mine = Object.fromEntries(Object.entries(own ?? {}).map(([name, value]) => {
    const where = conditionsOf(value).map(text => text.trim());
    return [name, { about: value.about ?? where.join(', '), where, own: true }];
  }));
  return { ...mine, ...Object.fromEntries(Object.entries(LOOKS).filter(([name]) => !Object.hasOwn(mine, name)).map(([name, look]) => [name, { ...look, own: false }])) };
}
