// Wallpaper presets (display.wallpapers, 2026-12-04): named looks for the wallpaper that visualizer presets name with
// `wallpaper: <name>` (visualizer/settings.js). Each is { kind: video|image, stars: the least latest rating (0-3),
// tag, query, keywords (as `backdrop playlist` takes them), image_duration, video_duration }, every key optional: a
// kind left out keeps the chosen mode, no filter plays everything eligible, a duration left out keeps the one in force.
// The daemon lays the one in force over the user's own mode, playlist filter and durations (daemon/WallpaperPresets.js).
import { seconds } from '../config/schema.js';

export const BUILTIN_WALLPAPERS = {
  'all videos': { kind: 'video' },
  'all images': { kind: 'image' },
  '3 star videos': { kind: 'video', stars: 3 },
  '3 star images': { kind: 'image', stars: 3 },
  'all videos 60s': { kind: 'video', video_duration: 60 }
};

export const WALLPAPER_KINDS = ['video', 'image'];
const KEYS = ['kind', 'stars', 'tag', 'query', 'keywords', 'image_duration', 'video_duration'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const words = value => (typeof value === 'string' ? [value] : value);

// The problem with one wallpaper preset, or null; durations are converted to seconds in place
export function wallpaperProblem(look) {
  if (!isObject(look)) return 'must be a mapping such as { kind: video, stars: 3 }';
  const unknown = Object.keys(look).find(key => !KEYS.includes(key));
  if (unknown) return `has ${unknown}, not one of ${KEYS.join(', ')}`;
  if (look.kind !== undefined && !WALLPAPER_KINDS.includes(look.kind)) return 'kind must be video or image';
  if (look.stars !== undefined && !(Number.isInteger(look.stars) && look.stars >= 0 && look.stars <= 3)) return 'stars must be 0 to 3';
  for (const key of ['tag', 'query', 'keywords']) {
    const value = words(look[key]);
    if (value !== undefined && !(Array.isArray(value) && value.length && value.every(item => typeof item === 'string' && item.trim()))) {
      return `${key} must be a word or a list of them`;
    }
  }
  for (const key of ['image_duration', 'video_duration']) {
    if (look[key] === undefined) continue;
    try {
      look[key] = seconds(look[key], { allowZero: key === 'video_duration' });
    } catch {
      return `${key} must be a time such as 90, 90s, 5m or 1h`;
    }
  }
  return null;
}

// The config's display.wallpapers over the built-in ones
export function wallpapersOf(display = {}) {
  return { ...BUILTIN_WALLPAPERS, ...(isObject(display.wallpapers) ? display.wallpapers : {}) };
}

// A wallpaper preset as the daemon lays it over the user's choices: { name, mode, filter, image_duration,
// video_duration }, or null for a name there is none of
export function resolveWallpaper(display, name) {
  const look = wallpapersOf(display)[name];
  if (!isObject(look)) return null;
  const filter = Object.fromEntries([
    ...['tag', 'query', 'keywords'].filter(key => look[key] !== undefined).map(key => [key, words(look[key])]),
    ...(look.stars ? [['stars', look.stars]] : [])
  ]);
  return {
    name,
    mode: look.kind ?? null,
    filter: Object.keys(filter).length ? filter : null,
    image_duration: look.image_duration ?? null,
    video_duration: look.video_duration ?? null
  };
}
