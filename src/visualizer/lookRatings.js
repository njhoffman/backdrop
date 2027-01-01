import { rateGlava, readGlavaRatings } from './glavaRatings.js';
import { ratePreset, readRatings } from './presetRatings.js';

// Your ratings, 0 to 3, of the looks that can be picked: backdrop's presets, the backgrounds and the styles of the lyric text,
// as combinations (styleName), in the database, and GLava's presets where its gallery keeps them. projectM's are milkglass's own
// (VisualizerManager.projectm) and a wallpaper's RatingService's. None is a rating by others, as the one in a projectM preset's file is.
export const STYLE_RATINGS = 'style_ratings';
export const BACKGROUND_RATINGS = 'background_ratings';
export const RATED_KINDS = ['preset', 'glava', 'style', 'background'];
const settingOf = kind => (kind === 'background' ? BACKGROUND_RATINGS : STYLE_RATINGS);

// { NAME: rating } of a kind
export function ratingsOf(database, kind) {
  if (kind === 'preset') return readRatings(database);
  return kind === 'glava' ? readGlavaRatings() : database?.getSetting?.(settingOf(kind), null) ?? {};
}

// rating: null takes it away
export function rateLook(database, kind, name, rating) {
  if (kind === 'preset') ratePreset(database, name, rating);
  else if (kind === 'glava') rateGlava(name, rating);
  else {
    const { [name]: _, ...rest } = ratingsOf(database, kind);
    database.setSetting(settingOf(kind), rating === null ? rest : { ...rest, [name]: rating });
  }
}

// "glava:halo-nova" as { kind, name }; a name alone is a preset of backdrop's
export function ratedName(text) {
  const at = text.indexOf(':');
  const kind = text.slice(0, Math.max(0, at));
  return kind !== 'preset' && RATED_KINDS.includes(kind) ? { kind, name: text.slice(at + 1) } : { kind: 'preset', name: text };
}
