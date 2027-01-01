import { onPath } from '../../visualizer/check.js';
import { BACKGROUNDS } from '../../visualizer/backgroundNames.js';
import { BACKGROUND_SETTING, backgroundNames, withoutLiveBackground } from '../../visualizer/backgrounds.js';
import { ratingsOf } from '../../visualizer/lookRatings.js';
import { pickRated } from '../../visualizer/presetRatings.js';
import { versionAtLeast } from '../../visualizer/SleeveVisualizer.js';
import { pageSleeveVersion } from '../../visualizer/sleeveVersion.js';

const hasProjectm = async section => (section.projectm?.command ? onPath(section.projectm.command) : await onPath('milkglass') || onPath('projectMSDL'));

// The background picked apart from the preset (backgrounds.js), for a Daemon (passed in): kept in the database, so it stays when
// the preset changes and over a restart, behind whichever preset shows, on every monitor, until it is taken off.
export class Backgrounds {
  constructor(daemon, { sleeveVersion = pageSleeveVersion, projectm = hasProjectm, random = Math.random } = {}) {
    Object.assign(this, { daemon, sleeveVersion, projectm, random });
  }

  get picked() {
    return this.daemon.database.getSetting(BACKGROUND_SETTING, null);
  }

  // Before the visualizers start. One that no longer goes with the config is left off, since it would keep the whole visualizer off
  begin() {
    const { picked } = this;
    const { visualizers, logger } = this.daemon;
    if (picked && !(Object.hasOwn(BACKGROUNDS, picked) && visualizers.takesBackground(picked))) logger.warn('The background picked no longer goes with the config', { background: picked });
    else visualizers.background = picked;
  }

  // Those that can show on this machine
  async names() {
    const section = this.daemon.config.get().visualizer ?? {};
    const [sleeve, projectm] = await Promise.all([this.sleeveVersion(section, this.daemon.runtimeDir).catch(() => null), this.projectm(section)]);
    return backgroundNames({ sleeveHas: since => Boolean(sleeve) && versionAtLeast(sleeve, since), projectm });
  }

  // name: null for each preset's own, 'random' for another. Changes made live to the background go, which would hide it.
  // Returns the one in force.
  async pick(name) {
    const { visualizers, database, logger } = this.daemon;
    let wanted = name;
    if (name !== null) {
      const names = await this.names();
      if (name === 'random') wanted = pickRated(names, this.picked, ratingsOf(database, 'background'), this.random) ?? this.picked;
      else if (!Object.hasOwn(BACKGROUNDS, name)) throw new Error(`no background named ${name}`);
      else if (!names.includes(name)) throw new Error(`the background ${name} needs ${name === 'projectm' ? 'milkglass or projectMSDL' : 'a later sleeve'}`);
    }
    await visualizers.setBackground(wanted, withoutLiveBackground(visualizers.live));
    database.setSetting(BACKGROUND_SETTING, wanted);
    logger.info('Background', { picked: wanted });
    return wanted;
  }
}
