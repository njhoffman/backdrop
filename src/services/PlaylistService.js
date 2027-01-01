import fs from 'fs-extra';
import { countPlaylistMatches, getPlaylistFilter } from '../display/Playlist.js';
import { BUILTIN_WALLPAPERS, resolveWallpaper, wallpaperProblem, wallpapersOf } from '../display/wallpapers.js';
import { FILTER_FIELDS } from '../library/filterText.js';
import { matchFilters } from '../library/match.js';

const NAME_LENGTH = 60;
const refuse = (status, message) => Object.assign(new Error(message), { status });

// The named playlists (`backdrop playlist NAME`): the wallpaper presets in display.wallpapers, built-in ones too, but for
// those of streams. Each is a filter, so what is downloaded later and matches joins it. Kept in the config file, where a
// visualizer preset can name them as well. Used by DisplayService, the menu and the web Library page.
export class PlaylistService {
  constructor({ config, database, logger }) {
    Object.assign(this, { config, database, logger });
  }

  get display() {
    return this.config.get().display;
  }

  // Every one as { name, kind (or null), stars, tag, query, keywords, where, saved (in the config file's section), active,
  // count (the items that can play, of any size) }, the saved ones first
  list() {
    const own = this.display.wallpapers ?? {};
    const active = getPlaylistFilter(this.database)?.name ?? null;
    return Object.keys({ ...own, ...BUILTIN_WALLPAPERS }).map(name => this.find(name)).filter(Boolean)
      .map(({ name, mode, filter }) => ({ name, kind: mode, ...filter, saved: Object.hasOwn(own, name), active: name === active, count: this.count(filter, mode) }));
  }

  // One that no longer matches anything, or whose search is gone, counts 0
  count(filter, mode) {
    return countPlaylistMatches(this.database, filter, mode);
  }

  // { name, mode, filter } of one, or null for a name there is none of or one of streams
  find(name) {
    if (!Object.hasOwn(wallpapersOf(this.display), name)) return null;
    const look = resolveWallpaper(this.display, name);
    return look && !look.streams ? { name, mode: look.mode, filter: look.filter } : null;
  }

  require(name) {
    const found = this.find(name);
    if (found) return found;
    if (Object.hasOwn(wallpapersOf(this.display), name)) throw refuse(409, `"${name}" plays streams; a visualizer preset shows it with wallpaper: ${name}`);
    throw refuse(404, `No playlist named "${name}" (${this.list().map(item => item.name).join(', ')})`);
  }

  // Keeps filters ({ kind, stars, tag, query, keywords, where }) under name in the config file
  async save(name, filters, { replace = false } = {}) {
    const wanted = String(name ?? '').trim();
    if (!wanted || wanted.length > NAME_LENGTH || /[\p{Cc}"]/u.test(wanted)) throw refuse(400, `A playlist name is 1 to ${NAME_LENGTH} characters without quotes, not "${wanted}"`);
    const before = this.display.wallpapers?.[wanted];
    if (before?.streams) throw refuse(409, `"${wanted}" is a wallpaper preset of streams; pick another name`);
    if (before && !replace) throw refuse(409, `A playlist named "${wanted}" exists`);
    matchFilters(this.database, filters);
    const look = Object.fromEntries([
      ...(filters.kind ? [['kind', filters.kind]] : []),
      ...(filters.stars ? [['stars', filters.stars]] : []),
      ...FILTER_FIELDS.filter(key => filters[key]?.length).map(key => [key, filters[key]]),
      // Its durations are set in the config only, so a change of the filter keeps them
      ...['image_duration', 'video_duration'].filter(key => before?.[key] !== undefined).map(key => [key, before[key]])
    ]);
    if (!['kind', 'stars', ...FILTER_FIELDS].some(key => look[key] !== undefined)) throw refuse(400, 'Nothing to save: set a filter first');
    const problem = wallpaperProblem(look);
    if (problem) throw refuse(400, `The playlist ${problem}`);
    await this.config.setInFile(['display', 'wallpapers', wanted], look);
    await this.written();
    this.logger?.info('Playlist saved', { playlist: wanted });
    return this.find(wanted);
  }

  // Drops a saved one, not while a visualizer preset shows it: that would name nothing then
  async remove(name) {
    const own = this.display.wallpapers ?? {};
    if (!Object.hasOwn(own, name)) {
      throw refuse(BUILTIN_WALLPAPERS[name] ? 409 : 404, BUILTIN_WALLPAPERS[name] ? `"${name}" is built in` : `No saved playlist named "${name}"`);
    }
    if (own[name].streams) throw refuse(409, `"${name}" is a wallpaper preset of streams; remove it in the config`);
    // One over a built-in leaves the built-in under its name
    const users = BUILTIN_WALLPAPERS[name] ? [] : this.users(name);
    if (users.length) throw refuse(409, `"${name}" is the wallpaper of the visualizer preset${users.length > 1 ? 's' : ''} ${users.join(', ')}; change that first`);
    await this.config.removeInFile(['display', 'wallpapers', name]);
    await this.written();
    this.logger?.info('Playlist removed', { playlist: name });
  }

  users(name) {
    const { presets = {}, wallpaper } = this.config.get().visualizer ?? {};
    return [...(wallpaper === name ? ['(visualizer.wallpaper)'] : []), ...Object.entries(presets).filter(([, preset]) => preset?.wallpaper === name).map(([key]) => key)];
  }

  async written() {
    if (this.config.configPath && await fs.pathExists(this.config.configPath)) await this.config.reloadSection('display');
  }
}
