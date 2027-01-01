# backdrop Specification

backdrop is a wallpaper and screensaver manager for X11. It collects images and videos from free
sources that have a public API (Pexels first) and from local folders, lets the user rate them, and
displays them as wallpaper and screensaver through mpv controlled over IPC sockets.

Detailed specs: [config.md](config.md), [database.md](database.md), [sources.md](sources.md),
[visualizer.md](visualizer.md) (the GLava music visualizer), [json.md](json.md) (`--json` output). The pre-rename command behavior is
in [legacy-pexels-cli.md](legacy-pexels-cli.md) as reference for porting. Open work is tracked in `TODO.md`.

## Decisions

| Area | Decision |
| --- | --- |
| Display server | X11 only, via xwinwrap + mpv; Wayland is out of scope |
| Display control | mpv JSON IPC, one socket per monitor in the runtime dir; no external hooks |
| Sources | Only sites with a public API; no scraping (excludes MoeWalls, wallsflow.com) |
| Database | `node:sqlite` (built in from Node 22.13; `engines` in `package.json` asks for more); new schema, no migration from pexels-cli data |
| Item state | Status (`new`/`kept`/`skipped`) lives in the database, files stay in one folder per kind |
| Skipped files | Moved to a trash folder and purged after `library.trash_days` (default 30) |
| Local imports | Copied (originals untouched), pre-approved: status `kept`, rating `library.default_import_rating` (default 2), named `local-<n>.<ext>` with numbers never reused; rescanned on every daemon start |
| Minimum quality | Nothing below `library.min_width` x `library.min_height` (1024x768, either orientation) enters the library; media below the current monitor is kept but never shown |
| Resolution | Never upscale: only media at least as large as the target monitor is selected, unless `display.allow_upscale` |
| Playback speed | One speed per video, independent of monitor orientation, applied on every play |
| Bounce | `display.video_loop: bounce`, or `backdrop bounce` per item, plays a video to its end, backwards to its start and forwards again, from a reversed copy made in the background |
| One monitor off | `backdrop stop -m MONITOR` leaves a monitor to the desktop, wallpaper and visualizer (the daemon's `monitorsOff`, the manager's `setMonitorsOff`), through part switches, presets and the screensaver, until `start -m` or the daemon exits; `restart` carries it (`--monitors-off`), and state.json lists it in `monitors_off` (2026-12-12) |
| System load | The `load` section lightens the display under load; the chosen mode and parts stay the user's and return when it ends |
| Screensaver streams | YouTube and other links are a wallpaper preset of streams in `display.wallpapers`, not in the media library; the screensaver's preset names it |

## System load

With `load.enabled`, the daemon reads the load average per CPU (divided by `os.availableParallelism()`, as the bounce
and smoothing gates do, so one config means the same on 4 cores and on 32; absolute values before 3.0.0) every 15 s
(`src/display/LoadGovernor.js`) and moves between
`normal`, `image` and `off` (`src/display/daemon/LoadShedding.js`). Load has to stay over a threshold for `sustain` before the
level drops, and under threshold x `resume_ratio` for `resume_after` before it recovers, one step at a time. A daemon
starting under load applies the level at once. Linux load averages count tasks waiting on disk as well as on the CPU.

- `image`: the `mode_hold` setting holds the mode in force; `backdrop mode` still records a choice, which applies when the hold
  ends. A monitor with no eligible images keeps its video. In image mode this level changes nothing visible.
- `off`: wallpapers and visualizers stop and the daemon keeps running. `daemon.wallpaper` and the visualizer's enabled state are
  untouched, so a part turned off by hand stays off afterwards, and `start --wallpaper` during it takes effect when it ends.

A sleeve instance's `cover` background becomes a dark color at `image` too: load averages do not count GPU time, and a moving cover can take a sixth of the render engine.

