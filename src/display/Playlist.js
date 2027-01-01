import { checkSetting } from '../config/schema.js';
import { spanFits } from './span.js';
import { loadMedia } from './prescale.js';
import { entryPath, playUrl } from './bounce.js';
import { FILTER_FIELDS, parseFilterText } from '../library/filterText.js';

// GIFs are animated, so they play in video mode
export const MODE_KINDS = {
  video: ['video', 'gif'],
  image: ['image']
};
export const MODES = Object.keys(MODE_KINDS);
export const DEFAULT_MODE = 'video';
const MODE_HOLD = 'mode_hold';

// New items are shown so they can be rated from the wallpaper; skipped ones never are
export const DISPLAY_STATUSES = ['kept', 'new'];

// Remembered per mode, so toggling back resumes what that mode was showing
export function lastMediaKey(mode, monitorName) {
  return `last_media:${mode}:${monitorName}`;
}

export function modeOfKind(kind) {
  return MODES.find(mode => MODE_KINDS[mode].includes(kind));
}

// The mode chosen with `backdrop mode`, whatever is held for the load
export function getChosenMode(database) {
  const mode = database.getSetting('mode', DEFAULT_MODE);
  return MODES.includes(mode) ? mode : DEFAULT_MODE;
}

// The mode in force: the daemon's hold while the system load is high (see daemon/LoadShedding.js), else the kind of the
// visualizer preset's wallpaper (getWallpaperPreset; monitor: the one that monitor's own preset names), else the chosen one
export function getMode(database, monitor) {
  return getModeHold(database) ?? getWallpaperPreset(database, { monitor })?.mode ?? getChosenMode(database);
}

// The wallpaper a visualizer preset names (display.wallpapers, daemon/WallpaperPresets.js), laid over the chosen mode,
// the playlist filter and the durations while that preset is in force: { name, pid, mode (or null for the chosen),
// filter (null: everything), image_duration, video_duration }. Stored with the daemon's pid like the load hold, so one
// left by a crashed daemon counts for nothing; the user's own choices stay apart and apply again when it is cleared.
// Stored as { look, monitors, pid }: the look for every monitor, and for each monitor given its own visualizer preset
// the one that names (null: none, the user's own choices there). A stored look without `look` is the form before 3.108.
export const WALLPAPER_PRESET = 'wallpaper_preset';
// The wallpaper presets in force when the user chose a mode: { pid, presets: [names] }. Their kind no longer counts, so
// `backdrop mode` and the menu's button always do something, until a look without the preset is shown (setWallpaperPreset).
const MODE_OVER = 'mode_over';

// monitor: a monitor or its name, for the look there
export function getWallpaperPreset(database, { alive = running, monitor } = {}) {
  const stored = database.getSetting(WALLPAPER_PRESET, null);
  if (!stored || typeof stored !== 'object' || !Number.isInteger(stored.pid) || !alive(stored.pid)) return null;
  const name = typeof monitor === 'string' ? monitor : monitor?.name;
  const monitors = stored.monitors && typeof stored.monitors === 'object' ? stored.monitors : {};
  const look = name && Object.hasOwn(monitors, name) ? monitors[name] : 'look' in stored ? stored.look : stored;
  if (!look || typeof look !== 'object') return null;
  const { look: _look, monitors: _monitors, ...rest } = look;
  const over = database.getSetting(MODE_OVER, null);
  const own = over?.pid === stored.pid && Array.isArray(over.presets) && over.presets.includes(look.name);
  return { ...rest, pid: stored.pid, mode: !own && MODES.includes(look.mode) ? look.mode : null };
}

// monitors: { monitor name: look or null } for the monitors given their own visualizer preset
export function setWallpaperPreset(database, look, pid = process.pid, monitors = {}) {
  const over = database.getSetting(MODE_OVER, null);
  if (over) {
    const presets = (over.pid === pid ? over.presets ?? [] : []).filter(name => [look, ...Object.values(monitors)].some(item => item?.name === name));
    database.setSetting(MODE_OVER, presets.length ? { pid, presets } : null);
  }
  database.setSetting(WALLPAPER_PRESET, look || Object.keys(monitors).length ? { look: look ?? null, monitors, pid } : null);
}

