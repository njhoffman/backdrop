import { timeRange } from '../visualizer/autoRules.js';
import { lookProblem } from '../library/looks.js';
import { VEIL_LEVELS } from '../display/veil.js';
import { wallpaperProblem } from '../display/wallpapers.js';
import { SYMBOL_SETS } from '../utils/output.js';
import { FILTER_FIELDS, parseFilterText } from '../library/filterText.js';
import { parseWhere } from '../library/where.js';
import { CHANNELS as RELAY_CHANNELS, RATES as RELAY_RATES } from '../audio/RelayPipe.js';

// The checks for every setting outside the visualizer section (which src/visualizer/settings.js checks), run
// on the merged config when it loads, so a mistake stops every command at once with the key named, rather than
// failing somewhere later. Checks also convert: durations accept "90", "90s", "5m" or "1h" like the CLI's
// --image-duration and become seconds. validateConfig returns every problem, not only the first, for
// `backdrop doctor`.

export const ORDERS = ['shuffle', 'random'];
export const NOTIFY_MODES = ['commands', 'all', 'off'];
export const LABEL_MODES = ['off', 'change', 'always'];
// How a video repeats: from the start again, or played backwards to the start and forwards again
export const VIDEO_LOOPS = ['loop', 'bounce'];
export const MENU_STYLES = ['panel', 'minimal'];
export const SYMBOL_MODES = ['auto', ...Object.keys(SYMBOL_SETS)];
export const PEXELS_IMAGE_SIZES = ['large', 'medium', 'small'];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

class Invalid extends Error {}

const fail = expected => { throw new Invalid(expected); };

// Seconds from 90, "90s", "1.5m" or "2h"; more than 0 unless allowZero
export function seconds(value, { allowZero = false } = {}) {
  const match = /^(\d+(?:\.\d+)?)(s|m|h)?$/.exec(String(value).trim());
  const result = match && (typeof value === 'number' || typeof value === 'string')
    ? Number(match[1]) * { s: 1, m: 60, h: 3600 }[match[2] ?? 's']
    : NaN;
  if (!(result > 0 || (allowZero && result === 0))) {
    fail(`a time such as 90, 90s, 5m or 1h${allowZero ? ' (0 loops videos forever)' : ''}`);
  }
  return result;
}

// "a, b or c"
const choices = allowed => (allowed.length > 1 ? `${allowed.slice(0, -1).join(', ')} or ${allowed.at(-1)}` : allowed[0]);
const oneOf = allowed => value => (allowed.includes(value) ? value : fail(choices(allowed)));
const boolean = value => (typeof value === 'boolean' ? value : fail('true or false'));
const text = value => (typeof value === 'string' ? value : fail('a string'));
const nonEmpty = value => (typeof value === 'string' && value.trim() ? value : fail('a non-empty string'));
// user@host, host or an ~/.ssh/config alias; never starting with "-", which ssh and rsync would read as an option
const sshHosts = value => (Array.isArray(value) && value.every(host => typeof host === 'string' && /^[A-Za-z0-9_.@][A-Za-z0-9_.@:-]*$/.test(host))
  ? value
  : fail('a list of SSH destinations such as minerva or user@host'));
const sshHost = value => (value === null || (typeof value === 'string' && /^[A-Za-z0-9_.@][A-Za-z0-9_.@:-]*$/.test(value))
  ? value
  : fail('an SSH destination such as minerva or user@host, or null for none'));
const memoryLimit = value => (value === null || (typeof value === 'string' && /^\d+[KMGT]?$/.test(value)) ? value : fail('a size such as 4G, or null for none'));
const IMAGE_MOTIONS = ['none', 'drift', 'zoom-in', 'zoom-out'];
const integer = (min, max = Infinity) => value => (Number.isInteger(value) && value >= min && value <= max
  ? value
  : fail(max === Infinity ? `a whole number from ${min}` : `a whole number from ${min} to ${max}`));
const positive = value => (typeof value === 'number' && value > 0 ? value : fail('a number above 0'));
const strings = value => (Array.isArray(value) && value.every(item => typeof item === 'string')
  ? value
  : fail('a list of strings'));