Screensaver mode (`backdrop screensaver`, `src/display/daemon/Screensaver.js`) belongs to the daemon: an empty i3 workspace per output, `on_enter` (polybar hidden by default), `screensaver.preset`, and the i3 binding mode `screensaver` from the user's i3 config, the only way to catch Escape with no window focused. It ends only when asked, so opening a rating menu cannot end it (a desktop notification says so when it ends, unless `display.notify: off`). While it runs the pointer is hidden (`hide_pointer`, XFixes on a connection the daemon holds, so the X server shows it again if the daemon dies), and with `hint` a notification says "Escape to leave" on entering and when a key or the mouse is used (the idle time `xprintidle` reports, read every second, falls), at most once every 20 s, and menus do not switch workspace while it is on. What it changed is kept in `screensaver.json` in the runtime dir, so a crashed daemon's next start or `screensaver off` puts the desktop back. `screensaver.idle` starts it after `idle_minutes` without input (`xprintidle`, checked every 15 s), under `max_load`. While it runs, another song moves every monitor to its next item, with `screensaver.next_on_song` (on by default): the song as sleeved names it, through the daemon's `NowPlaying` (used as `screensaver` while on; a change of its key after the first is a new song), so MPD counts, a browser tab playing does not, and with the audio relay the other machine's songs do (until 3.56.2 `playerctl --follow` did this, reacting to any MPRIS player and missing MPD). It follows sleeved too (its `lyrics` messages, `hasLyrics` in `src/visualizer/sleeved.js`): while the song has no lyrics (the lookup ended with none, marked instrumental, nothing playing, or no sleeved) it shows `screensaver.preset_without_lyrics` (`screensaver-instrumental`) instead of `preset`, switching only on a finished lookup, and waiting up to 0.5 s on entering so the first look is the right one. Both presets are the screensaver's alone: while it is off, no preset switch picks them, and the colors turn on across a switch between them.