// The filter the playlist follows: the preset's wallpaper's while one applies (null when it plays everything), else
// display.schedule's for now, else the user's own (`backdrop playlist`); monitor: on that monitor
export function activePlaylistFilter(database, monitor) {
  const preset = getWallpaperPreset(database, { monitor });
  if (preset) return preset.filter ?? null;
  return getScheduled(database)?.filter ?? getPlaylistFilter(database);
}

// display.schedule's rule in force, set by the daemon (daemon/Schedule.js): { filter, time }, counted only while that
// daemon runs, or null
export const SCHEDULE_FILTER = 'schedule_filter';

export function getScheduled(database, { alive = running } = {}) {
  const stored = database.getSetting(SCHEDULE_FILTER, null);
  if (!stored || typeof stored !== 'object' || !Number.isInteger(stored.pid) || !alive(stored.pid)) return null;
  return stored.filter ? { filter: stored.filter, time: stored.time ?? null } : null;
}

export function setScheduleFilter(database, scheduled, pid = process.pid) {
  database.setSetting(SCHEDULE_FILTER, scheduled ? { ...scheduled, pid } : null);
}

// A schedule rule's filter as the playlist filter takes it: { query, tag, keywords, where } as lists, or null
export function scheduleFilter(rule) {
  if (!rule) return null;
  const list = value => (value === undefined || value === null ? [] : [value].flat().map(String));
  // filter: 'tag:dark query:"ocean waves"' adds to the keys of the same names; the config check refused a bad one
  let text = {};
  try {
    text = rule.filter ? parseFilterText(rule.filter) : {};
  } catch {
    text = {};
  }
  const filter = Object.fromEntries(FILTER_KEYS.map(key => [key, [...list(rule[key]), ...(text[key] ?? [])]]).filter(([, value]) => value.length));
  return Object.keys(filter).length ? filter : null;
}

// Whether a process runs: signal 0 checks without sending anything (EPERM: it runs as another user)
function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// The hold is stored as "<mode>:<daemon pid>" and counts only while that daemon runs, so one left by a crashed daemon
// is ignored rather than reported until the next start. A bare mode (written before 2.80.0) is ignored too.
export function getModeHold(database, { alive = running } = {}) {
  const match = /^(\w+):(\d+)$/.exec(String(database.getSetting(MODE_HOLD, null) ?? ''));
  if (!match || !MODES.includes(match[1])) return null;
  return alive(Number(match[2])) ? match[1] : null;
}

// Set and cleared by the daemon only (pid, its own); setMode leaves it, so the chosen mode returns when it ends
export function setModeHold(database, mode, pid = process.pid) {
  database.setSetting(MODE_HOLD, mode ? `${mode}:${pid}` : null);
}

// The mode a monitor shows. A monitor with nothing eligible in the held mode keeps the chosen one, since
// a blank screen is worse than the video. held: false leaves the load's hold out, for what a toggle turns round.
export function displayMode(database, monitor, { allowUpscale = false, held = true } = {}) {
  const chosen = getChosenMode(database);
  // The first that applies and has something here: the load's hold, then the preset's kind
  for (const mode of [held ? getModeHold(database) : null, getWallpaperPreset(database, { monitor })?.mode]) {
    if (mode && (mode === chosen || eligibleMedia(database, mode, monitor, { allowUpscale }).length)) return mode;
  }
  return chosen;
}

export function setMode(database, mode) {
  if (!MODES.includes(mode)) {
    throw new Error(`Unknown mode: ${mode} (expected ${MODES.join(' or ')})`);
  }
  database.setSetting('mode', mode);
  // Chosen over the wallpaper presets in force now, whose kind would hide the choice
  const stored = database.getSetting(WALLPAPER_PRESET, null);
  const presets = stored && Number.isInteger(stored.pid) ? [stored.look ?? stored, ...Object.values(stored.monitors ?? {})].map(look => look?.name).filter(Boolean) : [];
  if (presets.length) database.setSetting(MODE_OVER, { pid: stored.pid, presets });
}

export function otherMode(mode) {
  return mode === 'video' ? 'image' : 'video';
}

// The playlist filter (`backdrop playlist`): { query, tag, keywords, where } as the options give them, kept in the database until
// cleared, so it outlasts the daemon like the chosen mode. Queries match a saved search exactly (any of them), tags,
// keywords and conditions must all match, as in the lists; stars is the least latest rating (1-3) an item needs, and name
// the wallpaper preset it is of, for one picked by name. null when none is set.
export const PLAYLIST_FILTER = 'playlist_filter';
const FILTER_KEYS = FILTER_FIELDS;

