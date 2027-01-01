# Configuration

File: `$XDG_CONFIG_HOME/backdrop/config.yaml` (default `~/.config/backdrop/config.yaml`). Created with the
settings below on first run. Values in the file are deep merged over the defaults: objects merge key by
key, arrays and scalars replace the default. A key that no setting uses is reported with the closest known
key, e.g. `Unknown config key "visualization"; closest: "visualizer"`: on stderr by every command, under
`Config` in `status` (`config_warnings` in `status --json`), in the daemon log at start, and as a desktop
notification when a save adds one while the daemon runs. The file still loads.

Values are checked when the file loads (`src/config/schema.js`): a value that does not check out stops every
command with each problem listed by key, e.g. `display.notify must be commands, all or off, not "loud"`.
Durations (`display.image_duration`, `display.video_duration`) take the times the CLI's `--image-duration` does
(`90`, `90s`, `5m`, `1h`) and become seconds.

The daemon applies a saved file without a restart (`Daemon.applyConfigChange`): it loads and checks the whole
file again, keeps every running setting on a mistake (with a notification), restarts the visualizer when its
section changed (only `opacity`, `palette.pick`, `palette.min_contrast` or `palette.cycle` apply to the running instances without
one), and applies the rest by kind: `display.order`, `notify`, `info_label`, `info_label_stats` and `info_label_wallpaper` (shown or taken away at once), `keys`, `library.trash_days`, `backup_days`, `backup_keep`, `min_duration` and
`default_import_rating` are read where used; `image_duration` and `video_duration` also change what plays now;
`video_loop` swaps playlist entries for the next play and `bounce_cache_gb` prunes the copies, the `smooth` settings (with `smooth_cache_gb`) prune and queue smoothed copies;
`allow_upscale` and `library.min_width`/`min_height` reload each monitor's playlist; `display.monitors`
reconciles the monitors; `library.import_dirs` and `watch_imports` import the folders and watch them again. `display.mpv_args`, `xwinwrap_args` and
`paths` need a restart, which a notification names. The `load` section applies at once. `sources`, `menu` and `output` are read by the CLI on each
run. The visualizer section is the exception: a problem there is a
warning, and the daemon runs the wallpaper without the visualizer. The `visualizer` section checks
its own keys and rejects unknown ones.