The screensaver follows the same levels: images only at `image` (a wallpaper preset of streams gives way to the library's images), and a blank screen at `off`, where it stays on with its empty workspace up until the load drops and its look comes back (decided 2026-12-04), rather than ending as Escape would.

## Layout

| Purpose | Default location |
| --- | --- |
| Config | `$XDG_CONFIG_HOME/backdrop/config.yaml` |
| Database | `$XDG_DATA_HOME/backdrop/backdrop.db` |
| Log | `$XDG_DATA_HOME/backdrop/backdrop.log` |
| Library files | `$XDG_DATA_HOME/backdrop/media/` |
| Trash | `$XDG_DATA_HOME/backdrop/trash/` |
| Unreviewed downloads | `$XDG_DATA_HOME/backdrop/inbox/` (before 2.67.0 in `$XDG_CACHE_HOME`; moved at the first start without a daemon running) |
| mpv sockets, PID file | `$XDG_RUNTIME_DIR/backdrop/` (mode 0700) |

## Display

`backdrop daemon` (foreground) or `backdrop start` (background) launches one
`xwinwrap -g <geometry> -- mpv -wid WID --no-config --input-ipc-server=<runtime>/<output>.sock ...` per active
monitor (`xrandr --current`, filtered by `display.monitors`) and writes `state.json` (pid, monitors,
sockets) to the runtime dir. mpv runs with `--no-config` because a personal mpv.conf (ontop, fullscreen, its own
IPC socket) would break a wallpaper.

- **Modes:** `video` (videos and GIFs, each looping until `next`) or `image` (slideshow every
  `display.image_duration` seconds). Only one mode plays at a time, on all monitors. `backdrop mode` toggles,
  `backdrop mode video|image` sets it; the mode is stored in the database and survives restarts.
- **Looks** (`src/library/measure.js`, schema v19 `measures`): each item is measured once: brightness, contrast, the share that is dark, color,
  detail, symmetry (v20), main colors and, for a video, how much and how unevenly it moves and how often it flashes (v22), by the same formulas as milkglass's analysis of projectM's presets. A
  video is read at three points from the keyframe before each (1.5 to 3 s of CPU), the middle one for two seconds. Imports and downloads measure new items, `rescan` the rest at once,
  and the daemon (`daemon/Measuring.js`) one every 15 s while the 1-minute load per CPU is under 0.5; skipped items too.
- **Named looks** (`src/library/looks.js`): a few conditions under one word, built in (`dark`, `quiet`, `symmetric`, `night`, `calm`, `flashing`, ...) or the
  user's own (`library.looks`, which the web Library page saves and deletes, `LooksService`). Each is a tag with origin `look` (`look:dark`) on every item that
  meets all of them, so every tag filter takes it: `next --tag look:dark`, the playlist, the lists, the menu, the web page and wallpaper presets.
  Every start compares the looks with those the tags were made by (`setLooks`) and tags the library again when they differ.
  **Conditions** (`src/library/where.js`: `--where`, `where` in the wallpaper presets and the schedule) filter by the numbers themselves
  (`brightness<0.3`, `motion=0.002..0.01`) and by how much of the picture a color covers (`dark blue + dark green>30%`). Colors are told in
  OKLCH (`src/library/colors.js`), where one lightness looks as light in every hue: each pixel falls into a cell by hue, lightness and chroma, the cells'
  shares are kept (schema v21), and a word (`blue`, `dark`, `pastel`) is a set of cells, so words can change without measuring again. Keywords and the stats' top tags leave them out.
- **Playlist filter:** `backdrop playlist --tag/--query/--keywords/--where/--min-rating` narrows every monitor's playlist to the matching
  items (tags and keywords all match, queries any, as in the lists), stored in the database (`playlist_filter`) until
  `--clear`. It applies inside `eligibleMedia` (`playlistMatch`), so loads, syncs after a rating and reshuffles all
  follow it; a filter matching no playable item at all is refused. Where it leaves a monitor nothing for its mode and
  size, that monitor plays every eligible item, and the daemon notifies once (`notePlaylistFallback`); `status`, the
  menu's status and the web Now page show the filter. The menu's `t` makes one of the 20 most used tags the filter, or
  clears it; the web Library page's "Play these as the playlist" sets its filters (a kind switches the mode), and the Now page clears it. `next --tag` then jumps within the filtered playlist.
- **Saved playlists** (`src/services/PlaylistService.js`, 2027-01-01): `backdrop playlist --save NAME` keeps filters as a wallpaper preset in
  `display.wallpapers`, so a visualizer preset can name them too; `backdrop playlist NAME`, the menu's `t` and the web Library page play one. They are
  filters, not lists: a download that matches joins. The filter in force carries the `name`, and the daemon follows a change of that preset in the config
  (`WallpaperPresets.followPlaylist`). Its durations count only under a visualizer preset. Ones of streams are not playlists.
- **Playlist:** shuffled eligible media (status `new` or `kept`, downloaded, at least the monitor's size), loaded
  with one `loadfile` per item (since 2.42.0; before, an `<output>.m3u` and `loadlist`), so each oversized image
  carries its own prescale. The item last shown in the mode on that monitor goes first, so
  startup and toggling back resume it. mpv loops the playlist, and the daemon reshuffles it each time playback
  wraps from the last entry to the first (keeping the playing entry first), so no two passes repeat an order.
- **History:** the daemon records each item a monitor shows in `plays` (schema v13: media, monitor, start, and
  how long it stayed once the next load, a stop or an exit ends it; `Daemon.recordPlay`), keeping the newest 5000.
  `backdrop history [-m MONITOR] [-n N] [--json]` lists them newest first with the rating; the menu's history page
  (r in the playlist menu, t) shows the monitor's, each item once, and plays one again there; the web Library's `played` sort orders by them.
- **Rating from the notification:** with `display.notify_actions` (on by default) the notification for what a
  monitor plays has Keep and Skip buttons. notify-send waits for them, so it runs in `backdrop notify-wait`
  (hidden), started detached, which hands back the notification's id and stays until the notification closes; Keep
  rates the item 1 and Skip skips it, on the monitor it was shown for and only while that item still plays there
  (`expect`). The waiter's pid and start time are kept per monitor (`notify_waiter:<monitor>`), and the next
  notification there ends it first, since a replaced notification keeps its id and a press would reach both.
- **Battery:** the `power` section (on by default; a machine with no system battery is never on it) reads
  `/sys/class/power_supply` every `poll_seconds` (`daemon/Power.js`): while a system battery discharges with no
  mains or USB supply online (a wireless mouse's battery, scope Device, does not count), it holds images
  (`power.images`) and stops the visualizer (`power.visualizer_off`), as the load's levels do and alongside them
  (`Daemon.syncHolds`: images while either asks, the visualizer suspended while either does), until back on AC. No video is reversed or smoothed here meanwhile
  (`holdsEncodes`; one being made stops and goes on later), unless `backdrop encodes force` asked; an offload host
  still makes them. `backdrop status` says what waits for it.
- **Schedule:** `display.schedule` lists playlist filters by time of day (`- { time: 21:00-06:00, filter: 'tag:dark' }`,
  the filter as `tag:`, `query:` and `keywords:` terms, a value with spaces in double quotes, read by
  `src/library/filterText.js`; or as `tag`, `query` and `keywords` keys, as `backdrop playlist` takes them, which add to
  the filter's terms). The daemon (`daemon/Schedule.js`) keeps the
  first rule whose time holds now in the database (`schedule_filter`, tagged with its pid), and at each start or end
  of a rule's time loads the playlists again. It goes over `backdrop playlist`'s filter, which returns once the rule's
  time ends; a wallpaper preset goes over both. `status` shows it.
- **Rating weights:** `display.rating_weights` (`{ new: 1, 1: 1, 2: 2, 3: 3 }`; off, once each, unless set) has
  each pass hold an item that many times by its latest rating, the copies spread evenly over the pass and never
  two in a row where another order allows (`spreadOrder`). The first load orders the playlist so; at each wrap the
  daemon arranges mpv's playlist into a new weighted pass itself (`arrangeCycle`: entries moved by id, copies
  loaded or removed) in place of mpv's shuffle, so a rating changed meanwhile counts from the next pass.
- **Order:** `next`, `skip`, `go-next` and `keep --next` advance through the shuffled playlist, which is
  already random, so the daemon's preview of the next entry is ready and nothing repeats within a pass.
  `display.order` (`random`, the default, or `shuffle`) and `--random`/`--no-random` decide only how a
  filtered `next` picks among matching entries: any of those still ahead in this pass, or the next one in
  playlist order. The pick is moved to just after the playing entry before advancing, so `prev` returns to it.
- **Hangs:** a health check every 30 s asks each mpv for its pid; two missed in a row kill it, and the usual restart
  resumes the item. A second hang on the same item drops it from every monitor's playlist until the daemon restarts,
  with a notification (`Daemon.onHung`, `state.json` `dropped`), so a file mpv cannot decode does not hang it forever.
- **Per file:** the daemon observes mpv's `path`; on each change it records the item as last shown, sets mpv's
  `contrast` to minus the item's stored dim (always, since mpv keeps it across files) and, for videos, sets
  `speed` to the stored value.
- **Fades:** with `display.fade_ms` (600; 0 cuts) a switch goes through black on mpv's `brightness`, apart from the
  dim's `contrast` (`daemon/WallpaperFade.js`). A load steps brightness up from where it is, so only an item that
  faded out fades in. The daemon times the fade out half the fade before an item's planned end (`plannedPlay` from
  the limits `applyLimits` sets, so a speed change times it again), waiting while mpv is paused, and brings the
  brightness back should nothing load. `next` and `prev` fade out on the CLI's side before they switch
  (`fadeOutBeforeSwitch`); the daemon's own switches (a bounce's, the screensaver's) cut.
- **Evening out** (`display.even_out`, 0 to 100, off by default; `src/display/evening.js`): each wallpaper goes toward brightness 0.35 and color 0.25
  by its measured numbers (Looks), as mpv's `gamma`, which `contrast` (the dims) and `brightness` (the fades) leave free, and `saturation`, which mpv has only for
  YUV pictures (not PNG or GIF). The exponent stays within 0.55 to 2.4, so the extremes come closer without washing out. An item not measured yet is measured when
  it shows. The veil and the colors picked from the wallpaper are worked out from its sample at that level (`levelSample`, which matches what mpv draws).
  projectM presets are evened out by milkglass itself (`even`, 0.14), which looks at what it draws four times a second: a preset's analysis, of made-up music, can
  be far from what a song makes of it. An older one (0.13) gets `level` by the `numbers` of its `preset` event, as drawn when not analyzed. A stream is left as it is.
  The cover or artist's picture a sleeve page draws is evened out by `coverLevel.js`: each look (`SLEEVE_COVERS`) goes toward what it shows of a middling cover
  (0.35), not toward one brightness for all, so the looks stay apart. What a look shows of a cover this bright was measured in sleeve's page over nine covers
  (2027-01-01: `sharp` went from 0.05-0.66 to 0.06-0.28), and is set through `--art-dim`, `--art-opacity` and `--swirl-brightness`, which sleeve fades with the
  cover. The looks of two sharp copies (`collage`, `duotone`, `sharp-tinted`) are even by themselves and left alone. `daemon/CoverLevels.js` knows how bright the
  song's cover is (sleeve's `cover` message, or the sample taken for the automatic preset) and samples the artist's picture, which sleeved keeps for the song.
- **Night dim:** `display.night_dim` (`{ time: 22:00-06:00, dim: 30 }`, null by default) is one more dim in
  `Dims.shownDim`'s maximum with the item's and the music dim; `Dims.scheduleNight` keeps a timer for its next start or
  end, which fades every wallpaper to its dim (`applyDims`), and a saved change sets it again.
- **Image motion:** with `display.image_motion` (drift, zoom-in, zoom-out; none by default) each image pans and zooms
  slowly over its display time. `share/mpv/backdrop-motion.lua`, loaded into every wallpaper's mpv with `--script` (which
  `--no-config` leaves working) and its settings in `--script-opts`, eases `video-zoom` and `video-pan-x/y` 30 times a
  second inside mpv, so no IPC runs per step; it pans only as far as the zoom leaves room (`(1 - 1/scale) / 2` of the
  scaled picture), so no edge shows, and leaves videos alone (`current-tracks/video/image`). A saved change reaches each
  mpv as `script-message backdrop-motion <mode> <zoom>` (`Daemon.applyMotion`), starting the image showing over.