export function getPlaylistFilter(database) {
  const stored = database.getSetting(PLAYLIST_FILTER, null);
  if (!stored || typeof stored !== 'object') return null;
  return keptFilter(stored);
}

// A filter with only what counts, or null when nothing of it does: a name alone filters nothing
function keptFilter(filter) {
  const kept = Object.fromEntries(FILTER_KEYS.filter(key => Array.isArray(filter?.[key]) && filter[key].length).map(key => [key, filter[key]]));
  if (Number.isInteger(filter?.stars) && filter.stars > 0) kept.stars = filter.stars;
  if (!Object.keys(kept).length) return null;
  return filter.name ? { name: filter.name, ...kept } : kept;
}

export function setPlaylistFilter(database, filter) {
  database.setSetting(PLAYLIST_FILTER, keptFilter(filter));
}

// The filter in a few words: tags ocean, night · query "sea" · words blue, after its name when it has one
export function describePlaylistFilter(filter) {
  if (!filter) return null;
  const words = [
    filter.tag?.length && `tags ${filter.tag.join(', ')}`,
    filter.query?.length && `query ${filter.query.map(query => `"${query}"`).join(', ')}`,
    filter.keywords?.length && `words ${filter.keywords.join(', ')}`,
    filter.where?.length && filter.where.join(', '),
    Number.isInteger(filter.stars) && filter.stars > 0 && `${filter.stars}+ stars`
  ].filter(Boolean).join(' · ');
  return filter.name ? `"${filter.name}": ${words}` : words;
}

// The playlist filter as findMedia filters
function findFilters(filter) {
  return {
    ...(filter?.query?.length ? { queries: filter.query } : {}),
    ...(filter?.tag?.length ? { tags: filter.tag } : {}),
    ...(filter?.keywords?.length ? { keywords: filter.keywords } : {}),
    ...(filter?.where?.length ? { where: filter.where } : {}),
    ...(Number.isInteger(filter?.stars) && filter.stars > 0 ? { minRating: filter.stars } : {})
  };
}

// What a monitor's playlist holds: media that fits the mode, at least as large as the monitor unless upscaling is
// allowed, and matching the playlist filter. A filter that leaves nothing for the monitor falls back to every
// eligible item, since a blank screen is worse than the whole library. Returns { media, filter (null without one),
// fallback (whether the filter matched nothing here) }. exclude: ids the daemon dropped (mpv hung on them, kept across restarts:
// Daemon.onHung), listed in state.json `dropped`; filter: one to use instead of the stored one (null for none).
export function playlistMatch(database, mode, monitor, { allowUpscale = false, exclude, filter = activePlaylistFilter(database, monitor) } = {}) {
  const filters = { kind: MODE_KINDS[mode], status: DISPLAY_STATUSES, downloaded: true };
  // The span (src/display/span.js): items as wide as the monitors together, however tall
  if (monitor?.span) filters.minWidth = monitor.minWidth;
  else if (!allowUpscale) {
    filters.minWidth = monitor.width;
    filters.minHeight = monitor.height;
  }
  const excluded = new Set(exclude ?? []);
  const find = extra => {
    const media = database.findMedia({ ...filters, ...extra }).filter(item => !monitor?.span || spanFits(item, monitor));
    return excluded.size ? media.filter(item => !excluded.has(item.id)) : media;
  };
  if (!filter) return { media: find({}), filter: null, fallback: false };
  const matching = find(findFilters(filter));
  if (matching.length) return { media: matching, filter, fallback: false };
  return { media: find({}), filter, fallback: true };
}

// The media a monitor's playlist holds (playlistMatch)
export function eligibleMedia(database, mode, monitor, options = {}) {
  return playlistMatch(database, mode, monitor, options).media;
}

// How many displayable items of any size a filter matches, of a mode's kinds or any, to refuse one that matches nothing at all
export function countPlaylistMatches(database, filter, mode = null) {
  return database.countMedia({ ...findFilters(filter), ...(mode ? { kind: MODE_KINDS[mode] } : {}), status: DISPLAY_STATUSES, downloaded: true });
}

export function shuffle(items, random = Math.random) {
  return shuffleItems(items, random);
}