const color = value => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fail('a color such as "#33aacc"'));

// A load average per CPU (1.5 is 12 on 8 CPUs). Since 3.0.0; an absolute load from before (12, 24) is over the limit
export const MAX_LOAD_PER_CPU = 8;
// The settings that are loads per CPU since 3.0.0; ConfigManager converts an absolute one left in a config file
export const LOAD_PER_CPU_KEYS = [['load', 'image_above'], ['load', 'off_above'], ['screensaver', 'max_load']];
const threshold = value => (value === null || (typeof value === 'number' && value > 0 && value <= MAX_LOAD_PER_CPU) ? value
  : fail(`a load per CPU above 0, up to ${MAX_LOAD_PER_CPU} (1.5 is 12 on 8 CPUs; divide a load from before 3.0.0 by the CPU count), or null for none`));
const waitTime = value => (value === 0 || value === '0' ? 0 : seconds(value));

// A check with what a form needs to know about its setting (src/services/ConfigService.js, the web Config page):
// kind (boolean, choice, integer, number, duration, strings, text, monitors, workspace, colors, list, secret),
// choices, min and max, nullable (null allowed, an empty field), allowZero (for durations) and help text
// info.readOnly: a key that runs commands or passes arguments to them (mpv's --script=, a login shell's command), which
// the web interface shows but does not change, so its token is not a shell (docs/specs/web.md D5)
const field = (check, info) => Object.assign(value => check(value), { info });