- **Commands:** `next`, `prev`, `current`, `speed <0.8|+0.1|-0.1|reset>`, `dim <0-100|+10|-10|reset>` connect to
  the socket of the monitor under the pointer (`xdotool getmouselocation`), or `--monitor <name>`. `speed` and
  `dim` apply immediately and are saved per item. Every command that switches what plays (`next`, `prev`, `skip`,
  `go-next`, `keep --next`, `mode`) prints the new item on the target monitor, read from the entry mpv marks
  current, so it shows before the file finishes loading. `--line` prints it as one aligned line instead.
- **Bounce:** a bouncing video loads as one EDL URL, `edl://<video>;<reversed copy>` (`src/display/bounce.js`),
  so `loop-file` and the video duration work on the pair at twice the length; code that compares mpv's paths
  with the library's reads them through `entryPath`. The copy (`src/library/reverse.js`, in `paths.bounce`,
  `~/.cache/backdrop/bounce/<sha256>.mp4`, named for the item's content) is made by the daemon (`daemon/Bounce.js`) when the item first plays and
  for the next playlist entry, one at a time at nice 19 and only at the normal load level: the video is reversed
  in chunks of about 256 MiB of raw frames each, cut by frame count and holding the video stream alone, with VAAPI or else libx264, or NVENC and else libx264 where NVIDIA's
  driver is loaded, whose VAAPI cannot encode (`defaultEncoders`; NVENC needs the driver's persistence mode, without
  which each ffmpeg spends about 19 s starting CUDA, so libx264 goes alone while `nvidia-smi` reports it off, and
  `backdrop doctor` warns), and the chunks are joined without
  encoding again; the joined copy is probed and kept only if it holds every frame joined. Once a copy is ready the item's entries are swapped for the URL. The playing one switches about
  100 ms before the end of its pass, where mpv would loop anyway (`loadfile <url> insert-next`, `playlist-next`,
  then the old entry removed), carrying its play time into the video duration; when the duration leaves no room for
  a whole bounce it waits for its next play. Purging the item deletes its copy; a replaced file (download
  --upgrade) has a new sha256, so its old copy belongs to no item and is deleted, and it is reversed again. After each encode, on start and when the setting or an item's bounce changes, the
  daemon deletes copies of items that are gone, skipped or no longer bounce, then, until the rest fit in
  `display.bounce_cache_gb`, those of the lowest-rated items, the newest copy first. Every video plays once per
  pass of the reshuffled playlist, so deleting the least recently played would remove each copy just before its
  next use; keeping the oldest keeps a set that is used again every pass. Copies playing now, and one just made for
  the next item, stay. Deleted copies' entries go back to the plain file, since mpv would fail to load the URL and
  drop the entry. `doctor` shows the cache's size against the limit and the encodes today and yesterday (counted
  in the `bounce_encodes` setting).