function shuffleItems(items, random = Math.random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// display.rating_weights: how many times a cycle holds an item, by its rating ({ new: 1, 1: 1, 2: 2, 3: 3 }), or
// null for once each
export function ratingWeights(display) {
  return display?.rating_weights ?? null;
}

// The times one cycle holds an item: weights.new for a new item, weights[N] for one rated N, 1 for anything else
export function weightOf(media, weights, ratings) {
  if (!weights || !media) return 1;
  const key = media.status === 'new' ? 'new' : String(ratings?.get(media.id) ?? '');
  const weight = weights[key];
  return Number.isInteger(weight) && weight > 0 ? weight : 1;
}

// One cycle with each item counts(item) times, its copies spread evenly over it (each copy k of c sits near
// (k + u) / c of the way through, u random per item), then neighbours that are the same item swapped apart where
// another place allows it. key(item) tells copies of an item apart from other items.
export function spreadOrder(items, counts, { random = Math.random, key = item => item.id } = {}) {
  const placed = [];
  for (const item of items) {
    const count = Math.max(1, counts(item));
    const offset = random();
    for (let copy = 0; copy < count; copy++) placed.push({ item, at: (copy + offset) / count + random() * 1e-6 });
  }
  const order = placed.sort((a, b) => a.at - b.at).map(entry => entry.item);
  return separateRepeats(order, key);
}

// Moves an entry that repeats the one before it to the first place further on where it repeats neither neighbour;
// one item outnumbering all the rest keeps some repeats, as it must
export function separateRepeats(order, key = item => item.id) {
  const result = [...order];
  const fits = (index, item) => key(result[index - 1] ?? {}) !== key(item) && key(result[index] ?? {}) !== key(item);
  for (let i = 1; i < result.length; i++) {
    if (key(result[i]) !== key(result[i - 1])) continue;
    const [item] = result.splice(i, 1);
    let place = -1;
    for (let j = i + 1; j <= result.length; j++) {
      if (fits(j, item)) { place = j; break; }
    }
    if (place === -1) {
      for (let j = 1; j < i; j++) {
        if (fits(j, item)) { place = j; break; }
      }
    }
    result.splice(place === -1 ? i : place, 0, item);
  }
  return result;
}

// Shuffled order with the last item shown on this monitor first, so a restart resumes it. With counts (an item's
// times per cycle, rating_weights), each item that many times, spread apart.
export function orderPlaylist(media, lastMediaId, random = Math.random, counts = null) {
  if (counts) {
    const order = spreadOrder(shuffle(media, random), counts, { random });
    const lastIndex = order.findIndex(item => item.id === lastMediaId);
    if (lastIndex > 0) order.unshift(...order.splice(lastIndex, 1));
    return separateRepeats(order);
  }
  const shuffled = shuffle(media, random);
  const lastIndex = shuffled.findIndex(item => item.id === lastMediaId);
  if (lastIndex > 0) {
    shuffled.unshift(...shuffled.splice(lastIndex, 1));
  }
  return shuffled;
}

export { ORDERS } from '../config/schema.js';

// Whether a navigation command picks a random next item: --random or --no-random when given,
// otherwise display.order. The daemon's own advances always follow the shuffled playlist.
export function randomOrder(display, requested) {
  const order = checkSetting('display.order', display.order ?? 'random');
  return requested === undefined ? order === 'random' : Boolean(requested);
}

// Moves the entry pick(candidates, current) chooses among those for other files to just after the current
// one, so the next advance plays it and prev still returns here. Candidates are indexes in playlist order.
// Returns the moved entry, or null when there is nothing to pick.
async function queueEntry(client, pick) {
  const playlist = await client.getProperty('playlist');
  const current = playlist.findIndex(entry => entry.current);
  const currentFile = entryPath(playlist[current]?.filename);
  const candidates = playlist.flatMap((entry, index) => (entryPath(entry.filename) === currentFile ? [] : [index]));
  const index = candidates.length ? pick(candidates, current, playlist) : undefined;
  if (index === undefined) return null;
  // mpv inserts the entry before index2 (or at the end when index2 is the count), so current + 1 is right after it
  await client.command('playlist-move', index, current + 1);
  return playlist[index];
}

// Queues an entry whose file is in paths: the first after the current one in playlist order, wrapping,
// or with random any of those after it (earlier ones already played this pass), or any when none is left
export async function queueMatching(client, paths, { random = false, rng = Math.random } = {}) {
  return queueEntry(client, (candidates, current, playlist) => {
    const matching = candidates.filter(index => paths.has(entryPath(playlist[index].filename)));
    if (random) {
      const ahead = matching.filter(index => index > current);
      const pool = ahead.length ? ahead : matching;
      return pool[Math.floor(rng() * pool.length)];
    }
    return matching.find(index => index > current) ?? matching[0];
  });
}

// --loop-playlist replays one order on every pass, so the daemon reshuffles when playback wraps from the
// last entry to the first. Entries are compared by mpv's entry id rather than position, which removals,
// appends and random moves shift between loads. The playing entry goes back to the front so the new pass
// covers every entry. Returns the id of the entry now playing, for the next call.
// weighted: { counts(path), mediaOf(path), monitor, random } for display.rating_weights: the next pass holds each
// file counts(path) times, spread apart (arrangeCycle), in place of mpv's shuffle.
export async function reshuffleOnWrap(client, previousEntryId, weighted = null) {
  const playlist = await client.getProperty('playlist');
  const position = playlist.findIndex(entry => entry.current);
  const entryId = playlist[position]?.id ?? null;
  // With two entries a reshuffle that keeps the playing one first changes nothing
  const files = new Set(playlist.map(entry => entryPath(entry.filename))).size;
  if (position !== 0 || (playlist.length < 3 && !(weighted && files > 1)) || previousEntryId === undefined || previousEntryId === null
    || playlist.at(-1).id !== previousEntryId) {
    return entryId;
  }
  if (weighted) {
    await arrangeCycle(client, playlist, weighted);
    return entryId;
  }
  await client.command('playlist-shuffle');
  const shuffled = (await client.getProperty('playlist')).findIndex(entry => entry.id === entryId);
  if (shuffled > 0) await client.command('playlist-move', shuffled, 0);
  return entryId;
}

// Rearranges mpv's playlist, the playing entry first, into a new weighted cycle: entries moved into place by id, a copy
// loaded where a file needs more than it has (with the URL and prescale its entries play with), and surplus copies
// removed from the end. Each step is mirrored here, so no read is needed between them.
async function arrangeCycle(client, playlist, { counts, mediaOf = () => null, monitor = null, random = Math.random }) {
  const current = playlist[0];
  const byPath = new Map();
  for (const entry of playlist) {
    const file = entryPath(entry.filename);
    if (!byPath.has(file)) byPath.set(file, { path: file, filename: entry.filename, ids: [] });
    if (entry !== current) byPath.get(file).ids.push(entry.id);
  }
  const currentPath = entryPath(current.filename);
  const files = shuffle([...byPath.values()], random);
  let order = spreadOrder(files, file => counts(file.path), { random, key: file => file.path });
  // The playing entry opens the cycle as one of its file's copies
  order.splice(order.findIndex(file => file.path === currentPath), 1);
  order = separateRepeats([byPath.get(currentPath), ...order], file => file.path);
  const ids = playlist.map(entry => entry.id);
  for (let i = 1; i < order.length; i++) {
    const file = order[i];
    const id = file.ids.shift();
    if (id === undefined) {
      const media = mediaOf(file.path) ?? { path: file.path };
      await loadMedia(client, media, 'insert-at', monitor, { url: file.filename, index: i });
      ids.splice(i, 0, null);
      continue;
    }
    const from = ids.indexOf(id);
    if (from !== i) {
      await client.command('playlist-move', from, i);
      ids.splice(from, 1);
      ids.splice(i, 0, id);
    }
  }
  for (let left = ids.length - order.length; left > 0; left--) await client.command('playlist-remove', order.length);
}

// mpv contrast for a stored dim amount (0 rather than -0 when undimmed). mpv's contrast scales every channel by
// 1 + contrast / 100, the same as a black veil over the picture, so colors keep their hue; its brightness, an
// offset on every channel, would shift them and crush the shadows.
export function contrastFor(dim) {
  return dim ? -dim : 0;
}

export function modeProperties(mode, imageDuration) {
  return mode === 'video'
    ? { 'loop-file': 'inf', end: 'none' }
    : { 'loop-file': 'no', end: 'none', 'image-display-duration': imageDuration };
}

export function validVideoDuration(value) {
  return checkSetting('display.video_duration', value);
}

// mpv properties that end a video after about `timeout` seconds of wall time. Shorter videos loop
// as many whole times as fit, so they never stop mid-clip (loop-file N plays N + 1 times); longer
// ones stop at the timeout through `end`, which is in media time and so scales with speed.
// end is a global option in mpv, so every load sets it, including images, to clear the last value.
// elapsed is how long the item has played when the timeout changes mid-play: mpv counts loops from
// when loop-file is set, so only the loops still due after the current one are asked for.
// position (mpv's time-pos in this play, in media time) is given when the speed changed mid-play: what
// already played went at another speed, so the rest is counted from where playback is now.
export function playbackLimits(media, timeout, elapsed = 0, position) {
  if (!media || !MODE_KINDS.video.includes(media.kind)) return { end: 'none' };
  const speed = media.speed || 1;
  const length = media.duration / speed;
  if (!timeout || !(length > 0)) return { 'loop-file': 'inf', end: 'none' };
  const known = Number.isFinite(position);
  const left = timeout - elapsed;
  if (length > timeout) {
    const end = known ? position + Math.max(left, 0) * speed : timeout * speed;
    return { 'loop-file': 'no', end: String(Math.round(end * 1000) / 1000) };
  }
  const current = known ? Math.max(media.duration - position, 0) / speed : length - (elapsed % length);
  const more = Math.floor((left - current) / length + 1e-9);
  return { 'loop-file': more > 0 ? more : 'no', end: 'none' };
}

// Seconds an item plays from position (seconds into its file, or that an image has shown; 0 for a fresh load) under the limits playbackLimits
// gave, at its speed: an image its duration, a video to its end or through its loops; null without an end (a video
// looping for ever, an image shown for ever)
export function plannedPlay(media, limits, { imageDuration, position = 0 } = {}) {
  if (!media) return null;
  if (!MODE_KINDS.video.includes(media.kind)) {
    const seconds = Number(imageDuration);
    return Number.isFinite(seconds) && seconds > 0 ? Math.max(seconds - position, 0) : null;
  }
  const speed = media.speed || 1;
  if (limits.end !== undefined && limits.end !== 'none') return Math.max(Number(limits.end) - position, 0) / speed;
  const loops = limits['loop-file'];
  if (loops === 'inf' || !(media.duration > 0)) return null;
  const current = Math.max(media.duration - position, 0) / speed;
  return current + (Number.isInteger(loops) ? loops : 0) * (media.duration / speed);
}

// Where an item is after playing for elapsed seconds, as plannedPlay's position, when mpv was not asked: a video in
// its current loop, an image the time it has shown (mpv counts a changed image duration from when it appeared)
export function positionAfter(media, elapsed) {
  if (!media || !MODE_KINDS.video.includes(media.kind)) return elapsed;
  const played = elapsed * (media.speed || 1);
  return media.duration > 0 ? played % media.duration : played;
}

// Replaces the monitor's mpv playlist with the media for the mode; returns how many items were loaded
// imageDuration overrides display.image_duration (one next or the menu set)
export async function loadPlaylist(client, { database, config, mode, monitor, random, lastMediaId, imageDuration, exclude }) {
  const { display } = config;
  const weights = ratingWeights(display);
  const ratings = weights ? database.latestRatings() : null;
  const media = orderPlaylist(
    eligibleMedia(database, mode, monitor, { allowUpscale: display.allow_upscale, exclude }),
    lastMediaId ?? database.getSetting(lastMediaKey(mode, monitor.name)),
    random,
    weights ? item => weightOf(item, weights, ratings) : null
  );

  for (const [name, value] of Object.entries(modeProperties(mode, imageDuration ?? display.image_duration))) {
    await client.setProperty(name, value);
  }

  if (!media.length) {
    await client.command('playlist-clear');
    await client.command('stop');
    return 0;
  }

  // One loadfile per item rather than a loadlist, so each oversized image carries its own prescale (prescale.js).
  // The appends are sent together: mpv handles one connection's commands in order.
  const [first, ...rest] = media;
  await loadMedia(client, first, 'replace', monitor, { url: playUrl(first, config, [monitor]) });
  await Promise.all(rest.map(item => loadMedia(client, item, 'append', monitor, { url: playUrl(item, config, [monitor]) })));
  return media.length;
}

// Replaces the monitor's mpv playlist with a wallpaper preset's streams (wallpapers.js), shuffled unless it says not;
// returns how many were loaded. mpv opens links with its yt-dlp hook.
export async function loadStreams(client, { streams, shuffle = true, random = Math.random }) {
  // Each stream plays once before the next; streamLimits sets the rest on its load
  for (const [name, value] of Object.entries({ 'loop-file': 'no', end: 'none' })) await client.setProperty(name, value);
  const ordered = shuffle ? shuffleItems(streams, random) : streams;
  const [first, ...rest] = ordered;
  await client.command('loadfile', first.url, 'replace');
  // append-play: a first one that fails before the rest arrive leaves mpv idle
  for (const item of rest) await client.command('loadfile', item.url, 'append-play');
  return ordered.length;
}

// mpv limits for a stream just loaded: it plays once, or until video_duration (seconds of wall time) from position
// (its time-pos at the load, where a live stream starts past zero) at its speed
export function streamLimits(stream, timeout, position = 0) {
  if (!timeout) return { 'loop-file': 'no', end: 'none' };
  const start = Number.isFinite(position) ? position : 0;
  return { 'loop-file': 'no', end: String(Math.round((start + timeout * (stream.speed || 1)) * 1000) / 1000) };
}

// The stream a loaded filename is, from the preset's list, or null
export function streamFor(streams, filename) {
  return (streams ?? []).find(stream => stream.url === filename) ?? null;
}

// Drops the entry an end-file error refers to, so a missing or unreadable file is not retried on every
// pass of the playlist. Returns { filename, remaining }, or null if the entry is already gone.
export async function removeFailedEntry(client, entryId) {
  const removed = await removeEntry(client, entryId);
  return removed && { filename: entryPath(removed.entry.filename), remaining: removed.remaining };
}

// Removes the entry with mpv's entry id, its position read just before, since an end-file handler or another process
// may have changed the playlist since it was read. Returns { entry, remaining }, or null when it is already gone.
// CLI processes move entries over their own connections (a filtered next's playlist-move), and mpv removes only by
// index, so the id at the index is read again right before the removal, and the playlist read again when it moved.
export async function removeEntry(client, entryId, attempts = 3) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const playlist = await client.getProperty('playlist');
    const index = playlist.findIndex(entry => entry.id === entryId);
    if (index === -1) return null;
    const there = await client.getProperty(`playlist/${index}/id`).catch(() => null);
    if (there !== entryId) continue;
    await client.command('playlist-remove', index);
    return { entry: playlist[index], remaining: playlist.length - 1 };
  }
  return null;
}

