import fs from 'fs-extra';
import { LOOKS, LOOK_NAME, LOOK_PREFIX, lookProblem, looksWith } from '../library/looks.js';

const refuse = (status, message) => Object.assign(new Error(message), { status });

// The named looks (src/library/looks.js) for the web Library page: every one with how many items have it, and the user's own saved to and
// removed from the config file's library.looks. Each is a tag, set again on the whole library as they change.
export class LooksService {
  constructor({ config, database, logger }) {
    Object.assign(this, { config, database, logger });
  }

  get own() {
    return this.config.get().library.looks ?? {};
  }

  // [{ name, tag, about, where, own, count }], the user's first
  list() {
    const counts = new Map(this.database.getTagCounts(null, { prefix: LOOK_PREFIX, statuses: ['new', 'kept'] }).map(({ tag, count }) => [tag, count]));
    return Object.entries(looksWith(this.own)).map(([name, look]) => ({ name, tag: LOOK_PREFIX + name, ...look, count: counts.get(LOOK_PREFIX + name) ?? 0 }));
  }

  // Keeps conditions under a name; "Deep forest" becomes deep-forest. Returns its name
  async save(name, where, { replace = false } = {}) {
    const wanted = String(name ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (!LOOK_NAME.test(wanted)) throw refuse(400, `A look's name is up to 40 letters, digits and -, not "${name}"`);
    if (!where?.length) throw refuse(400, 'Nothing to save: add a condition first, by a slider or a color');
    const problem = lookProblem(wanted, where);
    if (problem) throw refuse(400, problem);
    if (Object.hasOwn(looksWith(this.own), wanted) && !replace) throw refuse(409, `A look named ${wanted} exists`);
    await this.config.setInFile(['library', 'looks', wanted], where);
    await this.written();
    this.logger?.info('Look saved', { look: wanted, where });
    return wanted;
  }

  // Drops one of the user's; one over a built-in leaves the built-in. Not while a saved playlist or the schedule filters by it
  async remove(name) {
    if (!Object.hasOwn(this.own, name)) throw refuse(LOOKS[name] ? 409 : 404, LOOKS[name] ? `${name} is built in` : `No look of yours named ${name}`);
    const users = LOOKS[name] ? [] : this.users(LOOK_PREFIX + name);
    if (users.length) throw refuse(409, `${name} is used by ${users.join(', ')}; change that first`);
    await this.config.removeInFile(['library', 'looks', name]);
    await this.written();
    this.logger?.info('Look removed', { look: name });
  }

  users(tag) {
    const { wallpapers = {}, schedule } = this.config.get().display;
    return [
      ...Object.entries(wallpapers ?? {}).filter(([, look]) => [look?.tag ?? []].flat().includes(tag)).map(([name]) => `the playlist "${name}"`),
      ...(new RegExp(`tag:"?${tag}(?![a-z0-9-])`).test(JSON.stringify(schedule ?? '').replaceAll('\\"', '"')) ? ['display.schedule'] : [])
    ];
  }

  async written() {
    if (this.config.configPath && await fs.pathExists(this.config.configPath)) await this.config.reloadSection('library');
    this.database.setLooks(this.own);
  }
}