// Key -> check, per section; a check returns the value to keep (converted) or throws Invalid
const SECTIONS = {
  display: {
    wallpapers: field(value => {
      if (!isObject(value)) fail('a mapping of names to wallpaper presets');
      for (const [name, look] of Object.entries(value)) {
        const problem = wallpaperProblem(look);
        if (problem) fail(`wallpaper presets that check out ("${name}" ${problem})`);
      }
      return value;
    }, { kind: 'list', help: 'Wallpaper presets, which are also the named playlists of backdrop playlist NAME and which visualizer presets name with wallpaper: <name>, as YAML: name: { kind: video|image, stars: 0-3, tag, query, keywords, where, image_duration, video_duration }, or name: { streams: [url or { url, title, speed }], shuffle, video_duration }' }),
    monitors: field(value => (value === 'auto' || (Array.isArray(value) && value.length && value.every(name => typeof name === 'string' && name.trim()))
      ? value
      : fail('auto or a list of output names such as [DP-1, HDMI-1]')),
    { kind: 'monitors', help: 'auto (every active output, from xrandr) or the outputs to use, such as DP-1' }),
    image_duration: field(value => seconds(value), { kind: 'duration', help: 'How long each image shows' }),
    video_duration: field(value => seconds(value, { allowZero: true }), {
      kind: 'duration', allowZero: true, help: 'Wall time per video before the next; shorter videos loop whole times that fit, 0 loops each forever'
    }),
    video_loop: field(oneOf(VIDEO_LOOPS), { kind: 'choice', choices: VIDEO_LOOPS, help: 'loop from the start, or bounce: backwards to the start, then forwards' }),
    bounce_cache_gb: field(value => (typeof value === 'number' && value >= 0 ? value : fail('a number of gigabytes, 0 for no limit')), {
      kind: 'number', min: 0, step: 1, help: 'Room for reversed copies of bouncing videos, in GB; 0 for no limit'
    }),
    bounce_idle_load: field(value => (value === null || (typeof value === 'number' && value >= 0 && value <= 16) ? value : fail('a load average per CPU (0.25), or null to reverse whatever the load')), {
      kind: 'number', min: 0, step: 0.05, nullable: true, help: 'Reversing for bounce starts once the 5-minute load average per CPU has stayed under this for bounce_idle_minutes; null for no wait'
    }),
    image_motion: field(oneOf(IMAGE_MOTIONS), {
      kind: 'choice', choices: IMAGE_MOTIONS, help: 'A slow pan and zoom over each image as it shows: drift (in or out with a pan, at random), zoom-in, zoom-out, or none'
    }),
    image_motion_zoom: field(value => (typeof value === 'number' && value >= 0.02 && value <= 1 ? value : fail('a number from 0.02 to 1 (0.15: 1.15 times)')), {
      kind: 'number', min: 0.02, max: 1, step: 0.01, help: 'How much larger an image gets at its closest with image_motion (0.15: 1.15 times)'
    }),
    veil: field(oneOf(VEIL_LEVELS), { kind: 'choice', choices: VEIL_LEVELS, help: 'How bright the background may get, a wallpaper, cover, artist picture or projectM preset: light, medium and strong darken bright ones ever more, and leave dark ones as they are' }),
    night_dim: field(value => {
      if (value === null) return value;
      const ok = value && typeof value === 'object' && !Array.isArray(value) && timeRange(value.time) && Number.isInteger(value.dim) && value.dim >= 0 && value.dim <= 100
        && Object.keys(value).every(key => ['time', 'dim'].includes(key));
      return ok ? value : fail('null, or { time: a range of the day such as 22:00-06:00, dim: 0 to 100 }');
    }, { kind: 'list', nullable: true, help: 'Dims the wallpaper in the hours of time by dim (0 to 100) at least, as { time: 22:00-06:00, dim: 30 }; null for none' }),
    fade_ms: field(integer(0, 10000), { kind: 'integer', min: 0, max: 10000, help: 'The wallpaper fades to black and back over this many ms between items (next, prev and the playlist going on); 0 cuts' }),
    bounce_idle_minutes: field(integer(0, 1440), { kind: 'integer', min: 0, max: 1440, help: 'How long the load has to stay under bounce_idle_load before reversing starts' }),
    bounce_stop_load: field(value => (typeof value === 'number' && value > 0 && value <= 16 ? value : fail('a load average per CPU (0.75)')), {
      kind: 'number', min: 0, step: 0.05, help: 'A reverse job stops (keeping its work) when the 1-minute load average per CPU goes over this; keep it above bounce_idle_load, since the encode adds load itself'
    }),
    smooth: field(boolean, { kind: 'boolean', help: 'Make smooth_fps copies of slowed videos with RIFE in the background, so they play without stutter' }),
    smooth_fps: field(integer(24, 240), { kind: 'integer', min: 24, max: 240, help: 'Frames a second a slowed video shows once smoothed' }),
    smooth_below: field(integer(1, 240), { kind: 'integer', min: 1, max: 240, help: 'Smooth only slowed videos that show fewer frames a second than this; copies made before stay' }),
    smooth_blend: field(boolean, { kind: 'boolean', help: 'Blend frames (mpv interpolation) while a slowed video has no smoothed copy yet' }),
    smooth_rife: field(text, { readOnly: true, kind: 'text', help: 'The rife-ncnn-vulkan binary; its rife-v4.6 model folder sits beside it' }),
    smooth_cache_gb: field(value => (typeof value === 'number' && value >= 0 ? value : fail('a number of gigabytes, 0 for no limit')), {
      kind: 'number', min: 0, step: 1, help: 'Room for smoothed copies of slowed videos, in GB; 0 for no limit'
    }),
    smooth_idle_load: field(value => (value === null || (typeof value === 'number' && value >= 0 && value <= 16) ? value : fail('a load average per CPU (0.25), or null to smooth whatever the load')), {
      kind: 'number', min: 0, step: 0.05, nullable: true, help: 'Smoothing starts once the 5-minute load average per CPU has stayed under this for smooth_idle_minutes; null for no wait'
    }),
    smooth_idle_minutes: field(integer(0, 1440), { kind: 'integer', min: 0, max: 1440, help: 'How long the load has to stay under smooth_idle_load before smoothing starts' }),
    smooth_stop_load: field(value => (typeof value === 'number' && value > 0 && value <= 16 ? value : fail('a load average per CPU (0.75)')), {
      kind: 'number', min: 0, step: 0.05, help: 'A smoothing job stops (keeping its work) when the 1-minute load average per CPU goes over this; keep it well above smooth_idle_load, since RIFE adds load itself'
    }),
    smooth_gpu: field(integer(-1, 15), {
      kind: 'integer', min: -1, max: 15, help: 'The GPU RIFE runs on (its Vulkan device number), -1 for the CPU; a GPU job moves to the CPU on the kernel\'s first sign of a hang'
    }),
    allow_upscale: field(boolean, { kind: 'boolean', help: 'Show media smaller than the monitor' }),
    span: field(boolean, { kind: 'boolean', help: 'One wallpaper over every monitor, playing only items about as wide as the monitors together (backdrop span)' }),
    schedule: field(value => {
      if (!Array.isArray(value)) fail('a list of { time: HH:MM-HH:MM, filter, tag, query, keywords, where }');
      for (const [index, rule] of value.entries()) {
        if (!isObject(rule)) fail(`rules that are mappings (rule ${index + 1})`);
        if (!timeRange(rule.time)) fail(`a time such as 21:00-06:00 in each rule (rule ${index + 1}: ${JSON.stringify(rule.time)})`);
        const unknown = Object.keys(rule).filter(key => !['time', 'filter', ...FILTER_FIELDS].includes(key));
        if (unknown.length) fail(`only time, filter, tag, query, keywords and where in a rule (rule ${index + 1}: ${unknown.join(', ')})`);
        if (rule.filter !== undefined && rule.filter !== null) {
          try {
            parseFilterText(rule.filter);
          } catch (error) {
            fail(`a filter of ${error.message} (rule ${index + 1}: ${JSON.stringify(rule.filter)})`);
          }
        }
        const filters = FILTER_FIELDS.map(key => rule[key]).filter(item => item !== undefined && item !== null);
        if (!filters.length && (rule.filter === undefined || rule.filter === null)) fail(`a filter, tag, query, keywords or where in each rule (rule ${index + 1})`);
        if (filters.some(item => ![item].flat().length || [item].flat().some(word => typeof word !== 'string' || !word.trim()))) {
          fail(`tag, query, keywords and where as text or lists of text (rule ${index + 1})`);
        }
        try {
          [rule.where ?? []].flat().forEach(parseWhere);
        } catch (error) {
          fail(`conditions that are some (rule ${index + 1}: ${error.message})`);
        }
      }
      return value;
    }, { kind: 'list', help: 'Playlist filters by time of day, as YAML: - { time: 21:00-06:00, filter: \'tag:dark\' }, the filter as tag:, query:, keywords: and where: terms (or keys of those names, as backdrop playlist takes them); the first rule whose time holds now applies, over backdrop playlist\'s filter' }),
    rating_weights: field(value => {
      if (value === null) return value;
      if (!isObject(value) || !Object.keys(value).length) fail('null, or a mapping of new, 1, 2 and 3 to times per cycle ({ new: 1, 1: 1, 2: 2, 3: 3 })');
      for (const [key, times] of Object.entries(value)) {
        if (!['new', '1', '2', '3'].includes(String(key))) fail(`keys new, 1, 2 and 3, not "${key}"`);
        if (!Number.isInteger(times) || times < 1 || times > 10) fail(`times per cycle from 1 to 10 (${key}: ${JSON.stringify(times)})`);
      }
      return value;
    }, { kind: 'list', nullable: true, help: 'Times each shuffle cycle holds an item, by rating, as YAML: { new: 1, 1: 1, 2: 2, 3: 3 }; repeats are spread apart. Empty for once each' }),
    order: field(oneOf(ORDERS), { kind: 'choice', choices: ORDERS, help: 'How next with filters picks a match: random (any still ahead) or shuffle (the next in order)' }),
    info_label: field(oneOf(LABEL_MODES), { kind: 'choice', choices: LABEL_MODES, help: 'A label at the bottom right naming the preset, visualizer gallery look and lyrics look selected: off, on each change, or always' }),
    info_label_seconds: field(integer(1, 600), { kind: 'integer', min: 1, max: 600, help: 'How long the info label stays after a change, in seconds' }),
    info_label_stats: field(boolean, { kind: 'boolean', help: 'Frame rates and how busy the processor, graphics card and its memory are, on the info label' }),
    info_label_wallpaper: field(boolean, { kind: 'boolean', help: 'The number and rating of the wallpaper showing, on the info label' }),
    keys: field(boolean, { kind: 'boolean', help: 'Keys on an empty workspace: ? a panel of them, F1 the info label, I what is known of the projectM preset or wallpaper, J and K choose what to change (presets, GLava, projectM, styles, wallpaper), H and L previous and next, 0-3 rate it, R, M, O it alone random every song, every minute, off' }),
    notify_actions: field(boolean, { kind: 'boolean', help: 'Keep and Skip buttons on the notification for what plays, rating it on that monitor' }),
    notify: field(oneOf(NOTIFY_MODES), { kind: 'choice', choices: NOTIFY_MODES, help: 'Desktop notifications: on commands, on every load, or off' }),
    xwinwrap_args: field(strings, { readOnly: true, kind: 'strings', help: 'xwinwrap arguments, one per line; -g geometry is added per monitor' }),
    mpv_args: field(strings, { readOnly: true, kind: 'strings', help: 'Extra mpv options, one per line; mpv runs with --no-config' })
  },
  library: {
    import_dirs: field(strings, { kind: 'strings', help: 'Folders imported into the library, one per line' }),
    watch_imports: field(boolean, { kind: 'boolean', help: 'Import new files in those folders as they appear' }),
    default_import_rating: field(integer(1, 3), { kind: 'integer', min: 1, max: 3, help: 'Rating imported files are kept at' }),
    min_width: field(integer(0), { kind: 'integer', min: 0, help: 'Narrowest media kept, in pixels (either orientation)' }),
    min_height: field(integer(0), { kind: 'integer', min: 0, help: 'Lowest media kept, in pixels (either orientation)' }),
    trash_days: field(integer(0), { kind: 'integer', min: 0, help: 'Days skipped files stay in the trash; 0 keeps them' }),
    backup_days: field(integer(0), { kind: 'integer', min: 0, help: 'Days between the daemon\'s backups of the database; 0 makes none (a schema change still does)' }),
    backup_keep: field(integer(1), { kind: 'integer', min: 1, help: 'Backups of the database kept, of the daemon\'s and of those before a schema change each' }),
    looks: field(value => {
      if (!isObject(value)) fail('a mapping of names to conditions');
      for (const [name, look] of Object.entries(value)) {
        const problem = lookProblem(name, look);
        if (problem) fail(`looks that check out ("${name}": ${problem})`);
      }
      return value;
    }, { kind: 'list', help: 'Your own named looks, as YAML: name: [brightness<0.3, dark blue>30%] or name: { about: a line, where: [...] }; each is the tag look:NAME on every item that meets all its conditions, beside the built-in ones' }),
    min_duration: field(value => seconds(value, { allowZero: true }), {
      kind: 'duration', allowZero: true, help: 'Shortest video searches save and downloads fetch; 0 for any length. Imports are not checked'
    })
  },
  menu: {
    style: field(oneOf(MENU_STYLES), { kind: 'choice', choices: MENU_STYLES, help: 'panel (preview, details, buttons) or minimal' }),
    rofi_args: field(strings, { readOnly: true, kind: 'strings', help: 'Extra rofi arguments, one per line' }),
    workspace: field(value => (typeof value === 'boolean' || (typeof value === 'string' && value.trim())
      ? value
      : fail('true, false or a workspace name')), { kind: 'workspace', help: 'i3: an empty workspace while the menu is open (true: "backdrop", or a name); false to stay' })
  },
  offload: {
    hosts: field(sshHosts, { kind: 'strings', help: 'SSH destinations that make reversed and smoothed copies for this machine, tried in order; empty to encode here' }),
    worker_command: field(nonEmpty, { readOnly: true, kind: 'text', help: 'The command a host runs for a job, in a login shell there' }),
    memory_max: field(memoryLimit, { kind: 'text', nullable: true, help: 'Memory a job may use on the host (systemd-run MemoryMax, e.g. 4G); empty for no limit' }),
    accept: field(boolean, { kind: 'boolean', help: 'This machine takes jobs from other machines\' daemons, unless switched with backdrop offload accept' }),
    send: field(boolean, { kind: 'boolean', help: 'The daemon here sends its encodes to offload.hosts, unless switched with backdrop offload send' })
  },
  audio_relay: {
    enabled: field(boolean, { kind: 'boolean', help: 'Share the music playing here or on audio_relay.peer: the quiet machine relays it to its visualizer and sends its audio keys there' }),
    peer: field(sshHost, { kind: 'text', nullable: true, help: 'The other machine, an SSH destination (passwordless); empty for none' }),
    players: field(value => (Array.isArray(value) && value.length && value.every(item => typeof item === 'string' && item.trim())
      ? value
      : fail('a list of player names such as spotify')), { kind: 'strings', help: 'Players whose streams count as music, matched against the stream\'s application name or program' }),
    grace: field(value => (typeof value === 'number' && value >= 0 ? value : fail('a number of seconds from 0')), {
      kind: 'number', min: 0, step: 1, help: 'Seconds of silence before a machine stops counting as playing'
    }),
    watch_command: field(nonEmpty, { readOnly: true, kind: 'text', help: 'The command the peer runs to report what it plays, in a login shell there' }),
    rate: field(oneOf(RELAY_RATES), { kind: 'choice', choices: RELAY_RATES, help: 'Samples per second of the relayed music: lower is lighter on a slow link (48000 is about 1.5 Mbit/s in stereo)' }),
    channels: field(oneOf(RELAY_CHANNELS), { kind: 'choice', choices: RELAY_CHANNELS, help: 'Channels of the relayed music: 1 halves the stream' }),
    offset_ms: field(integer(-1000, 1000), { kind: 'integer', min: -1000, max: 1000, help: 'The visualizer shows the relayed music as its speakers play it, moved by this many ms: below 0 when the bars trail the sound, above when they lead it' }),
    lyrics: field(boolean, { kind: 'boolean', help: 'As the client, sleeve shows the song the peer plays, from its sleeved over SSH' })
  },
  sync: {
    peer: field(sshHost, { kind: 'text', nullable: true, help: 'The machine to sync ratings, speed and bounce with, an SSH destination (passwordless); empty for none' }),
    interval_minutes: field(positive, { kind: 'number', min: 0.5, step: 1, help: 'Minutes between syncs for the other machine\'s changes; one made here syncs within 15 s' }),
    download_kept: field(boolean, { kind: 'boolean', help: 'Download the items kept on the other machine that have no file here' }),
    min_free_gb: field(value => (typeof value === 'number' && value >= 0 ? value : fail('a number of gigabytes, 0 for no limit')), {
      kind: 'number', min: 0, step: 1, help: 'Leave the kept items for later while the disk holding the inbox has less free than this, in GB (0: no limit)'
    }),
    downloads_per_hour: field(integer(0), { kind: 'integer', min: 0, help: 'The most kept items synced downloads bring down in an hour (0: no limit)' }),
    command: field(nonEmpty, { readOnly: true, kind: 'text', help: 'The command the peer runs for a sync, in a login shell there' })
  },
  web: {
    port: field(integer(1, 65535), { kind: 'integer', min: 1, max: 65535, help: 'Port `backdrop web` listens on; a taken one falls back to a free port' })
  },
  power: {
    enabled: field(boolean, { kind: 'boolean', help: 'Go easy on the battery: follow /sys/class/power_supply and lighten the display while on it' }),
    images: field(boolean, { kind: 'boolean', help: 'Images only while on battery' }),
    visualizer_off: field(boolean, { kind: 'boolean', help: 'Stop the visualizer while on battery' }),
    poll_seconds: field(integer(5, 3600), { kind: 'integer', min: 5, max: 3600, help: 'How often the battery is read, in seconds' })
  },
  load: {
    enabled: field(boolean, { kind: 'boolean', help: 'Lighten the display while the system load is high' }),
    window: field(oneOf([1, 5, 15]), { kind: 'choice', choices: [1, 5, 15], help: 'Load average read: over 1, 5 or 15 minutes' }),
    image_above: field(threshold, { kind: 'number', min: 0, max: MAX_LOAD_PER_CPU, step: 0.1, nullable: true, help: 'Load per CPU above which videos give way to images; empty for none' }),
    off_above: field(threshold, { kind: 'number', min: 0, max: MAX_LOAD_PER_CPU, step: 0.1, nullable: true, help: 'Load per CPU above which the wallpaper and visualizer stop; above image_above; empty for none' }),
    resume_ratio: field(value => (typeof value === 'number' && value > 0 && value <= 1 ? value : fail('a number above 0, up to 1')), {
      kind: 'number', min: 0, max: 1, step: 0.05, help: 'A level ends once the load falls below this share of its threshold'
    }),
    sustain: field(waitTime, { kind: 'duration', allowZero: true, help: 'How long the load must stay above a threshold first' }),
    resume_after: field(waitTime, { kind: 'duration', allowZero: true, help: 'How long it must stay below before a level ends' })
  },
  screensaver: {
    idle: field(boolean, { kind: 'boolean', help: 'Start the screensaver when the desktop has been idle' }),
    idle_minutes: field(positive, { kind: 'number', min: 0, step: 1, help: 'Idle minutes before it starts' }),
    max_load: field(threshold, {
      kind: 'number', min: 0, max: MAX_LOAD_PER_CPU, step: 0.1, nullable: true, help: 'No idle start above this load per CPU; empty for no limit'
    }),
    preset: field(value => (value === null || (typeof value === 'string' && value.trim()) ? value : fail('a preset name, or null to keep the running one')), {
      kind: 'text', nullable: true, help: 'Visualizer preset while it runs; empty keeps the running one'
    }),
    preset_without_lyrics: field(value => (value === null || (typeof value === 'string' && value.trim()) ? value : fail('a preset name, or null to keep preset')), {
      kind: 'text', nullable: true, help: 'Visualizer preset while the song has no lyrics (from sleeve); empty keeps preset'
    }),
    next_on_song: field(boolean, { kind: 'boolean', help: 'A media player starting another song changes the wallpaper on every monitor' }),
    hide_pointer: field(boolean, { kind: 'boolean', help: 'Hide the mouse pointer while it runs' }),
    hint: field(boolean, { kind: 'boolean', help: 'Say how to leave on entering and when a key or the mouse is used (needs xprintidle)' }),
    workspace: field(value => (typeof value === 'string' && value.trim() ? value : fail('a workspace name')), { kind: 'text', help: 'i3 workspace it shows on' }),
    on_enter: field(strings, { readOnly: true, kind: 'strings', help: 'Command run on entering, one argument per line' }),
    on_leave: field(strings, { readOnly: true, kind: 'strings', help: 'Command run on leaving, one argument per line' }),
  },
  output: {
    symbols: field(oneOf(SYMBOL_MODES), { kind: 'choice', choices: SYMBOL_MODES, help: 'Symbols in the CLI\'s output: auto picks by terminal' }),
    progress_gradient: field(value => (Array.isArray(value) && value.length >= 2 && value.every(item => color(item))
      ? value
      : fail('a list of at least two colors such as ["#00c8ff", "#a050ff"]')), { kind: 'colors', help: 'Progress bar colors, at least two' })
  }
};