// Puts an item's own file in the place of entry entryId (its reversed or smoothed copy failed to load), playing it if that
// left mpv with nothing to play. Resolves to whether the entry was still there.
export async function replaceEntry(client, entryId, media, monitor) {
  const index = await entryIndex(client, entryId, -1);
  if (index === -1) return false;
  await loadMedia(client, media, 'insert-at-play', monitor, { index });
  await removeEntry(client, entryId);
  return true;
}

// Where entry entryId is now: at guess when mpv says so (one id read), else found in the whole playlist; -1 when gone
async function entryIndex(client, entryId, guess) {
  if (guess >= 0 && await client.getProperty(`playlist/${guess}/id`).catch(() => null) === entryId) return guess;
  return (await client.getProperty('playlist')).findIndex(entry => entry.id === entryId);
}

// Removes entries by mpv's entry id from one reading of the playlist, the highest index first so the ones before
// stay where they were read; each position is checked by its id alone, and only an entry that moved meanwhile (an
// end-file handler, another process) costs a read of the whole playlist. Returns how many were removed.
export async function removeEntries(client, entryIds, playlist = null) {
  const wanted = new Set(entryIds);
  if (!wanted.size) return 0;
  const read = playlist ?? await client.getProperty('playlist');
  const found = read.map((entry, index) => ({ id: entry.id, index })).filter(entry => wanted.has(entry.id)).sort((a, b) => b.index - a.index);
  let removed = 0;
  for (const { id, index } of found) {
    const there = await client.getProperty(`playlist/${index}/id`).catch(() => null);
    if (there === id) {
      await client.command('playlist-remove', index);
      removed++;
    } else if (await removeEntry(client, id)) {
      removed++;
    }
  }
  return removed;
}