- **Smoothing:** with `display.smooth`, a slowed video that stutters (speed below 1, fewer than `smooth_below` frames a second at
  that speed, 20 by default) gets a copy with the frames in between made by RIFE (`rife-ncnn-vulkan` on the GPU through Vulkan,
  `src/library/smooth.js`): the frame rate times the whole factor that reaches `smooth_fps` at the item's speed
  (within 1%), at the size that covers the largest monitor, in `paths.smooth` as `<sha256>@<speed>.mp4`, so a speed
  change leaves it unwanted. It is made in two-second chunks (ffmpeg to PNG, RIFE, encoded as reversed copies are, the
  frame shared across a join interpolated with the chunk before), then joined. Finished chunks are kept in
  `<sha256>@<speed>.smooth.work` with a `job.json` (source size and modification time, copy size, factor, chunk length,
  encoder), so a job stopped by the load or a restart carries on from its first missing chunk when that matches, and
  starts afresh when it does not; such items go first in the backlog. The daemon (`daemon/Smooth.js`) makes
  one at a time at the normal load level, the items playing and next first, then every other slowed video, highest
  rated first; a bouncing item also gets the copy's reversed copy. It plays through an EDL URL that carries the
  library path as a tag (`edl://!global_tags,backdrop_path=...`), which `entryPath` reads. Until its copy is ready,
  a slowed video plays with mpv's frame blending (`smooth_blend`: `interpolation` with `video-sync=display-resample`),
  which is off for everything else. A copy made before (under another `smooth_below`) stays while the video shows
  fewer than `smooth_fps` frames a second. Copies of items gone, skipped, at another speed or no longer slowed are deleted;
  then, after each copy, on start and when a smooth setting or an item's speed changes, until the rest fit in
  `display.smooth_cache_gb`, an item's copies (forward and reversed together) of the lowest-rated items, the newest
  first, as for the bounce cache. Copies playing now, and one just made, stay. Copies for the items playing and next
  are always made, but the backlog starts a job only while the cache has room for another of the average size so
  far: a copy made into a full cache would be deleted again, hours of GPU for nothing. What the backlog skips is
  queued again at the next start or smooth setting change. `doctor` shows the cache's size against the limit.
  Each copy's size is recorded beside it (`<sha256>@<speed>.json`, written after the copy; copies without one are
  probed on start). `playUrl` takes the monitors an item loads on and plays the copy only when it covers what they
  need (`smoothSize`), so a copy never shows below the original's resolution; the queue counts a copy done only when
  it covers every monitor, so a larger monitor (hotplug queues the backlog again) gets a larger copy. Copies of a
  replaced file (`download --upgrade`) belong to no item and are deleted by both prunes, which then check every
  entry; the upgrade sends an `item` control request so both copies are made again first. `backdrop copies` lists
  copies that are unwanted, too small or unsized
  (`src/library/copies.js`), and `--sync` sends `{ copies: true }`: Bounce's `resync` prunes and reverses the
  removed items that still bounce, Smooth's records missing sizes and reconfigures.
  Copies are named for content rather than the item's id so that they mean the same video in any library, which
  lets another machine make them. Versions before 2.87 named them `<id>...`; on start the daemon
  renames those (`renameIdCopies`, `src/library/copies.js`), deleting what those versions would have: copies of
  items gone or without their file, and forward copies older than the item's file.
  On the Iris Xe this was measured at about one interpolated 1080p frame a second, with no dropped wallpaper frames.
