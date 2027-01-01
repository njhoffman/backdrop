import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import YAML from 'yaml';
import { isDeepStrictEqual } from 'util';
import { closestMatches } from '../utils/closest.js';
import { LOAD_PER_CPU_KEYS, MAX_LOAD_PER_CPU, validateConfig } from './schema.js';
import { presetsOf, visualizerSettings } from '../visualizer/settings.js';
import { FileLock } from '../utils/fileLock.js';

// How long an edit of the config file waits for another process's edit to end
const EDIT_LOCK_TIMEOUT_MS = 10_000;

const APP_NAME = 'backdrop';

function xdgDir(envVar, fallback) {
  return path.join(process.env[envVar] || path.join(os.homedir(), fallback), APP_NAME);
}

// Where the inbox was before 2.67.0; moveLegacyInbox (src/library/inbox.js) moves what is left there
export function legacyInboxPath() {
  return path.join(xdgDir('XDG_CACHE_HOME', '.cache'), 'inbox');
}

function runtimeDir() {
  if (process.env.XDG_RUNTIME_DIR) {
    return path.join(process.env.XDG_RUNTIME_DIR, APP_NAME);
  }
  return path.join(os.tmpdir(), `${APP_NAME}-${os.userInfo().uid}`);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// The file's per-machine section: { <hostname>: { section: { key: value } } }, each laid over the rest of the file on
// the machine of that name, so one tracked file can hold, say, smooth_gpu for the desktop and offload.hosts for the laptop
export const HOSTS_KEY = 'hosts';

// The key of hosts that names this machine: its hostname, else its short name (minerva for minerva.lan); null for none
export function hostKey(hosts, hostname) {
  if (!isPlainObject(hosts) || !hostname) return null;
  if (Object.hasOwn(hosts, hostname)) return hostname;
  const short = hostname.split('.')[0];
  return Object.hasOwn(hosts, short) ? short : null;
}

// The file split into the settings every machine shares and the per-machine sections, with what is wrong in the latter
export function splitHosts(file) {
  const { [HOSTS_KEY]: hosts = null, ...shared } = isPlainObject(file) ? file : {};
  const errors = [];
  const sections = {};
  if (hosts !== null && !isPlainObject(hosts)) {
    errors.push(`${HOSTS_KEY} must be a mapping of hostnames to settings`);
  } else {
    for (const [name, section] of Object.entries(hosts ?? {})) {
      if (section === null) continue;
      if (!isPlainObject(section)) errors.push(`${HOSTS_KEY}.${name} must be a mapping of settings`);
      else if (Object.hasOwn(section, HOSTS_KEY)) errors.push(`${HOSTS_KEY}.${name} cannot hold ${HOSTS_KEY} itself`);
      else sections[name] = section;
    }
  }
  return { shared, sections, errors };
}

// A null over a mapping or list default is that type left empty, as YAML reads a section or list whose
// entries are all commented out: the mapping keeps its defaults, the list is empty
function emptied(value, base) {
  if (value !== null) return value;
  if (isPlainObject(base)) return {};
  return Array.isArray(base) ? [] : value;
}

// Objects merge recursively; arrays and scalars from the override replace the default
export function deepMerge(base, override) {
  const result = { ...base };
  for (const [key, raw] of Object.entries(override || {})) {
    const value = emptied(raw, base[key]);
    result[key] = isPlainObject(value) && isPlainObject(base[key])
      ? deepMerge(base[key], value)
      : value;
  }
  return result;
}

// Sections that check their own keys, more strictly than the defaults could (src/visualizer/settings.js)
const SELF_CHECKED = ['visualizer', 'display.wallpapers', 'library.looks'];

// Keys once planned or used and now replaced: the warning says what took their place
const REPLACED_KEYS = {
  'screensaver.sources': 'a wallpaper preset (display.wallpapers) named by the screensaver\'s visualizer preset, `wallpaper: 3 star videos`',
  'screensaver.streams': 'a wallpaper preset of streams (display.wallpapers: { name: { streams: [url, ...] } }) named by the screensaver\'s visualizer preset'
};

// Keys in user that the defaults do not have, as warnings naming the closest known key. Mappings are
// followed where both sides have one; lists and values are left to the code that reads them.
// A key as the sections spell it, without the hosts.<name>. a machine's settings are under
// host: the part of prefix naming a host's section (a hostname can hold dots), which its keys are checked without
export function unknownKeys(user, defaults, prefix = '', host = '') {
  const warnings = [];
  for (const [name, value] of Object.entries(user || {})) {
    const key = `${prefix}${name}`;
    const replaced = Object.entries(REPLACED_KEYS).find(([old]) => key === old || key.endsWith(`.${old}`));
    if (!Object.hasOwn(defaults, name) && replaced) {
      warnings.push(`Config key "${key}" is no longer read; use ${replaced[1]}`);
    } else if (!Object.hasOwn(defaults, name)) {
      const [closest] = closestMatches(name, Object.keys(defaults), 1);
      warnings.push(`Unknown config key "${key}"${closest ? `; closest: "${prefix}${closest}"` : ''}`);
    } else if (!SELF_CHECKED.includes(key.slice(host.length)) && isPlainObject(value) && isPlainObject(defaults[name])) {
      warnings.push(...unknownKeys(value, defaults[name], `${key}.`, host));
    }
  }
  return warnings;
}

const isBlockMap = node => YAML.isMap(node) && !node.flow;

function lineStart(text, offset) {
  return text.lastIndexOf('\n', offset - 1) + 1;
}

// Where an entry's own text ends: its deepest last value. A block collection's range runs on over the
// blank lines and comments after it, up to the next content, which would take those lines into the entry.
function entryEnd(pair) {
  const { value } = pair;
  if (!value) return pair.key.range[1];
  if ((YAML.isMap(value) || YAML.isSeq(value)) && !value.flow && value.items.length) {
    const last = value.items.at(-1);
    return YAML.isPair(last) ? entryEnd(last) : entryEnd({ key: last, value: last });
  }
  return value.range[1];
}

// A mapping entry with nothing written for its value: `key:` alone, or with only a comment after it. A null written
// out (`menu: null`, a host's override) is a value, and stays refused.
function emptyValue(value) {
  return !value || (YAML.isScalar(value) && value.value === null && value.range[0] === value.range[1]);
}

// The end of the line holding offset (its line break's index, or the end of text)
function lineEndAt(text, offset) {
  const end = text.indexOf('\n', offset);
  return end === -1 ? text.length : end;
}

// keys: value in YAML block style, each line indented by indent. An object the value holds twice (presets whose
// instances share settings) is written out each time, not as an anchor and alias, so the file reads plainly.
function renderBlock(keys, value, indent) {
  const nested = keys.reduceRight((inner, key) => ({ [key]: inner }), value);
  return YAML.stringify(nested, { indent: 2, lineWidth: 0, aliasDuplicateObjects: false }).trimEnd().split('\n').map(line => `${' '.repeat(indent)}${line}`).join('\n');
}

// The comment on an entry's first line (`order: random   # why`, `rules:  # why`), the space before it included, or ''
function lineComment(text, pair) {
  const end = lineEndAt(text, pair.key.range[1]);
  const { range } = pair.value ?? {};
  const after = range && range[0] < end && range[1] <= end ? Math.max(range[1], text.indexOf(':', pair.key.range[1]) + 1) : text.indexOf(':', pair.key.range[1]) + 1;
  return /^[ \t]+#.*$/.exec(text.slice(after, end))?.[0] ?? '';
}

// A rendered entry with a comment on its first line
const withComment = (block, comment) => block.replace(/^.*$/m, line => `${line}${comment}`);

// text with keys set to value by replacing or inserting only that entry's lines, found through the parsed
// document's source ranges. The deepest existing block mapping on the path gets the missing rest of it as a
// new last entry, at the indentation of its other keys; an existing entry is replaced in place. The result
// is parsed again and checked, so a layout this cannot edit fails instead of writing a wrong file.
export function spliceYaml(text, keys, value) {
  const doc = YAML.parseDocument(text);
  if (doc.errors.length) throw new Error(`Failed to edit config: ${doc.errors[0].message}`);
  let parent = doc.contents;
  let output;
  if (parent === null || (YAML.isMap(parent) && !parent.items.length)) {
    output = `${text}${text && !text.endsWith('\n') ? '\n' : ''}${renderBlock(keys, value, 0)}\n`;
  } else {
    for (let depth = 0; ; depth++) {
      if (!isBlockMap(parent)) throw new Error(`Failed to edit config: ${keys.slice(0, depth).join('.') || 'the file'} is not a block mapping`);
      const pair = parent.items.find(item => YAML.isScalar(item.key) && item.key.value === keys[depth]);
      const column = parent.items[0].key.range[0] - lineStart(text, parent.items[0].key.range[0]);
      if (pair && depth === keys.length - 1) {
        // The entry's own lines, from its key to the end of its value; the comment on its first line stays
        const start = lineStart(text, pair.key.range[0]);
        const end = lineEndAt(text, Math.max(pair.key.range[1], entryEnd(pair) - 1));
        output = `${text.slice(0, start)}${withComment(renderBlock([keys[depth]], value, column), lineComment(text, pair))}${text.slice(end)}`;
        break;
      }
      if (pair && isBlockMap(pair.value)) {
        parent = pair.value;
        continue;
      }
      // A section with every key commented out (`display:` alone, which reads as null; at the top also
      // `display: ~`) or written in flow style
      // (`display: {order: random}`): the section written out again as a block, with what it held and the new value;
      // the lines after its key, comments included, stay as they are
      if (pair && (emptyValue(pair.value) || (depth === 0 && YAML.isScalar(pair.value) && pair.value.value === null) || (YAML.isMap(pair.value) && pair.value.flow))) {
        const held = YAML.isMap(pair.value) ? pair.value.toJS(doc) : {};
        const rest = keys.slice(depth + 1);
        rest.slice(0, -1).reduce((node, key) => (node[key] = isPlainObject(node[key]) ? node[key] : {}), held)[rest.at(-1)] = value;
        const start = lineStart(text, pair.key.range[0]);
        const end = lineEndAt(text, Math.max(pair.key.range[1], entryEnd(pair) - 1));
        output = `${text.slice(0, start)}${withComment(renderBlock([keys[depth]], held, column), lineComment(text, pair))}${text.slice(end)}`;
        break;
      }
      if (pair) throw new Error(`Failed to edit config: ${keys.slice(0, depth + 1).join('.')} is not a block mapping`);
      // After the last entry's lines
      const at = lineEndAt(text, entryEnd(parent.items.at(-1)) - 1);
      output = `${text.slice(0, at)}\n${renderBlock(keys.slice(depth), value, column)}${text.slice(at)}`;
      break;
    }
  }
  const check = YAML.parseDocument(output);
  // Read as a whole, so an alias the file already holds resolves (a node's own toJSON leaves it unresolved)
  if (check.errors.length || JSON.stringify(keys.reduce((node, key) => node?.[key], check.toJS())) !== JSON.stringify(value)) {
    throw new Error('Failed to edit config: the edited file would not hold the value');
  }
  return output;
}

// text without keys, by cutting that entry's own lines (its trailing comment too) and nothing else. A mapping the
// removal would leave empty goes with it, up to the top, since an empty `display:` reads as null, not as the defaults.
// A key the file does not set leaves it as it is. Checked like spliceYaml's edits.
export function removeYaml(text, keys) {
  const doc = YAML.parseDocument(text);
  if (doc.errors.length) throw new Error(`Failed to edit config: ${doc.errors[0].message}`);
  if (!doc.hasIn(keys)) return text;
  let depth = keys.length;
  while (depth > 1) {
    const parent = doc.getIn(keys.slice(0, depth - 1), true);
    if (!YAML.isMap(parent) || parent.items.length !== 1) break;
    depth--;
  }
  let parent = doc.contents;
  let pair;
  for (let index = 0; index < depth; index++) {
    // Written in flow style (`display: {order: random}`): the section again as a block, without the key
    if (index && YAML.isMap(parent) && parent.flow) return checkRemoved(withoutFlowKey(text, doc, pair, keys.slice(index, depth)), keys);
    if (!isBlockMap(parent)) throw new Error(`Failed to edit config: ${keys.slice(0, index).join('.') || 'the file'} is not a block mapping`);
    pair = parent.items.find(item => YAML.isScalar(item.key) && item.key.value === keys[index]);
    parent = pair.value;
  }
  const start = lineStart(text, pair.key.range[0]);
  const end = lineEndAt(text, Math.max(pair.key.range[1], entryEnd(pair) - 1));
  const output = `${text.slice(0, start)}${text.slice(Math.min(end + 1, text.length))}`;
  return checkRemoved(output, keys);
}

// pair's entry as a block, its flow mapping without the key at rest
function withoutFlowKey(text, doc, pair, rest) {
  const held = pair.value.toJS(doc);
  delete rest.slice(0, -1).reduce((node, key) => node[key], held)[rest.at(-1)];
  const start = lineStart(text, pair.key.range[0]);
  const end = lineEndAt(text, Math.max(pair.key.range[1], entryEnd(pair) - 1));
  return `${text.slice(0, start)}${withComment(renderBlock([pair.key.value], held, pair.key.range[0] - start), lineComment(text, pair))}${text.slice(end)}`;
}

// output, once it is sure to read as a file without keys
function checkRemoved(output, keys) {
  const check = YAML.parseDocument(output);
  if (check.errors.length || check.hasIn(keys)) throw new Error('Failed to edit config: the edited file would still hold the key');
  // An alias is resolved only on toJS: removing a node another key still merges or names (`<<: *calm`) would write a
  // file the next load rejects
  try {
    check.toJS();
  } catch (error) {
    throw new Error(`Failed to edit config: ${keys.join('.')} is used elsewhere in the file (${error.message})`);
  }
  return output;
}

// The visualizer section's problem as a message, or null
function visualizerProblem(section) {
  try {
    visualizerSettings(section);
    return null;
  } catch (error) {
    return error.message;
  }
}

// screensaver.preset and preset_without_lyrics name a preset: a typo made the screensaver run with no visualizer and
// no word of why, so it is warned about on load, as an unknown key is
function screensaverPresetProblems(config) {
  const names = new Set(Object.keys(presetsOf(config.visualizer)));
  return ['preset', 'preset_without_lyrics'].flatMap(key => {
    const name = config.screensaver?.[key];
    if (typeof name !== 'string' || names.has(name)) return [];
    return [`screensaver.${key} names no preset: ${name} (backdrop visualizer preset lists them)`];
  });
}

export class ConfigManager {
  constructor(configPath = null) {
    this.configPath = configPath || path.join(xdgDir('XDG_CONFIG_HOME', '.config'), 'config.yaml');
    // The CPU count loads are divided by (convertAbsoluteLoads); tests replace it
    this.cpus = () => os.availableParallelism();
    // This machine's name, matched against the file's hosts section (hostKey); tests replace it
    this.hostname = () => os.hostname();
    this.config = null;
    // What the file sets for this machine: its shared settings with this machine's hosts section laid over them
    this.userConfig = null;
    // The hosts key the file has for this machine, or null (hostKey)
    this.host = null;
    // What this machine's hosts section sets, or null
    this.hostSection = null;
    // True after initialize() wrote a new default file; the CLI reports it
    this.created = false;
    // Keys in the file that no setting uses, most likely typos; the CLI and the daemon report them
    this.warnings = [];
    // Values that do not check out (schema.js); loading fails on them unless tolerant (backdrop doctor)
    this.errors = [];
    // A visualizer section that does not check out: not fatal, the daemon runs the wallpaper without it
    this.visualizerError = null;
  }

  getDefaultPaths() {
    const dataDir = xdgDir('XDG_DATA_HOME', path.join('.local', 'share'));
    const cacheDir = xdgDir('XDG_CACHE_HOME', '.cache');

    return {
      database: path.join(dataDir, 'backdrop.db'),
      logfile: path.join(dataDir, 'backdrop.log'),
      media: path.join(dataDir, 'media'),
      trash: path.join(dataDir, 'trash'),
      // Unrated downloads: data, not cache, since a cleaner that empties ~/.cache would lose them (once there, see
      // legacyInboxPath)
      inbox: path.join(dataDir, 'inbox'),
      thumbnails: path.join(cacheDir, 'thumbnails'),
      // Reversed copies of videos that bounce (display.video_loop, `backdrop bounce`)
      bounce: path.join(cacheDir, 'bounce'),
      // Smoothed (smooth_fps) copies of slowed videos (display.smooth), and their reversed copies for bounce
      smooth: path.join(cacheDir, 'smooth'),
      // Sources and copies of the jobs `backdrop worker` makes for other machines
      worker: path.join(cacheDir, 'worker'),
      runtime: runtimeDir()
    };
  }

  // Settings written to a new config file; paths are left out so XDG locations apply
  getUserDefaults() {
    return {
      sources: {
        pexels: {
          api_key: '',
          per_page: 80,
          max_pages: 0,
          image_min_size: 'large'
        }
      },
      library: {
        import_dirs: [],
        watch_imports: true,
        default_import_rating: 2,
        min_width: 1024,
        min_height: 768,
        trash_days: 30,
        backup_days: 7,
        backup_keep: 4,
        min_duration: 5,
        looks: {}
      },
      display: {
        wallpapers: {},
        monitors: 'auto',
        image_duration: 300,
        video_duration: 120,
        fade_ms: 600,
        image_motion: 'none',
        image_motion_zoom: 0.15,
        night_dim: null,
        veil: 'medium',
        video_loop: 'loop',
        bounce_cache_gb: 10,
        bounce_idle_load: null,
        bounce_idle_minutes: 10,
        bounce_stop_load: 0.75,
        smooth: false,
        smooth_fps: 30,
        smooth_below: 20,
        smooth_blend: true,
        smooth_rife: 'rife-ncnn-vulkan',
        smooth_gpu: -1,
        smooth_idle_load: 0.25,
        smooth_idle_minutes: 10,
        smooth_stop_load: 0.75,
        smooth_cache_gb: 10,
        allow_upscale: false,
        span: false,
        rating_weights: null,
        notify_actions: true,
        schedule: [],
        order: 'random',
        notify: 'commands',
        info_label: 'off',
        info_label_seconds: 8,
        info_label_stats: true,
        info_label_wallpaper: true,
        keys: true,
        xwinwrap_args: ['-b', '-s', '-st', '-sp', '-nf', '-ov', '-fdt', '-ni'],
        mpv_args: []
      },
      menu: {
        style: 'panel',
        rofi_args: [],
        workspace: true
      },
      // Encodes made on another machine (src/offload/RemoteEncoder.js, `backdrop worker` there)
      offload: {
        hosts: [],
        worker_command: 'backdrop worker',
        memory_max: '4G',
        // Defaults for the switches `backdrop offload accept|send` set (src/offload/switches.js)
        accept: true,
        send: true
      },
      // Music shared between two machines (docs/specs/audio-relay.md, src/display/daemon/AudioRelay.js)
      audio_relay: {
        enabled: false,
        peer: null,
        players: ['spotify', 'mpd', 'musicman'],
        grace: 10,
        watch_command: 'backdrop audio watch',
        // The relayed stream: 48 kHz stereo is about 1.5 Mbit/s; 24000 and 1 make it a quarter of that for Wi-Fi
        rate: 48000,
        channels: 2,
        // The relayed music plays as far behind as the server's speakers do, moved by this many ms
        offset_ms: 0,
        // As the client, sleeve's pages show the song the server plays, from its sleeved over SSH
        lyrics: true
      },
      // Ratings, undo, speed and bounce with another machine (docs/specs/sync.md); off without a peer
      sync: {
        peer: null,
        interval_minutes: 5,
        download_kept: true,
        min_free_gb: 10,
        downloads_per_hour: 30,
        command: 'backdrop sync --serve'
      },
      // `backdrop web` (docs/specs/web.md); a taken port falls back to a free one
      web: {
        port: 7737
      },
      visualizer: {
        enabled: false,
        engine: 'glava',
        monitors: 'all',
        module: 'bars',
        audio: 'pulseaudio',
        source: 'auto',
        opacity: 0.8,
        placement: { anchor: 'bottom', width: '100%', height: '25%', margin: 0 },
        bars: { width: 20, gap: 1, outline: 0, amplify: 200, colors: ['#000000', '#33aacc'], gradient: 80, direction: 'inward', flip: false },
        defines: {},
        requests: [],
        glava: { shader_dir: 'auto', args: [], framerate: 0, load_framerate: 20 }
      },
      power: {
        enabled: true,
        images: true,
        visualizer_off: true,
        poll_seconds: 30
      },
      load: {
        enabled: false,
        window: 1,
        image_above: 1.5,
        off_above: 3,
        resume_ratio: 0.75,
        sustain: 60,
        resume_after: 300
      },
      screensaver: {
        idle: false,
        idle_minutes: 10,
        max_load: null,
        preset: 'screensaver',
        preset_without_lyrics: 'screensaver-instrumental',
        next_on_song: true,
        hide_pointer: true,
        hint: true,
        workspace: 'backdrop',
        on_enter: ['polybar-msg cmd hide'],
        on_leave: ['polybar-msg cmd show']
      },
      output: {
        symbols: 'auto',
        progress_gradient: ['#00c8ff', '#a050ff']
      }
    };
  }

  getDefaultConfig() {
    return { ...this.getUserDefaults(), paths: this.getDefaultPaths() };
  }

  // tolerant keeps going on invalid values, leaving them in errors (backdrop doctor reports them)
  // writeConversions: write old absolute load values back converted (the daemon's own load only; see
  // convertAbsoluteLoads)
  async initialize({ tolerant = false, writeConversions = false } = {}) {
    try {
      await fs.ensureDir(path.dirname(this.configPath));

      if (await fs.pathExists(this.configPath)) {
        await this.loadConfig({ tolerant, writeConversions });
      } else {
        await this.createDefaultConfig();
      }
    } catch (error) {
      throw new Error(`Failed to initialize config: ${error.message}`);
    }
  }

  // Every value is checked (schema.js, converting durations to seconds); one that does not check out fails
  // the load with every problem listed, unless tolerant
  async loadConfig({ tolerant = false, writeConversions = false } = {}) {
    try {
      this.loadedStamp = await this.fileStamp();
      const configContent = await fs.readFile(this.configPath, 'utf8');
      const { shared, sections, errors: hostErrors } = splitHosts(YAML.parse(configContent) || {});
      this.host = hostKey(sections, this.hostname());
      this.hostSection = this.host ? sections[this.host] : null;
      this.userConfig = this.host ? deepMerge(shared, sections[this.host]) : shared;
      const converted = await this.convertAbsoluteLoads({ write: writeConversions, shared: Object.keys(sections).length > 0 });
      const defaults = this.getDefaultConfig();
      this.warnings = [
        ...unknownKeys(shared, defaults),
        ...Object.entries(sections).flatMap(([name, section]) => unknownKeys(section, defaults, `${HOSTS_KEY}.${name}.`, `${HOSTS_KEY}.${name}.`)),
        ...converted
      ];
      const merged = deepMerge(defaults, this.userConfig);
      this.errors = [...hostErrors, ...validateConfig(merged)];
      // Another machine's section is checked as that machine would load it, but only warned about here
      for (const [name, section] of Object.entries(sections)) {
        if (name === this.host) continue;
        for (const problem of validateConfig(deepMerge(defaults, deepMerge(shared, section)))) {
          if (!this.errors.includes(problem)) this.warnings.push(`On ${name} (${HOSTS_KEY}.${name}): ${problem}`);
        }
      }
      this.visualizerError = visualizerProblem(merged.visualizer);
      if (!this.visualizerError) this.warnings.push(...screensaverPresetProblems(merged));
      if (this.errors.length && !tolerant) throw new Error(`invalid values in ${this.configPath}:\n  ${this.errors.join('\n  ')}`);
      this.config = this.normalize(merged);
    } catch (error) {
      throw new Error(`Failed to load config: ${error.message}`);
    }
  }

  // After a tolerant load: the defaults in place of the values that do not check out, which are returned as messages.
  // Throws, as a strict load does, for a path or a key with no default.
  defaultInvalid() {
    const defaults = this.getDefaultConfig();
    for (const error of this.errors) {
      const keys = /^([\w.]+) must be /.exec(error)?.[1].split('.') ?? [];
      const value = keys.reduce((node, key) => node?.[key], defaults);
      if (!keys.length || keys[0] === 'paths' || value === undefined) throw new Error(`invalid values in ${this.configPath}:\n  ${this.errors.join('\n  ')}`);
      keys.slice(0, -1).reduce((node, key) => node[key], this.config)[keys.at(-1)] = value;
    }
    // The defaults are written as in a file ("10m"): converted as the rest was
    validateConfig(this.config);
    return this.errors;
  }

  // Before 3.0.0 the load thresholds were absolute load averages, and every config file backdrop wrote spelled out
  // 12 and 24. One over the per-CPU limit can only be such a value: it is divided by this machine's CPU count, which
  // keeps its meaning here. Only the daemon's own load (write) writes it back (setInFile keeps the rest), so reading
  // the config (doctor, the web Config page, every command) never changes the file; and only a value this machine's
  // hosts section sets, or one in a file without hosts sections (shared: there are some), since another machine
  // sharing it may have another CPU count. Returns a note for each.
  async convertAbsoluteLoads({ write = false, shared = false } = {}) {
    const notes = [];
    for (const keys of LOAD_PER_CPU_KEYS) {
      const section = this.userConfig?.[keys[0]];
      const value = section?.[keys[1]];
      if (typeof value !== 'number' || value <= MAX_LOAD_PER_CPU) continue;
      const cpus = Math.max(1, this.cpus());
      const perCpu = Math.round((value / cpus) * 100) / 100;
      section[keys[1]] = perCpu;
      const own = this.hostSection?.[keys[0]]?.[keys[1]] !== undefined;
      const writes = write && (own || !shared);
      const written = writes && await this.setInFile(keys, perCpu).then(() => true, () => false);
      const where = written ? ' (written to the config file)'
        : write && !writes ? ` (not written: other machines share it; set it per CPU in ${HOSTS_KEY}.<host>.${keys.join('.')})` : '';
      notes.push(`${keys.join('.')} was the load ${value}; it is now a load per CPU, ${perCpu} on these ${cpus} CPUs${where}`);
    }
    return notes;
  }

  // Re-reads the file and takes only one section from it, so a running daemon can apply that section
  // without its paths or other settings changing underneath it. Warnings follow the whole file.
  // Only that section's problems fail it: an invalid value elsewhere (which the daemon keeps its running value for)
  // broke every web Visualizer page and Config save
  async reloadSection(key) {
    const fresh = new ConfigManager(this.configPath);
    fresh.hostname = this.hostname;
    fresh.cpus = this.cpus;
    await fresh.loadConfig({ tolerant: true });
    const own = fresh.errors.filter(problem => problem.startsWith(`${key}.`) || problem.startsWith(`${key} `));
    if (own.length) throw new Error(`Failed to load config: invalid values in ${this.configPath}:\n  ${own.join('\n  ')}`);
    this.config[key] = fresh.config[key];
    this.userConfig[key] = fresh.userConfig[key];
    this.warnings = fresh.warnings;
  }

  // The file's modification time and size, to tell a change from the file as loaded; null without a file
  async fileStamp() {
    const stat = await fs.stat(this.configPath).catch(() => null);
    return stat ? `${stat.mtimeMs}:${stat.size}` : null;
  }

  // For a long-running process other than the daemon (the web server): when the file changed since it was loaded (a
  // hand edit, `backdrop encodes gate`, the menu's save preset), takes every section from it again but paths and keep,
  // which the process cannot change while it runs. A section with an invalid value keeps its running value. Returns
  // { changed, refused } (section names), or { error } for a file that no longer loads.
  async reloadIfChanged({ keep = [] } = {}) {
    const stamp = await this.fileStamp();
    if (stamp === null || stamp === this.loadedStamp) return { changed: [], refused: [] };
    this.loadedStamp = stamp;
    const fresh = new ConfigManager(this.configPath);
    fresh.hostname = this.hostname;
    fresh.cpus = this.cpus;
    try {
      await fresh.loadConfig({ tolerant: true });
    } catch (error) {
      return { changed: [], refused: [], error: error.message };
    }
    const changed = [];
    const refused = [];
    for (const key of Object.keys(fresh.config)) {
      if (key === 'paths' || keep.includes(key)) continue;
      if (fresh.errors.some(problem => problem.startsWith(`${key}.`) || problem.startsWith(`${key} `))) {
        refused.push(key);
        continue;
      }
      if (isDeepStrictEqual(this.config[key], fresh.config[key])) continue;
      this.config[key] = fresh.config[key];
      this.userConfig[key] = fresh.userConfig[key];
      changed.push(key);
    }
    this.warnings = fresh.warnings;
    return { changed, refused };
  }

  async createDefaultConfig() {
    try {
      this.userConfig = this.getUserDefaults();
      await fs.writeFile(this.configPath, YAML.stringify(this.userConfig));
      this.config = this.normalize(this.getDefaultConfig());
      this.created = true;
    } catch (error) {
      throw new Error(`Failed to create default config: ${error.message}`);
    }
  }

  // Expands paths and fills credentials from the environment without writing them back to disk. A relative path in
  // the file is relative to the file's folder, so the daemon (cwd ~ under systemd) and every CLI run agree on it.
  normalize(config) {
    for (const key of Object.keys(config.paths)) {
      config.paths[key] = this.configPathValue(config.paths[key]);
    }
    // Not a list only in a tolerant load, where the error is already recorded
    if (Array.isArray(config.library?.import_dirs)) config.library.import_dirs = config.library.import_dirs.map(dir => this.configPathValue(dir));

    if (config.sources?.pexels && !config.sources.pexels.api_key && process.env.PEXELS_API) {
      config.sources.pexels.api_key = process.env.PEXELS_API;
    }

    return config;
  }

  get() {
    if (!this.config) {
      throw new Error('Config not initialized');
    }
    return this.config;
  }

  // Sets one value in the file itself (keys: ['visualizer', 'presets', 'calm']), leaving every other byte as
  // it was, comments and their alignment included (see spliceYaml); the only way backdrop writes an existing
  // config, so a hand-kept file never loses its comments or layout. Written to a temporary file and renamed, so a watching daemon never reads half of it.
  // A value this machine's hosts section sets is written there, so the change applies here and nowhere else; any
  // other goes to the shared settings.
  async setInFile(keys, value) {
    await this.setAllInFile([[keys, value]]);
  }

  // Several values ([[keys, value], ...]) spliced into one text and written once: all of them land, or, when one
  // cannot be spliced, none does
  async setAllInFile(entries) {
    await this.editFile(async () => {
      let text = await this.readFile();
      for (const [keys, value] of entries) text = spliceYaml(text, this.writeKeys(text, keys), value);
      await this.writeFile(text);
    });
  }

  // Drops keys from the file itself, so their defaults apply again: from the shared settings and from this machine's
  // hosts section; the rest of the file stays as it was (see removeYaml)
  async removeInFile(keys) {
    await this.editFile(async () => {
      const text = await this.readFile();
      let output = removeYaml(text, keys);
      const own = this.ownKeys(output);
      if (own && YAML.parseDocument(output).hasIn([...own, ...keys])) output = removeYaml(output, [...own, ...keys]);
      if (output !== text) await this.writeFile(output);
    });
  }

  // One read, change and write of the file at a time: in this process by a queue (two web edits at once would
  // otherwise both read the old file, and the second write lose the first change), and across processes by a lock
  // beside the file (the web server, the menu, `encodes gate` and the daemon each write it)
  editFile(fn) {
    const lock = new FileLock(`${this.configPath}.lock`);
    const run = (this.editing ?? Promise.resolve()).then(() => lock.around(fn, {
      timeout: EDIT_LOCK_TIMEOUT_MS,
      busy: () => new Error(`Failed to edit config: another backdrop is changing ${this.configPath}; try again`)
    }));
    this.editing = run.catch(() => {});
    return run;
  }

  // Whether the file itself sets keys (['visualizer', 'presets', 'calm']) for this machine: in the shared settings or
  // in its hosts section
  async fileHas(keys) {
    const text = await this.readFile().catch(() => '');
    const document = YAML.parseDocument(text);
    const own = this.ownKeys(text);
    return document.hasIn(keys) || Boolean(own && document.hasIn([...own, ...keys]));
  }

  // The path of this machine's hosts section in the file as it is now (['hosts', 'minerva']), or null
  ownKeys(text) {
    const { sections } = splitHosts(YAML.parse(text) || {});
    const host = hostKey(sections, this.hostname());
    return host ? [HOSTS_KEY, host] : null;
  }

  // Where a change of keys goes: under this machine's hosts section when that sets keys or replaces a mapping above them
  // (a list or value there), else keys themselves
  writeKeys(text, keys) {
    const own = this.ownKeys(text);
    if (!own) return keys;
    const document = YAML.parseDocument(text);
    for (let depth = 1; depth <= keys.length; depth++) {
      const node = document.getIn([...own, ...keys.slice(0, depth)], true);
      if (node === undefined) return keys;
      if (depth === keys.length || !YAML.isMap(node)) return [...own, ...keys];
    }
    return keys;
  }

  async readFile() {
    return fs.readFile(this.configPath, 'utf8').catch(error => (error.code === 'ENOENT' ? '' : Promise.reject(error)));
  }

  // Written to a temporary file and renamed, so a watching daemon never reads half of it
  // The file a symlinked config (a dotfiles checkout) points at is the one replaced, keeping the link, and it keeps its
  // mode: a config kept 0600 for an API key stays so.
  async writeFile(text) {
    const target = await fs.realpath(this.configPath).catch(() => this.configPath);
    const mode = await fs.stat(target).then(stat => stat.mode & 0o7777, () => null);
    const temporary = `${target}.${process.pid}.tmp`;
    try {
      await fs.writeFile(temporary, text, mode === null ? {} : { mode });
      // writeFile's mode is masked by the umask: set it as it was
      if (mode !== null) await fs.chmod(temporary, mode);
      await fs.rename(temporary, target);
    } catch (error) {
      await fs.remove(temporary).catch(() => {});
      throw error;
    }
  }

  set(key, value) {
    if (!this.config) {
      throw new Error('Config not initialized');
    }

    for (const target of [this.config, this.userConfig]) {
      const keys = key.split('.');
      let current = target;

      for (let i = 0; i < keys.length - 1; i++) {
        if (!isPlainObject(current[keys[i]])) {
          current[keys[i]] = {};
        }
        current = current[keys[i]];
      }

      current[keys[keys.length - 1]] = value;
    }
  }

  getPath(key) {
    return this.get().paths[key];
  }

  getSource(name) {
    return this.get().sources[name];
  }

  // A path from the config file: expanded, and resolved against the file's folder when relative
  configPathValue(value) {
    const expanded = this.expandPath(value);
    if (typeof expanded !== 'string' || !expanded || path.isAbsolute(expanded)) return expanded;
    return path.resolve(path.dirname(this.configPath), expanded);
  }

  expandPath(pathStr) {
    if (typeof pathStr !== 'string') {
      return pathStr;
    }
    return pathStr
      .replace(/^~(?=$|\/)/, os.homedir())
      .replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (match, name) => process.env[name] ?? match);
  }
}