// Removes every entry playing a library file (a bounce or smoothed entry included); removing the playing one advances
// mpv, and removing the last leaves it idle. Returns how many were removed.
export async function dropEntries(client, filePath) {
  const playlist = await client.getProperty('playlist');
  return removeEntries(client, playlist.filter(entry => entryPath(entry.filename) === filePath).map(entry => entry.id), playlist);
}

// Adds newly added media to a running playlist without interrupting what is playing;
// append-play starts playback if the monitor was idle. Returns how many items were added.
export async function appendToPlaylist(client, { database, config, mode, monitor, mediaIds, exclude }) {
  const wanted = new Set(mediaIds);
  if (!wanted.size) return 0;
  const existing = new Set((await client.getProperty('playlist')).map(entry => entryPath(entry.filename)));
  const media = eligibleMedia(database, mode, monitor, { allowUpscale: config.display.allow_upscale, exclude })
    .filter(item => wanted.has(item.id) && !existing.has(item.path));

  for (const item of shuffle(media)) {
    await loadMedia(client, item, 'append-play', monitor, { url: playUrl(item, config, [monitor]) });
  }
  return media.length;
}

// Brings a running playlist in line with what is eligible now (after display.allow_upscale or library.min_*
// change) without restarting what plays: entries no longer eligible are removed, newly eligible ones are
// appended in shuffled order (the next wrap reshuffles them in). The playing entry stays when still eligible;
// otherwise it is removed last, once the appends are in, and mpv moves on to the entry after it.
// Returns { removed, added, count }, count being the eligible items now in the playlist.
export async function syncPlaylist(client, { database, config, mode, monitor, exclude }) {
  const eligible = eligibleMedia(database, mode, monitor, { allowUpscale: config.display.allow_upscale, exclude });
  const playlist = await client.getProperty('playlist');
  if (!eligible.length) {
    if (playlist.length) {
      await client.command('playlist-clear');
      await client.command('stop');
    }
    return { removed: playlist.length, added: 0, count: 0 };
  }

  const wanted = new Set(eligible.map(item => item.path));
  const current = playlist.findIndex(entry => entry.current);
  const stale = playlist.filter((entry, index) => !wanted.has(entryPath(entry.filename)) && index !== current);
  let removed = await removeEntries(client, stale.map(entry => entry.id), playlist);

  const present = new Set(playlist.map(entry => entryPath(entry.filename)));
  const added = shuffle(eligible.filter(item => !present.has(item.path)));
  for (const item of added) await loadMedia(client, item, 'append-play', monitor, { url: playUrl(item, config, [monitor]) });

  if (current !== -1 && !wanted.has(entryPath(playlist[current].filename)) && await removeEntry(client, playlist[current].id)) {
    removed++;
  }
  return { removed, added: added.length, count: eligible.length };
}

