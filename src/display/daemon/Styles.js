import { pageSleeveVersion, sleeveCommand } from '../../visualizer/sleeveVersion.js';
import { ratingsOf } from '../../visualizer/lookRatings.js';
import { instanceRaw, lookInstances } from '../../visualizer/settings.js';
import { STYLE_KINDS, STYLES_SETTING, backgroundStyle, knownPicks, randomStyles, readLyricStyles, styleChanges, withoutKinds } from '../../visualizer/styles.js';

// The styles of the lyric text picked apart from the preset (styles.js), for a Daemon (passed in): kept in the database, so
// they stay when the preset changes and over a restart, and laid over the sleeve page of whichever preset shows, on every monitor.
export class Styles {
  constructor(daemon, { read = readLyricStyles, sleeveVersion = pageSleeveVersion, random = Math.random } = {}) {
    Object.assign(this, { daemon, read, sleeveVersion, random });
  }

  get kept() {
    return this.daemon.database.getSetting(STYLES_SETTING, null) ?? {};
  }

  get picked() {
    return this.kept.picked ?? {};
  }

  // Before the visualizers start. Styles that no longer go with the config are left off, since they would keep the whole visualizer off.
  begin() {
    const { changes = null } = this.kept;
    const { visualizers, logger } = this.daemon;
    if (changes && !visualizers.takesStyles(changes)) logger.warn('The styles picked no longer go with the config');
    else visualizers.styles = changes;
  }

  async catalog() {
    const section = this.daemon.config.get().visualizer ?? {};
    return this.read(sleeveCommand(section), await this.sleeveVersion(section, this.daemon.runtimeDir).catch(() => null));
  }

  // picks: { KIND: name, or null for the preset's own }, the kinds left out staying as they are; 'random' for one of each
  // kind. Changes made live to a setting of a kind picked go, which would hide it. Returns the picks in force.
  // preset: the one about to show, which then applies them with itself (the caller switches to it next)
  async pick(picks, { preset } = {}) {
    const { visualizers, database, logger } = this.daemon;
    const catalog = await this.catalog();
    const before = this.picked;
    if (!catalog && (picks === 'random' || STYLE_KINDS.some(kind => picks?.[kind]))) throw new Error('styles need sleeve 0.118.0 or later');
    const asked = picks === 'random' ? randomStyles(catalog, before, { background: this.background(catalog, preset), random: this.random, ratings: ratingsOf(database, 'style') }) : picks;
    const kinds = Object.keys(asked ?? {});
    for (const kind of kinds) {
      if (!STYLE_KINDS.includes(kind)) throw new Error(`styles are of ${STYLE_KINDS.join(', ')}, not ${kind}`);
      if (asked[kind] !== null && !catalog.styles[kind].some(style => style.name === asked[kind])) throw new Error(`no ${kind} style named ${asked[kind]}`);
    }
    const wanted = { ...before, ...asked };
    const picked = catalog ? knownPicks(catalog, wanted) : Object.fromEntries(Object.entries(wanted).filter(([, name]) => name));
    const changes = catalog ? styleChanges(catalog, picked) : null;
    await visualizers.setStyles(changes, withoutKinds(visualizers.live, catalog, kinds), { reload: preset === undefined });
    database.setSetting(STYLES_SETTING, { picked, changes });
    logger.info('Lyric styles', { picked });
    return picked;
  }

  // The background style of the first page with lyrics in a preset (the one for every monitor), or null where it is none of sleeve's
  background(catalog, preset) {
    const { config, visualizers } = this.daemon;
    const section = config.get().visualizer;
    const options = { preset: preset ?? visualizers.settings?.preset ?? null };
    const page = lookInstances(section, options).map(item => (item.engine === 'sleeve' ? instanceRaw(section, options, item.name).sleeve ?? {} : null)).find(sleeve => sleeve && sleeve.lyrics_area !== 'none');
    return page ? backgroundStyle(catalog, page) : null;
  }

  summary() {
    return { picked: this.picked, changes: this.daemon.visualizers.styles ?? null };
  }
}
