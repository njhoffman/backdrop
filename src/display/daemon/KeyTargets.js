import { nearestPreset, presetChanges, presetOf } from '../../visualizer/galleryPresets.js';
import { rateLook, ratingsOf } from '../../visualizer/lookRatings.js';
import { stepRated } from '../../visualizer/presetRatings.js';
import { instanceLook, lookInstances, presetKind, presetsOf } from '../../visualizer/settings.js';
import { STYLE_KINDS, setOf, styleName, styleNames, styleWords, stylesNamed } from '../../visualizer/styles.js';
import { DisplayService } from '../../services/DisplayService.js';
import { RatingService } from '../../services/RatingService.js';
import { TARGET_SETTING, randomThing } from '../../visualizer/random.js';
import { reservedPresets } from './Screensaver.js';

const AS_PRESET = 'as preset';

const kindOf = id => id.split(':')[0];

// What H and L step through and 0 to 3 rate on a monitor, for a Daemon (passed in): its backdrop presets, those with lyrics,
// each GLava visualizer's preset, the projectM preset, the styles of the lyric text as one and the wallpaper. J and K choose among those there.
export class KeyTargets {
  constructor(daemon, { rating, display } = {}) {
    const { config, database, logger } = daemon;
    this.daemon = daemon;
    this.rating = rating ?? new RatingService({ config, database, logger });
    this.display = display ?? new DisplayService({ config, database, logger });
  }

  // The preset a monitor shows, and whether it is its own
  shownOn(monitor) {
    const { visualizers, screensaver } = this.daemon;
    const own = screensaver?.active ? undefined : visualizers.assignedPresets[monitor];
    return { own: own !== undefined, preset: own ?? visualizers.autoMonitorPresets?.[monitor] ?? visualizers.settings?.preset ?? null };
  }

  // The projectM preset a monitor shows that can be rated
  projectmOn(monitor) {
    return this.daemon.visualizers.describe(monitor).find(item => item.projectm?.file && item.projectm.rating !== undefined);
  }

  // [{ id, label, now (null where it shows none), rating, step(delta), rate(rating) }], both answering what it is now in words,
  // or false for nothing done. None where there is neither a visualizer nor a wallpaper
  on(monitor) {
    const { daemon } = this;
    if (!daemon.visualizers.active) return this.wallpaper(monitor);
    const section = daemon.config.get().visualizer;
    const options = daemon.infoLabel?.optionsOn?.(monitor) ?? { preset: this.shownOn(monitor).preset, live: {} };
    const shown = lookInstances(section, options).filter(item => item.visible);
    const glava = shown.filter(item => item.engine === 'glava');
    const lyrics = shown.some(item => item.engine === 'sleeve' && instanceLook(section, options, item.name).sleeve?.lyrics_area !== 'none');
    return [
      this.presets(monitor, 'visualizer'), this.presets(monitor, 'lyrics'),
      ...(daemon.infoLabel?.presets?.length ? glava.map(item => this.glava(monitor, item.name, { section, options, alone: glava.length === 1 })) : []),
      ...this.projectm(monitor),
      ...(lyrics && daemon.styles ? [this.styles()] : []),
      ...this.wallpaper(monitor)
    ];
  }

  get random() {
    return this.daemon.randomizer ? randomThing(this.daemon.randomizer.modes) : null;
  }

  // Kept over a restart, until something else is made random (Randomizer.set)
  keep(id) {
    this.daemon.database.setSetting(TARGET_SETTING, id);
  }

  // The one the keys change there: as chosen, else what changes by itself, or one of its kind; else the preset shown
  chosen(monitor, targets = this.on(monitor)) {
    const id = this.daemon.database.getSetting(TARGET_SETTING, null) ?? this.random;
    return targets.find(target => target.id === id) ?? (id && targets.find(target => kindOf(target.id) === kindOf(id))) ?? targets.find(target => target.now !== null) ?? targets[0] ?? null;
  }

  choose(monitor, delta) {
    const targets = this.on(monitor);
    if (!targets.length) return null;
    const next = targets[(targets.indexOf(this.chosen(monitor, targets)) + delta + targets.length) % targets.length];
    this.keep(next.id);
    return next;
  }

  // A rating for what shows: none to give where nothing does
  rated(kind, name, rating) {
    if (!name) return false;
    rateLook(this.daemon.database, kind, name, rating);
    return name;
  }