// Swaps entries whose URL is no longer what the item should load (its reversed copy is ready, or its bounce
// was turned on or off) for the right one, in place. mediaIds limits it to those items; without it every
// entry is checked. The playing entry is left until it plays again, since reloading it would restart it.
// Returns { swapped, held }: how many were swapped and the ids of the playing entries left as they are.
export async function refreshEntries(client, { database, config, mediaIds, monitor = null }) {
  const playlist = await client.getProperty('playlist');
  const held = new Set();
  let swapped = 0;
  // An entry swapped in place leaves the later ones where they were read, so each index is checked by its id alone
  for (const [read, entry] of playlist.entries()) {
    const media = database.getMediaByPath(entryPath(entry.filename));
    if (!media || (mediaIds && !mediaIds.has(media.id))) continue;
    const url = playUrl(media, config, monitor ? [monitor] : null);
    if (url === entry.filename) continue;
    if (entry.current || entry.playing) {
      held.add(media.id);
      continue;
    }
    // Where the entry is now: an end-file handler may have removed one before it since the playlist was read
    const index = await entryIndex(client, entry.id, read);
    if (index === -1) continue;
    await client.command('loadfile', url, 'insert-at', index);
    if (await entryIndex(client, entry.id, index + 1) === index + 1) {
      await client.command('playlist-remove', index + 1);
      swapped++;
    } else if (await removeEntry(client, entry.id)) {
      swapped++;
    }
  }
  return { swapped, held };
}