```yaml
sources:
  pexels:
    api_key: ""            # falls back to $PEXELS_API; never written back to the file
    per_page: 80           # 15-80
    max_pages: 0           # pages one search reads at most, a request each (--max-pages); 0 for no limit
    image_min_size: large  # large (24MP), medium (12MP), small (4MP)

library:
  import_dirs: []          # folders scanned by import; files there are already approved
  watch_imports: true      # the daemon imports files as they appear in import_dirs (inotify: changes
                           #   made on this machine; a network share's other writers wait for the next start)
  default_import_rating: 2 # rating (1-3) given to imported files
  min_width: 1024          # nothing smaller is imported; long side vs the larger value,
  min_height: 768          #   short side vs the smaller, so portrait media qualifies too
  trash_days: 30           # skipped files are purged from trash after this many days; 0 disables
  backup_days: 7           # the daemon copies the database to backups/ beside it this often; 0 disables
  backup_keep: 4           # copies kept, of the daemon's and of those made before a schema change each
  min_duration: 5          # shortest video a search saves and a download fetches (checked again on the file);
                           #   0 for any length. Imports are not checked
  looks: {}                # your own named looks: name: [conditions], as --where takes them, or name: { about, where }; each is the
                           #   tag look:NAME on the items that meet them all, beside the built-in ones (dark, quiet, symmetric, ...), and goes over one of its name

display:
  wallpapers: {}           # wallpaper presets, the saved playlists of backdrop playlist NAME, which a visualizer preset names with wallpaper: <name>:
                           #   name: { kind: video|image, stars: 0-3, tag, query, keywords, where, image_duration, video_duration }
                           #   or name: { streams: [url or { url, title, speed }], shuffle, video_duration }
  monitors: auto           # auto (xrandr) or a list of output names
  image_duration: 300      # seconds per image in a slideshow
  video_duration: 120      # seconds of wall time per video before the next; 0 loops each video forever.
                           #   Shorter videos loop whole times that fit, longer ones stop at the limit
  fade_ms: 600             # the wallpaper fades to black and back over this many ms between items; 0 cuts
  image_motion: none       # a slow pan and zoom over each image as it shows: drift (in or out with a pan, at random),
                           #   zoom-in, zoom-out or none
  image_motion_zoom: 0.15  # how much larger an image gets at its closest (0.15: 1.15 times)
  veil: medium             # off, light, medium or strong: how far a bright background is darkened, whether a wallpaper, a cover, a picture of
                           #   the artist or a projectM preset; a dark one shows as it is. Under every lyric and visualizer
  night_dim: null          # { time: 22:00-06:00, dim: 30 }: dims the wallpaper at least this much in those hours,
                           #   fading in and out at their start and end; null for none
  video_loop: loop         # loop (from the start again) or bounce (backwards to the start, then forwards);
                           #   `backdrop bounce on|off|reset` sets it per video. A bounce needs a reversed copy,
                           #   made in the background the first time the video plays, so it starts the next time.
                           #   Videos longer than video_duration stop before their end and never bounce
  bounce_cache_gb: 10      # room for reversed copies in ~/.cache/backdrop/bounce; over it, copies of the
                           #   lowest-rated videos go first, the newest of them first (made again ahead of their
                           #   next play), and copies of items that no longer bounce at once. 0 for no limit
  bounce_idle_load: null   # a number: reversed copies are made only once the 5-minute load average per CPU has stayed
                           #   under this for bounce_idle_minutes (also for what plays now), as smooth_idle_load does
                           #   for smoothing; null: they wait only for the load section
  bounce_idle_minutes: 10  # how long the load stays under bounce_idle_load before a reverse job starts
  bounce_stop_load: 0.75   # a reverse job stops (its finished chunks kept) when the 1-minute average per CPU goes over this
  smooth: false            # true: copies of slowed videos (speed below 1) with the frames in between made by RIFE,
                           #   so they still show smooth_fps frames a second; made in the background, one at a time
  smooth_fps: 30           # frames a second a slowed video shows once smoothed
  smooth_below: 20         # only slowed videos showing fewer frames a second than this get a copy (and blending);
                           #   0.75 of 30 fps (22.5) plays as it is. Copies made before stay
  smooth_blend: true       # mpv blends frames (interpolation, display-resample) while a slowed video has no copy yet
  smooth_rife: rife-ncnn-vulkan  # the RIFE binary (https://github.com/nihui/rife-ncnn-vulkan); rife-v4.6 beside it
  smooth_cache_gb: 10      # room for smoothed copies in ~/.cache/backdrop/smooth; over it, copies of the
                           #   lowest-rated videos go first, the newest of them first. The backlog stops while it is
                           #   full; copies for what plays now and next are still made. 0 for no limit.
                           #   Turning smooth off keeps the copies made (still within this limit)
  smooth_idle_load: 0.25   # smoothing starts only once the 5-minute load average per CPU (2 on 8 CPUs) has stayed
                           #   under this for smooth_idle_minutes, whatever the load section says; null: no wait
  smooth_idle_minutes: 10  # how long the load stays under smooth_idle_load before a job starts
  smooth_stop_load: 0.75   # a job stops (its finished chunks kept) when the 1-minute average per CPU goes over this;
                           #   keep it well above smooth_idle_load, since RIFE adds about 2 to the load itself
                           # `backdrop encodes gate bounce|smooth|all --idle-load --idle-minutes --stop-load` sets
                           #   these six; `backdrop encodes force bounce|smooth|all` starts what waits whatever the
                           #   load until the queue is empty or --count N jobs are done (not while `offload pause`
                           #   holds encodes)
  smooth_gpu: -1           # the GPU RIFE runs on (its Vulkan device number); -1, the CPU, is about five times slower.
                           #   On a GPU the daemon follows the kernel log (journalctl -k, the adm group) and moves to
                           #   the CPU on the first fence timeout or GPU hang naming RIFE, or a chunk far past its
                           #   expected time; without a readable kernel log it stays on the CPU. A hang on the GPU
                           #   the desktop draws on can freeze the machine (doctor warns)
  allow_upscale: false     # true allows media smaller than the monitor
  span: false              # one wallpaper over every monitor, playing only items about as wide as them together;
                           #   `backdrop span on|off|reset` goes over it
  rating_weights: null     # { new: 1, 1: 1, 2: 2, 3: 3 }: times each shuffle cycle holds an item, by rating, spread
                           #   apart; null for once each
  schedule: []             # playlist filters by time of day: - { time: 21:00-06:00, filter: 'tag:dark' }, the filter as
                           #   tag:, query:, keywords: and where: terms or keys; the first rule whose time it is goes over
                           #   `backdrop playlist`'s filter
  order: random            # how next with filters picks a match: random (any still ahead this pass) or shuffle
                           #   (the next in playlist order); --random / --no-random override it per command.
                           #   Without filters next always plays the next entry of the shuffled playlist
  info_label: off          # names the preset, visualizer gallery look and lyrics look selected at the bottom right of
                           # each monitor: off, change (for info_label_seconds whenever one changes) or always
  info_label_seconds: 8    # 1 to 600
  info_label_stats: true   # also CPU, GPU and GPU memory in use, and the frames a second the wallpaper and visualizers draw
  info_label_wallpaper: true # also the number and rating of the wallpaper showing
  keys: true               # the visualizer's keys on an empty workspace (visualizer.md, Keys)
  notify: commands         # notify-send on media changes: commands (navigation commands), all (every load
                           #   by the daemon, including automatic advances) or off
  notify_actions: true     # Keep and Skip buttons on the notification for what plays, rating it on that monitor
  xwinwrap_args: [-b, -s, -st, -sp, -nf, -ov, -fdt, -ni]  # -g <geometry> is added per monitor
  mpv_args: []             # extra mpv options; mpv runs with --no-config, so mpv.conf is not read. They win over
                           # backdrop's own, such as --gpu-api=opengl, given where NVIDIA's driver is loaded

menu:
  style: panel             # panel (share/rofi/backdrop-panel.rasi: preview banner, details, button grid) or minimal
  rofi_args: []            # appended to `rofi -dmenu` for `backdrop menu`, e.g. [-theme-str, 'window { width: 900px; }']
  workspace: true          # i3: an empty workspace (true: "backdrop", or a name) while the menu is open; false to stay

offload:                   # reversed and smoothed copies made on another machine (docs/specs/offload.md)
  hosts: []                # SSH destinations running backdrop, tried in order, e.g. [minerva]; empty encodes here
  worker_command: backdrop worker  # what a host runs for a job, in a login shell there
  memory_max: 4G           # systemd-run MemoryMax for a job on the host; null for no limit
  accept: true             # this machine takes jobs from others; `backdrop offload accept` goes over it
  send: true               # its daemon sends its encodes to hosts; `backdrop offload send` goes over it

audio_relay:               # music shared between two machines (docs/specs/audio-relay.md)
  enabled: false           # the quiet machine shows the other's music and sends its audio keys there
  peer: null               # the other machine, an SSH destination, passwordless; null for none
  players: [spotify, mpd, musicman]  # players whose streams count as music, by application name or program
  grace: 10                # seconds of silence before a machine stops counting as playing
  watch_command: backdrop audio watch  # what the peer runs to report what it plays, in a login shell there
  rate: 48000              # samples a second of the relayed music (about 1.5 Mbit/s in stereo); 24000 for a slow link
  channels: 2              # 1 halves the stream
  offset_ms: 0             # ms added to the speakers' delay the relay keeps to: below 0 when the bars trail the sound
  lyrics: true             # as the client, sleeve shows the song the peer plays, from its sleeved over SSH

web:
  port: 7737               # `backdrop web` listens on 127.0.0.1 here; a taken port falls back to a free one (docs/specs/web.md)

sync:                      # rating sync with another machine (docs/specs/sync.md)
  peer: null               # its SSH destination, passwordless; null for none
  interval_minutes: 5      # between syncs for its changes; one made here syncs within 15 s
  download_kept: true      # download the items kept there that have no file here
  min_free_gb: 10          # none while the inbox's disk has less free than this (0: no limit)
  downloads_per_hour: 30   # at most this many an hour (0: no limit), and 10 a sync
  command: backdrop sync --serve  # what the peer runs, in a login shell there

visualizer:                # see docs/specs/visualizer.md; checked at daemon start and on `backdrop visualizer reload`
  enabled: false
  engine: glava            # glava or sleeve (docs/specs/sleeve.md); also per instance
  projectm: {}             # for engine: projectm: fps, preset_duration, preset_path, start, next_on_song, min_rating, transparency, tint, blend, folders, traits, playlist, match_colors, pointer, scale, notify, args, command (docs/specs/visualizer.md)
  sleeve: {}               # for engine: sleeve: now, now_position, lyrics_align, lyrics_direction (vertical or horizontal; sleeve 0.97+), lyrics_words (fill, word, pop, underline or none; sleeve 0.67+), lyrics_word_ease (linear, ease-out, ease-in-out or steps; 0.69+), lyrics_word_effects (none, or any of pulse, ripple, wave, swell, spotlight, bounce, rise, trail; 0.77+), lyrics_area (or none: no lyrics; sleeve 0.54+), now_area, background (a color, cover, artist (sleeve 0.110+), or a veil from the wallpaper: auto, muted, neutral, rich, complement, adaptive, deep or gentle, each with a strength such as auto@0.5), lyrics_background (none, a color, cover or cover@0.6 behind the lyrics alone; sleeve 0.57+; artist or artist@0.6, sleeve 0.110+), cover (how a cover background is drawn: blurred, flow, swirl, sharp, slow-swirl, sunamu, sunamu-tinted, soft, soft-tinted, offset, vivid, sharp-tinted, collage, collage-tinted or duotone, and from sleeve 0.116.0 focus-pull, focus-trade, sharp-over-soft, sharp-in-haze, sharp-in-shadow, bokeh, focus-rim, focus-lens, focus-sweep, develop), style (sleeve's --art-*, --flow-*, --swirl-*, --lyrics-scrim* variables, 0.46+; the lyric text's --lyrics-scale, --lyrics-color and the like, 0.56+, where a color name may be wallpaper: a tint of the wallpaper's hue, worked out on each load; --lyrics-sung-color and --lyrics-sung-glow, 0.68+; --lyrics-current-color and --lyrics-word-color, -glow, -scale, -lift, 0.77+; --lyrics-background-* and --lyrics-art-*, 0.57+), map_below, no_sandbox, command
  monitors: all            # all, [names], or {name: true | false | {placement, rect}}
  module: bars             # bars, graph, radial, circle, wave, vu, halo (glava 1.42+), waterfall (1.58+)
  audio: pulseaudio        # pulseaudio or fifo
  source: auto             # GLava setsource: a sink or device, or the fifo path
  opacity: 0.8             # window opacity (_NET_WM_WINDOW_OPACITY), 0 to 1
  only_while_playing: false # stop the instances while the audio source is silent (audio: pulseaudio only); sleeve stays while a song plays. On in the built-in lyrics presets
  silence_grace: 10        # seconds of silence before they stop
  fade_ms: 400             # a preset switch fades the visualizer out and the new look in over this many ms; 0 cuts
  reference_height: 1440   # monitor height GLava's pixel sizes are meant for; they follow the window's height. null: exact pixels
  latency_ms: 30           # GLava's and projectM's capture latency (glava 1.14+ setlatency, else PULSE_LATENCY_MSEC); below ~22 it shrinks PipeWire's quantum and playback stutters. null: GLava's own
  wallpaper_dim: 0         # dim the wallpaper at least this far (0-100) while the visualizer has sound; 0 is off
  screenshots: true        # a screenshot of each preset after 30 s of it with sound, on a monitor no window covers (menu, web page)
  preset: null             # active preset at start; `backdrop visualizer preset` switches until the daemon restarts
  preset_elsewhere: null   # preset in place of a look with lyrics while a song plays on another device (silent here); see visualizer.md
  monitor_presets: {}      # a preset of its own per monitor at start, {HDMI-0: lyrics-stage}; see "A preset per monitor" in visualizer.md
  auto:
    rules: []              # the automatic preset's own rules, tried before the built-in ones (src/visualizer/autoRules.js):
                           #   - when: { view: screensaver, lyrics: true, prefer: cover, image: [grayscale] }
                           #     (also time: 22:00-06:00, or a list of ranges of the day)
                           #     preset: lyrics-sharp-duotone   (or a list, taken in turn: the next with each new song)
                           #     reason: a black and white cover
                           #   view screensaver|desktop (none: screensaver; the desktop keeps bars), lyrics true|false, prefer cover|wallpaper, image any of
                           #   grayscale, colorful, muted, dark, bright, mid; on/off and prefer are `backdrop visualizer auto|prefer`
    song_grace: 10         # seconds a different pick waits between songs (stopped, or lyrics still being looked for),
                           #   so the look holds while the next song loads; 0 switches at once
  wallpaper: true          # false: stop mpv while this look is active, for a preset that hides it
  presets: {}              # name: settings laid over the section (objects merge, lists replace); built-in: subtle,
                           #   bars, graph, radials, ring, wave, party, lyrics, lyrics-only, lyrics-side, lyrics-ticker, lyrics-veil, lyrics-blend,
                           #   lyrics-stage, lyrics-cover, lyrics-artist, artist-stage, artist-fade, -oval, -horizon, -photo, -portrait, -medallion, -ring, -ghost, -pane, -radials,
                           #   -swirl, lyrics-blurred-swirl, -swirl-tinted, -slow, -sunamu, -tinted, -soft,
                           #   -soft-tinted, -soft-tinted-strip, -offset, -vivid, -vivid-strip, lyrics-sharp-tinted, -tinted-strip,
                           #   -bright, -bright-tinted, -duotone, -duotone-strip, cover-radials, lyrics-now, -oval,
                           #   -frosted, -fade, -record, -depth, -crawl, -neon, -typed, -focus, -focus-pull, -focus-trade, -sharp-over-soft, -bokeh,
                           #   -focus-rim, -focus-sweep, -develop (src/visualizer/presets.js); cannot set enabled, preset, presets, screenshots or auto;
                           #   description: a line the menu and web page show
  instances: null          # [{name, engine, visible, sleeve, module, monitors, placement, rect, opacity, <module>, autogain, sound, defines, requests}];
                           #   the section's own instance settings are their defaults; list order = stacking order;
                           #   without it the section is one instance named main
  placement: {anchor: bottom, width: 100%, height: 25%, margin: 0}  # sizes in pixels or % of the monitor
  rect: null               # {x, y, width, height} relative to the monitor; overrides placement
  bars: {width: 20, gap: 1, outline: 0, amplify: 200, colors: ['#000000', '#33aacc'], gradient: 80, direction: inward, flip: false}
  graph: {}                # typed options of the other modules, written only when set (MODULE_OPTIONS in
  radial: {}               #   src/visualizer/settings.js); every module section is checked, unknown options
  circle: {}               #   rejected, but only the active module's is applied
  wave: {}
  vu: {}
  halo: {}
  waterfall: {}            #   the sound's history, scrolling: colors, scroll, flip, vertical, direction, draws, gain, floor, fade
  defines: {}              # raw #defines written into the module's .glsl, applied over the typed options
  requests: []             # raw GLava requests (-r), applied after backdrop's
  autogain: null           # {level: 0.6, attack, release}: glava 1.31 scales the sound so quiet and loud tracks fill the
                           #   window alike (level 0 to 1, 0 off; attack and release in seconds)
  sound: null              # {gravity_step, smooth_factor, avg_frames, mirror}: how glava follows the sound (its
                           #   setgravitystep, setsmoothfactor, setavgframes and setmirror); a change goes live
  glava: {shader_dir: auto, args: [], framerate: 0, load_framerate: 20}  # frame rates: 0 is glava's own, and no drop under load

power:                     # on battery (/sys/class/power_supply), lighten the display
  enabled: true
  images: true             # images only
  visualizer_off: true     # no visualizer
  poll_seconds: 30         # how often the battery is read, 5 to 3600

load:                      # see "System load" in docs/specs/main.md
  enabled: false
  window: 1                # the load average to read: 1, 5 or 15 minutes
  image_above: 1.5         # videos become images over this load per CPU (12 on 8 CPUs); null skips the step
  off_above: 3             # wallpaper and visualizer stop over this; must be above image_above; null skips it
  resume_ratio: 0.75       # recover under threshold x this
  sustain: 60              # time over a threshold before acting
  resume_after: 300        # time under it before each step back

screensaver:
  idle: false              # start by itself after idle_minutes without input (needs xprintidle); `backdrop screensaver` needs none of this
  idle_minutes: 10
  max_load: null           # with idle, only under this load per CPU (load.window); null for no limit
  preset: screensaver      # visualizer preset while on; screensaver-projectm adds projectM, null keeps the running one
  preset_without_lyrics: screensaver-instrumental  # the look while the song has no lyrics (sleeve says); null keeps preset
  next_on_song: true       # a media player starting another song (playerctl) changes the wallpaper on every monitor
  hide_pointer: true       # hide the mouse pointer while it runs (XFixes; back by itself if the daemon dies)
  hint: true               # notify "Escape to leave" on entering and when a key or the mouse is used (xprintidle)
  workspace: backdrop      # the empty i3 workspace to show; other outputs get backdrop-<output>
  on_enter: ['polybar-msg cmd hide']  # shell commands run on entering and leaving, in order in the background, each ended after 60 s
  on_leave: ['polybar-msg cmd show']
  # what it plays is its preset's `wallpaper` (a wallpaper preset, display.wallpapers): 3 star videos for the
  # built-in ones, or a list of streams

output:
  symbols: auto            # auto, nerd, unicode or ascii; auto is unicode on a UTF-8 terminal, else ascii
  progress_gradient: ['#00c8ff', '#a050ff']  # two or more #rrggbb stops for progress bars
```