const SOURCES = {
  pexels: {
    api_key: field(text, { kind: 'secret', help: 'Pexels API key (PEXELS_API in the environment also works); never shown' }),
    per_page: field(integer(1, 80), { kind: 'integer', min: 1, max: 80, help: 'Results asked for per search page' }),
    max_pages: field(integer(0, 10000), { kind: 'integer', min: 0, max: 10000, help: 'Pages one search reads at most, one request each; 0 for no limit' }),
    image_min_size: field(oneOf(PEXELS_IMAGE_SIZES), { kind: 'choice', choices: PEXELS_IMAGE_SIZES, help: 'Smallest image variant considered' })
  }
};

// Every setting the checks know, with its info, as [{ key: 'display.order', keys: ['display', 'order'], kind, ... }],
// sources under sources.<name>
export function configFields() {
  const fields = [];
  for (const [section, checks] of Object.entries(SECTIONS)) {
    for (const [name, check] of Object.entries(checks)) fields.push({ key: `${section}.${name}`, keys: [section, name], ...check.info });
  }
  for (const [source, checks] of Object.entries(SOURCES)) {
    for (const [name, check] of Object.entries(checks)) fields.push({ key: `sources.${source}.${name}`, keys: ['sources', source, name], ...check.info });
  }
  return fields;
}