  presets(monitor, group) {
    const { daemon } = this;
    const settings = daemon.config.get();
    const { own, preset } = this.shownOn(monitor);
    const now = preset && presetKind(settings.visualizer, preset) === group ? preset : null;
    const ratings = ratingsOf(daemon.database, 'preset');
    return {
      id: group === 'lyrics' ? 'lyrics' : 'preset', label: group === 'lyrics' ? 'lyrics preset' : 'preset', now, rating: ratings[now] ?? null,
      rate: rating => this.rated('preset', now, rating),
      step: async delta => {
        const reserved = reservedPresets(settings, Boolean(daemon.screensaver?.active));
        const names = Object.entries(presetsOf(settings.visualizer))
          .filter(([name, item]) => !reserved.includes(name) && item.visible !== false && presetKind(settings.visualizer, name) === group).map(([name]) => name);
        const name = stepRated(names, now, delta, ratings);
        if (!name) return false;
        if (own) await daemon.visualizers.setMonitorPreset(monitor, name);
        else {
          daemon.visualizers.pickedByHand?.();
          await daemon.visualizers.setPreset(name);
          // The automatic preset leaves it until the next song, as one kept in the menu
          daemon.autoPreset?.pickedByHand(name);
        }
        return `${name}${own ? ` on ${monitor}` : ''}`;
      }
    };
  }

  glava(monitor, instance, { section, options, alone }) {
    const { daemon } = this;
    const gallery = daemon.infoLabel.presets;
    const look = instanceLook(section, options, instance);
    const same = presetOf(look, gallery);
    const name = (same ?? nearestPreset(look, gallery))?.name ?? null;
    const ratings = ratingsOf(daemon.database, 'glava');
    return {
      id: `glava:${instance}`, label: alone ? 'GLava' : `GLava ${instance}`, now: name && !same ? `${name} (changed)` : name, rating: ratings[name] ?? null,
      rate: rating => this.rated('glava', name, rating),
      step: async delta => {
        const next = gallery.find(item => item.name === stepRated(gallery.map(other => other.name), name, delta, ratings));
        if (!next) return false;
        const own = daemon.visualizers.settings?.monitorPresets?.[monitor] !== undefined;
        await daemon.visualizers.setLive({ instance: own ? `${instance}@${monitor}` : instance, changes: presetChanges(next, look, gallery) });
        return next.name;
      }
    };
  }

  projectm(monitor) {
    const { visualizers } = this.daemon;
    const shown = this.projectmOn(monitor);
    if (!shown) return [];
    const { instance, projectm: { preset, file, rating } } = shown;
    return [{
      id: 'projectm', label: 'projectM', now: preset, rating,
      rate: value => visualizers.projectm({ instance, command: 'rate', rating: value, file }) && preset,
      step: async delta => visualizers.projectm({ instance, command: delta > 0 ? 'next' : 'previous' }) && (delta > 0 ? 'the next one' : 'the one before')
    }];
  }

  styles() {
    const { database, styles } = this.daemon;
    const now = styleName(styles.picked);
    const ratings = ratingsOf(database, 'style');
    return {
      id: 'styles', label: 'styles', now: now ? setOf(styles.picked) ?? styleWords(styles.picked) : AS_PRESET, rating: ratings[now] ?? null,
      rate: rating => this.rated('style', now, rating) && styleWords(styles.picked),
      // The preset's own, the sets and the combinations rated
      step: async delta => {
        const catalog = await styles.catalog();
        if (!catalog) throw new Error('styles need sleeve 0.118.0 or later');
        const name = stepRated([AS_PRESET, ...styleNames(catalog, ratings)], now ?? AS_PRESET, delta, ratings);
        if (!name) return false;
        const picked = await styles.pick(name === AS_PRESET ? Object.fromEntries(STYLE_KINDS.map(kind => [kind, null])) : stylesNamed(name));
        return setOf(picked) ?? styleWords(picked) ?? AS_PRESET;
      }
    };
  }

  // Its own commands' services, which talk to mpv and the daemon as they do from another process; so not from the daemon's queue (outside)
  wallpaper(monitor) {
    const { daemon } = this;
    const media = daemon.screenOn?.(monitor)?.media;
    if (!media) return [];
    return [{
      id: 'wallpaper', label: 'wallpaper', now: `#${media.id} ${media.original_name ?? media.source}`, rating: daemon.database.getLatestRating(media.id)?.rating ?? null, outside: true,
      rate: async rating => {
        const options = { monitor, expect: media.id };
        await (rating === 0 ? this.rating.skip(options) : this.rating.keep(rating, options));
        return `#${media.id}`;
      },
      step: async delta => {
        await (delta > 0 ? this.display.next({ monitor }) : this.display.prev({ monitor }));
        return delta > 0 ? 'the next one' : 'the one before';
      }
    }];
  }
}
