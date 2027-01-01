import { deepMerge, lookAsPreset, presetsOf, visualizerSettings } from '../../visualizer/settings.js';

const two = number => String(number).padStart(2, '0');

// The name for a look saved on a day, as saved-010127 (month, day, year), with -2, -3 and on after the first of that day
export function savedName(date, taken) {
  const name = `saved-${two(date.getMonth() + 1)}${two(date.getDate())}${two(date.getFullYear() % 100)}`;
  for (let count = 1; ; count++) {
    const free = count === 1 ? name : `${name}-${count}`;
    if (!taken.includes(free)) return free;
  }
}

// A look with the projectM presets its instances show ({ instance: file }), which it then starts with and stays on
function withProjectm(look, files) {
  const held = file => ({ projectm: { start: file, next_on_song: false } });
  if (!Array.isArray(look.instances)) return files.main ? deepMerge(look, held(files.main)) : look;
  return { ...look, instances: look.instances.map(item => (files[item.name] ? deepMerge(item, held(files[item.name])) : item)) };
}

// What a monitor shows, saved as a preset under a name of its own with one key (S, VisualizerKeys), for a Daemon (passed in): its
// preset with every change since, the GLava looks and styles picked at random too, and the projectM presets. Nothing on the screen changes.
// Its details name the wallpaper, which a preset cannot hold
export class SavedLooks {
  constructor(daemon, { now = () => new Date() } = {}) {
    Object.assign(this, { daemon, now });
  }

  // { name, known }: known when a saved look is the same already, and nothing was written
  async save(monitor) {
    const { config, configChanges, infoLabel, logger, visualizers } = this.daemon;
    const section = config.get().visualizer;
    const options = infoLabel.optionsOn(monitor);
    const look = withProjectm(lookAsPreset(section, options), visualizers.projectmFiles(monitor));
    const presets = presetsOf(section);
    const known = Object.keys(presets).find(name => name.startsWith('saved-') && JSON.stringify(presets[name]) === JSON.stringify(look));
    if (known) return { name: known, known: true };
    const date = this.now();
    const name = savedName(date, Object.keys(presets));
    // Checked as the daemon reads it, so that the file never gets one it refuses
    visualizerSettings({ ...section, presets: { ...(section.presets ?? {}), [name]: look } }, { preset: name });
    const media = this.daemon.screenOn?.(monitor)?.media;
    const time = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
    await config.setInFile(['visualizer', 'presets', name], {
      description: `Saved ${time}${options.preset ? ` from ${options.preset}` : ''}`,
      ...(media ? { details: [`Wallpaper then: #${media.id} ${media.original_name ?? media.source}`] } : {}),
      ...look
    });
    await configChanges.reloadSection();
    logger.info('Look saved as a preset', { preset: name, monitor });
    return { name, known: false };
  }
}
