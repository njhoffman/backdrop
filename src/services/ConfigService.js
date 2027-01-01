import YAML from 'yaml';
import { configFields, validateConfig } from '../config/schema.js';
import { LIVE_SETTINGS } from '../display/daemon/ConfigChanges.js';

// The config file as the web interface's Config page edits it (docs/specs/web.md): every setting the checks know
// (configFields) with its value, its default, whether the file sets it and when a change takes effect; changes are
// checked with the whole config before ConfigManager.setInFile writes them, keeping the file's comments and layout,
// and a reset removes the key so its default applies (removeInFile). The visualizer section has its own page.
//
// applies: live (the daemon takes it at once from its config watch), command (the CLI reads it on each run), daemon
// (needs `backdrop stop` and `start`), web (needs `backdrop web` started again).

function getIn(object, keys) {
  return keys.reduce((value, key) => (value === null || value === undefined ? undefined : value[key]), object);
}

function setIn(object, keys, value) {
  let target = object;
  for (const key of keys.slice(0, -1)) {
    if (target[key] === null || typeof target[key] !== 'object') target[key] = {};
    target = target[key];
  }
  target[keys.at(-1)] = value;
}

export function appliesWhen(key) {
  const [section] = key.split('.');
  if (['sources', 'menu', 'output'].includes(section)) return 'command';
  if (section === 'web') return 'web';
  // load, power and audio_relay start again with a saved change (ConfigChanges.applySettings), sync is read at each turn
  if (['load', 'power', 'audio_relay', 'sync'].includes(section) || LIVE_SETTINGS[key] !== undefined) return 'live';
  return 'daemon';
}

export class ConfigService {
  // config: the running process's ConfigManager, refreshed after each write so the process sees what it wrote
  // via: who changes the file, for the log
  constructor({ config, logger, via = 'the web interface' }) {
    this.config = config;
    this.logger = logger;
    this.via = via;
    this.fields = configFields();
  }

  // The file loaded again, tolerating mistakes so they can be shown
  async load() {
    const fresh = new this.config.constructor(this.config.configPath);
    fresh.hostname = this.config.hostname;
    await fresh.loadConfig({ tolerant: true });
    return fresh;
  }

  field(key) {
    const field = this.fields.find(item => item.key === key);
    if (!field) throw Object.assign(new Error(`Unknown setting: ${key}`), { status: 404 });
    return field;
  }

  // A key that runs commands (schema readOnly) is changed in the file only, never through this service: the web token
  // would otherwise be a shell
  writable(field) {
    if (field.readOnly) throw Object.assign(new Error(`${field.key} runs commands; change it in the config file`), { status: 403 });
    return field;
  }

  // { path, host, errors, warnings, fields: [{ key, kind, choices, min, max, help, value, default, inFile, host, applies }] }:
  // host is this machine's name in the file's hosts section where that sets the value, and changes go there too; a
  // secret's value is never given, only whether it is set and whether it comes from the environment
  async describe() {
    const fresh = await this.load();
    const defaults = fresh.getUserDefaults();
    const current = fresh.get();
    return {
      path: fresh.configPath,
      host: fresh.host ?? null,
      errors: fresh.errors ?? [],
      warnings: fresh.warnings ?? [],
      fields: this.fields.map(({ keys, ...field }) => {
        const inFile = getIn(fresh.userConfig, keys) !== undefined;
        const value = getIn(current, keys);
        const host = fresh.host && getIn(fresh.hostSection, keys) !== undefined ? fresh.host : null;
        const base = { ...field, inFile, host, applies: appliesWhen(field.key) };
        if (field.kind === 'secret') return { ...base, set: Boolean(value), fromEnvironment: Boolean(value) && !inFile };
        // The file's own form (5m rather than 300) where it sets one; a list of mappings also as YAML, for editing
        const shown = inFile ? getIn(fresh.userConfig, keys) : value;
        return { ...base, value: shown, default: getIn(defaults, keys), ...(field.kind === 'list' ? { yaml: toYaml(shown) } : {}) };
      })
    };
  }

  // Writes { key: value } changes, each as the file should hold it, after checking them with the rest of the config:
  // a value the checks refuse, or one that breaks a rule between settings (load.off_above above image_above), writes
  // nothing. Returns describe().
  // yaml: { key: text } for values given as YAML (a list of mappings such as display.wallpapers), parsed into changes
  async update(changes = {}, yaml = {}) {
    changes = { ...(changes ?? {}) };
    for (const [key, text] of Object.entries(yaml ?? {})) {
      try {
        changes[key] = YAML.parse(String(text)) ?? this.emptyValue(key);
      } catch (error) {
        throw new Error(`${key} is not YAML: ${error.message.split('\n')[0]}`);
      }
    }
    if (typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length) {
      throw new Error('Give the changes as { "section.key": value }');
    }
    const fields = Object.keys(changes).map(key => this.writable(this.field(key)));
    const fresh = await this.load();
    const candidate = structuredClone(fresh.get());
    for (const field of fields) setIn(candidate, field.keys, structuredClone(changes[field.key]));
    // Only the problems these changes make: mistakes already in the file are shown apart (describe's errors)
    const problems = validateConfig(candidate).filter(problem => fields.some(field => problem.startsWith(`${field.key} `)
      || (field.keys[0] === 'load' && problem.startsWith('load.off_above must be above'))));
    if (problems.length) throw new Error(problems.join('; '));
    // One write: a change that cannot be spliced leaves the file as it was, not half saved
    await this.config.setAllInFile(fields.map(field => [field.keys, changes[field.key]]));
    await this.refresh(fields);
    this.logger.info(`Config changed from ${this.via}`, { settings: fields.map(field => field.key) });
    return this.describe();
  }

  // What an empty box (or null) for a YAML setting means: none where the setting may be null, else an empty list or mapping
  emptyValue(key) {
    const field = this.field(key);
    if (field.nullable) return null;
    return Array.isArray(getIn(this.config.getUserDefaults(), field.keys)) ? [] : {};
  }

  // Removes a key from the file, so its default applies again. Returns describe().
  async reset(key) {
    const field = this.writable(this.field(key));
    await this.config.removeInFile(field.keys);
    await this.refresh([field]);
    this.logger.info(`Config setting reset from ${this.via}`, { setting: key });
    return this.describe();
  }

  // The running process's own copy, for the sections written
  async refresh(fields) {
    for (const section of new Set(fields.map(field => field.keys[0]))) await this.config.reloadSection(section);
  }
}

function toYaml(value) {
  return value === undefined || value === null || (Array.isArray(value) && !value.length) ? '' : YAML.stringify(value, { indent: 2, lineWidth: 0 });
}