// A setting checked by its full key ('sources.pexels.per_page' too), throwing with the key named; returns the
// converted value
export function checkField(key, value) {
  const keys = key.split('.');
  const check = keys[0] === 'sources' ? SOURCES[keys[1]]?.[keys[2]] : SECTIONS[keys[0]]?.[keys[1]];
  if (!check || keys.length !== (keys[0] === 'sources' ? 3 : 2)) throw new Error(`Unknown setting: ${key}`);
  try {
    return check(value);
  } catch (error) {
    if (!(error instanceof Invalid)) throw error;
    throw new Error(`${key} must be ${error.message}, not ${describe(value)}`);
  }
}

const describe = value => (typeof value === 'string' ? JSON.stringify(value) : JSON.stringify(value) ?? String(value));

// Checks one mapping against its checks, converting values in place; unknown keys are left to the
// unknown-key warnings
function checkSection(prefix, section, checks, errors) {
  if (!isObject(section)) {
    errors.push(`${prefix} must be a mapping of settings, not ${describe(section)}`);
    return;
  }
  for (const [key, check] of Object.entries(checks)) {
    if (section[key] === undefined) continue;
    try {
      section[key] = check(section[key]);
    } catch (error) {
      if (!(error instanceof Invalid)) throw error;
      errors.push(`${prefix}.${key} must be ${error.message}, not ${describe(section[key])}`);
    }
  }
}