- **Hotplug:** the daemon reads the layout (`xrandr --current`) on each of i3's output events
  (`i3-msg -t subscribe -m '["output","tick"]'`, `src/display/outputWatcher.js`), and otherwise once a minute; without
  live events (another window manager, i3 restarting) it polls every 5 seconds instead. A plain `xrandr --current`
  has X report what it knows; listing monitors instead would have it read every EDID again, which blocks it. It starts, stops or respawns
  per-monitor instances when outputs appear, disappear or change geometry. An empty or failed read keeps the
  current layout; a configured monitor that is unplugged is picked up again when it returns.
- **Rating:** `keep [1-3]` and `skip` use the same monitor targeting. Keep moves inbox files into `media/`
  and changes the current rating; skip removes every playlist reference before moving the file to trash,
  advancing monitors playing it. `undo` works across CLI invocations, deletes the latest rating and restores
  its exact previous path. Moving a kept file refreshes affected playlists and restarts that file from its
  beginning. Re-rating a file already in `media/` does not restart it. `go-next` checks the item is rated and
  advances the target monitor.
- **Removal:** `remove <id>` or `remove --current [--monitor <name>]` removes every occurrence of the item
  from all running playlists before deleting its file and database row. Removing a playing entry advances
  mpv; an empty playlist becomes idle. Import records and original source files remain, so unchanged
  originals are not imported again. Removal by ID also works without a running daemon.