Colors, symbols, media icons and `~` for the home directory appear only when output goes to a terminal;
piped output stays plain with full paths. `NO_COLOR` turns colors off and `FORCE_COLOR` turns them on for
pipes. Nerd Font glyphs cannot be detected, so `nerd` must be chosen explicitly, in the config or with the
`BACKDROP_SYMBOLS` environment variable, which overrides `output.symbols` (e.g. only in a Nerd Font terminal).

Other sources go under `sources.<name>` with their own credentials; unknown keys are preserved.

## Per-machine settings

One file can serve several machines (a dotfiles repository tracks it): `hosts` maps a hostname to settings laid over
the rest of the file on that machine alone, deep merged as the file is over the defaults. A machine matches its
hostname, else its short name (`minerva` for `minerva.lan`); other machines' sections change nothing there.

```yaml
display:
  smooth: true
hosts:
  minerva:              # the desktop smooths on its NVIDIA card
    display:
      smooth_gpu: 0
  charon:               # the laptop has its copies made by the desktop
    offload:
      hosts: [minerva]
```

Unknown keys are reported in every section. A bad value fails the load only on the machine it applies to; the
others warn of it (`On charon (hosts.charon): ...`). `hosts` is not allowed inside a machine's section. A change
through `setInFile` (the menu, the web Config page) goes to this machine's section when that sets the key or a value
above it, and to the shared settings otherwise; a reset removes the key from both. The web Config page marks a value
from this machine's section with `<host> only`.

