// Wallpaper presets (display.wallpapers, 2026-12-04): named looks for the wallpaper that visualizer presets name with
// `wallpaper: <name>` (visualizer/settings.js). Each is { kind: video|image, stars: the least latest rating (0-3),
// tag, query, keywords, where (as `backdrop playlist` takes them), image_duration, video_duration }, every key optional: a
// kind left out keeps the chosen mode, no filter plays everything eligible, a duration left out keeps the one in force.
// Or streams in place of library media: { streams: [link or { url, title, speed }], shuffle (default true),
// video_duration }, played as video through mpv (yt-dlp for YouTube and the like); the library plays instead where
// the mode is image (the load's hold).
// One without streams is also a playlist to pick by its name (`backdrop playlist NAME`, services/PlaylistService.js).
// The daemon lays the one in force over the user's own mode, playlist filter and durations (daemon/WallpaperPresets.js).
import { seconds } from '../config/schema.js';
import { FILTER_FIELDS } from '../library/filterText.js';
import { parseWhere } from '../library/where.js';

export const BUILTIN_WALLPAPERS = {
  'all videos': { kind: 'video' },
  'all images': { kind: 'image' },
  '3 star videos': { kind: 'video', stars: 3 },
  '3 star images': { kind: 'image', stars: 3 },
  'all videos 60s': { kind: 'video', video_duration: 60 }
};

export const WALLPAPER_KINDS = ['video', 'image'];
const KEYS = ['kind', 'stars', ...FILTER_FIELDS, 'image_duration', 'video_duration', 'streams', 'shuffle'];
// A stream: a link mpv plays (through yt-dlp for YouTube and similar sites), as a string or { url, title, speed }
const STREAM_KEYS = ['url', 'title', 'speed'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const words = value => (typeof value === 'string' ? [value] : value);

// The problem with one wallpaper preset, or null; durations are converted to seconds in place
export function wallpaperProblem(look) {
  if (!isObject(look)) return 'must be a mapping such as { kind: video, stars: 3 }';
  const unknown = Object.keys(look).find(key => !KEYS.includes(key));
  if (unknown) return `has ${unknown}, not one of ${KEYS.join(', ')}`;
  if (look.kind !== undefined && !WALLPAPER_KINDS.includes(look.kind)) return 'kind must be video or image';
  if (look.stars !== undefined && !(Number.isInteger(look.stars) && look.stars >= 0 && look.stars <= 3)) return 'stars must be 0 to 3';
  for (const key of FILTER_FIELDS) {
    const value = words(look[key]);
    if (value !== undefined && !(Array.isArray(value) && value.length && value.every(item => typeof item === 'string' && item.trim()))) {
      return `${key} must be a word or a list of them`;
    }
  }
  try {
    (words(look.where) ?? []).forEach(parseWhere);
  } catch (error) {
    return `where: ${error.message}`;
  }
  if (look.streams !== undefined) {
    if (!Array.isArray(look.streams) || !look.streams.length) return 'streams must be a list of links';
    for (const [index, stream] of look.streams.entries()) {
      const item = typeof stream === 'string' ? { url: stream } : stream;
      const problem = streamProblem(item);
      if (problem) return `streams[${index}] ${problem}`;
    }
    if (look.kind === 'image') return 'streams play as video, not with kind: image';
    if (['stars', ...FILTER_FIELDS].some(key => look[key] !== undefined)) return `streams take no library filter (stars, ${FILTER_FIELDS.join(', ')})`;
  }
  if (look.shuffle !== undefined && typeof look.shuffle !== 'boolean') return 'shuffle must be true or false';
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

function streamProblem(item) {
  if (!isObject(item)) return 'must be a link or { url, title, speed }';
  const unknown = Object.keys(item).find(key => !STREAM_KEYS.includes(key));
  if (unknown) return `has ${unknown}, not one of ${STREAM_KEYS.join(', ')}`;
  if (typeof item.url !== 'string' || !/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(item.url)) return 'needs a url such as https://...';
  if (item.title !== undefined && typeof item.title !== 'string') return 'title must be text';
  if (item.speed !== undefined && !(typeof item.speed === 'number' && item.speed >= 0.1 && item.speed <= 4)) return 'speed must be 0.1 to 4';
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
    ...FILTER_FIELDS.filter(key => look[key] !== undefined).map(key => [key, words(look[key])]),
    ...(look.stars ? [['stars', look.stars]] : [])
  ]);
  const streams = Array.isArray(look.streams)
    ? look.streams.map(stream => (typeof stream === 'string' ? { url: stream } : stream)).map(({ url, title = null, speed = 1 }) => ({ url, title, speed }))
    : null;
  return {
    name,
    mode: streams ? 'video' : look.kind ?? null,
    filter: Object.keys(filter).length ? filter : null,
    image_duration: look.image_duration ?? null,
    video_duration: look.video_duration ?? null,
    ...(streams ? { streams, shuffle: look.shuffle ?? true } : {})
  };
}