- **Files gone:** an entry that fails to load leaves the playlist. When the last one goes, as when the library's disk is
  away, `daemon/FileRetry.js` notifies once and loads the playlist again as soon as the folder is there, looking after
  30 s and then at growing intervals up to 10 minutes, until something plays.
- **Supervision:** an mpv that exits is relaunched after 1s, at most 5 times a minute per monitor; giving up
  notifies. One with media to show that opens no file within 15s of starting is killed and relaunched the same way,
  as is one that opened a file but set up no video output (`vo-configured`); when the relaunched one draws nothing
  either, it is left running and a notification says so.
  xwinwrap's and mpv's output (mpv at `--msg-level=all=warn`) is piped to the daemon, which keeps the last 20 lines
  in memory (`src/display/outputTail.js`) and logs them with an exit. `stop` sends
  `quit`, then SIGTERM to each xwinwrap process group, SIGKILL after 2s, and removes sockets, playlists and state.

## Architecture

- `src/index.js` - `BackdropApp`: loads config, creates directories, opens the logger and database, registers commands.
- `src/config/ConfigManager.js` - YAML config with XDG defaults, deep merge, path expansion, env credentials.
- `src/database/DatabaseManager.js` - synchronous `node:sqlite` access; owns status transitions and rating history.
- `src/display/` - `MpvClient` (JSON IPC), `Monitors` (xrandr/xdotool), `Playlist` (modes, eligibility, loading),
  `Daemon` (process supervision), `DisplayControl` (CLI side of the socket commands).
- `src/sources/` - normalized `Source` contract and registry, with Pexels as the first adapter.
- `src/commands/` - all commands are ported to the new layer and registered; the old shell-hook command is removed.

## Item lifecycle

1. A source search records a `searches` row and upserts each result into `media` (status `new`, no `path`)
   with its download `variants`.
2. Download picks the smallest variant that meets the largest monitor and stores the file in the inbox,
   setting `path`, `sha256` and probed dimensions.
3. Rating: `keep N` (1-3) sets status `kept` and moves the file into `media/`; `skip` (rating 0) sets
   `skipped` and moves it to trash. `undo` deletes the latest rating, restores the previous status, and
   moves the file back.
4. Trash purge (`backdrop purge [--dry-run]`, and in the daemon at start and every 24 hours) deletes trash
   files whose skipped status is older than `trash_days`; `0` disables it. The media row and ratings stay
   with `path` set to null, so searches do not offer the item again and its skip can no longer be undone.
   Only files inside `trash/` are deleted.
5. Local import (`backdrop import [dirs...]`, and on every daemon start for `library.import_dirs`):
   - Walks the directories recursively, skipping hidden paths, non-media extensions and backdrop's own
     `media/` and `trash/`.
   - Skips files whose size and mtime match the last attempt (`imported_files`), so rescans only stat files,
     except three kinds checked again (`Importer.recheck`, reusing the recorded hash): an unsupported file probed
     with another FFmpeg than this run's (`ffprobe -version`, recorded per file since schema v11; one recorded
     before counts as another), so an upgrade that can read it (animated WebP with FFmpeg 8) imports it by itself;
     a too_small file whose recorded size the library's minimum now lets in; and with `import --retry`, every
     unsupported, too_small or failed one.
   - Hashes the rest (SHA-256); known content is recorded as a duplicate.
   - Probes with ffprobe for kind (image, gif, video), dimensions (rotation-corrected) and duration; files
     without a picture are unsupported, files below the minimum are too_small.
   - Copies the file to `media/local-<n>.<ext>` and adds the media row plus a `default_import_rating`
     rating in one transaction.
   - Every outcome is recorded per source path, so deleting an item from the library does not bring it
     back on the next scan. The daemon runs the scan in the background after playback starts and
     appends new items to running playlists with `append-play`.