## Paths

`paths` is not written to a new file; each entry defaults to an XDG location and can be overridden
individually:

| Key | Default |
| --- | --- |
| `database` | `$XDG_DATA_HOME/backdrop/backdrop.db` |
| `logfile` | `$XDG_DATA_HOME/backdrop/backdrop.log` |
| `media` | `$XDG_DATA_HOME/backdrop/media` |
| `trash` | `$XDG_DATA_HOME/backdrop/trash` |
| `inbox` | `$XDG_DATA_HOME/backdrop/inbox` (unrated downloads; under the cache before 2.67.0) |
| `thumbnails` | `$XDG_CACHE_HOME/backdrop/thumbnails` |
| `bounce` | `$XDG_CACHE_HOME/backdrop/bounce` (reversed copies) |
| `smooth` | `$XDG_CACHE_HOME/backdrop/smooth` (smoothed copies, and their reversed copies) |
| `worker` | `$XDG_CACHE_HOME/backdrop/worker` (sources and copies of `backdrop worker` jobs for other machines) |
| `runtime` | `$XDG_RUNTIME_DIR/backdrop`, or `$TMPDIR/backdrop-<uid>` without it |

Paths and `library.import_dirs` expand a leading `~`, `$VAR` and `${VAR}`; unknown variables are left as-is. A relative path is relative to the config file's folder, not the working directory.

## Saving

The first run creates the config file from the user defaults. After that backdrop changes single keys in it and
nothing else: `ConfigManager.setInFile()` writes one through `spliceYaml` and `removeInFile()` takes one out, both
keeping every comment and the file's layout. They serve the menu (saved presets), the key for the info label, the web Config page,
`backdrop visualizer label` and `backdrop encodes gate`, and the daemon's one conversion of load thresholds from before
they were per CPU. `set()` changes the loaded config in memory only. Environment credentials and derived paths never end
up on disk.