// Checks the merged config (defaults with the file over them), converting values in place. Returns the
// problems as messages naming the key, e.g. 'display.image_duration must be a time such as 90, 90s, 5m or
// 1h, not "5 minutes"'.
export function validateConfig(config) {
  const errors = [];
  for (const [name, checks] of Object.entries(SECTIONS)) checkSection(name, config[name], checks, errors);
  const { image_above: imageAbove, off_above: offAbove } = isObject(config.load) ? config.load : {};
  if (typeof imageAbove === 'number' && typeof offAbove === 'number' && offAbove <= imageAbove) {
    errors.push(`load.off_above must be above load.image_above, not ${offAbove} with ${imageAbove}`);
  }
  if (!isObject(config.sources)) {
    errors.push(`sources must be a mapping of sources, not ${describe(config.sources)}`);
  } else {
    for (const [name, checks] of Object.entries(SOURCES)) {
      if (config.sources[name] !== undefined) checkSection(`sources.${name}`, config.sources[name], checks, errors);
    }
  }
  if (!isObject(config.paths)) errors.push(`paths must be a mapping of paths, not ${describe(config.paths)}`);
  else checkSection('paths', config.paths, Object.fromEntries(Object.keys(config.paths).map(key => [key, text])), errors);
  return errors;
}

// A single setting checked as validateConfig would ('display.notify', value), throwing with the key named;
// for code that takes a value from somewhere other than the loaded config
export function checkSetting(key, value) {
  const [section, name] = key.split('.');
  const check = SECTIONS[section]?.[name];
  if (!check) return value;
  try {
    return check(value);
  } catch (error) {
    if (!(error instanceof Invalid)) throw error;
    throw new Error(`${key} must be ${error.message}, not ${describe(value)}`);
  }
}
