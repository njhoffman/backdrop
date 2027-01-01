// Conditions on what the items look like, as --where, the web Library page, display.schedule and the wallpaper presets
// take them, one text each: a measure against a number (`brightness<0.3`, `motion=0.002..0.01`) or how much of the
// picture a color covers (`dark blue>30%`, `dark blue + dark green>=0.3`; `neon pink` alone is at least a fifth of it).
// All of them must hold. An item not measured yet, or a measure it has not (the motion of an image), matches none.
import { parseColors } from './colors.js';

// Each with what it says and the value that fills its bar: as far as most wallpapers go, as the I panel draws them
export const MEASURES = {
  brightness: { most: 1, about: 'How light it is, 0 black to 1 white' },
  contrast: { most: 1, about: 'How far its lights and darks are apart' },
  dark: { most: 1, about: 'The share of it that is nearly black' },
  color: { most: 1.2, about: 'How colorful it is, 0 for gray' },
  detail: { most: 0.15, about: 'How much fine detail it has' },
  symmetry: { most: 1, about: 'How alike its left and right sides are' },
  motion: { most: 0.2, about: 'How much it moves (videos)' },
  jerk: { most: 1, about: 'How unevenly it moves (videos)' },
  flashes: { most: 5, about: 'How many times a second it flashes (videos)' }
};
// What a color named without an amount must cover
export const SOME = 0.2;

const NUMBER = '(\\d*\\.?\\d+)\\s*(%?)';
const RANGE = new RegExp(`^${NUMBER}\\s*\\.\\.\\s*${NUMBER}$`);
const number = (digits, percent) => (percent ? Number(digits) / 100 : Number(digits));

// One condition as { measure or color, least, most, over, under } (over and under: the limit itself does not match),
// or throws saying what is wrong with it
export function parseWhere(text) {
  const source = String(text ?? '').trim();
  const match = /^([^<>=]+?)\s*(?:(<=|>=|<|>|=)\s*(.+))?$/.exec(source);
  const wrong = why => new Error(`Not a condition: "${source}"; ${why}`);
  if (!match) throw wrong('give one such as "brightness<0.3" or "dark blue>30%"');
  const [, name, sign, amount] = match;
  const subject = {};
  if (Object.hasOwn(MEASURES, name.toLowerCase())) {
    subject.measure = name.toLowerCase();
    if (!sign) throw wrong(`${subject.measure} needs a number, as ${subject.measure}<0.3`);
  } else {
    try {
      subject.color = parseColors(name).map(words => words.join(' ')).join(' + ');
    } catch (error) {
      throw wrong(`${error.message}; measures: ${Object.keys(MEASURES).join(', ')}`);
    }
    if (!sign) return { ...subject, least: SOME };
  }
  if (sign === '=') {
    const range = RANGE.exec(amount);
    if (!range) throw wrong('after = a range, as 0.2..0.4');
    const [least, most] = [number(range[1], range[2] || range[4]), number(range[3], range[4])];
    if (least > most) throw wrong('the range starts above its end');
    return { ...subject, least, most };
  }
  const value = new RegExp(`^${NUMBER}$`).exec(amount);
  if (!value) throw wrong('a number such as 0.3 or 30% after the sign');
  const limit = number(value[1], value[2]);
  return sign.startsWith('<') ? { ...subject, most: limit, ...(sign === '<' ? { under: true } : {}) } : { ...subject, least: limit, ...(sign === '>' ? { over: true } : {}) };
}

// One condition as SQL over media m: { sql, params }, with the color_share function DatabaseManager defines
export function whereSql(text) {
  const { measure, color, least, most, over, under } = parseWhere(text);
  const value = measure ? `f.${measure}` : 'color_share(f.shares, ?)';
  const limits = [...(least === undefined ? [] : [[over ? '>' : '>=', least]]), ...(most === undefined ? [] : [[under ? '<' : '<=', most]])];
  return {
    sql: `EXISTS (SELECT 1 FROM measures f WHERE f.media_id = m.id AND ${measure ? '' : 'f.shares IS NOT NULL AND '}${limits.map(([sign]) => `${value} ${sign} ?`).join(' AND ')})`,
    params: limits.flatMap(([, limit]) => [...(color ? [color] : []), limit])
  };
}
