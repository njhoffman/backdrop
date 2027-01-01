# AGENTS.md

Guidance for coding agents (Claude Code, Codex and others) working in this repository.

## Project

backdrop (formerly pexels-cli): an X11 wallpaper and screensaver manager that collects media from
API-based sources and local folders and displays it through mpv IPC sockets. It is mid-rewrite: the
config, database, display, local import and legacy commands have been ported. The first source adapter
is Pexels; more sources and screensaver playlists remain. Design decisions are in `docs/specs/main.md`;
the roadmap is `TODO.md`.

## Development Commands

```bash
npm test                 # Mocha, test/**/*.test.js (spec reporter, ~840 lines)
npm run test:brief       # same run with the dot reporter (~30 lines); agents use this
npx mocha test/display/Playlist.test.js  # one file while iterating
node src/index.js --help # run the CLI
npm run man              # write share/man again after changing commands, options or config keys
npm link                 # install the `backdrop` binary globally
just install             # what deploy runs: npm ci, ~/.local/bin/backdrop -> src/index.js, then `backdrop restart --if-stale`
```

To run the CLI without touching your real config or data, point the XDG variables at a scratch
directory: `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_RUNTIME_DIR`. Keep `XDG_RUNTIME_DIR`
short: mpv socket paths must fit in 107 bytes. `test/helpers/setup.js` does this for the whole test run (removed
afterwards), and `makeConfig()` in `test/helpers/fakes.js` points `paths.runtime`
at a missing directory, so a test never reaches a running daemon; tests that need state set their own. It also unsets `DISPLAY`, as in CI. `test/display/mpv.integration.test.js` runs a headless mpv
and is skipped when mpv or ffmpeg is missing. `test/commands/menu.integration.test.js` draws the menus with real rofi on its own Xvfb
(skipped without Xvfb, rofi, xdotool or ImageMagick's `import`); `test/display/hotplug.integration.test.js` changes the resolution of an Xephyr nested in Xvfb under a real daemon
(add and remove cannot be simulated there), and `test/display/stacking.integration.test.js` runs
a real daemon there with a stand-in visualizer window (Daemon's `createVisualizer` option), since GLava opens no
window under Xvfb; `test/display/placement.integration.test.js` starts one over a screen-sized stand-in window, which
xwinwrap parents into, to check the daemon moves the wallpaper back to the root. Which of these can run is decided by `canRun(group, commands)` (`test/helpers/require.js`); `BACKDROP_REQUIRE=mpv,rofi,...` makes a group that cannot run fail a test, as CI
does for all but milkglass and GLava. `test/web/pages.browser.test.js` loads every web page in headless Chrome through `playwright-core` (a devDependency
that downloads no browser) against stand-in services, failing on any script error, failed request or content security
policy violation; it is skipped without Chrome or Chromium installed. Its Chrome gets a missing D-Bus address, since a desktop bus slow to answer stalls `newPage()`, which has no timeout. `test/sources/pexels.live.test.js` calls the real Pexels API only with `BACKDROP_LIVE_TESTS=1` and
`PEXELS_API` set (three requests); routine runs skip it.

Requires Node.js 22.22.2+, 24.15+ or 26+ (`@inquirer/prompts` 10; the built-in `node:sqlite` needs 22.13).

## Workflow

- Run the tests before every commit; routine tests stay offline and never touch the user's XDG data.
- `--help` follows help-format v1 (the user's layout for all their tools): `src/utils/help.js` lays it out from the
  command tree, and `src/utils/helpText.js` holds what the tree cannot give, per command: the line-1 summary (at most 70
  characters, no final period; also the completion description and the man page line), description, usage forms,
  sub-action words (Commands), operands (Arguments), 1 to 5 examples and see also. A new command needs an entry
  there, and a new switch a `<PLACEHOLDER>` in capitals with its values and default last in parentheses;
  `test/utils/help.test.js` runs every command's help and times it. Help loads no config or database (`asksForHelp`).
  Completion data: every fixed value the completions offer (switch values, operand words; `valueSpecs` in
  `src/utils/helpTopics.js`) has a one-line summary, from `VALUE_HELP` in `helpText.js` or the row of its command's
  Commands or Arguments table naming it, shown in zsh's list, and a page, `backdrop help VALUE`, made from every switch
  or operand taking it (`TOPIC_HELP` gives the summary of a word with several meanings, and examples where the made
  ones are not whole commands); `test/utils/helpTopics.test.js` fails on a value without either. An operand whose
  words depend on the action before it has a `{ by: { ACTION: spec } }` spec (`visualizer:name`), or `'ACTION WORD'` for both words before it.
- The man pages (`share/man`) are generated from the command tree and the config schema by `src/utils/manpage.js`
  (`backdrop man 1|5`, hidden); `test/utils/manpage.test.js` fails until `npm run man` writes them again after a
  change to a command, option, config key or the version; it also writes README's usage block from the examples.
  Prose that the code cannot give lives in that file.
- Keep tool output small, it all lands in the context: run `npm run test:brief` (failures still print in
  full) or one file with `npx mocha <file>`, never the spec run; pipe long commands through `tail`/`grep`;
  read `TODO.md` (60 KB), `CHANGELOG.md` (30 KB) and large sources such as `test/display/Daemon.test.js` with
  Read offset/limit or `grep -n`, not `cat`; use `git diff --stat` before a full diff.
- A one-off mpv with `--idle` outlives its socket directory: start it through `startMpv` (`test/helpers/mpv.js`), or in shell end it with `trap 'kill $pid' EXIT`.
- Tests must not print: stub `console.log`/`console.error` with sinon (restored in `afterEach`) when a test
  drives a command that writes output.
- Semantic versioning in `package.json`, with an annotated `vX.Y.Z` tag per release. Bump once per
  finished change: patch for fixes, minor for features, major for breaking changes.
- Keep `CHANGELOG.md` (Keep a Changelog) current: entries go under `## [Unreleased]` and move into the
  new version's section on a bump. Write them for users of the CLI, not as a commit log.
- Keep `TODO.md` current: add bugs, risks and improvements you notice as
  `- [ ] **Title.** (pN) [category] summary` under the right project, and tick items off when done.

## Architecture

- **BackdropApp** (`src/index.js`) - loads config, creates directories, opens logger and database, registers
  commands. Each command's module is imported when it runs (`lazy`), so `index.js` and what it imports stay light: shared constants
  are in `src/commands/actions.js` and `readState` in `src/display/state.js`, never from `Daemon.js` (`test/cliStartup.test.js`). Commander's exits go through `exitOverride()` so the database always closes.
- **ConfigManager** (`src/config/ConfigManager.js`) - YAML at `$XDG_CONFIG_HOME/backdrop/config.yaml`.
  Sections: `sources`, `library`, `display`, `screensaver`, plus `paths` that default to XDG locations and
  are not written to the file. `set()` changes values in memory only; `setInFile()` is the one way to write an
  existing config, splicing a single key so comments and layout survive.
  `loadConfig()` collects `warnings` for keys the defaults do not have (`unknownKeys`), so every new config key
  needs a default in `getUserDefaults()` or it is reported as unknown, and a check with its form info in
  `src/config/schema.js` (`field(check, { kind, help, ... })`, listed by `configFields()` for the web Config page).
  It also needs its line in `docs/specs/config.md`, a path its row, and a new `--json` one in `docs/specs/json.md` (`test/config/docs.test.js`).
  `removeInFile()` drops a key's lines (`removeYaml`), and a mapping it leaves empty. The file's `hosts` section maps
  hostnames to settings laid over the rest on that machine (`splitHosts`, `hostKey`, `this.hostname`, which tests and
  every fresh load set): `userConfig` is what applies here, and `setInFile` writes to `hosts.<this machine>` when that
  sets the key.
- **DatabaseManager** (`src/database/DatabaseManager.js`) - synchronous `node:sqlite`. Tables: `media`,
  `media_tags` (derived by `src/library/tags.js`), `ratings`, `searches`, `search_results`, `sequences`. Schema version in `PRAGMA user_version`. Status
  (`new`/`kept`/`skipped`) is derived from the latest rating inside the same transaction.
- **Backups** (`src/database/backup.js`) - `initialize` copies the database before a migration and `Daemon.runPurge` every
  `library.backup_days`; tests' daemons pass `backup: () => null`.
- **Logger** (`src/utils/Logger.js`) - Winston, file plus errors to console.
- **Notifications** (`src/utils/notify.js`) - `notify-send` per monitor; tests swap the exec through
  `configureNotify` in `test/helpers/setup.js`, so nothing is sent.
- **Output** (`src/utils/output.js`) - all user-facing output goes through `out`, `fmt` and `ProgressBar`
  (`ignoreClosedPipes()` drops lines to a closed pipe instead of crashing on EPIPE);
  `printMedia` (`src/utils/mediaView.js`) prints a media item with icons, size, duration, path and queries.
  Print paths through `displayPath()` (`~` on a terminal, full path when piped).
  Styling, symbols, the version line and progress bars appear only on a terminal; piped output stays plain.
  Tests run with `configureOutput({ interactive: false })` from `test/helpers/setup.js`.
- **Display** (`src/display/`) - `Daemon` keeps its own concerns in `src/display/daemon/` (`ControlRequests`,
  `ConfigChanges`, `WallpaperColors`, `Health`, `ImportWatcher`, `Dims`): classes given the daemon, whose state stays on it, with the daemon's
  methods forwarding to them; runtime file paths are in `runtimeFiles.js`. It records every child it spawns in `children.json` (`src/display/children.js`,
  pid, process group and `/proc` start time) so `start` and `stop` can end what a crashed daemon left running;
  it runs one xwinwrap+mpv per monitor and writes `state.json` to the
  runtime dir; it restarts mpv on exit or on failed IPC health checks, follows monitor hotplug by polling
  xrandr, drops entries that fail to load, reapplies per-item speed and dim on each load (and counts the video limit again from mpv's `time-pos` when the speed changes mid-play), and purges expired
  trash daily (`src/library/purge.js`), reshuffles the playlist on wrap, limits video play time with per-file
  `loop-file`/`end`, records frame rates from mpv, samples mpv CPU and decoder on each health check (`src/display/cpu.js`,
  `playback_stats`), writes `state.json` atomically and, with `display.notify: all`, notifies on every load; `DisplayControl` is the CLI side, connecting to the mpv socket of the monitor under the pointer, and `switchTo` reports the entry a change made current;
  The daemon keeps active monitors (`monitors`) apart from their wallpaper processes (`screens`), so the wallpaper
  can be off (`start/stop --wallpaper`) while the visualizer runs, and backdrop off on one monitor (`stop -m`, `monitorsOff`); the CLI writes one `control-<id>.json` per request (`src/display/control.js`) and sends SIGUSR1, waiting for its id in `state.json` `handled`,
  and `state.json` monitors have a null `socket` while the wallpaper is off.
  `Playlist` owns modes (video/image) and eligibility (with the playlist filter, `playlist_filter` in the database, set by
  `backdrop playlist`: `playlistMatch` falls back to everything for a monitor it leaves empty), loading items with one `loadfile` each (no m3u) through
  `loadMedia` (`src/display/prescale.js`), which gives images far larger than the monitor a per-file `vf` scale so mpv's
  GPU memory stays bounded (mpv 0.40 has no IPC hooks); the health check also reads mpv's GPU memory (`src/display/gpu.js`); `MpvClient` is the JSON IPC client. `nextFilters.js` keeps
  the filters and order `next`/`menu` were given in `next-filters.json` in the runtime dir, tagged with the daemon's
  pid (the daemon removes it on start and stop), updated under `next-filters.lock` (`src/utils/fileLock.js`, which `importLock.js` also builds on); `next`, `keep --next`, `skip` and `go-next` fill in from it.
  It also holds `--image-duration`/`--video-duration`, which the daemon applies itself: the CLI sends a
  `{ durations: true }` control request (`src/display/control.js`) when they change. External tools
  (`xrandr`, `xdotool`, spawn, kill, mpv connect) are injected so tests use fakes (`test/helpers/fakes.js`).
  With the `load` section, `src/display/LoadGovernor.js` (only levels, from `os.loadavg()`) and `daemon/LoadShedding.js` drop to images and then
  stop the wallpaper and visualizer under load. The hold is apart from the user's choices: `getMode` returns the `mode_hold` setting over the
  chosen mode (`getChosenMode`), `displayMode` gives a monitor's mode, and `daemon.wallpaper` stays the user's (`showsWallpaper` adds the load).
- **Span** (`src/display/span.js`, `backdrop span`, `display.span`) - one wallpaper over the monitors' bounding box:
  `daemon.screens` then holds one screen named `span` (its monitor `{ name: 'span', ..., monitors, minWidth }`) while
  `daemon.monitors` keeps the real ones; `screenOn(name)` gives the screen showing a monitor (the visualizers and
  colors look screens up through it), `shownOn(screen)` the monitors a screen shows, and `syncSpan()` (control request
  `span`, config change, monitor change, each health check) starts or ends it. Only items `spanFits` play there; with
  none in the mode shown, or one monitor, it waits with a wallpaper per monitor.
- **Starting and streams** - `startWallpaper` owns its screen (`launchScreen`, `readyScreen`, `screen.starting`) until the
  start is done: an mpv that dies meanwhile goes through `restartScreen` from there, never from `handleExit` beside it. A
  preset's streams that fail wait in `daemon/StreamRetry.js` (`screen.streams`, `streams_away` in `state.json` while the
  library stands in). Play times and waits count by `daemon.monotonic`, which a suspend stops; `now` is the time of day.
- **Bounce** (`src/display/bounce.js`, `daemon/Bounce.js`, `src/library/reverse.js`) - `display.video_loop: bounce` or
  `media.bounce` (schema v10, `backdrop bounce`) plays a video and its reversed copy as one `edl://` entry; mpv
  reports that URL as the path, so compare mpv filenames with library paths through `entryPath`, and load items
  with `playUrl`. The daemon reverses an item on its first play and the next entry ahead, one at a time at the normal load level.
- **Smoothing** (`src/library/smooth.js`, `daemon/Smooth.js`) - `display.smooth` makes RIFE copies of slowed videos
  at `smooth_fps`, one at a time, playing them through an EDL URL tagged with the library path (`backdrop_path`,
  read by `entryPath`; `forwardPath` gives the file mpv plays, `playsBounce` whether a reversed half follows). Mpv
  blends frames for a slowed video meanwhile. A speed change sends an `item` control request so the copy follows.
- **Rating sync** (`src/sync/log.js`, `src/services/SyncService.js`, `daemon/Sync.js`, `docs/specs/sync.md`) - schema v15:
  `sync_log` keyed by (host, seq), `settings` `sync.host`, `ratings.origin`; `addRating`, `undoLastRating`, `setSpeed` and
  `setBounce` log their change (`{ log: false }` for one from the peer). `backdrop sync` runs `backdrop sync --serve` on
  `sync.peer` over SSH (JSON lines), `applyEntries` merges, `SyncService.follow` moves files to their status's folder and
  updates playlists through DisplayControl, and kept items with no file are downloaded. The daemon spawns `backdrop sync
  --quiet` (never in its queue) within 15 s of a change here and every `sync.interval_minutes`. Status comes from
  `statusOf`, the latest rating by `created_at`.
- **Offload** (`src/offload/`, `docs/specs/offload.md`) - with `offload.hosts`, `RemoteEncoder` has reversed and
  smoothed copies made on another machine by `backdrop worker` (hidden): rsync carries the files, the job goes over
  SSH as JSON with a heartbeat, and the worker stops when its stdin closes or goes quiet. `Daemon.reverseAnywhere`
  picks the host or here; with a host the queues skip this machine's load and idle gates. A host gone puts the job
  back for this machine to do. `backdrop offload` (`OffloadCommand`, `OffloadService`) lists the workers running here
  (job records in `<paths.worker>/jobs`, `src/offload/jobs.js`) and switches taking jobs, sending them, and pausing
  every encode (`src/offload/switches.js`, database settings over `offload.accept`/`offload.send`), here or with
  `--host` over SSH; `offload stop` ends the workers here (SIGTERM, answered as `failed { code: stopped }`).
  `Daemon.start` holds `daemon.lock` in the runtime dir until `stop`, so a second start cannot begin a second daemon.
- **Audio relay** (`src/audio/`, `src/display/daemon/AudioRelay.js`, `docs/specs/audio-relay.md`) - with
  `audio_relay.peer`, `MusicWatcher` follows the players here (`streams.js`, `pactl -f json`, and `playerctl` for paused ones) and `PeerLink` runs
  `backdrop audio watch` on the peer over SSH; `roles.js` makes the machine playing alone the server. The client's
  `RelayPipe` (`ssh peer parec | pacat`) plays into the null sink `backdrop_relay` through a `RelayGate`, which
  holds it to the server's speakers' delay plus `offset_ms` and drops what came late (`pacat -v` says what has played), and
  `VisualizerManager.setRelaySource` puts its monitor in place of `source: auto`. With `audio_relay.lyrics`, `SleevedTunnel` forwards
  the server's sleeved port and socket over SSH and `setSleevedRoute` moves the sleeve pages there (`--url`, `ctl --socket`). Roles go to `audio.json` in the
  runtime dir for `backdrop audio status`, polybar and the i3 audio keys.
- **sleeved** (`src/visualizer/sleeved.js`) - the daemon follows sleeved over one connection per socket
  (`SleevedHub`, `daemon.sleevedHub`): the screensaver, NowPlaying and the sleeve pages each get a follower with
  `SleevedWatcher`'s interface, and one joining an open connection is sent its hello and the last snapshot
  (`playback`, `lyrics`, `display`, `cover`, `players`) as sleeved greets a new client.
- **Screensaver** (`src/display/daemon/Screensaver.js`) - the daemon's mode, asked for through a control request by `ScreensaverCommand`; see `docs/specs/main.md`.
- **Automatic preset** (`src/display/daemon/AutoPreset.js`, `src/visualizer/autoRules.js`) - picks the visualizer
  preset: on the desktop always `bars`; in the screensaver from timed lyrics, the cover or wallpaper preferred and what it is like, through
  ordered rules (`visualizer.auto.rules` first); on/off and the preference are database settings (`visualizer auto|prefer`); see `docs/specs/visualizer.md`.
- **Keys and preset ratings** - `src/display/FocusKeys.js` hears keys on an empty workspace through the window manager's own focus window (no grabs; tests
  turn it off in `test/helpers/setup.js`), `daemon/VisualizerKeys.js` acts on them, `daemon/SavedLooks.js` saves what shows as a preset (`S`), `daemon/KeysPanel.js` is the panel `?` opens (`rowsOn` lists the keys: a new key needs its row there), `daemon/PresetPanel.js` is the one `I` opens about the projectM preset (`VisualizerManager.projectmOn`), `daemon/KeyTargets.js` is what J and K choose for H, L and 0-3 (a new thing to step or rate is a target there), `src/visualizer/presetRatings.js` keeps 0-3 ratings (setting `preset_ratings`) that weigh random picks, and `lookRatings.js` those of GLava's presets (in glava-gallery's file) and styles.
- **Styles, galleries, random looks and the label** - `styles.js` and `daemon/Styles.js` (sleeve's styles of the lyric text, a layer between preset and live changes: options for `settings.js` built from
  state need `...stylesIn(state.visualizer)`), `lyricLooks.js` (the user's saved looks for the lyric text; `lyricText.js`, which imports nothing, says which settings are
  the text's), `backgrounds.js` with `daemon/Backgrounds.js` (what is behind every preset, `background` of that same layer; names and their lines in `backgroundNames.js`, where a new cover look needs its row), `random.js` and `daemon/Randomizer.js` (`random` control request, setting `visualizer_random`: presets, glava, styles or backgrounds, one at a time), `selectedLooks.js` with
  `daemon/InfoLabel.js` and `labelWindow.js` (`display.info_label`; an overlay window drawn by ffmpeg), `ShotsService` (`visualizer shots`), and
  `src/commands/details.js` (Shift+I in the menus: a new setting shows there through `styleFields`/`moduleFields`/`paletteFields`).
- **Visualizer** (`src/visualizer/`) - an optional GLava music visualizer per monitor, above the wallpaper; see
  `docs/specs/visualizer.md`. `settings.js` checks the `visualizer` section and resolves placement; engines are
  adapters (`index.js`, `GlavaVisualizer`, `SleeveVisualizer`, `ProjectmVisualizer`, one per instance, `engine` per instance; GLava's use the glava fork's features by the version `glava --version` gives, `GLAVA_FEATURES`) with `prepare()` and `command(monitor, geometry)`, sleeve's also `display()` (`sleeve ctl display`) and `colorLines()`; projectM's runs milkglass when installed (`takesCommands`: presets, frame rate and preset time over stdin, events on fd 3), else projectMSDL;
  the section holds `instances` (defaults from the section itself) and `presets` (`presets.js` ships built-in ones, `LISTED_PRESETS` names those listed: arrangements alone, never a change of visualizer, colors, lettering or cover look, which older names still give unlisted; `layouts.js` groups them by where the page's areas are and `listedPresets` is the list,
  laid over with `deepMerge`); a monitor can have a preset of its own (`monitor_presets`, `setMonitorPreset`, `composeMonitors`:
  its instances run as `NAME@MONITOR`, and `lookOn` gives what the monitor's look decides: wallpaper, silence, dim); `audio.js` follows `pactl subscribe` for `only_while_playing`; `VisualizerManager`
  (a preset switch, `switchLook`, keeps the instances `keptBy` finds in both looks running) owns the processes and places each window directly above its monitor's wallpaper with its opacity
  (`src/display/x11.js`, the `x11` package) after every visualizer or wallpaper start, and on the window changes and
  `_BACKDROP_OVERLAY` marks `src/display/X11Watcher.js` reports over one long-lived X connection (tests turn it off
  with `configureX11Watch` in `test/helpers/setup.js`; the stacking test on Xvfb turns it on). SIGHUP (`backdrop visualizer reload`) re-reads only that section. A saved change to the config
  file (`Daemon.watchConfig`, `applyConfigChange`) loads and checks the whole file again (`readConfig`), keeping every
  running setting and notifying on a mistake; it restarts the visualizer when its section changed and applies other
  settings by kind (`LIVE_SETTINGS`: taken in, durations, playlist reload, monitors, imports), notifying for ones
  that need a restart.
  `SleevePages.js` (the manager's `sleeve`) holds sleeve's page handling: `sleeve ctl display`, the veil, the still
  cover under load and showing the lyrics in silence. sleeve's shell saying on stderr that it draws without the GPU (`noteOutput`, sleeve 0.55.0) keeps covers
  still as the load does: `lightened` is either. `PresetShots.js` (the manager's `shots`) keeps a screenshot of each preset after 30 s of it with sound, grabbing only a
  monitor nothing but backdrop's windows covers (`X11.uncoveredArea`, docks cropped); presets carry an optional
  `description` and `details` (`presetInfo`, taken out by `presetsOf`, with `animationInfo` for a moving cover), and the menu's load grid, its `i` and the web page show them.
  With `palette.source: wallpaper` (`palette.js`) the daemon samples each load and the manager pipes `fg`/`fg2` colors to
  GLava's stdin, one line per 100 ms (`colorsFor`, `recolor`).
- **Library** (`src/library/`) - `Importer` copies local media in as `local-<n>.<ext>`, tracking each source
  file in `imported_files` by size/mtime; it hashes and probes several files at once (`src/utils/pool.js`) but adds them
  in path order, and runs one import at a time across processes (`importLock.js`: the CLI waits, the daemon skips);
  with `library.watch_imports` the daemon's `ImportWatcher` imports again when a folder changes; `probe.js` wraps ffprobe (kind, rotation-corrected size, duration); `match.js` turns `--query`/`--tag`/`--keywords`
  into `findMedia` filters for `pending`, `download`, the lists and `next`.
- **Looks** (`src/library/measure.js`, `daemon/Measuring.js`, v19 `measures`) - each item's brightness, color, detail and motion, and the named looks (`src/library/looks.js`: conditions of `where.js` under a
  word, built in or the user's `library.looks`), tags `look:NAME` of origin `look` in `media_tags` (`tagLooks`, and `setLooks` when they change); the limits in `LOOKS` were set on a real library.
- **Conditions and saved playlists** (`src/library/where.js`, `colors.js`, `src/services/PlaylistService.js`) - a filter is lists under `FILTER_FIELDS` (`filterText.js`: tag, query,
  keywords, where), which every place taking filters loops over: add a field there. A `where` text becomes SQL in `whereSql` (`color_share` is a function of the database);
  a color word is a set of OKLCH cells of `measures.shares`: changing `HUES`, `LIGHT` or `CHROMA` needs every item measured again, a word does not. Saved playlists are `display.wallpapers`.
- **Veil** (`src/display/veil.js`, `display.veil`) - darkens a bright background in the background itself, never as a window: `Dims.veilDim` in mpv's `contrast`,
  `coverLevel.js` (each look's curve was measured in sleeve's page: a new look in `SLEEVE_COVERS` needs its row there) with `daemon/CoverLevels.js` and `SleevePages.relevel`
  in `--art-dim`, and `ProjectmVisualizer.levelLine` in milkglass's `level`. `daemon/VeilFrames.js` has it follow a video as it plays (`cached.frame`).
  Colors picked from the wallpaper (`colorsFor`) are worked out for how it then shows (`shownDim`).
- **Near duplicates** (`src/library/similar.js`) - a fingerprint per item (`fingerprints`, v18) made at import, download
  and `rescan`; `similarPairs` compares them for `doctor`. Copies are found at any size, encoding or centered crop to a
  common shape; `NEAR` was measured on a real library, so measure again before changing the hash.
- **Sources** (`src/sources/`) - `Source` defines normalized search/metadata/download variants and rate limits;
  `SourceRegistry` resolves adapters, with `PexelsSource` first. Credentials are checked on API requests only.
  Search/download share monitor-aware selection in `src/library/quality.js`; see `docs/specs/sources.md`.
- **Services** (`src/services/`) - `RatingService` (keep, skip, undo, go-next, rate), `DisplayService` (start, stop,
  parts, next, prev, mode, speed/dim/bounce, status, durations) and `LibraryService` (the web Library page: paged
  lists with the list filters, rating and adjusting any item, playing one on a monitor) and `VisualizerService`
  (looks, live changes, presets and saving them, shared by the rofi menu and the web page; with `reload` it reads the
  visualizer section again on each call, for the long-running web server) and `ConfigService` (the Config page:
  fields with values, defaults and when they apply, changes checked with the whole config, resets) and
  `StatsService` (what `stats` prints, as data; `stats --json`) and `SearchService` (the web Search page: `SearchCommand` and `DownloadCommand` constructed with `quiet: true`, which print nothing through `quietOut` and leave the exit code; downloads by `ids` as one background job with `onProgress`) and `EncodesService` (`backdrop encodes`: the idle
  gate's criteria written to the config, and a `force` control request that `Bounce`/`Smooth.setForced` keep in memory
  until their queue is empty or `--count` jobs ended (`countJob`), skipping the gate and the load level but not `offload pause`) do the work. `DoctorCommand.check()` returns the
  checks without printing, for the web Status page and return data, never printing: playlist failures
  after a committed rating come back as `warnings`, and a failure after one carries `error.done`. `RatingCommand`
  and `DisplayCommand` print their results (their `control` forwards to the service's); the menu calls the services
  directly and drops their results (`done`), since an action's result is its next state. The web interface will
  call them too (`docs/specs/web.md`).
- **Web** (`src/web/`, `share/web/`) - `backdrop web` (`WebCommand`, its own process; `docs/specs/web.md`): `WebServer`
  on `node:http` bound to 127.0.0.1 (a taken `web.port` falls back to a free one), routes calling the services,
  `auth.js` (a per-run token the page keeps in localStorage and sends in a header, `?token=` on the event stream and pictures, no cookie; the pages themselves public; Host and Origin checked),
  `EventHub` (server-sent snapshots on `state.json` changes and mpv `path`/`speed`/`contrast` changes), and
  `web.json` (`{ pid, port, token }`, 0600) in the runtime dir. The page is plain HTML and ES modules with no build,
  under a strict content security policy (no inline script or style).
- **Commands** (`src/commands/`) - one class per command, constructed with `(config, database, logger)`.
  All are registered. `RatingCommand` uses `DisplayControl.current()` and records file movements for persistent
  undo (schema v4; v5 adds per-item `dim`; v6 adds `duplicate_of`; v7 adds `fps` and `media_tags`; v8 adds `playback_stats`; v9 adds `ratings.final`, which undo skips; v10 adds `media.bounce`; v11 adds `imported_files.ffprobe_version`, so an unsupported file is probed again after an FFmpeg upgrade; v12 indexes `search_results` and `imported_files` by `media_id`; v13 adds `plays`, each item a monitor showed and for how long, for `backdrop history`, written by `Daemon.recordPlay`; v14 adds `media.preview_url`, a search result's picture for the web Search page; v17 adds `ratings.is_default`, an import's own rating, which any rating a person gave goes before (`LATEST_RATING`); v16 adds `hangs`, the items mpv stopped answering on, which the daemon leaves out until the file changes or `retry --hung`); failed database writes restore the file. The obsolete shell-hook command has been removed.
  Lists support plain output, interactive rating and M3U export; stats work offline. Terminal prompts go through
  `ask()` (`src/utils/prompts.js`, `@inquirer/prompts`; Ctrl-C answers null), with `select`/`input` injected for tests. `MenuCommand` drives the
  rating and display commands from `rofi -dmenu`, and the visualizer (`menu visualizer` or `z`: live `visualizer_set`
  control requests, presets saved with `ConfigManager.setInFile`, which splices lines and keeps comments); it builds menus as data and draws them with `panelView`
  (theme `share/rofi/backdrop-panel.rasi`, thumbnails from `src/library/thumbnail.js` in `paths.thumbnails`,
  which the daemon also makes on each load) or `minimalView`, and on the rofi fork (`+nh.N` from `FORK_SINCE`, `readRofiFork`) with
  `forkView` (theme `share/rofi/backdrop-fork.rasi`: each entry's `about` as row details, breadcrumbs from `show`'s stack of
  menus, `step(delta)` entries stepped with Shift+H/Shift+L, h j k l moving like the arrows in every view, previews; with `persist`, which the menu uses, `KeptRofi` keeps one rofi open
  (`-persist`, `-control-socket`, Escape as kb-custom-16) and draws a menu of the same shape over the socket, and from
  `LAYOUT_SINCE` (nh.42) one of any shape too (`layout`, `forkLayout`; `keys`, `forkKeys`), opening a new one only for
  another theme or `menu.rofi_args`, closed by `MenuCommand.closeView` before a text prompt, at the end and on SIGTERM/SIGINT/SIGHUP); with i3 it shows an empty workspace while open
  (`src/utils/workspace.js`, `menu.workspace`; from nh.50 the kept rofi's `-on-menu-closed` restores it should backdrop die, `closedHookArgs`); from nh.47 (`INPUT_SINCE`) the kept rofi writes typed text (`-persist-events input`), and a menu with `input(text)` changes its entries in place for it, drawn again over the socket with an entry in the input bar and the arrows only (`TYPING_NAV_ARGS`), as save preset's name (`typePresetName`); a list menu marked `filter: true` (load preset, playlist tags, the visualizer pickers) binds `/` (`slash`) on a kept rofi from nh.42, which `show` turns into the same menu with `typing: true` (an entry, no letter keys, rofi filtering with the prefix sort; Escape leaves the filter); from nh.51 (`MULTI_SELECT_SINCE`) a menu marked `multi` (the playlist's tags) opens a rofi of its own with `-multi-select`, the kept one closed first (from nh.57, `MULTI_KEPT_SINCE`, the kept one takes it: `multi on` over the socket, an `accepted` event ending the rows), entries' `checked` rows checked from the start, and resolves to `{ checked }`; views bind entry keys to `-kb-custom-N` and resolve
  to an index, `{ key }`, `{ step, index }`, `{ inspect }` (Shift+I), `{ crumb }` or null, which `show` turns into `{ again: true }` (a menu draws
  itself again) after running a step or for a crumb; tests inject a `view` (and `fork: true` for the fork's menus), and
  `BACKDROP_MENU_SHOTS=1` keeps the screenshots of `test/commands/menu.integration.test.js`. `--json` goes through `mediaJson`/`playingJson` (`src/utils/mediaView.js`,
  format in `docs/specs/json.md`) and `setJsonOutput`, which moves every other stdout line to stderr.
  `SystemdCommand` prints a user unit like `CompletionCommand` prints scripts (which complete `--query`/`--tag` from the
  database with `sqlite3`, or the hidden `complete-values` command without it). `DoctorCommand` only reads: tools, X,
  config (loaded tolerantly for it, `initialize({ tolerant })`), daemon state and `findOrphans`, and the library;
  `--fix` alone moves misplaced library files to their status's folder and stray ones to a `stray/` folder beside it
  (`checkStrays`).

## Conventions

- File status lives in the database; files sit in `media/`, `trash/` or the inbox, never in per-status folders.
- Only sources with a public API; no scraping.
- Never select media smaller than the target monitor unless `display.allow_upscale` is set.
- One playback speed per video and one dim level per item, regardless of orientation.
