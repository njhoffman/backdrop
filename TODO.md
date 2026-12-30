# TODO

Roadmap for turning pexels-cli into **backdrop**: a source-agnostic wallpaper and screensaver
manager that displays everything through mpv IPC sockets. Section 1 covers bugs found while
surveying the current code; the remaining sections are the planned redesign, roughly in
dependency order.

Reviewed: 2026-12-30

Categories: risk cleanup contract security

## 3. Display engine on mpv sockets

- [x] **A failed retry of a given-up monitor is never retried.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 00:09) `scheduleRetry` (`src/display/Daemon.js`) runs once, 10 minutes after the daemon gives up on a monitor; when that start fails in `startWallpaper` (its `connect` throws), the screen is dropped and nothing schedules another, so the monitor stays black until a hotplug or `start --wallpaper`. Same for a failed start from `ControlRequests.startWallpapers` and the load-shedding restore. Found in the 2026-12-12 review.
      Done (3.107.1): a failed `startWallpaper` schedules the retry again (every caller: the retry, `start --wallpaper`, the load's restore).
- [x] **X requests have no timeout.** (p2) [risk] (added 2026-12-12) (done 2026-12-12 05:28) `withX11` (`src/display/x11.js`) awaits node-x11 replies and `close()` with no limit, and node-x11 never fails pending callbacks when its stream ends. A connection lost mid-request, or a long server grab, hangs `placeWallpaper` inside the daemon queue: every later control request times out at 15 s and monitor checks stop. Bound each call (and the close) and fail it.
- [x] **SIGTERM waits for the whole daemon queue.** (p2) [risk] (added 2026-12-12) (done 2026-12-12 05:28) `Daemon.stop` awaits `this.reconciling`, an `enqueue()` promise, so one hung queued task (an X request, a visualizer switch) keeps `backdrop stop` and SIGTERM from ever taking the wallpapers down. Only the crash path is bounded (`settlesWithin`); bound this one too.
- [x] **Load handlers of quick successive loads interleave.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 05:29) `onFileLoaded` is not serialized and has no staleness check (`onSpeed` has one). With rapid `next`, a run of unplayable files or `next_on_song` on several screens, A's `applyLimits` (`loop-file`/`end` are global mpv options) can land after B's, so B ends at A's duration and the fade timer is A's; A's bounce, smoothing and notify also run for an item no longer playing. Drop a handler whose item is no longer the screen's current one.
- [x] **xwinwrap's exit leaves its mpv running.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 05:31) `handleExit` restarts a screen when xwinwrap exits without signalling its process group (the stop, health check and first-file kill all use `killGroup`). If xwinwrap dies of an X error while mpv lives on, each restart leaks an mpv that decodes and holds GPU memory, and `findOrphans` misses them after a crash (it filters on the group leader's start time).
- [x] **`removeEntry` can drop the wrong playlist entry.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 05:32) `Playlist.removeEntry` reads mpv's playlist, then removes by index, while CLI processes move entries over their own connections (`queueMatching`'s `playlist-move`, `next`). A filtered `next` landing in between removes another entry, possibly the playing one. Remove by matching the filename at the index first, or retry when it moved.
- [x] **The X watcher can keep a dead connection.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 05:28) `X11Watcher.start` attaches the `end` listener before it assigns `this.client`, and `lost()` ignores a client that is not current: a connection that drops during the first `QueryTree` walk is stored as live, `connected` stays true and no retry is scheduled, so restacking waits for events that never come.
- [x] **`findOrphans` trusts the dead daemon's pid alone.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 05:31) `children.js` checks the recorded daemon by pid without the start time used everywhere else; after a SIGKILL, a reused pid makes `start` take the record as live and reap nothing, leaving a second set of wallpapers.
- [x] **A control request that throws is never answered.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 05:32) Its id stays out of `state.json` `handled`, so the CLI waits the full 15 s and says the daemon "did not answer" instead of giving the error. Record the failure with its message in `handled` and have `DisplayControl` print it.
- [x] **Watches that fail are not set up again.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 05:34) An import folder missing at daemon start, or one whose watch errors, is never watched again until a restart (`ImportWatcher`); the config file's watcher is not re-established after an `error` event, so live config changes stop silently. Retry them on a timer and log once.
- [x] **`backdrop retry MONITOR`, and the retry time in status.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 05:41) After the daemon gives up on a monitor, `status` and `doctor` do not say so or when it tries again. Show "given up, retried at HH:MM" per monitor and add a way to try now (`backdrop start --wallpaper` restarts every screen today).
- [x] **Rated items come round more often.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 05:51) The shuffle treats a 3 like a new item. A `display.rating_weights` (say new 1, 1: 1, 2: 2, 3: 3) would let the shuffle place each item that many times per cycle, or draw by weight, so the favorites show up more without a playlist filter.
- [x] **Wallpapers by time of day.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 05:53) The automatic preset already has time conditions; the wallpaper has none. Rules such as `{ after: '21:00', tag: dark }` or a brightness range (with the stored brightness, section 5) would play dark items at night and bright ones by day, as a playlist filter the daemon sets and clears on the hour.
- [x] **Go easy on battery.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 05:56) On charon unplugged, the wallpaper's video decoding and the visualizer cost battery. A `power` section like `load`: on battery, images only (or a lower frame rate) and the visualizer off, back on AC; read from `/sys/class/power_supply` or upower, shown in status.
- [x] **Keep and skip from the notification.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 06:00) With `display.notify: all` each load shows a notification; notify-send's actions (`-A keep=Keep -A skip=Skip`, waited for in the background) would rate the item from it, the monitor known from where it was shown.
- [x] **What played lately.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 06:03) `backdrop history [-m MONITOR]`: the items each monitor showed, newest first, with how long and the rating given; `prev` goes back only through mpv's playlist. A menu page (and the web Library's sort) to play one of them again.
- [x] **One video across every monitor.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 07:13) A span mode that plays one wide item over the monitors' bounding box (one xwinwrap over the root area, or each mpv cropping its part with `video-crop`), for panoramas and side-by-side setups.
      Done (3.112.0): `backdrop span`, `display.span`, one xwinwrap over the bounding box (`src/display/span.js`); items
      at least 85% as wide for their height as the area. Per-monitor wallpaper presets and `stop -m` wait while it spans;
      the visualizers stay per monitor. Veil and lyrics colors sample the whole wide item, not each monitor's part.

- [x] **mpv hung on a video change.** (p3) [bug] (added 2026-12-10) (done 2026-12-10 11:26) Once in four benchmark runs (3.97.0, mpv 0.41.0, nvdec): it stopped answering at `playlist-next`, the wallpaper's fade waiting too, until the health check started it again some 45 s later. Find out whether mpv or the order of the fade and the load causes it. Done (3.98.0): mpv's drawing thread waits for good in NVIDIA's Vulkan driver (gdb), given nvdec's frames. Reproduced in four runs of four, within 2 to 50 video changes; OpenGL (`--gpu-api=opengl`, now given on NVIDIA) ran 523 without, and Vulkan with nvdec-copy 116.
- [x] **mpv IPC display backend.** (p1) [feature] (done 2026-10-21 22:20) Replace the external `get-name` / `play-prev` / `play-next` hooks with a backend that owns mpv and talks JSON IPC over `--input-ipc-server`.
      Reference the existing scripts: `~/bin/wallvideo` (xwinwrap + `mpv -wid WID --loop --no-audio --input-ipc-server`), `~/bin/scratch.sh` (`wallvideo` with `--speed`), `~/bin/bg.sh` (per-geometry xwinwrap and cleanup).
      Current file and next/prev become `get_property path` and `loadfile`/`playlist-next`.
- [x] **One socket per monitor.** (p2) [feature] (done 2026-10-21 22:20) Spawn one xwinwrap+mpv per output with its geometry (as `bg.sh` does with `-g`) and a socket like `$XDG_RUNTIME_DIR/backdrop/<output>.sock`.
      X11 only via xwinwrap; Wayland is out of scope (decided 2026-10-21).
- [x] **Static images and GIFs through mpv.** (p2) [feature] (done 2026-10-21 22:20) Show images with `--image-display-duration=inf` (or a slideshow interval) and GIFs with `--loop-file=inf`, so all media uses one code path (the `wall` / `wall.gif` cases).
- [x] **Per-video playback speed, persisted.** (p1) [feature] (done 2026-10-21 22:20) Commands to slow down / speed up the current video (`set_property speed`), saved per media item in the DB and applied on the next play.
- [x] **Daemon lifecycle.** (p2) [feature] (done 2026-10-21 22:20) `backdrop start|stop|status`, a PID/state file, and recovery when mpv or xwinwrap dies (bg.sh currently uses `kill -9`).
- [x] **Rate the current item via the socket.** (p1) [refactor] (done 2026-10-27 14:46) `keep` / `skip` / `go-next` use `DisplayControl.current()`
      with monitor targeting. Skip removes all playlist references before moving to trash. Persistent undo deletes the latest rating and
      restores its exact previous path; schema v4 upgrades existing databases. Failed database writes roll file moves back.
- [x] **Playlists go stale while the daemon runs.** (p2) [feature] (done 2026-10-27 14:46) Import/download append eligible items immediately,
      rating moves refresh affected playlists, and skip/remove delete every matching entry. Appends avoid duplicate paths.
      External file changes remain covered by the separate missing-files/watch-mode tasks.
- [x] **Missing files can make mpv spin.** (p2) [bug] (done 2026-10-27 15:13) If every playlist entry fails to load (files moved or deleted outside backdrop), `--loop-playlist=inf` keeps retrying.
      Checked with mpv 0.40: an all-missing playlist goes idle on its own, but mixed playlists retried missing entries on every pass.
      The daemon now drops entries reported by `end-file` with `reason: error`; the database is not changed.
- [x] **Hung mpv is not detected.** (p3) [feature] (done 2026-10-27 15:13) Supervision only reacts to process exit; an mpv that stops answering IPC stays up. The daemon now checks `get_property pid` every 30s and kills an mpv that misses two in a row; the normal restart budget applies.
- [x] **Per-item dim command.** (p2) [feature] (done 2026-10-27 17:55) `backdrop dim <value>` (absolute, `+N`/`-N` steps, `reset`, `--monitor`) works like `speed`:
      sets mpv `brightness` on the playing item over IPC and stores it per media item (schema v5 column, default 0), so it is reapplied on the next play.
      Apply it in `Daemon.onFileLoaded` for images and videos alike, always setting the value (0 when unset) because mpv keeps the property across files.
      Decide whether to accept a 0-100 dim amount mapped to negative brightness, or raw brightness -100 to 100; consider lowering `saturation` with it.
      `backdrop current`/`status` should show non-zero dim. Cheaper than xwinwrap `-o` opacity, which needs a compositor blending every frame.
      Done: `backdrop dim` takes a 0-100 amount (brightness = -dim), steps clamp to the range; schema v5 `media.dim`; saturation left alone.
- [x] **Undo can get stuck.** (p3) [bug] (done 2026-10-28 20:46) `undo` only ever targets the globally latest rating. If that rating cannot be undone (its skip was purged, or
      `download --upgrade` renamed the file so `rated_path` no longer matches), every later `undo` fails the same way. Update `rated_path` when an upgrade renames a file,
      and let undo report and step past an unrestorable rating (or add `undo --discard`).
      Done: ratings have a `final` flag (v9) that undo skips; purge sets it, `download --upgrade` renames recorded paths, and `undo --discard` drops a stuck rating.
- [x] **A missing configured monitor blocks startup.** (p2) [bug] (done 2026-10-28 20:35) `selectMonitors()` throws when a name in `display.monitors` is not active, so
      `Daemon.start()` fails if that monitor is unplugged at boot, and `targetResolution()` makes search/download fail too. Hotplug already tolerates it at runtime.
      Start with the configured monitors that are present (warn about the rest) and size downloads for those, failing only when none are active.
      Done: the daemon starts on the configured monitors that are active, or on none, and hotplug adds the rest; downloads size for the active ones and warn.
- [x] **state.json is written in place.** (p3) [bug] (done 2026-10-28 20:35) `Daemon.writeState()` uses `fs.writeJson` directly and `readState()` treats a parse error as "not running",
      so a CLI command racing a rewrite (now on every hotplug change) can report the daemon as stopped. Write to a temp file in the runtime dir and rename it.
      Done: written to a temporary file and renamed; skipped during shutdown so a late sample cannot recreate it.
- [x] **Hotplug only tested with fakes.** (p3) [test] (done 2026-10-31 23:40) Reconciliation is covered against a fake `xrandr`; confirm on real hardware (attach, remove, change resolution,
      lid close) and note any xrandr output the parser misses, e.g. monitors without a physical size.
      Done in 2.40.3: on real hardware (2026-11-01, i3, DP-3 plus the laptop's eDP-1 with its lid closed, turned on and off
      with xrandr) the daemon added eDP-1, restarted it at 1600x900 after a mode change and dropped it when it went off,
      with nothing in the log. `test/display/hotplug.integration.test.js` changes the resolution of an Xephyr nested in
      Xvfb under a real daemon and the real xrandr; Xvfb 21.1 and Xephyr cannot add monitors (`--setmonitor` is ignored,
      `--delmonitor` crashes Xephyr), so attach and remove stay covered by the fake. Not checked: opening and closing the
      lid itself, and a monitor reporting 0mm in `--listactivemonitors` (the parser skips the mm fields, so it should hold).
- [x] **No record of player CPU use.** (p2) [perf] (done 2026-10-28 20:35) Nothing measures what the mpv instances cost over time. Have the daemon sample each
      screen's mpv CPU (from `/proc/<pid>/stat`, every minute or so) and keep a rolling average per monitor and per item, alongside
      `hwdec-current`, resolution and fps; show it in `status` and `stats`. That shows which items are expensive and whether 4K media
      is worth keeping (2026-10-28 spot check on Iris Xe: 4K24 H.264 ~26% CPU with VA-API vs ~400% in software; 1080p30 ~17%).
      Done: sampled on each 30s health check into `playback_stats` (v8); shown in `status`, `current` and a `stats` section.
- [x] **Software-decode fallback goes unnoticed.** (p2) [perf] (done 2026-10-28 20:35) `--hwdec=auto-safe` silently falls back to software for unsupported
      codecs or profiles, which costs about four cores at 4K. `Daemon.onFileLoaded` could read `hwdec-current` and log a warning
      (and mark the item) when it is empty for media larger than 1920x1080.
      Done: the decoder is read on each sample and stored per item; software decoding above 1080p is logged once per item and run.
- [x] **Monitor hotplug.** (p2) [feature] (done 2026-10-27 17:55) `Daemon.start()` reads `xrandr` once; a monitor attached later gets no wallpaper and moved outputs keep stale geometry until `backdrop stop && backdrop start`.
      Poll `xrandr --listactivemonitors` (or listen for RandR events) and start, stop or respawn per-monitor mpv instances on changes, then rewrite `state.json`.
      Done: the daemon polls xrandr every 5s; empty or failed reads keep the layout, and crash restarts cannot race a layout change.
- [x] **Status hides why a monitor is blank.** (p3) [feature] (done 2026-10-27 17:55) When no library item is at least as large as a monitor, it idles and only the log says "No media to show".
      `backdrop status` should report per monitor how many items are eligible and suggest `display.allow_upscale` or a fresh download.
      Done: `status` shows eligible counts per monitor and a reason and fix for blank ones.
- [x] **Quiet config creation in tests.** (p3) [test] (done 2026-10-27 17:55) `ConfigManager.createDefaultConfig()` prints to stdout during `npm test`; inject an output stream or silence it in tests.
      Done: ConfigManager sets `created`; the CLI prints the notice on stderr.
- [x] **Speed changes do not recompute the video limit.** (p3) [bug] (done 2026-10-31 23:40) `display.video_duration` is turned into
      `loop-file`/`end` when a video loads (`playbackLimits` in `src/display/Playlist.js`); `backdrop speed` on a playing
      video changes how long those loops take until the next load. Reapply the limits in `DisplayControl.speed()`.
      Done in 2.40.2: the daemon observes mpv's `speed` and calls `applyLimits` with the elapsed time and mpv's `time-pos`,
      since what played so far went at the old speed; this also covers mpv's own speed keys. Checked live: 56 loops left
      at 1x became 24 at 0.5x.

- [x] **Processes outlive a crashed daemon.** (p2) [bug] (done 2026-10-31 01:42) xwinwrap/mpv and GLava run in their own process groups (killed
      as groups by `stop`), and `pactl subscribe` is a plain child. When the daemon dies without running `stop()` (kill -9,
      out of memory, an uncaught error) they keep running, and the next `backdrop start` adds a second wallpaper and
      visualizer per monitor on top. Under systemd the service's cgroup is killed on failure, so this hits `backdrop
      start` and i3 `exec`. Record every child's pid in `state.json` (visualizer pids are there already, xwinwrap's are
      not); when `start()` finds a state file whose daemon is dead, kill those process groups first, and remove stale
      sockets.
      Fixed in 2.26.4: the daemon's spawn records every child in `children.json` (`src/display/children.js`) as it
      starts and exits, since the visualizer's own restarts never rewrite `state.json`; `start` and `stop` end the
      recorded process groups of a dead daemon when their `/proc` start times still match, and an uncaught error
      in the daemon runs `stop()` before exiting. Checked under Xvfb with kill -9: `start` and `stop` both end the
      old xwinwrap+mpv group, waiting on the whole group since mpv outlives xwinwrap.
- [x] **An eligibility change restarts the item on screen.** (p3) [feature] (done 2026-10-31 23:12) Since 2.31.0 a saved change to
      `display.allow_upscale` or `library.min_width/min_height` reloads each monitor's playlist, which restarts what plays.
      Keep the current item playing when it is still eligible: rebuild the rest of the playlist around it (as
      `queueRandom` already moves entries) instead of `loadlist ... replace`.
      Done in 2.39.0: `syncPlaylist` (`src/display/Playlist.js`) removes entries no longer eligible, appends newly
      eligible ones shuffled (the next wrap reshuffles them in), and removes the playing entry last when it dropped out,
      so mpv moves on to the one after it; checked against a real mpv in `mpv.integration.test.js`.
- [x] **Control requests can be lost when two run at once.** (p3) [bug] (done 2026-10-31 23:12) `control.json` is a single slot: two commands
      at the same moment (e.g. `next --video-duration` and `stop --wallpaper` from keybindings) overwrite each other's
      request, and both see the daemon's `control` counter move and report success. Write one file per request
      (`control-<pid>-<n>.json`) that the daemon handles in name order, or take an exclusive lock (`open` with `wx`)
      around write-signal-wait. Since 2.28.0 the visualizer menu sends `visualizer_set` requests too (each awaited, so
      the menu alone is safe), and a keybinding firing during a menu change would lose one of them.
      A control socket in the runtime dir (one connection per request, answered when applied) would fix this and
      replace the signal-per-action scheme as requests grow (the menu's wallpaper button in 2.36.0, and dim changes).
      A second race: the daemon read `control.json` and then removed it, so a request written in between was deleted unread.
      Done in 2.38.2: `sendControl` writes `control-<id>.json` (renamed into place, ids sort by time), the daemon applies
      every pending file in name order on each SIGUSR1 and lists the latest 32 ids in `state.json` `handled`, and the CLI
      waits for its own id, withdrawing the file on timeout. Older CLIs and daemons fall back to `control.json` and the
      counter. A control socket is still the way to go once requests need answers with data.
- [x] **Concurrent `next` calls can drop a stored duration or filter.** (p3) [bug] (done 2026-10-31 23:40) `resolveNextFilters`
      (`src/display/nextFilters.js`) reads `next-filters.json`, merges and writes it back, so `next --video-duration 3m`
      and `next --image-duration 90` fired at once can each write over the other's key (the request files of 2.38.2
      make sure both durations requests arrive, but the daemon then reads whichever file won). Take a short lock around
      read-merge-write (`open` with `wx`, as `importLock.js` does), or send the given values in the control request and
      let the daemon own the file.
      Done in 2.40.1: the lock code moved to `src/utils/fileLock.js` (`ImportLock` builds on it), and `resolveNextFilters`
      reads, merges and writes under `next-filters.lock` (50 ms polls, 5 s timeout), telling the daemon after release.
- [x] **mpv's GPU memory grows across image slides.** (p1) [bug] (done 2026-11-02 17:34) Seen 2026-11-02 on Iris Xe (mpv 0.40.0, Mesa 25.2.8,
      `--vo=gpu`, software decode, 300 s slides): after 34 slides in 2h52m the DP-3 mpv held 9.0 GB of GPU buffers
      (`drm-total-system0` in `/proc/<pid>/fdinfo`) while showing a 1920x1200 JPEG; on Intel these live in system shmem,
      so mpv's RSS showed 60 MB while 13 of 15 GiB were in use and 5.9 GiB swapped. Skipping three slides over IPC: a
      4340x6597 image left it at 9.0 GB, a 3840x2160 one dropped it to 4.3 GB (system Shmem 9.4 to 4.9 GB), so buffers
      pile up and only some transitions (likely an output size change) free them; about 265 MB per slide. Not yet
      confirmed whether mpv's `gpu` vo or Mesa iris is at fault: sample fdinfo over several same-size slides.
      First try another output for images: `--vo=gpu-next`, or `--gpu-api=vulkan` (anv), and compare growth over a
      dozen slides; switch the spawn args if one holds flat.
      Diagnosed 2026-11-02: not a per-slide leak. Standalone mpv held flat (about 700 MB) over 12 same-size 4K slides
      and 40 mixed ones, and the daemon's mpv held flat for 90 s under GLava. Driving the daemon at 5 s slides, it
      jumped from 475 MB to 8.6 GB within one slide, on huge Pexels portrait originals from the inbox (7024x12480,
      7499x14998, 4536x8064), and stayed near 6.9 GB through the smaller slides that followed: mpv sizes its textures
      and render targets to the source image and keeps the high-water mark. The 7499x14998 image alone: 5.7 GB with
      the default vo (already Vulkan here), 2.7 GB with `--vo=gpu-next`, 1.2 GB with a CPU prescale to the monitor's
      cover size (`--vf=scale=w=1920:h=1080:force_original_aspect_ratio=increase`). Fix: prescale oversized images
      before they reach the GPU, only for those items (a global `vf` would force copy-back for hardware-decoded video).
      Done in 2.42.0: mpv 0.40 dropped `hook-add` from JSON IPC, so playlists load with one `loadfile` per item instead
      of an m3u `loadlist`, and images that would lose more than half their pixels get a per-file `vf` scale
      (`src/display/prescale.js`) bringing their shorter side to the monitor's longer one. Rotation-agnostic, since the
      decoded frame is not yet EXIF-rotated. `--vo=gpu-next` stays opt-in through `display.mpv_args`.
- [x] **Restart mpv when its GPU memory passes a limit.** (p2) [perf] (done 2026-11-02 17:34) A safety net whatever the leak's cause: on the
      30 s health check (next to the CPU sample in `playback_stats`), read the mpv pid's `drm-total-system0` from
      `/proc/<pid>/fdinfo` (the DRM fd with a nonzero total), keep it per monitor and item, show it in `status` and
      `stats`, and respawn the monitor's xwinwrap+mpv past a configurable cap (e.g. `display.max_gpu_memory: 2G`),
      resuming at the same playlist position, between items so the restart is only a brief flicker. Log each restart
      with the size reached.
      Done in part in 2.42.0, the rest dropped: the growth came from source size, which the prescale bounds, so there is
      no restart cap. The health check reads each mpv's GPU memory (`src/display/gpu.js`, summed per DRM client over
      every `drm-total-*` region) into `state.json`, `status` and `status --json` (`gpu_memory_bytes`); not per item
      in `stats`, which would need a schema change. Reopen the cap if `status` shows growth again.
- [x] **Show still images without mpv.** (p3) [refactor] (done 2026-11-02 17:34) Won't fix (2026-11-02): the prescale fixed the memory use. If neither another vo nor the restart cap is enough, set
      JPEG/PNG wallpapers with `xwallpaper` or `feh --bg-fill` per monitor geometry and keep mpv for video and GIFs.
      Costs the single display path from "Static images and GIFs through mpv": slideshow timing, `next`/`prev`,
      brightness, dim and the visualizer overlay would need a second backend, so only worth it if the leak stays.
- [x] **Lighter display under system load.** (p2) [feature] (done 2026-11-04 03:04) A `load` section: over `image_above` videos become images, over `off_above` the wallpaper and visualizer stop,
      with `sustain`, `resume_ratio` and `resume_after` against flapping (`src/display/LoadGovernor.js`, `src/display/daemon/LoadShedding.js`, `docs/specs/main.md`).

- [x] **The rofi integration tests are flaky under load.** (p3) [test] (done 2026-11-05 16:50) `test/commands/menu.integration.test.js` failed twice on 2026-11-05 at a load around 9, with no code changed: `rofi did not open a window` in a full run, and
      `draws the real main and step menus` alone with entries out of order (`[14, 1, 0, 1]`, expected `[14, 0, 1, 22, 1, 20]`). It passed 2 of 3 alone and passes on CI. Likely a fixed wait in `waitForRofi` and in reading what rofi drew.
      Done: `driven` waits with a longer deadline, presses again until that run closes, and waits for its window to go before the next. It still failed about 1 run in 10 at a load over 20 with `rofi did not open a window`; the error now carries rofi's own output for next time.
- [x] **The restart-limit test is flaky under load.** (p3) [test] (done 2026-11-05 15:25) `Daemon restarts gives up after repeated exits within a minute` waits a fixed 10 ms after each exit
      (`test/display/Daemon.test.js:484`), so a busy machine counts 6 launches instead of 7: seen once at a load around 16 on 2026-11-04, 8 of 8 passes alone. Wait for
      the next spawn instead of sleeping. Done: it waits for each launch.

- [x] **Stand-in daemons write state.json non-atomically.** (p3) [test] (done 2026-11-27 21:00) `test/services/DisplayService.test.js:48` and
  `test/commands/DisplayCommand.test.js:316` answer with `fs.writeJson(statePath)`, which truncates first; a poll
  reading the empty file sees no daemon. Same race that failed `nextFilters` on CI (fixed in 3.3.1 with temp + rename).
  Suggested: a `writeStateAtomic(dir, state)` helper in `test/helpers/fakes.js`, used by all three.
  Done in 3.4.5: `writeDaemonState(dir, state)` in `test/helpers/fakes.js` (a temporary file per write, renamed into
  place) replaces every `fs.writeJson(statePath(...))` in the tests: 13 files, among them the concurrent stand-ins in
  `control.test.js` and `VisualizerCommand.test.js` the item did not list.
- [x] **The stacking test's mpv restart timed out once.** (p3) [test] (added 2026-11-27) (done 2026-12-12 00:05) `visualizer stacking on a virtual X server keeps
      it above the wallpaper the daemon starts after mpv dies` failed in a full run on 2026-11-27 (3.5.0, which changes
      only the encoders): no new `window-id` within 30 s of killing mpv. That run took 2:02 against the usual 1:32, and
      the file passed 3 runs alone and 3 more beside 24 busy CPU loops. A suspect to rule out: since 3.4.7
      `checkFirstFrame` kills an mpv that has opened its file but not set up its output 15 s after a start, so a restart
      slow enough for that costs another 16 s. Next time, log the daemon's warnings in that test (it runs with
      `silentLogger`) to see which restart path ran.
      3.5.2: the test keeps the daemon's warnings and errors, and a timeout prints the last ten with their times, so
      the next failure says which restart path ran. Open until it fails again.
      2026-12-12: closed; it passed all 19 full runs recorded since 2026-12-10 (test-progress) and failed in none
      since 2026-11-27. The timeout prints the restart path if it ever comes back; reopen then.
- [x] **The mpv no-file kill test is flaky under load.** (p3) [test] (done 2026-11-27 20:57) `Daemon restarts when mpv opens no file kills it once
      the wait is over, so the restart path tries again` failed once in a full run on 2026-11-22 (expected no kill, got
      `[-1001, 'SIGKILL']`) and passed three runs of `test/display/Daemon.test.js` alone. Likely a fixed wait racing the
      kill timer, as in the restart-limit test above; wait on the event instead.
      Done in 3.4.4: the cause was the other monitor, whose path the test emitted only after `start()` resolved, past
      its own 20 ms wait on a slow start. It now opens its file inside its start, and the test waits for the kill;
      20 runs passed alongside 12 busy CPU loops.
- [x] **rofi cannot open the test's Xvfb display.** (p3) [test] (done 2026-11-07 22:24) In a full run on 2026-11-07 (load about 5) three tests in `test/commands/menu.integration.test.js` failed with `Failed to open display: :1` from rofi, before any window,
      though Xvfb had reported `:1` through `-displayfd`; the file passed 2 of 2 alone right after. Wait until a client can connect (`xdpyinfo`, or retry rofi's first start) before the tests begin.
      Done in two steps. First `startXvfb` waited until `xdotool getdisplaygeometry` connects, which did not stop it: the next failure was one rofi run in the middle of the file, with the runs before and after it fine on the same display, so a single connection fails under load rather than the server being missing. `driven()` now starts a view again (up to three times) when its rofi exits with `Failed to open display` before opening a window, dropping the failed run from the checks.
- [x] **A hung mpv now takes longer to restart.** (p3) [bug] (done 2026-11-07 22:52) Commands wait 15 s since 2.50.7, so two failed health checks 30 s apart take about 45 s from the first where they took about 35 s. Give the health check's own `pid` query a shorter timeout than loads get.
      Done: the health check asks mpv for its pid with its own 5 s timeout (`HEALTH_TIMEOUT_MS`), so a hung mpv is restarted about 35 s after the first failed check again; loads keep 15 s.
- [x] **No test holds the decoder order.** (p3) [test] (done 2026-11-07 22:52) Nothing asserts `--hwdec=vaapi,auto-safe` or the 15 s timeout from 2.50.7, so either could regress to the startup failure unnoticed. It is also unexplained why CUDA's probe became slow here, having been fine earlier the same day, and VAAPI first is untried on an NVIDIA machine.
      Done: `Daemon.test.js` holds `--hwdec=vaapi,auto-safe`, the 15 s command timeout on connect and the 5 s health check. Why CUDA's probe became slow stays open below.
- [x] **Bounce videos.** (p2) [feature] (done 2026-11-07 21:31) Play a video to its end, backwards to its start and forwards again: `display.video_loop: bounce`, or `backdrop bounce on|off|toggle|reset` per item (schema v10, also in the menu's speed panel).
      Done: the daemon reverses a video in chunks (VAAPI, else libx264, nice 19, normal load only) into `~/.cache/backdrop/bounce/<id>.mp4` on its first play and for the next entry, and plays the pair as one `edl://` entry (`src/display/bounce.js`, `daemon/Bounce.js`, `src/library/reverse.js`).
- [x] **Smooth slowed videos.** (p2) [feature] (done 2026-11-08 00:11) A video slowed to 0.5 shows half its frames a second and stutters. Measured on 2026-11-07 on the Iris Xe: ffmpeg `minterpolate` at 130x real time on one core, RIFE (`rife-ncnn-vulkan`) at about 90x on the GPU with no dropped wallpaper frames, mpv frame blending nearly free but with an unsteady display clock (55 of 60 fps estimated).
      Done (2.61.0): `display.smooth` makes RIFE copies at `smooth_fps` in the background (`src/library/smooth.js`, `daemon/Smooth.js`), with mpv's blending until each is ready; RIFE is installed in `~/.local/share/backdrop/rife`. Checked on a real 4.5 s clip: 18.5 minutes at 5x (before 29.97 fps was taken as reaching 60 at 4x), and a timestamp gap in it showed that extraction must keep the decoded frames as they are (`-fps_mode passthrough`), or ffmpeg repeats one and the copy stalls there.
- [ ] **Judge smoothed videos by eye.** (p2) [test] (added 2026-11-08) The copies' frame counts and joins are checked, but nobody has watched one at speed 0.5 on the desktop, nor compared it with the blending, which mpv times against a display clock it measures badly through xwinwrap. If RIFE's artifacts show on fast motion, try the `rife-v4` model or a lower `smooth_fps`.
- [x] **Resume stopped smoothing jobs.** (p2) [perf] (done 2026-11-08 16:36) Each daemon restart or load rise stopped the RIFE job in progress and the next run started over, so on 2026-11-08 a night of restarts left 0 of 39 copies made.
      Done (2.64.0): finished chunks stay in `<id>@<speed>.smooth.work` with a `job.json`; a matching job carries on from its first missing chunk, and the backlog takes those items first.
- [x] **Browser page test times out in full runs.** (p2) [test] (done 2026-11-08 17:17) On 2026-11-08 both tests in `test/web/pages.browser.test.js` hit the 60 s timeout late in a full run (load average around 8 with the daemon's RIFE job), yet passed in 11 s run alone.
      Done (2.64.1): not the load (15 runs under a load of 8 all passed, in 24-34 s), but D-Bus: `browser.newPage()`, which has no timeout, waits on Chrome's calls to the session bus, and a bus that accepts but does not answer reproduced both failures exactly. The test's Chrome gets a missing bus address (refused at once), and each step a 15 s deadline that names it.
- [x] **The browser test still stalls opening a page.** (p2) [test] (added 2026-11-08) (done 2026-12-10 11:26) The D-Bus fix (2.64.1) was not the whole cause: a later full run failed both tests with "Chrome took over 15 s opening a page", with Chrome off the buses. It shows in about one full run in three and never alone; 3 runs with Chrome's stderr logged (`DEBUG=pw:browser`) did not catch it. The deadline error now carries every Chrome process's state and kernel wait channel; read them on the next failure (the GPU, which the daemon's RIFE keeps busy, is the next suspect: `--disable-gpu` would test it).
      2.77.0 launches Chrome with `--disable-gpu`; it had not shown in 7 full runs on 2026-11-10 before that. Close after a
      few weeks of runs without it. Five full runs right after: no stall, two of them at a load average near 24.
      2026-11-13: under a load of 30-60 (another project's tests) a page took 2 min to open, and a run whose Chrome hung
      while starting never exited: `before` timed out with the launch still pending, so `after` had no browser to close.
      2.81.1 gives the launch its own 45 s deadline, closes under a deadline, and otherwise kills this process's own
      Chrome descendants (reproduced with SIGSTOP on them: fails in 48 s and exits). The stall itself remains open.
      2026-12-04 (3.21.0): both stalled again in a full run beside a daemon restart and an `import` waiting on X, with
      the mpv integration and worker tests failing in the same run; all three files pass alone. The mocha process
      printed its summary and then never exited, so something in that run still outlives a failure.
      Done (3.98.0): headless Chrome still connects to $DISPLAY, and an X server that does not answer (as while `import`
      holds it) stalls newPage() past 15 s: reproduced with a stopped Xvfb. The test's Chrome gets no display now, and
      opens a page in 0.15 s with that Xvfb stopped.
- [x] **WebCommand's port test failed under load.** (p3) [test] (done 2026-11-08 18:29) It waited a fixed 20 ms for `run()` to print, and once found nothing.
      Done (2.64.3): the WebCommand tests wait for the line or the opened page itself, up to 5 s.
- [x] **Resume stopped reversals too.** (p3) [perf] (done 2026-11-13 23:07) `reverseVideo` still starts over when stopped; it is fast with VAAPI, but a long video under libx264 loses minutes. The same kept-chunks scheme would fit its chunked reverse.
      Done (2.80.0): `<id>.reverse.work` with a `job.json` (source size and mtime, chunk, chunks, encoder); a stopped or moved job keeps its chunks, and the bounce and smooth prunes delete those of items no longer bouncing. The bounce queue still only reaches a kept job when its item plays or is next.
- [x] **The smooth cache has no size cap.** (p3) [feature] (done 2026-11-09 17:54) `Smooth.prune` (`src/display/daemon/Smooth.js`) only deletes copies no longer wanted; unlike `display.bounce_cache_gb` there is no limit, and `~/.cache/backdrop/smooth` was 12 GB on 2026-11-09 (bounce 9.2 of its 10 GB). Add `display.smooth_cache_gb` with the same pruning, and show its use in `doctor`.
      Done in 2.68.0: lowest-rated first, newest first (as bounce), forward and reversed together; the backlog stops while the cache has no room for another copy of the average size, since a backlog copy made into a full cache would be pruned again.
- [ ] **RIFE is slow on integrated graphics.** (p3) [perf] (added 2026-11-08) Now on the CPU by default (2.79.0), about five times slower again. About one 1080p frame a second on the Iris Xe, so a 20 s clip at 0.5 takes about 30 minutes and the 39 slowed videos about a day. Try `-j` thread counts (load:proc:save), RIFE's half-resolution flow for 4K-sourced copies (`-u` off, `-x`), or the smaller `rife-v4` model, timing each on the same clip.
      Tried `-j` on 2026-11-08 (6 frames of 2560x1440 to 16, factor 3, the daemon paused, three rounds): `1:2:2` (the default), `1:1:2`, `2:2:2`, `2:4:4` and `4:8:4` all took 23.6-25.6 s, the spread within a round. RIFE is bound by the GPU, so threads change nothing; left at the default. What remains is the work itself: the smaller model, or fewer pixels.
      Tried the models on 2026-11-08 (same frames, daemon paused): rife-v4.6 26.0 s, v4.6 with `-u` 24.6 s, rife-v4 23.1 s, within the noise; one frame alone takes 7.5 s, about 5 s of it loading the model. v2/v3 only double the frames, and the lite models of the TNTwise fork are trimmed newer models, no lighter than v4.6. What helped: a 30 fps target (2.65.0), half the frames for a 0.5 video; #153 (0.3x of 25 fps) took 13.2 min at 30 against about 26 at 60.
      2026-11-27, the same 6 frames of 2560x1440 to 16 with rife-v4.6 on minerva (RIFE 20221029 installed at
      `display.smooth_rife`, which was missing there): GTX 960 with `-j 1:1:1` 9.7-10.9 s, with the default `-j`
      8.1-8.7 s, the 12-core CPU 74-78 s (beside an unrelated x265 encode). So minerva's GPU is about 2.4 times
      Charon's iGPU and 7 times its own CPU. 3.6.0 adds per-machine settings (`hosts` in the config), which let the
      shared file give minerva `smooth_gpu: 0` and charon `offload.hosts: [minerva]`; Charon's smoothing then runs on
      minerva's GPU and never on its own. Open until a smoothed copy has come back to charon that way.
- [x] **RIFE hung the iGPU and froze the machine.** (p1) [bug] (done 2026-11-13 22:18) On 2026-11-13 21:48 the kernel logged two
      "GPU HANG: ecode 12:1:8fddfff9, in rife-ncnn-vulka"; the rcs0 engine reset and then the full reset timed out, and
      Charon froze at 21:50 (no panic; the journal just stops). The i915 iGPU is the only GPU and Xorg runs on it, so a RIFE
      hang takes the desktop with it. 100 "Fence expiration time out ...rife-ncnn-vulka" warnings since 2026-11-10 15:55
      (backdrop's checkout changed at 15:52 that day), and 7 hangs in the boot before; none in earlier boots. `smoothVideo` (`src/library/smooth.js:207`)
      always passes `-g 0` with RIFE's default tiles and `-j`. Fix: add `display.smooth_gpu` (default `-1`, CPU; a
      device index opts in), and on the GPU pass `-j 1:1:1` and a small tile size (`-t 128`) so each submission stays far
      from i915's fence timeout. Smoothing is off until this lands (`smooth: false`, 2026-11-13).
      Done (2.79.0): `display.smooth_gpu` (default -1, the CPU), and `-j 1:1:1` on a GPU. This rife-ncnn-vulkan build has
      no tile option (`-h` lists no `-t`), so a GPU submission is still one whole frame. The CPU is about five times
      slower (29 s for 6 frames at 1080p with the default `-j`, about 1.7 cores, 2026-11-13).
- [x] **Stop RIFE on the kernel's fence warnings.** (p1) [feature] (done 2026-11-13 22:18) A "Fence expiration time out ... rife-ncnn-vulka"
      line comes before a hang. While a RIFE job runs, follow the kernel log (`journalctl -k -f -o cat`, or `/dev/kmsg`)
      in `daemon/Smooth.js`; on the first fence warning or "GPU HANG" naming rife, abort the job (the controller already
      stops it), turn smoothing off for the daemon's life, notify, and record it in `state.json` so `status` and `doctor`
      show it. Also cap each chunk's time (a few times what its pixels should take) and kill a chunk that runs past it.
      Done (2.79.0, `src/display/kernelLog.js`): `journalctl -k -f` per GPU job (`/dev/kmsg` is closed by
      `dmesg_restrict`); a fence timeout, hang or chunk past its limit (`rifeTimeLimit`: four times the job's slowest
      rate, 30 s a 1080p frame before one is timed) moves smoothing to the CPU for the daemon's life, resuming the job
      there, and notifies; an unreadable kernel log keeps it on the CPU. Shown in `state.json` `smoothing`, `status`
      and `doctor`.
- [x] **Turning smoothing off deletes every copy.** (p2) [bug] (done 2026-11-13 22:18) With `smooth: false`, `Smooth.reconfigure` calls `prune`,
      which keeps only what is playing (`wanted` needs `display.smooth`), so 13 GB of RIFE work (127 entries) would have
      gone on 2026-11-13; it was moved aside first. Turning smoothing off should stop making copies and keep the ones
      made (the cache cap still applies); deleting them belongs to `purge` or an explicit `--prune`.
      Done (2.79.0): `prune` no longer counts `display.smooth` off as unwanted, for copies or kept work; the originals
      play while it is off. No `--prune` was added: deleting the folder clears it, as doctor says.
- [x] **Doctor: warn when RIFE shares the display's GPU.** (p3) [feature] (done 2026-11-13 22:18) `doctor` checks the RIFE binary and model;
      also warn when `smooth_gpu` picks the device Xorg renders on (on Charon, the only one), since a hang there freezes
      the desktop, not just the job.
      Done (2.79.0): the `smoothing gpu` check warns with one render node (`/dev/dri/renderD*`), since mapping a
      Vulkan device number to Xorg's GPU is not reliable; also on an unreadable kernel log and the daemon's fallback.
- [x] **The first smoothing job after a start ignored the monitors.** (p2) [bug] (done 2026-11-08 17:53) `smoothing.begin()` ran before the daemon registered its monitors, so `smoothSize` fell back to the video's own size: #1622 was being made at 2560x1440 for a 1920x1080 screen, and a 4K source would be made at 3840x2160, four times the pixels. One of the 14 finished copies is 2560x1440 for this reason.
      Done (2.64.2): smoothing starts after the monitors, and no job starts while none is known.
- [ ] **Judge the bounce seam by eye.** (p2) [test] (added 2026-11-07) mpv sets up the decoder again where the video meets its reversed copy. On the desktop (2026-11-07, 2732x1440 at 24 fps, VAAPI) no frame dropped at the seam or the loop,
      but nobody has watched for a visible hitch, nor tried 4K at 60 fps or software decoding. If it shows, encode the copy to match the original's codec settings, or try `--demuxer-cache-wait`/a larger `--demuxer-readahead-secs`.
- [x] **Reversed copies outlive their bounce.** (p3) [chore] (done 2026-11-07 21:37) `bounce off`, `video_loop: loop` and items dropped from the playlist keep their copy until the item is purged, and `video_loop: bounce` grows
      `~/.cache/backdrop/bounce` by about 1.7x each played video with no limit. Have purge drop copies of items that no longer bounce, add a size cap (oldest played first), and show the cache's size in `doctor` or `stats`.
      Done: `display.bounce_cache_gb` (10) with the least recently played deleted first, copies of items gone, skipped or no longer bouncing deleted, their entries swapped back to the file, and the size in `doctor` (`Bounce.prune`).
- [x] **A small bounce cache encodes every play.** (p3) [perf] (done 2026-11-07 22:52) With 779 eligible videos (32 GB) and the 10 GB default, most copies are deleted before a video comes round again, so nearly every
      play costs one encode (13 s for an 11 s 1440p clip with VAAPI, at nice 19). Log encodes per day, and if they matter raise the default or keep copies of kept, higher-rated videos first.
      Done: eviction keeps the higher-rated and then the oldest copies (newest deleted first), so a steady set survives each pass instead of none, and `doctor` shows the encodes today and yesterday. Watch those counts before raising the default.
- [x] **The item that starts an encode bounces only from its next play.** (p3) [feature] (done 2026-11-07 22:52) Its entry is playing, so it is not swapped (reloading would restart it). When the copy is ready before its last pass, it could
      be swapped at the loop with `loadfile <url> replace` plus `start=` the current position, which needs a check that it shows no jump (`daemon/Bounce.js`).
      Done: `Bounce.planSwitch` switches it about 100 ms before the end of its pass (insert-next, playlist-next, old entry removed), carrying its play time; seen working on #1603 on the desktop. It waits for the next play when the video duration leaves no room for a whole bounce.
- [x] **The stacking integration tests time out under load.** (p3) [test] (done 2026-11-08 00:37) `test/display/stacking.integration.test.js` failed in two full runs on 2026-11-07 (one test, then two: "Timed out waiting for the other window at the bottom" and "for overlays below and above the visualizer"), the second while the live daemon was reversing videos; alone it passed 6 of 6. Its `waitFor` deadlines suit an idle machine: lengthen them, or wait on the daemon's restack having run (its state) before reading the stacking order.
      Done (2.63.0): it failed three tests in a run while RIFE smoothed in the background; the waits now allow 20-30 s (they return as soon as the order holds) and each test 120 s. That was not all: a 20 s wait still failed, since the test ran health checks every 0.5 s, and with 2.57.0's 5 s wait a slow load under load failed two in a row and the daemon killed a healthy mpv, whose new wallpaper went to the bottom. The test runs without health checks now; on the desktop two failures are 30 s apart.
- [x] **The stacking tests still time out at a load around 17.** (p3) [test] (done 2026-11-09 18:28) On 2026-11-09 (2.68.0 run) the same two tests failed in a full run ("the other window at the bottom: false" and "overlays below and above the visualizer", one overlay id null) while the live daemon smoothed with RIFE; alone, 4 of 4 passed with and without the change. The 2.63.0 waits are not enough when the GPU is busy too; find which step stalls (window map, restack request or the order read) from the daemon log before lengthening again.
      Done: not a slow step but a race. Every stand-in lowers itself whenever any window maps (at once and 200 ms later), so when `other-N` mapped, the visualizer and earlier stand-ins lowered themselves too; under load one of their late lowerings landed after `other-N`'s last, and nothing mapped again, so it never reached the bottom however long the wait. `lowWindow` now lowers it again on each check until it stays there for three; the wallpaper test turns the wallpaper back on in a `finally`, and the overlay test makes sure it is on, so one failure no longer fails the next. Passed 3 of 3 alone and 3 of 3 with every CPU busy.
- [x] **`doctor` counts smoothed copies without their size.** (p3) [bug] (done 2026-11-09 18:53) `checkSmooth` (`src/commands/DoctorCommand.js`) counts a copy as smoothed with `smoothedReady(media, dir)` and no need, so a copy smaller than the monitors (which plays the original) still counts as done. Pass `neededSize` for the daemon's monitors from `state.json`, as `backdrop copies` does, and say how many wait for a larger copy.
      Done (2.69.1): counted against the monitors in `state.json`; copies too small are named; without a daemon sizes stay unchecked.
- [x] **npm audit flags mocha's glob and minimatch.** (p3) [chore] (done 2026-11-13 23:07) Three moderate advisories (GHSA-g3hv-75wg-m249 and others) in `glob` 13 and `minimatch` 10 under `mocha` 12, dev dependencies only; `npm audit fix --force` would move mocha across a major version. Check for a mocha release that takes the fixed versions, or pin them with `overrides`, and run the suite.
      Done (2.80.0): mocha 12.0.3, the latest, still asks for glob ^13 and minimatch ^10; `overrides` pin glob ^14.0.6 and minimatch ^11.0.8 under it. `npm audit` is clean and the suite passes. Drop the override once mocha takes them.
- [x] **Why CUDA's probe became slow.** (p3) [test] (done 2026-11-27 21:30) Split from the decoder order item: mpv's CUDA probe stalled its start past the IPC timeout on the NVIDIA desktop on 2026-11-05, having been fine earlier that day, so 2.50.7 put VAAPI first. Unexplained, and VAAPI first is untried on another NVIDIA machine; time `mpv --hwdec=cuda` starts there and check the driver's state (`nvidia-smi`) when it is slow.
      Done 2026-11-27: persistence mode was off. With `nvidia-smi -pm 1` an mpv with `--hwdec=cuda` or `nvdec` starts
      in 1.25 s against 1.18 s for software decoding; the 19 s CUDA start of ffmpeg had the same cause.
- [x] **A reversal fails when its item is rated mid-job.** (p3) [bug] (done 2026-11-10 16:14) On 2026-11-10 at 15:46 item 299 was skipped (moved
      to `trash/`) while `reverseVideo` (`src/library/reverse.js`, run by `daemon/Bounce.js`) worked on it; ffmpeg failed
      on the missing file with VAAPI and again with x264, logging two `Reverse encode failed` warnings. Harmless, but
      noise and a wasted fallback. Fix: abort the job (its `signal`) when the item is rated or its path changes, or treat
      a missing input as a cancel, not an encoder failure.
      Done (2.75.2): `reverseVideo` and `smoothVideo` check for the input after a failure and stop quietly when it is gone;
      the daemon's jobs already queue the item again from its new path, and smoothing keeps its chunks to resume.
- [x] **Load thresholds ignore the CPU count.** (p3) [feature] (done 2026-11-21 23:24) `load.image_above` (12) and `load.off_above` (24) are absolute,
      but a load average only means something relative to the number of CPUs: 12 is heavily overloaded on 4 and comfortable
      on 32. Allow per-CPU values (say `per_cpu: true`, using `os.availableParallelism()`) or document how to scale the defaults
      (`src/display/LoadGovernor.js`, `config.example.yaml`, `docs/specs/config.md`). `screensaver.max_load` reads the same value.
      Done (v3.0.0): `load.image_above`/`off_above` and `screensaver.max_load` are loads per CPU (defaults 1.5 and 3,
      today's 12 and 24 on 8 CPUs); an absolute value over 8 is refused with how to convert it.
- [x] **The bounce and smoothing gates open together.** (p3) [perf] (done 2026-11-14 21:42) With `bounce_idle_load` and `smooth_idle_load` set alike,
      both `IdleGate`s open on the same reading, so a reverse encode (about 2.3 CPUs with VAAPI) and RIFE start together and
      their sum can cross one gate's stop load, closing it again. Each gate sees only the load, not the other job. Fix: let one
      queue wait while the other runs (smoothing first, or the playing item first), in `daemon/Bounce.js` and `daemon/Smooth.js`.
- [x] **`start` gives up on a daemon that is still starting.** (p3) [bug] (done 2026-11-13 23:41) On 2026-11-13 at a load average near 50 (another
      project's bats run beside it), `backdrop start` printed "Daemon did not start" while the daemon came up 22 s after it was
      spawned. `DisplayService.start` waits a fixed 15 s (`START_TIMEOUT_MS`) for `state.json`. Keep waiting while the
      spawned pid lives (up to a minute, say), and fail at once when it exits.
      Done (2.80.1): waits up to 60 s while the process runs, fails at once when it exits or is killed (saying which), and a
      timeout says the daemon is still running, with its pid.
- [x] **Smoothing ran at any load.** (p2) [feature] (done 2026-11-13 23:41) With no `load` section the level stays normal, so RIFE ran on the CPU
      at a load average of 64 (2026-11-13). Done (2.81.0): `SmoothGate` (`src/display/SmoothGate.js`), apart from the
      load section: starts after the 5-minute average per CPU stays under `smooth_idle_load` (0.25) for
      `smooth_idle_minutes` (10), stops a job (chunks kept) when the 1-minute average goes over `smooth_stop_load` (0.75).
      `status` shows the wait.
- [ ] **mpv died on a hotplug and the wallpaper stayed black.** (p2) [bug] (added 2026-11-10) On 2026-11-10 at 14:45:34 (local) a 1920x1080 monitor
      replaced the 2560x1440 one on DP-3; mpv exited with code 1, `handleExit` restarted it, and the next `Visualizer colors` read
      `{}`: no frame, so the screen behind the visualizers stayed black until a reboot. The log has no reason for the exit, since
      mpv's own output is not kept. Fix: give each screen an mpv log (`--log-file` under the runtime dir, last lines copied into the
      warning on exit), find why a geometry change kills it (playlist built for 1440p? the `smooth`/`bounce` work files?), and
      check after a restart that a frame arrives, retrying or notifying when none does (`src/display/Daemon.js` `handleExit`).
      Update 2026-11-21: v2.74.0 (after this) keeps mpv's last output (`outputTail`) in the exit warnings and kills and
      restarts an mpv that opens no file within 15 s, so the next one says why it exited. Still open: the cause, which
      needs a hotplug to reproduce, and an mpv that opens a file but draws no frame.
      Update 2026-11-27: 3.4.7 catches the second. 15 s after a start, an mpv that opened a file but reports
      `vo-configured` false (its video output failed: under Xvfb a failing `--gpu-context` gives exactly that) is killed
      for one more start, and a second blank start notifies instead of looping (`Daemon.checkFirstFrame`). Still open:
      the cause, which needs a hotplug to reproduce.
      2026-12-12 review: a failed start in the retry 10 minutes after giving up scheduled no further retry, so a
      monitor whose cause outlasted one retry stayed black until a hotplug (fixed in 3.107.1, see section 3's
      review items).
      Update 2026-12-12: the log has no exit at a hotplug since; three resolution changes on two monitors this morning
      (06:16-06:18) restarted cleanly. They showed the health check counting a screen still being restarted (its mpv not
      connected yet) as a failure, fixed in 3.111.0; enough of those in a row would have killed a good restart. The
      2026-11-10 exit itself is still unexplained; its exit output would now say why if it happens again.
- [x] **The monitor poll makes X re-read every monitor's EDID every 5 s.** (p2) [perf] (done 2026-11-10 15:51) `reconcileMonitors` runs
      `xrandr --listactivemonitors` every `MONITOR_POLL_MS` (5000); without `--current` xrandr asks the server to re-probe
      every connector, a DDC read of each EDID that blocks the X server (about 140 ms a call here, 2 reads with a laptop
      panel and one external; 96,000 reads over a 2.8-day session filled a 172 MB Xorg.0.log). `--current` halves it
      (the modesetting driver still re-reads the external's EDID on RRGetMonitors) and takes about 80 ms.
      Fix: react to RandR changes instead of polling (`i3-msg -t subscribe -m '["output"]'`, as polybar's output watcher
      does, or `xev -root -event randr`), keep a slow fallback poll (60 s) with `--current`, and use `--current` in the
      completion scripts too (`src/display/Monitors.js` `listMonitors`, `src/commands/CompletionCommand.js`).
      Done (2.75.0): `src/display/outputWatcher.js` follows i3's output events (live from the tick i3 sends each new
      subscriber, since `i3-msg -m` prints no reply); the 5 s timer reads the layout only without them or once a minute.
      Partly done (2.74.0): the log now carries the last 20 lines of xwinwrap's and mpv's output on an exit; an mpv that
      opens no file within 15 s is killed and restarted; giving up notifies. The cause is still unknown: the same exit
      (code 1, about 3 s after the start on a new output) also hit eDP-1 on 2026-11-09 23:48, when the restart worked. A
      resizing Xephyr did not reproduce it (16 starts mid-`xrandr -s`, all fine; no DRI3 there, and no output swap).
      Left: read the `output` of the next `mpv exited` warning after a monitor swap, and fix what it names (an X error
      suggests waiting for the layout to settle before starting, step 3 of the plan).
- [x] **Reversals have no NVENC encoder.** (p2) [perf] (done 2026-11-15 02:02) `ENCODERS` in `src/library/reverse.js` tries VAAPI, then
      libx264. On an NVIDIA machine (minerva) VAAPI fails, so every reversal falls back to CPU x264 even though mpv
      already prefers nvdec there. Add an `h264_nvenc` entry (`-cq 20`, `-preset p4`) ahead of x264 when the NVIDIA
      driver is loaded, the same probe `Daemon.js` uses for nvdec.
      Done in 2.87.0, partly: NVIDIA machines skip VAAPI (libx264 alone), and `ENCODERS.nvenc` exists but is not in
      `defaultEncoders`, since CUDA took about 19 s to start per ffmpeg on minerva (see the next item).
- [x] **A corrupt reversed copy hung mpv in a restart loop.** (p1) [bug] (done 2026-11-20 18:27) From 2026-11-20 05:42 the wallpaper froze every
      90 s: mpv 0.37 with nvdec deadlocked (main and vo threads in futex waits) on #245's bounce, the health check killed
      it, and the restart resumed the same item. The reversed copy had no usable stream: ffmpeg 6.1 writes a tmcd track
      from a timecode tag despite `-dn`, the container ran 0.04 s past the last frame so the last chunk (start 30.0 of
      30.03) held only that track, and the concat demuxer took its streams from it, the first file joined.
      Done (2.89.1): chunks are `-map 0:v:0 -write_tmcd 0`, chunks without frames are left out, the joined copy (and a
      copy fetched from an offload host) is probed before it replaces anything (`probeVideo`, `copyProblem`), and a
      second hang on one item drops it from every playlist for the run (`Daemon.onHung`, state.json `dropped`). A hang
      while mpv loads the next entry still counts toward the item before it.
- [x] **Reversed copies repeat a frame at some chunk seams.** (p3) [bug] (done 2026-11-20 18:39) #245 (720 frames, 23.976 fps) reverses to
      724: `-ss start -t chunk` with 2 s chunks does not fall on frame boundaries at 24000/1001, so a chunk can take the
      frame the next one also takes. A held frame per few seams, barely visible, but the bounce is meant to be seamless.
      Cut chunks by frame count instead (`-frames:v` from the start frame, as `smoothVideo` does), and assert the frame
      count equals the source's in `reverseVideo` (`copyProblem` already takes the count).
      Done (2.89.2): chunks are cut by frame count (`chunkFrames`, `trim=end_frame` ahead of `reverse`). A second
      cause turned up: the half-frame-early seek both copies used started each chunk on the frame before in videos muxed
      with one tick a frame (timebase 1/30), a repeat and a loss at every seam, and in smoothed copies a step back.
      `seekTime` seeks a quarter frame early for both. A count apart from the source's is logged, not refused, since
      container counts can be wrong or missing. Copies made before stay as they were.
- [x] **Smoothed copies made here are not probed.** (p3) [test] (done 2026-11-20 18:39) `smoothVideo` (`src/library/smooth.js`) joins its parts
      with `-c copy` and renames the result into place unchecked. Its parts come from PNG frames, so the tmcd failure
      behind the bounce hang cannot happen there, but a bad part would play as the same hang. Run `copyProblem` on the
      joined copy before the rename, as `reverseVideo` does.
      Done (2.89.2): the joined copy must hold the frames of its parts.
- [x] **A broken copy already in the cache is played.** (p3) [bug] (done 2026-11-20 18:50) `reversedReady` and `smoothedReady`
      (`src/library/reverse.js`, `smooth.js`) only check that the file exists. Copies are now probed before they are
      put in place, but one made before 2.89.1, damaged on disk, or copied in by hand is played as is, and a copy mpv
      cannot decode hangs it until `Daemon.onHung` drops the item. Probe a copy once before its first play (cached by
      size and mtime) and remove it when `copyProblem` finds fault, so it is made again.
      Done (2.90.0), at start rather than before each play: the bounce and smoothing queues probe every copy before
      the playlists load (`removeBrokenCopies`, four at a time) and remove those `copyProblem` faults, with a smoothed
      copy's recorded size. A copy ffprobe cannot read at all is kept, so a missing ffprobe cannot empty the cache.
- [x] **Turn NVENC on once CUDA starts fast.** (p2) [perf] (done 2026-11-27 21:30) minerva's GTX 960 has persistence mode off
      (`nvidia-smi -q`, though `nvidia-persistenced` is active), and each ffmpeg spent about 19 s starting CUDA, against
      about 1 s for a 1080p libx264 chunk on 12 cores (2026-11-15). Enable it (`sudo nvidia-smi -pm 1`, or drop
      `--no-persistence-mode` from the unit), time a finite `testsrc=...:duration=2` encode again under `timeout` and a
      `systemd-run --scope -p MemoryMax=2G`, and put `nvenc` ahead of `x264` in `defaultEncoders` if it beats libx264.
      Done in 3.5.0, with persistence mode on (2026-11-27): CUDA starts in about 1.2 s. A 2 s 1440p chunk takes 1.6 s
      with NVENC and 1.1 s with libx264 on an idle machine, but NVENC uses 1.9 s of CPU against 5.2 s and keeps its
      pace under load, so `defaultEncoders` puts it first on NVIDIA. `-cq 28` (was 20) matches libx264's crf 20 in size
      and SSIM; cq 20 made files twice the size.
- [x] **Tell when NVIDIA's persistence mode is off.** (p3) [feature] (done 2026-11-27 22:23) NVENC first (3.5.0) assumes it: without it each
      ffmpeg spends about 19 s starting CUDA, so a reversal of many chunks takes minutes, and `nvidia-smi -pm 1` does
      not survive a reboot. `backdrop doctor` could read `nvidia-smi --query-gpu=persistence_mode` and warn, and
      `defaultEncoders` could put libx264 first while it is off.
      Done in 3.5.1: `defaultEncoders` asks `nvidiaPersistence` (nvidia-smi, about 30 ms, once per job) and uses
      libx264 alone while it is off; `backdrop doctor` has an `encoder` check with the fix. minerva keeps it on
      through a drop-in for `nvidia-persistenced.service` in `/etc/systemd/system` (2026-11-27).
- [x] **Derived copies are keyed by the local media id.** (p3) [refactor] (done 2026-11-15 02:02) `reversedPath` and `smoothedPath`
      (`src/library/reverse.js`, `smooth.js`) name copies `<media.id>.mp4` / `<id>@<speed>.mp4`, and staleness compares
      mtimes with the item's file. Both are meaningful only in one database, so a copy made on another machine (or
      restored from a backup) cannot be matched. Keying by `sha256` (already UNIQUE on `media`) plus the parameters
      would make copies portable; needed before any offloading to a second host.
      Done in 2.87.0: copies are `<sha256>...`, readiness no longer compares file times, and the daemon renames
      id-named copies on start (`renameIdCopies`, `src/library/copies.js`).
- [x] **The wallpaper played inside a maximized terminal.** (p1) [bug] (done 2026-11-27 20:27) On minerva (one 2560x1440 monitor, i3)
      xwinwrap, finding no virtual root, parented its window into the maximized Alacritty, the one viewable window
      the size of the screen; `-fdt` only sets the window type. Done in 3.4.2: after each screen start
      `Daemon.placeWallpaper` asks X where mpv's `wid` sits (`X11.windowPlacement`) and reparents it to the root
      (`X11.reparentToRoot`) when it is inside a client window.
- [x] **Try the desktop placement under a real desktop window.** (p3) [test] (done 2026-11-27 20:52) `X11.windowPlacement` leaves a wallpaper
      whose ancestor is marked `_NET_WM_WINDOW_TYPE_DESKTOP` or `__SWM_VROOT` where it is, tested only with a fake tree.
      Run the daemon under xfdesktop or pcmanfm's desktop (an Xvfb integration test like `stacking.integration.test.js`)
      to confirm such a window is kept rather than moved to the root.
      Done in 3.4.3 with a stand-in rather than a file manager (neither is installed here):
      `test/display/placement.integration.test.js` runs a real xwinwrap over a screen-sized window, plain and marked as
      the desktop (`test/fixtures/standin-client.mjs`); it fails without `placeWallpaper`.
- [x] **Two daemons ran at once on charon.** (p1) [bug] (done 2026-12-04 02:25) On 2026-12-04 at 01:13 the daemon took over 60 s to start
      (mpv stuck on `VK_ERROR_INITIALIZATION_FAILED`), `backdrop start` gave up, and a start at 01:15 passed the
      "already running" check, which reads only `state.json`, written once the monitors run. Both ran wallpapers,
      visualizers and offload jobs (two workers on minerva). Fixed in 3.16.2: `daemon.lock` in the runtime dir
      (`FileLock`) is held from the start of `Daemon.start` until `stop`.
- [x] **charon's daemon takes over a minute to start.** (p2) [bug] (done 2026-12-04 03:03) On 2026-12-04 both starts on charon (01:13 and
      08:51) passed the 60 s `start` waits, the first ending in the double daemon fixed in 3.16.2. The log shows mpv
      failing `vk->CreateSwapchainKHR` (`VK_ERROR_INITIALIZATION_FAILED`), then loadfile and property calls timing out
      at 15 s each before the restarted mpv draws. Find why mpv's Vulkan swapchain fails on charon at start (another
      `gpu-api`/`vo` there, or waiting for the compositor), and have `start` say the daemon is still coming up rather
      than that it failed while the pid lives and holds `daemon.lock`.
      Fixed in 3.17.1: the 08:51 start had no Vulkan error; it spent 80 s probing 421 bounce copies under a load of
      50 from another project's tests. Copies that passed are recorded in `.checked.json` (`removeBrokenCopies`), and
      `start` returns `starting` (a printed note, not an error) past its wait or while another holds `daemon.lock`.
- [x] **audio.json is not written at start.** (p3) [bug] (done 2026-12-04 03:03) Each start on charon logs `Failed to write audio.json`: the
      rename of `audio.json.<pid>.tmp` fails with ENOENT, so `backdrop audio status` and polybar read nothing until
      the next role change. Something removes the temporary file (or the runtime dir is cleared) between write and
      rename; look at `AudioRelay`'s first write against the daemon's start-up clearing.
      Fixed in 3.17.1: `begin`'s write and the first role decision overlapped on one temporary name; writes now run
      one at a time (`AudioRelay.write`).
- [x] **Set when encodes start, and force them, from the CLI.** (p2) [feature] (done 2026-12-04 09:36) The idle gate's criteria
      (`display.<kind>_idle_load`, `_idle_minutes`, `_stop_load`) could only be changed in the YAML or the web Config
      page, and a waiting queue could not be started on a busy machine. Done in 3.18.0: `backdrop encodes` (status),
      `encodes gate bounce|smooth|all --idle-load --idle-minutes --stop-load` (written with `ConfigService`) and
      `encodes force bounce|smooth|all [on|off]` (a control request; `setForced` in `Bounce`/`Smooth`, in memory until
      the queue is empty, skipping the gate, the load level and the stop abort, not `offload pause`). Also fixed: a gate
      whose `idle_load` was set to null left waiting items until the next load, since `tick` read the new thresholds
      on both sides of its comparison.
- [x] **The NVENC reverse test fails after a driver upgrade.** (p3) [test] (done 2026-12-04 09:46) `makes the copy with NVENC where it is
      available` (`test/library/reverse.test.js`) failed on 2026-12-04 with `nvidia-smi` reporting `Driver/library
      version mismatch` (the NVIDIA libraries upgraded under the loaded kernel module, until a reboot): its skip checks
      the driver file, `ffmpeg -encoders` and persistence, not that NVENC opens, so ffmpeg fell back to libx264. Skip it
      too when a one-frame `h264_nvenc` encode of `testsrc` fails.
      Done in 3.19.0: the test skips when that encode fails.
- [x] **A forced smoothing queue runs the whole backlog.** (p3) [feature] (done 2026-12-04 09:46) `encodes force smooth` lasts until the queue
      is empty, and the smoothing queue holds every slowed video without a copy (`Smooth.backlog`), so a force can mean
      hours of RIFE under load. If that turns out too much in use, add `--count N` or `--for 30m` to `encodes force`
      (`EncodesService.force`, `Smooth.setForced`), or force only the urgent items (playing and next).
      Done in 3.19.0: `encodes force KIND --count N` ends the force after N jobs (`countJob`; one stopped and queued
      again does not count); without it a force still lasts until the queue is empty.
- [x] **Unguarded async callbacks can bring the whole daemon down.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) Any unhandled rejection reaches `crash()`, which stops every wallpaper and visualizer. Daemon.js's `property-change` handler calls `onFileLoaded` with no catch (`getMediaByPath`, `setSetting`, `notify`, `bounce.onLoaded`'s swap run outside any try), and `pollMonitors`/`checkMonitors` end with `visualizers.sync()` + `writeState()` unguarded. A rescan holding the write lock past busy_timeout, or a full /run/user, then tears everything down. The crash handlers are registered only after `start()` (which can take a minute) and with `once`. Catch and log in the handlers; register them before start, with a reentry guard.
- [x] **A failed start leaves wallpapers running in a process that never exits.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) In `startUp`, `visualizers.sync()` and the last `writeState()` run after the screens started and outside the try that calls `stop()`; `start()` only releases the lock and rethrows. mpv pipes and the offload timer keep node alive with wallpapers up and no state.json, and the next `backdrop start` starts a second set on top (`reapOrphans` skips children.json while its pid lives). Run `stop()` on any failure after the reap.
- [x] **next/prev with `display.fade_ms` leave a stream wallpaper black.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) `DisplayControl.next/prev` fade mpv's brightness to -100; `onFileLoaded` restores it through `wallpaperFade.loaded(screen)`, but `onStreamLoaded` (Daemon.js:999) never does and mpv keeps brightness across files. Call `wallpaperFade.loaded` there too.
- [x] **CLI playlist reloads replace a stream preset with library items.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) `DisplayControl.mode`, `playlist`, `appendMedia` and `refreshMedia` load or append straight into mpv; only the daemon checks `playingStreams`. With a stream preset in force, `backdrop mode image` or an import's append puts library items over the streams. Skip when a stream preset holds the monitor, or send these to the daemon as control requests.
- [x] **state.json names the daemon by pid alone.** (p2) [risk] (added 2026-12-08) (done 2026-12-08 22:43) After a SIGKILL, OOM kill or `crash()`'s `exit(1)` the state file stays; once the pid is reused, `readState` says running, `stop`/`restart` SIGTERM that process, `sendControl` SIGUSR1s it (default action: terminate) and `start` refuses. Write the `/proc` start time beside the pid (as FileLock and children.json do) and compare it.
- [x] **MpvClient emits 'error' with no listener.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 22:59) MpvClient.js:42 re-emits socket errors after connect; `DisplayControl.withClient` and `LavfiVisualizer.windowOf` attach no listener, so ECONNRESET from a dying mpv throws ERR_UNHANDLED_ERROR (a crash in the daemon). Emit only with listeners; `handleClose` already rejects what is pending.
- [x] **MpvClient decodes each chunk on its own.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 22:59) MpvClient.js:53 `chunk.toString('utf8')` splits multi-byte characters across reads: long `playlist` replies with non-ASCII stream titles come back with U+FFFD. `setEncoding('utf8')`, as for sleeved.
- [x] **X11Watcher can reconnect after it was stopped.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 22:59) `start()` checks `stopped` only right after `connect()`; a stop during the InternAtom/QueryTree awaits leaves an open X connection, keeping the stopped daemon's process alive. Check again after the awaits and close the client.
- [x] **Playlist edits by a stale index can remove the wrong entry.** (p3) [risk] (added 2026-12-08) (done 2026-12-08 22:59) `refreshEntries`, `removeFailedEntry`, `dropEntries` and `syncPlaylist` read `playlist` once and remove by position, while `onLoadFailed` (end-file, outside the queue) and other processes change it. Re-read and resolve the index by entry id before each remove.
- [x] **A given-up monitor cannot come back without a full restart.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 22:59) After MAX_RESTARTS the dead screen stays in `screens`, so state.json keeps its socket (CLI gets ECONNREFUSED) and `start --wallpaper` / `startWallpapers` skip it. Drop it from `screens` so a hotplug check, `start --wallpaper` or a cooldown retry can start it.
- [x] **Misplaced comment in runtimeFiles.js.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 22:59) runtimeFiles.js:15-24: `controlPath`'s comment sits above `screensaverPath`, run into the screensaver's.
- [x] **A stop during startup leaves wallpapers running.** (p3) [bug] (added 2026-12-10) (done 2026-12-10 14:56)
      `Daemon.run()` registers SIGTERM and SIGINT only after `await this.start()`, which takes seconds with
      detached xwinwrap and mpv already up; a logout or Ctrl-C then kills only the daemon. Register first, and
      stop once the start settles. Done (3.101.1).
- [x] **`dim` ignores the night dim.** (p3) [bug] (added 2026-12-10) (done 2026-12-10 14:56)
      `DisplayControl` and `LibraryService` take max(item, music dim) while `Dims.shownDim` also takes
      `display.night_dim`, so `backdrop dim 0` at night goes to full brightness until the next load. Publish the
      combined floor in `state.json` for both. Done (3.101.1).
- [x] **Commands the daemon waits for have no timeout, and monitor changes skip its queue.** (p3) [risk] (added 2026-12-10) (done 2026-12-10 14:56)
      `run` (`Monitors.js`) sets no `timeout` for xrandr, pactl, xprintidle or playerctl, so one that hangs
      holds the queue, `stop()` or the start. `reconcileMonitors` also runs outside the queue, so it can race a
      control request's `startWallpapers`. A default of 5-10 s, and the reconcile through `enqueue`. Traced, not
      reproduced. Done (3.101.1).
- [x] **Two processes migrating the database at once: one fails.** (p3) [risk] (added 2026-12-10) (done 2026-12-10 14:56)
      `migrate()` reads `user_version` once, outside the transaction; the daemon and a polybar `backdrop status`
      starting right after an upgrade give "duplicate column name" (reproduced from v9). Read it again inside
      each transaction and skip the steps done. Done (3.101.1).
- [x] **The load check waits on a monitor check queued behind it.** (p1) [bug] (added 2026-12-12) (done 2026-12-12 09:04) `LoadShedding.apply` awaits `daemon.reconciling` when the level goes to off (src/display/daemon/LoadShedding.js:88), from inside the queue (`load.check`, Daemon.js; `ConfigChanges.apply`), while `reconciling` is itself a queued task: the queue waits on itself for good, most likely under the high load that brings off. Drop the await (reconcile already runs in the queue, so it cannot overlap `stopWallpapers`). Same class as the 3.112.2 NowPlaying deadlock.
- [x] **SIGTERM can still hang on the queue through the encode and relay jobs.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 09:10) `Daemon.stop` bounds only `reconciling`, then awaits `bounce.stop()`, `smoothing.stop()` and `audioRelay.stop()`, each of which ends in `daemon.enqueue` (Bounce.js, Smooth.js, AudioRelay.js): one hung task still blocks `backdrop stop`. Wrap each in `settlesWithin(..., stopGrace * 2)`.
- [x] **Song and wallpaper events hold the queue for color fades.** (p3) [perf] (added 2026-12-12) (done 2026-12-12 09:10) `songPulse` awaits the 1.5 s pulse fade inside the queued lyrics message (Daemon.js), and `AutoPreset.decide` awaits each monitor's `sampleScreen` with its `palette.transition` fade, one after another: each song change can delay CLI requests by seconds. Start fades without awaiting them; in `decide` await only the sample.
- [x] **Speed has no bounds.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 09:14) `parseSpeed` (src/display/DisplayControl.js) accepts 0, 0.001 (rounds to 0), 500 and steps below zero; `DisplayControl.speed` stores it before mpv refuses it, so every later play reapplies it, and rating sync now carries it to the other machine. Clamp or refuse outside 0.01-100 (docs/specs/database.md) in `parseSpeed`, which LibraryService.adjust also uses. (The database already refused values outside the range; a step past it failed instead of stopping there.)
- [x] **A crashed daemon leaves plays playing in history for good.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:14) `plays.seconds` is set only by `endPlay` on a clean switch or stop; after SIGKILL, OOM or power loss those rows stay NULL and `backdrop history`, its JSON and the menu show them playing. At start, close open plays with the next play's `started_at` on that monitor, else as ended with an unknown length.
- [x] **Hang counts never expire.** (p2) [risk] (added 2026-12-30) (done 2026-12-30 00:35) `recordHang` (`src/database/DatabaseManager.js:895`) adds to the
      count across restarts and `last_at` is never read, while most hangs are the NVIDIA driver's at random video
      changes, and one while mpv loads the next entry counts toward the item before it. Two unrelated hangs months
      apart drop an item for good. Count only hangs within a window (a day), or reset the count after a clean play.
- [x] **A hang is stamped with the original file, not the copy mpv played.** (p2) [bug] (added 2026-12-30) (done 2026-12-30 00:35) `onHung` stamps
      `media.path` (`src/display/Daemon.js:1442`), but mpv often plays a reversed or smoothed copy (`playUrl`), the
      cause of past hangs. Rebuilding the copy leaves the original's stamp unchanged, so `loadHangs` keeps the item
      dropped. Stamp the file played (`forwardPath` and the reversed path), or clear the item's hangs when Bounce or
      Smooth replaces a copy.
- [x] **A hung item comes back on a changed file only at a restart.** (p3) [bug] (added 2026-12-30) (done 2026-12-30 00:35) The notice says the item is
      left out until its file changes, but the file is checked only in `loadHangs` at startup. Check the drops again
      on an import or on the daily purge, or say "until the daemon restarts with a changed file". Also fix the
      comments that still say "until the daemon restarts" (`Daemon.js:1432`, `Playlist.js:190`) and the stray
      `retry` comment above `loadHangs`. Tests: an item back after its size or mtime changes.

## 4. Media sources

- [x] **Pexels rate limits are not remembered.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 05:35) On a 429 `PexelsSource` does not read the rate-limit headers, so `this.rateLimit` keeps its last good values and the pre-check never trips; `source_rate_limit:pexels` is saved but only `stats` reads it, so each new process sends requests into a known-exhausted quota. `download` counts a 429 as one failed item and goes on, failing every later item the same way. Stop the run at the first 429 with "rate limited until HH:MM, N remain", and check the saved limit before the first request.
- [x] **A removed Pexels item can come back.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 05:36) `backdrop remove` deletes the media row (`deleteMedia`), unlike `purge`, which keeps it so a later search does not offer the item again: the next search for the same query inserts the source id as new and `download` fetches it again. Keep a row (status removed, no file) or a tombstone of removed source ids.
- [x] **A search failing on its first page leaves an empty saved search.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 05:35) It shows in the facets, completion and `--query` matching though it found nothing. Drop the search row when no page was read.
      Since 2.24.0 `Daemon.applyLimits(screen, media, { elapsed })` recomputes limits mid-play for duration changes;
      observing mpv's `speed` property in `startScreen` and calling it on a change would close this.
- [x] **Source plugin interface.** (p1) [refactor] (done 2026-10-27 14:46) `Source`/`SourceRegistry` provide search, metadata, normalized download
      variants and quota information; Pexels is the first adapter. Source-specific credentials are checked only on API requests.
      See `docs/specs/sources.md` for the contract and current Pexels endpoints.
- [ ] **Unsplash source.** (p2) [feature] (added 2026-10-21) Official API, images only; requires an access key and attribution/download-tracking per their guidelines.
- [ ] **Other free sources.** (p3) [feature] (added 2026-10-21) Only sites with a public API qualify; scraping is out (decided 2026-10-21).
      That excludes MoeWalls and wallsflow.com (checked 2026-10-21: `/api/` redirects to the homepage, no developer docs).
      Candidates: Wallhaven (API with resolution filters), Pixabay (API, has video). Pick after the interface exists.
- [x] **Pexels adapter not run against the live API.** (p2) [test] (done 2026-10-31 12:57) Search, metadata, variants, download and `--upgrade` are only tested against mocked responses.
      Run a manual smoke test with a real key, record any differences in `docs/specs/sources.md`, and consider an opt-in live test gated on `PEXELS_API`.
      Partly done 2026-10-31: a live `search-images` (axios 1.21.0) paged through 161 pages cleanly; metadata, download
      and `--upgrade` remain untried live.
      Done in 2.32.2: search, metadata, download and `--upgrade` run live for both kinds (scratch library, one page per
      kind). Found and fixed: Pexels' fixed-shape crops (`fit=crop`) were picked at small targets; now left out, also
      from stored rows (`usableVariants`). Opt-in `test/sources/pexels.live.test.js` (`BACKDROP_LIVE_TESTS=1`).
- [x] **Duplicate downloads are retried forever.** (p2) [bug] (done 2026-10-27 23:02) When a downloaded file's sha256 matches an existing item, `downloadItem()` throws
      `Duplicate content of #N` and leaves the pending row as `new`, so every `backdrop download` fetches it again, and its search queries never reach the kept copy.
      Record the duplicate (e.g. `media.duplicate_of`), move its `search_results` to the original, and exclude it from pending lists.
      Done: schema v6 `media.duplicate_of` (no foreign key); searches that return a known duplicate credit the original.
- [x] **A search has no page cap.** (p3) [feature] (done 2026-11-20 18:50) `SearchCommand` follows `nextPage` until results run out or the
      rate limit hits, so a broad query with a small `--per-page` spends one request per page (161 for "ocean" at
      3 per page on 2026-10-31; the live quota headers report a limit of 25,000, so that was about 0.6% of it). Add `--max-pages` (and a `sources.<name>.max_pages`
      default), or warn when `--per-page` is small and the query broad.
      Done (2.90.0): `--max-pages` and `sources.<name>.max_pages` (0, the default, for no limit); a search the cap
      stops warns that more results remain and reports `capped` in its summary.
- [x] **Downloads have no size limit or stall timeout.** (p3) [bug] (done 2026-11-13 23:07) `downloadFile()` streams whatever the server sends; axios `timeout` is not verified to cover
      a body that stalls mid-transfer, and nothing caps the size. Abort when no data arrives for 30s and when bytes exceed Content-Length (or a configured maximum).
      Done (2.80.0): `downloadFile` fails after 30 s without data (aborting the request) and when more bytes arrive than Content-Length. No configured maximum, so a download without a Content-Length is still uncapped.

## 5. Local library import

- [x] **Auto-import local files as pre-approved.** (p1) [feature] (done 2026-10-21 22:30) Scan configured directories (and `backdrop import <dir>`), add files directly to the kept library with rating 2/3 and no review step.
      Done: `backdrop import`, rescanned on every daemon start; copies (originals untouched), dedupes by SHA-256, skips unchanged files by size/mtime, rejects < 1024x768.
- [x] **Consistent names for imports.** (p2) [feature] (done 2026-10-21 22:30) Rename imported files to a sequential `local-<n>.<ext>` (no category detection, decided 2026-10-21).
      Keep the original filename and path in the DB; never reuse a number after deletion.
- [x] **Watch mode for import directories.** (p3) [feature] (done 2026-10-31 14:26) Pick up new files while the daemon runs (fs.watch / inotify) instead of only on start or `backdrop import`.
      Done (v2.34.0): `library.watch_imports` (default on) watches the folders recursively; a change, once quiet for 2s, runs the usual
      import over every folder, leaving files changed in the last 2s for another pass. Changes a network share gets from other
      machines are not seen (inotify) and wait for the next start or `backdrop import`.
- [x] **No command to remove an item from the library.** (p2) [feature] (done 2026-10-27 14:46) `backdrop remove <id>` or `backdrop remove --current [--monitor <name>]`
      deletes the file and media row after removing all playlist references. `imported_files` keeps the source record so unchanged originals are not re-imported.
- [x] **Animated WebP imports as a still image.** (p3) [bug] (done 2026-10-31 14:26) ffprobe cannot decode animated WebP, so `probe.js` classifies it as `image`; detect the ANIM chunk and treat it as `gif`.
      Done (v2.34.1): the premise was wrong. FFmpeg 7.1 reports a 0x0 picture, so these were rejected as `unsupported` ("no picture
      stream"), and mpv 0.40 cannot play them either. Now the VP8X animation flag gives the reason, `doctor` lists the files with a
      conversion hint, and an FFmpeg that decodes them (probe succeeds) imports them as `gif`.
- [x] **Unsupported imports are never retried.** (p3) [feature] (done 2026-11-21 22:14) `imported_files` keeps `unsupported` with the file's size and mtime,
      so an unchanged file is skipped even after an FFmpeg upgrade could read it (animated WebP with FFmpeg 8). `backdrop import --retry`
      (or `rescan`) could clear those records, or the record could note the ffprobe version it was checked with.
      Done (v2.94.0): schema v11 records the FFmpeg version per file; an unsupported file is probed again once it changes, a too
      small one once the minimum lets it in, and `import --retry` checks unsupported, too small and failed ones again.
- [x] **Import progress for large first runs.** (p3) [feature] (done 2026-10-27 16:31) The first scan hashes and copies everything; the daemon logs only a summary at the end. Log periodic progress, and show a running count in `backdrop import`.
      Done: the daemon logs the file total and progress every 30s; `backdrop import` shows a progress bar.
- [x] **Edit rating during playback.** (p2) [feature] (done 2026-10-27 14:46) `keep N` changes the effective current rating for imported items;
      prior ratings remain as undo history, and repeated ratings do not duplicate playlist entries or restart media already in the library.
- [x] **Concurrent imports can collide.** (p3) [bug] (done 2026-10-31 14:26) `backdrop import` and the daemon's startup import can scan the same folders at once; both may copy a file
      before either commits, so the second likely fails on the unique `sha256` and is recorded as `failed`. Take a lock file in the data dir for the duration of an import,
      and have the second importer wait or skip.
      Done (v2.33.2): since v2.2.0 a lost race was already recorded as a duplicate and its copy removed; what remained was the
      doubled hashing and copying and a used `local-<n>` number. `import.lock` beside the media directory (pid and start time,
      so a crashed holder is taken over) now runs one import at a time: `backdrop import` waits, the daemon skips.
- [x] **Tag-based playlists and search.** (p2) [feature] (done 2026-11-21 21:41) `media_tags` (schema v7) is filled from file names, page slugs
      and descriptions, and lists filter with `--tag`. Since v2.17.0 `pending`, `download` and `next` also take `--tag`
      and `--query` (`src/library/match.js`), but `next` only jumps once. Next: show tag counts in `stats`, add a `tags`
      command listing them, and let the daemon or screensaver play a playlist built from tags (e.g. `backdrop mode video --tag ocean`).
      Done (v2.93.0): `backdrop playlist --tag/--query/--keywords` stores a filter (`playlist_filter`) that `eligibleMedia`
      applies to every playlist until `--clear`, falling back to everything (with a notification) on a monitor it leaves
      empty; `backdrop tags` lists tags with counts; `stats` shows the top ten. Screensaver playlists remain in section 7.
- [x] **Set the playlist from the menu and web page.** (p3) [feature] (done 2026-11-21 22:14) `backdrop playlist` is CLI-only; the menu and the
      web Now page only show the filter. The web Library page already filters by tag and query, so a "Play these"
      button there could set the same filter (a `POST /api/playlist` calling `DisplayService.playlist`), and the menu
      could offer the most used tags (`getTagCounts`) as a submenu.
      Done (v2.94.0): `t` in the menu (the 20 most used tags, or everything), "Play these as the playlist" on the web
      Library page (`POST /api/playlist`), and Clear on the Now page.
- [x] **No shell completion for `--query` values.** (p3) [feature] (done 2026-10-31 14:26) `--query` must match a saved search exactly, so completing
      it from `searches` (a helper like the monitors one in `src/commands/CompletionCommand.js`, reading the database or a
      `backdrop queries` listing) would save typing and typos; `--tag` could complete from `media_tags` the same way.
      Done (v2.35.0): both scripts read saved queries (newest first) and tags (most used first) from the database with the
      `sqlite3` CLI, whose path is written into the script, falling back to the hidden `backdrop complete-values` without it.
- [x] **Frame rate unknown until a video plays.** (p3) [feature] (done 2026-10-28 20:35) Videos added before v7 get `fps` from mpv the first time
      they play. A `backdrop rescan` (ffprobe over existing files) would fill it at once and could also re-check sizes.
      Done: `backdrop rescan` fills missing frame rates; `--all` re-checks kind, size and duration of every file.
- [x] **ffprobe takes about 0.4s per file.** (p3) [perf] (done 2026-10-31 14:26) It decodes part of each file to fill in stream details, so `rescan` of
      204 videos took 74s at two cores (2026-10-28), and large imports pay the same. Probe several files at once in `rescan`
      and `Importer` (a small worker pool), or lower `-probesize`/`-analyzeduration` if the fields stay correct.
      Done (v2.33.1): most of the time is ffprobe starting up (about 0.15s of 0.19s on 2026-10-31), and lower probe sizes saved
      about 5%, so `rescan` and imports now hash and probe four files at once (two in the daemon) and still add them in path order.
- [ ] **Pre-calculate average brightness.** (p3) [feature] (added 2026-10-31) Measure each item's average brightness once and store it, so later
      features can react to how light the wallpaper is: automatic dim/opacity defaults for bright items (`background: auto` already works this out per load from `sampleMedia`, for one frame), and terminal
      (Alacritty) opacity that follows the wallpaper. Measure at import/download and in `backdrop rescan` (a schema v10
      `media.brightness` column, 0-1 luma): images from one downscaled decode, videos averaged over a few frames (ffmpeg
      `signalstats` YAVG, or the `sampleMedia` decode in `src/visualizer/palette.js` at several timestamps), since one frame
      misrepresents videos that change a lot. Open questions: whole-frame average vs the region under a window (palette's
      `stripPixels` already does regions); and how to drive the terminal: rewriting `picom.conf` opacity rules means a
      picom reload per change, while `alacritty msg config window.opacity=N` or setting `_NET_WM_WINDOW_OPACITY` (which picom
      honors) changes it live without touching the file.
- [x] **A failed import copy leaves `local-N.ext.partial` in media/ forever.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:02) Importer.js:216: nothing removes the partial when the copy or rename throws (ENOSPC, EIO, the source gone), and N is never reused. Remove it on failure.
- [x] **Symlinked media in import folders is ignored.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:02) Importer.js:56: a symlink's Dirent is not `isFile()`, so a curated folder of links imports nothing and says nothing. Stat links and accept regular media files.
- [x] **Missing indexes on `search_results(media_id)` and `imported_files(media_id)`.** (p3) [perf] (added 2026-12-08) (done 2026-12-08 23:02) `--query`/`--keywords` filters run a correlated subquery scanning `search_results` per media row; deletes scan both tables. Schema v12 with both indexes.
- [x] **The thumbnail cache is never pruned.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 23:02) `<id>.jpg` and `<id>.still.jpg` in `paths.thumbnails` stay for purged and removed items. Remove them in `purgeTrash`/remove, or sweep ids without media in the daily purge.
- [x] **Removing an anchored key leaves a dangling alias.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) ConfigManager `removeYaml` (204) checks only parse errors and `hasIn`; an unresolved alias throws only on `toJS()`. Deleting a preset that another merges (`<<: *calm`) or resetting such a field writes a config the next load and daemon start reject. Validate with `toJS()` as `spliceYaml` does, or refuse.
- [x] **setInFile/removeInFile drop the config's mode and replace a symlink.** (p2) [risk] (added 2026-12-08) (done 2026-12-08 22:43) `writeFile` (557) writes `config.yaml.<pid>.tmp` with the umask's mode and renames it over the config: a 0600 config holding `sources.pexels.api_key` becomes 0644, a stow symlink becomes a plain file, and two web edits at once share the temp name (one is lost). realpath the target, keep its mode, serialize writes.
- [x] **A failed COMMIT leaves the transaction open for good.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) DatabaseManager.transaction (227) lowers the depth before COMMIT; a COMMIT that throws (disk full, I/O, BUSY) lowers it again to -1, `ROLLBACK TO sp0` fails and hides the error, the write lock stays held and every later transaction fails on `SAVEPOINT sp-1`. Lower the depth only after COMMIT/RELEASE; in the catch roll back only while `isTransaction`.
- [x] **One unreadable subfolder aborts the whole import.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 09:21) `Importer.findFiles` (src/library/Importer.js) uses recursive `readdir`, which throws EACCES at the first unreadable subfolder (`lost+found`, a root-owned dir): `backdrop import` imports nothing and the daemon's start and watch imports fail every time. Walk the tree with a try/catch per directory that logs and goes on.
- [x] **Symlinked folders are followed with no loop check.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 09:21) On Node 26 the recursive `readdir` descends into linked directories, and `isInside(file, media/trash)` sees only the link path: a link to `..` gave 80 duplicate rows for 2 files (each hashed), one to `~` would walk the home folder. Walk directories ourselves, tracking visited realpaths and checking targets against media and trash; decide whether links are followed at all.
- [x] **`import` refuses a single file.** (p3) [ux] (added 2026-12-12) (done 2026-12-12 09:21) `backdrop import ~/Downloads/clip.mp4` fails with ENOTDIR (Importer.js passes any path to readdir). Accept a media file as it is, and say so in import's Arguments.

## 7. Screensaver

- [x] **Screensaver mode.** (p2) [feature] (done 2026-11-05 14:56) An empty i3 workspace per output with the bars hidden and its own preset, ended by Escape or `$mod+Delete` through an i3 binding mode.
      Done in 2.50.0: `src/display/daemon/Screensaver.js`, `backdrop screensaver`.
- [x] **Rate wallpapers from the screensaver.** (p2) [feature] (done 2026-11-05 14:56) The i3 mode keeps `$mod+m`, `$mod+w` and `$mod+Shift+w`, and only asking ends the mode, so a rating cannot.
- [ ] **Idle trigger: try it for real.** (p2) [feature] (added 2026-11-05) Built and off by default (`screensaver.idle`, `idle_minutes`, `max_load`), tested only with fakes. It should also not start over a fullscreen window
      or a video call, and it ends only with Escape like the key does; decide whether input should end an idle start.
- [ ] **Polybar once came back in the screensaver.** (p2) [bug] (added 2026-11-05) A capture on 2026-11-05, about 27 s into a real entry at load 20, showed polybar on screen and no ring or bars, with the veil up.
      A later entry logging the stacking and polybar's map state every 0.5 s for 22 s stayed correct throughout, as did a run without the workspace switch, so polybar's return is unexplained.
      2026-12-12: not seen again in a month of screensaver use, nor in the 71 preset screenshots of 2026-12-11 (all
      cropped below polybar's top bar with it hidden). Keep open one more month, then drop. The missing ring and bars are probably silence: the music was playing on a phone, so nothing reached the desktop's sink, and the ring's thin circle is easy to miss under the veil.
- [x] **Screensaver on two monitors.** (p2) [test] (added 2026-11-05) (done 2026-12-12 08:01) Only tried on one output. `enterWorkspaces` names the others `backdrop-<output>` and restores each, tested on i3 under Xvfb with one output and with fakes for two; real multi-monitor focus and restore are unseen.
      2026-12-12, on DP-0 and HDMI-0: entering put `backdrop` on DP-0 (focused) and `backdrop-HDMI-0` on HDMI-0;
      leaving brought back each output's workspace and the focus. The first try hung: leaving timed out ("The daemon did not
      answer") because the automatic preset's song listener waited in the daemon queue on its own pick; fixed in 3.112.2.
- [x] **Show the screensaver in `status`.** (p3) [feature] (done 2026-11-10 17:01) `state.json` has `screensaver`, but `backdrop status`, `--json` (`docs/specs/json.md`) and the docs do not mention it, so the only way to ask is `backdrop screensaver status`.
      Done (2.76.0): a `Screensaver` row in plain `status`; `--json` already had `screensaver`.
- [x] **`doctor` does not know the screensaver's needs.** (p3) [feature] (done 2026-11-10 17:01) Nothing checks for the i3 `screensaver` mode (without it Escape cannot end the mode; `i3-msg -t get_binding_modes` tells), `polybar-msg`, `xprintidle` with `screensaver.idle` on, or `projectMSDL` with a preset using it.
      Done (2.76.0): a `screensaver` group: the i3 mode, hook tools (first word of each), xprintidle with idle, projectMSDL for a projectM look.
- [x] **Empty ring when the music is elsewhere.** (p3) [feature] (added 2026-11-05) (done 2026-12-10 14:45) With sound on a phone, sleeve follows Spotify but nothing reaches the desktop's sink, so the bars are empty and the ring is a bare circle. Hide it in silence with the bars, or leave it. Decided so far: leave it, no fake motion. Done (2.91.0): every look with lyrics hides GLava in silence (`only_while_playing`); checked 2026-12-10.
- [x] **Hide the pointer in the screensaver.** (p2) [feature] (done 2026-11-10 17:39) Nothing hides it yet; `on_enter` could run `unclutter`, or backdrop could do it itself.
      Raised from p3 after 2026-11-10: with the wallpaper black (see the mpv hotplug item), a lone moving pointer over a black
      screen that ignores every key looked exactly like a frozen desktop, and the machine was hard-reset.
      Done (2.77.0): XFixes HideCursor on a connection the daemon holds (`hidePointer`, `src/display/x11.js`),
      so a crash shows it again; `screensaver.hide_pointer`.
- [x] **A second `$mod+Delete` turns the screensaver back on.** (p2) [bug] (done 2026-11-10 17:01) Inside the mode `$mod+Delete` runs `screensaver off`;
      outside it runs `screensaver toggle`. On 2026-11-10 an exit at 14:46:21 was followed by `$mod+Delete` at 14:46:34 (the
      desktop still looked black, so it seemed nothing had happened), which entered it again (`trigger: key`). Fix: ignore an
      `on`/`toggle` from the key for a few seconds after leaving, or bind the outside key to `on` and keep `off` for the mode only
      (`src/display/daemon/Screensaver.js` `apply`, `~/.config/i3/conf.d/70-menus.conf`).
      Done (2.76.0): leaving on request notifies "Screensaver off". Binding the outer key to `on` would not have helped: outside the
      mode toggle already means on. No re-entry guard: the 13 s gap would have needed one long enough to block a deliberate return.
- [x] **Nothing on screen says the screensaver is on.** (p2) [feature] (done 2026-11-10 17:39) When the wallpaper and visualizers are not drawing, the
      screensaver is an empty workspace under a key grab with no clue how to leave. Show a short hint ("Esc to leave") for a few
      seconds on enter and on any swallowed key, or notify through the notification daemon when a key is pressed in the mode.
      Done (2.77.0): a notification on entering and on input while it runs (xprintidle polled every second, the
      idle time falling), at most every 20 s; `screensaver.hint`. i3 cannot bind every key in a mode, hence the polling.
- [x] **Follow the load levels.** (p2) [feature] (done 2026-12-04 19:59) Partly there: the screensaver's preset uses the daemon's visualizers, so they stop at `off` and projectM stops at `image`, and `max_load` holds back an idle start. Streams: since 3.27.0 a
      wallpaper preset of streams plays only while a monitor shows video, so the load's image hold plays the library's
      images instead. Missing: deciding whether the empty workspace should stay up at `off`, when nothing is left to show. A `screensaver.load` override can wait until there is a need.
      Decided 2026-12-04: it stays up, blank, until the load drops and the look comes back (docs/specs/main.md); no
      code change.
- [x] **A mode hold survives a crash until the next start.** (p3) [bug] (done 2026-11-13 23:07) After a daemon crash during a load hold, `mode_hold` stays in the database, so `status` reports
      images with no daemon running until the next start clears it (`LoadShedding.begin`). Harmless, since nothing plays; tagging the hold with the daemon's pid
      like `next-filters.json` would make it exact.
      Done (2.80.0): stored as `<mode>:<pid>` and counted only while that daemon runs (`process.kill(pid, 0)`); a bare mode from an older daemon is ignored.
- [x] **The menu's mode button ignores a hold.** (p3) [bug] (done 2026-11-13 23:07) `MenuCommand` labels the button from the mode in force, so during a load hold it offers "switch to videos"
      even when video is already the choice, and pressing it only reports the hold. Label it from `getChosenMode` and show the hold.
      Done (2.80.0): labelled from `getChosenMode`, captioned "mode, held: images" and highlighted while a hold differs.
- [x] **Screensaver playlists.** (p2) [feature] (done 2026-12-04 19:52) `screensaver.sources` and `streams` are in the config and example but nothing reads them yet, so setting them does nothing. Sources: rated live wallpapers, separate video files, and YouTube links (mpv + yt-dlp). Configurable per playlist, shuffle, and per-item speed.
      Done (3.27.0): replaced by wallpaper presets. The screensaver's presets name `3 star videos`; a wallpaper preset
      can list streams (`{ url, title, speed }`, `shuffle`, `video_duration`), played through mpv's yt-dlp hook.
      `screensaver.sources`/`streams` warn with what replaced them.
- [x] **`doctor` does not check yt-dlp for streams.** (p3) [feature] (done 2026-12-04 19:55) A wallpaper preset of streams needs mpv's yt-dlp
      hook for YouTube links; nothing says when yt-dlp is missing, and the stream fails to load (dropped like any
      unplayable entry). Check it in `doctor` when `display.wallpapers` lists streams.
      Done (3.27.1): a `tools` warning for yt-dlp when a wallpaper preset lists streams.
- [ ] **Coexist with locker and DPMS.** (p3) [feature] (added 2026-10-21) Decide interaction with the screen locker and monitor sleep, and inhibit during fullscreen apps or media playback.
      Decide with the idle screensaver above: on 2026-11-04 there is no locker or idle tool running here and DPMS is off, so there is nothing to coexist with yet.
- [x] **`ScreensaverCommand` has no tests.** (p3) [test] (done 2026-11-20 18:50) `src/commands/ScreensaverCommand.js` (on, off, toggle,
      status through a control request) is only exercised by hand; the daemon side is covered in `Screensaver.test.js`.
      Add a command test with a fake runtime dir like `DisplayCommand`'s, including no daemon running.
      Done: `test/commands/ScreensaverCommand.test.js`, with a stand-in daemon answering control requests: status, each
      action, no answer, a daemon too old, and no daemon (restoring a saved desktop for off and the toggle, not for on).
- [x] **Screensaver hooks have no time limit and run in the queue and in stop.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 09:12) `runHooks` passes `{ timeout: 0 }` (Screensaver.js): `on_enter` runs in `enter` (a queued task) and `on_leave` in `restoreDesktop`, from `leave`, `Daemon.stop` and `begin`. A hook that never exits holds every request, the stop and the start. Give hooks a limit (60 s) and run `on_enter` after the request is acknowledged.
- [x] **Restarting during the screensaver turns the visualizer on for good.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 09:12) `enter` turns the visualizer on and keeps `wasOn` only in memory; `summary()` gives `preset_before` (3.112.2) but not it, and `restartDaemon` carries `state.visualizer.enabled` over, so `backdrop restart` (or `just install`) mid-screensaver leaves a visualizer the user had off running. Add `visualizer_before` and use it as `chosenPreset` uses `preset_before`.
- [x] **A stop during screensaver entry leaves i3 in screensaver mode.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:12) `stop()` does not wait for the running task, and `leave()` returns at once while `active` is still null: an `enter` still in its awaits then sets the i3 mode, writes screensaver.json and starts hints after the stop. Check `daemon.stopping` after each await in `enter` and unwind through `leave()`.
- [x] **Leaving the screensaver goes by the current config, not by what entering did.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:12) `leave` restores the preset only `if (this.settings.preset && !this.automatic)`: removing `screensaver.preset` or turning auto on mid-screensaver leaves its look on the desktop. With `wasOn` false it also switches the preset on the running visualizer only to turn it off. Record in `saved` whether enter set a preset; when it was off, set the override without a switch.

## 8. CLI experience and packaging

- [x] **The web pages break on any invalid value in the config.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 00:10) `ConfigManager.reloadSection` loads the file strictly; the web server's `VisualizerService` (with `reload`) calls it on every request and `ConfigService.refresh` after every write, so one bad value anywhere (say `display.fade_ms: -1`) kills the Visualizer page and makes every Config page save report "Failed to load config". Load tolerantly and fail only for problems in the section being reloaded.
      Done (3.107.1): `reloadSection` loads tolerantly and fails only on the section's own problems.
- [x] **A Config page save of several keys is not all or nothing.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 05:36) `ConfigService` checks the merged config once, then writes each key with its own `setInFile`; when `spliceYaml` refuses the second (a flow mapping, an anchor) the first is already written and the request fails, and the daemon's config watch can see the file in between. Splice every key into one text, then write it once.
- [x] **A failed rating rollback loses the first error.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 05:37) In `RatingService`, when the database write fails and moving the file back throws too, the rollback's error replaces the original, and the file sits in `media/` or `trash/` while the database keeps the old path. Report both and record where the file is.
- [x] **Thumbnails can hang the web server.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 00:08) `src/library/thumbnail.js` runs ffmpeg with no timeout; the web server makes two at a time (`THUMBNAIL_CONCURRENCY`), so two files ffmpeg hangs on (a stalled mount, an odd GIF) stop every Library thumbnail until `backdrop web` restarts.
      Done (3.107.1): thumbnail ffmpeg is killed after 60 s (`THUMBNAIL_TIMEOUT_MS`), and its partial file removed.
- [x] **The web token reaches other local servers and the journal.** (p3) [security] (added 2026-12-12) (done 2026-12-12 08:06) Browsers send 127.0.0.1 cookies to every port, and the cookie holds the token the change header carries, so any other local server the browser visits gets the full credential (only matters with other users on the machine). `backdrop web` also prints the token URL, which `backdrop systemd --web` puts in the journal. Use a cookie-only session id apart from the header token, and print the URL without the token under systemd.
  2026-12-12: the journal half is done (3.112.0: under systemd the address is printed without its token). The cookie
  half as proposed would not help: a local server that receives the session cookie can GET the page with it (it sets
  Host itself) and read the header token out of the page. Since 127.0.0.1 cookies go to every port, the fix is no
  cookie: the page keeps the URL's token in sessionStorage and sends it as a header on every request, the event
  stream and pictures taking it as a query parameter; static files (no secrets in them) served without it.
- [x] **Loading the config can write it.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 06:43) `loadConfig` always runs `convertAbsoluteLoads`, which rewrites old absolute load values, even in the tolerant loads meant to read only (`ConfigService.describe`, `doctor`), and divides a shared value by this machine's CPU count, which the other host may not share. Convert only on the daemon's own load, and per host.
- [x] **Remove, search and download from the web pages.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 06:50) The Library page can rate and play an item but not delete it (no `DELETE /api/media/:id`), and new media can come only from the CLI. Add remove (with the same confirm as the menu), and a Search panel that saves and downloads through the services the CLI uses.

- [x] **Help in help-format v1.** (p2) [cleanup] (added 2026-12-11) (done 2026-12-12 00:07) `--help` is Commander's default layout: long one-line descriptions, `--monitor <name>`, no Examples or See also, no colors, and every help loads the config and database first and prints the version line. Bring every command's help into help-format v1 (line-1 summaries of at most 70 characters, Usage, Description, Commands, Arguments, Switches, Examples, See also; width and color rules; no config needed; timed in tests), and make the man page, README usage and completions from the same spec.
      Done (3.107.0): `src/utils/help.js` and `src/utils/helpText.js`; the man page, README usage and completions read
      the same text; help loads no config (0.11 s, was 0.25 s); `test/utils/help.test.js` runs and times every command's help.
- [x] **Flash the menu button that was picked.** (p3) [feature] (added 2026-12-10) (done 2026-12-10 02:54) The rofi fork from nh.55 fades a color over the row picked in a `-persist` menu (not nh.54, which can flash a button of the submenu drawn over it). Wanted: a `flash-color` in the themes, since the default is the selected row's dark text color; `flash N` over the control socket for entries picked by their own key; an `info` id for each row, different between menus, so a submenu ends the flash. Needs nh.55 installed to test (minerva has nh.53). Done: white, for keys too (`flash N`), each row known by its menu and key or label.
- [x] **The man page tests time out under load.** (p3) [test] (done 2026-12-04 19:59) Each spawns `node src/index.js man N` (about 1.7 s alone),
      close to mocha's 2 s default, and both timed out in two full runs in a row on 2026-11-27 while passing on their own.
      `test/utils/manpage.test.js`: give the two `share/man has the current page` tests `this.timeout(10000)`, or
      build the pages in-process through `src/utils/manpage.js` instead of a child process.
      Done (3.27.2): `this.timeout(15000)` on both; the child process stays, since it checks what the CLI writes.
- [x] **Consistent output styling.** (p2) [feature] (done 2026-10-27 16:31) Commands print plain `console.log` lines with ad hoc chalk in a few places (`index.js`, `DisplayCommand`, `ImportCommand`).
      Add one small output module (headings, key/value rows, success/warn/error colors, dim secondary text) and use it in every command.
      Respect `NO_COLOR` and non-TTY stdout so lists, `--playlist` and scripts get plain text; consider `--json` for `current`, `status` and lists.
      Done: `src/utils/output.js` on Node's own color detection (chalk removed), with `output.symbols` (auto/nerd/unicode/ascii).
      `--json` moved to the rofi item.
- [x] **Gradient progress bars for long tasks.** (p3) [feature] (done 2026-10-27 16:31) Import hashing/copying, downloads (bytes per file and items overall) and purge need live progress.
      `src/utils/ProgressBar.js` is unused legacy code and the `progress` dependency is unused; replace both with one TTY-only bar that draws a truecolor gradient
      (falling back to 256/16 colors), writes to stderr, and stays silent when not a TTY. Covers "Import progress for large first runs" in project 5.
      Done for import and download (with per-file bytes); colors from `output.progress_gradient`. Purge is fast enough without one.
- [x] **Show the version on every run.** (p3) [feature] (done 2026-10-27 16:31) Print `backdrop vX.Y.Z` as a dim first line on stderr for interactive runs only, so piped output and
      M3U exports stay clean; `--version` already exists. Skip it for `daemon` logs, where the version should go in the startup log entry instead.
- [x] **Show the new item after navigation, with a one-line view and random order.** (p2) [feature] (done 2026-10-28 00:34) `next`, `prev`, `skip`, `go-next`, `keep --next`
      and `mode` print what the target monitor now plays (`DisplayControl.switchTo` reads mpv's current playlist entry). `--line` prints one aligned
      line (tab-separated when piped, for fzf); `--random` / `display.order: random` move a random entry next. Bare `backdrop` runs `status`.
- [x] **Playlist repeated one order every pass.** (p2) [bug] (done 2026-10-28 00:34) `--loop-playlist=inf` replayed the startup shuffle forever. The daemon now reshuffles
      on wrap (`reshuffleOnWrap` in `src/display/Playlist.js`).
- [x] **Wrap detection uses positions from the previous load.** (p3) [bug] (done 2026-10-28 20:46) `reshuffleOnWrap` compares `playlist-pos` with the position at the
      previous file load. Removals, appends and random moves between loads shift positions, so a wrap can occasionally be missed or an extra
      reshuffle run. Both are harmless; tracking the playing entry's id (`playlist_entry_id` on `start-file`) would make it exact.
      Done: the daemon compares mpv entry ids, so removals, appends and random moves no longer affect it.
- [x] **Detailed, aligned stats.** (p2) [feature] (done 2026-10-28 00:39) `stats` shows sectioned tables with bars on a terminal:
      library per kind, rating distribution, resolutions, sources, top searches, recent activity, storage, per-monitor
      eligibility and quota (`DatabaseManager.getDetailedStats`, `formatTable` and `stackedBar` in `src/utils/output.js`).
- [x] **Stats walks the library directories on every run.** (p3) [perf] (done 2026-10-28 20:46) `directoryUsage` stats every file under media, inbox
      and trash; fine for thousands of files, slow on network mounts. Store file sizes at download/import and sum them in SQL.
      Won't fix (2026-10-28): 0.09s for 169 files (776 MB); stored sizes would need upkeep everywhere, drift from disk and miss files the database does not know about.
- [x] **No header row for `--line`.** (p3) [feature] (done 2026-10-28 20:46) Tables want column names; add `--header` (or print one on a terminal only) and document
      `fzf --header-lines=1`.
      Done: `--header` on `current`, `list-images` and `list-videos` (implies `--line`), aligned on a terminal and tab-separated when piped.
- [x] **A closed pipe crashes with a stack trace.** (p3) [bug] (done 2026-10-31 13:47) `backdrop stats | head -2` dies with an unhandled
      `EPIPE` from `console.log` in `write()` (`src/utils/output.js`) once `head` exits, printing a Node stack trace.
      Handle `error` on `process.stdout` (exit quietly on `EPIPE`) in `src/index.js`, with a CLI subprocess test.
      Done in 2.33.0: `ignoreClosedPipes()` (`src/utils/output.js`, called from `src/index.js`) marks stdout or stderr
      closed on `EPIPE` and `write()` drops later lines, so the command finishes its work (no stop between a file
      move and its database write) and exits with its usual code; other stream errors still throw.
- [x] **Docs and comments still describing older behavior.** (p3) [docs] (done 2026-11-05 17:17) `docs/specs/visualizer.md` lines 94, 135 and 138 say brightness where a dim is now contrast. "GLava draws nothing until every piped value has arrived" stays in `check.js`, `settings.js` and `VisualizerManager.js`, though a lost `fg2` was seen drawing a fade (2.48.1).
      Done, along with the screensaver settings in `docs/specs/config.md`.
- [x] **Small cleanups.** (p3) [chore] (done 2026-11-14 01:57) `hex` is defined in both `palette.js` and `daemon/WallpaperColors.js`. `fs-extra` (11.3.0 to 11.4.1) and `winston` (3.17.0 to 3.19.0) have minor updates; `npm audit` is clean.
      Done (2.82.0): one `hex` in `src/visualizer/palette.js`; every dependency on its latest minor release.
- [x] **Daemon.js and VisualizerManager.js keep growing.** (p3) [refactor] (done 2026-11-21 23:03) 1039 and 906 lines on 2026-11-14 (943 and 796 before). Sleeve's display and veil handling could move out of the manager as `daemon/` did; split from the small cleanups.
      Done (v2.94.3): sleeve's page handling moved to `src/visualizer/SleevePages.js` and the dims and music dim fade to
      `daemon/Dims.js`, the old methods forwarding; 895 and 1127 lines (954 and 1152 before).
- [x] **CI jobs can hang on apt with no limit.** (p2) [chore] (done 2026-11-05 17:17) On 2026-11-05 the latest-Node job of the 2.50.7 run sat over 20 minutes in `Install integration test tools` while its 22.13 twin passed, and a GitHub job's default limit is 6 hours. Set `timeout-minutes` on the job and the install step, and pass apt `-o Acquire::Retries=3`.
      Done: 15 minutes for the job, 5 for the install, apt retries, no recommended packages, and a stalled install skips the integration tests rather than failing the run.
- [x] **Rofi control menu.** (p2) [feature] (done 2026-10-28 20:54) `backdrop menu` (or a shipped script) opens rofi with the current item (name, rating, monitor) and actions:
      keep 1-3, skip, undo, next/prev, go-next, speed presets, mode toggle and monitor choice, then runs the matching command and shows errors via rofi or notify-send.
      Needs `--json` output for `current`, `status` and the lists (deferred here from the styling item); add an i3 keybinding example to `GETTING_STARTED.md`.
      Done: `backdrop menu` built into the CLI (no script, so `--json` was not needed); closes after an action, `--stay`
      keeps it open; errors go to critical notifications; `menu.rofi_args` for theming; i3 example in GETTING_STARTED.md.
- [x] **No `--json` output.** (p3) [feature] (done 2026-10-28 21:35) Scripts parse `--line` today. `current`, `status` and the lists could print JSON
      (the media row, rating, tags, playback cost, monitor) for status bars and custom menus; split from the rofi menu item.
      Done: `--json` on `status`, `current`, the lists and the navigation commands; curated item format in `docs/specs/json.md`; other output moves to stderr.
- [x] **Menu previews miss after a random next.** (p3) [perf] (done 2026-10-31 23:12) The daemon makes the preview of each item as it loads and of
      the next playlist entry (`prefetchThumbnails` in `src/display/Daemon.js`), but next is random by default and picks an
      arbitrary entry, so the redrawn menu still waits about 0.4s for ffmpeg. Fix: backfill thumbnails for every eligible
      item in the background (nice'd, a few per minute), or queue the random pick first and make its thumbnail before advancing.
      The random pick was also redundant (the playlist is already shuffled) and could replay an item shown earlier in the pass.
      Done in 2.40.0: `next`, `skip` and the advance after a rating without filters just advance through the shuffled
      playlist, so the prefetched next-entry preview hits; `queueRandom` is gone, and a random filtered pick takes only
      matches still ahead. Previews for filtered picks and `prev` can still miss; background backfill would cover them.
- [x] **Menu workspace stays on the first monitor after Tab.** (p3) [feature] (done 2026-11-05 16:50) `menu.workspace` empties the monitor the menu
      opened on; picking another with Tab leaves that one covered. `MenuCommand.open` could leave and re-enter the workspace
      (`src/utils/workspace.js`) on the new output when the target changes.
      Done: `MenuCommand.open` leaves and enters again when the monitor changes.
- [x] **Menu rendering is only checked by hand.** (p2) [test] (done 2026-10-31 02:31) Unit tests check the rofi arguments, not what rofi does with
      them: a status with quotes or line breaks inside a `-theme-str` string failed rofi's theme parser, and a horizontal
      info box that expanded hid the second row of buttons, with every test passing. Both were found by rendering into
      Xephyr and taking a screenshot. An integration test on a nested or virtual X server (Xvfb or Xephyr, skipped when
      missing, like the mpv one) should open the panel, check rofi reports no theme error, and send keys with `xdotool`
      to check the custom exit codes (10 + N).
      Done in 2.27.1: `test/commands/menu.integration.test.js` runs both views and the real main, step and monitor menus
      on Xvfb, requires an empty rofi stderr (a bad -theme-str prints "Failed to parse" and exits 65; a markup error is
      a Pango warning) and checks exit codes from xdotool keys. Reintroducing the raw line break in `rasiMarkup` fails
      it. Layout (the hidden second row) is not asserted; each menu's screenshot is kept when a test fails.
- [x] **Unused dependencies.** (p3) [chore] (done 2026-10-27 16:31) `pexels` and `progress` are no longer imported anywhere (the Pexels adapter uses axios); remove them, and `ProgressBar.js` with the progress-bar item. Done, along with chalk.
- [x] **Shell completions.** (p3) [feature] (done 2026-10-28 20:46) Generate zsh and bash completions for commands and options, completing `--monitor` from the running daemon's
      `state.json` and `mode` from video/image.
      Partly done: `backdrop completion zsh` (generated from the Commander definitions, `src/commands/CompletionCommand.js`). Bash remains.
      Done: `backdrop completion bash`, generated from the same definitions as zsh, without needing the bash-completion package.
- [x] **systemd user unit.** (p3) [feature] (done 2026-10-28 21:35) Ship a `backdrop.service` user unit (`backdrop daemon`, restart on failure, `graphical-session.target`) as an alternative
      to i3 `exec`, and document enabling it.
      Done: `backdrop systemd` prints a unit with the generating shell's PATH (node through `/usr/bin/env`), restart on failure and a start limit; i3 activation documented in GETTING_STARTED.md.
- [x] **The menu cannot open while the wallpaper is off.** (p2) [bug] (done 2026-10-31 12:57) `MenuCommand.describe` asks mpv for the playing item,
      which fails with "The wallpaper is off" since 2.21.0, and the menu closes. It should open with the item area showing
      "wallpaper off", a button for `start --wallpaper`, and the visualizer controls still usable. Raised to p2: since
      2.28.0 `backdrop menu visualizer` calls `describe` for its preview too, so the visualizer menu is unusable in
      exactly the audio-only setup (`stop --wallpaper`) where it matters most. `visualizerMenu` should fall back to no
      preview when nothing plays.
      Done in 2.32.1: `describe` checks the monitor's socket in the daemon's state first and does not ask mpv when it is
      null; the main menu keeps its grid with the mpv buttons faded and binds `w` to `start --wallpaper` (no free slot
      for a button); the visualizer menu opens without a preview. Checked live with the wallpaper off.
- [x] **Docs claim and omit a few things.** (p3) [docs] (done 2026-10-31 14:40) README's feature list includes the screensaver, which is not
      built (its intro and GETTING_STARTED say so). The prerequisites in README and GETTING_STARTED do not list what the
      visualizer needs: `glava`, a compositor (picom), and `pactl` for `only_while_playing`. `docs/specs/main.md` has no
      pointer to `docs/specs/visualizer.md`. Rechecked 2026-10-31: README's prerequisites now list `glava` and a
      compositor; still open: the screensaver bullet in README's feature list, `pactl`, and the main.md pointer.
      `backdrop doctor` (2.32.0) lists every optional tool with the feature that needs it, so the docs could point there.
      Done in 2.35.1: the screensaver bullet marked planned, `pactl` listed, GETTING_STARTED and README point to
      `backdrop doctor`, and main.md links `visualizer.md` and `json.md`.
- [x] **Notifications stack under deadd-notification-center.** (p3) [bug] (done 2026-11-04 05:05) `notify-send --replace-id` and the dunst stack tag
      replace the previous notification per monitor on dunst, but deadd returned a new id on 2026-10-28, so rapid `next`
      presses pile up. Check deadd's replace support, or close the previous id (gdbus `CloseNotification`) before sending.
- [x] **Two waiters can both take over a stale lock.** (p3) [bug] (done 2026-11-14 01:57) In `FileLock.tryAcquire` (`src/utils/fileLock.js`)
      two processes that both find a stale lock both `rmSync` it; if one removes the file the other has just written,
      both hold the lock. Rare (it needs a crashed holder and two waiters, e.g. `next` from the menu and a CLI call
      at once). Fix: take over by renaming the stale file to a unique name first (only one rename succeeds), check
      it was the stale content, then create with `wx` as now.
      Done (2.82.0): `setAside` renames it to a name of its own and checks the inode and text it found stale; a fresh lock moved by mistake is linked back. Left: a third waiter taking the lock in the instant it is moved aside can still share it with the second.

- [x] **The menu fails when a preset stops the wallpaper while it opens.** (p2) [bug] (done 2026-12-04 16:22) The visualizer menu read a
      socket from `state.json`, then the daemon stopped mpv for a preset that hides the wallpaper (it stops mpv before
      it writes the state), and the menu died on "Cannot connect to mpv ... ECONNREFUSED". Fixed in 3.21.3:
      `DisplayControl.withClient` looks at the state again after a failed connection and answers wallpaper off.

- [x] **Saving a preset fails for looks whose instances share settings.** (p2) [bug] (done 2026-12-04 16:49) `yaml` wrote an object met twice
      as an anchor and alias, and `spliceYaml`'s check read each node with `toJSON()`, which leaves an alias
      unresolved, so saving with `radials`, `cover-radials` or `screensaver-instrumental` in force failed with "the
      edited file would not hold the value". Fixed in 3.21.4: `aliasDuplicateObjects: false`, and the check reads
      the whole document.

- [x] **`backdrop restart` reports "The daemon did not answer" after a good restart.** (p3) [bug] (done 2026-12-04 17:21) After the new
      daemon starts, `restartDaemon` sends it the preset that was in force, and that request waits the 15 s
      `sendControl` timeout while the daemon is still starting its visualizers (2026-12-04 on minerva: "Daemon
      started" 23:08:49, the error 23:09:04; seen earlier the same day too). The restart itself worked. Wait for the
      daemon to finish starting before sending, or give that request a longer timeout. Also skip it while the
      automatic preset is on, which picks the preset anyway. Fixed in 3.21.5: the cause was the daemon taking SIGUSR1
      only after `start()` returned; Node met the earlier signal by opening its debugger on 127.0.0.1:9229 (still open
      in that daemon), and the request was never applied. `run()` now takes the signals before starting.

- [x] **Visualizer menu, phase 1: a main menu about presets.** (p2) [feature] (done 2026-12-04 18:45) The visualizer menu redesign
      (2026-12-04), first step: on/off; `load preset` and `auto preset` with the preset in force under the label; the
      automatic preset's info naming what it saw, the rule that matched and its preset; `reset preset`; `save preset`
      only with changes, listing saved names to replace or a new name typed; `customize` holding today's instance,
      wallpaper and follow controls until phase 3. Preset buttons without screenshots, `i` shows one in the info
      window; the title carries the path (`visualizer › presets`) until rofi has breadcrumbs.
- [x] **Visualizer menu, phase 2: save auto.** (p2) [feature] (done 2026-12-04 19:05) A `save auto` button, enabled with a preset in force
      and nothing unsaved, picking the moment to give it (view, lyrics, music playing or silent, image followed) and
      writing a rule to `visualizer.auto.rules`. Needs a `music` criterion in autoRules. Done in 3.23.0.
- [x] **Visualizer menu, phase 3: customize preset.** (p2) [feature] (done 2026-12-04 19:17) Submenus over the preset's instances as slots
      (a view, no migration): wallpaper, veil, lyrics (with the now-playing panel), projectM (position, opacity),
      visualizer 1-4 (GLava: position, amplitude, shader options, many more colors including ones changing over
      time). Each starts with `disabled`, its default. New instances get slot names. Done in 3.24.0 (slots.js; live
      changes add instances and unset keys with null). Colors changing over time wait on GLava (its TODO section 6);
      the menu offers today's palette sources, cycling included.
- [x] **Visualizer menu, phase 4: wallpaper presets.** (p2) [feature] (done 2026-12-04 19:29) Named looks for the root window that presets
      carry: media by kind, stars, tags and duration (`3 star videos stormy`, `all videos 60s`) or a cover look (soft,
      sharp, blurred, staged). Loading a preset, or the automatic preset picking one, switches the playlist too; a
      preset without one leaves it alone. Done in 3.25.0 (display.wallpapers; a preset's laid over the user's own, which
      come back when none applies; cover looks went to the veil).
- [x] **Visualizer menu, phase 5: veil following the wallpaper.** (p3) [feature] (done 2026-12-04 19:39) A veil whose strength or tint
      follows the wallpaper's brightness or saturation, besides a fixed color and today's sampled tint. Done in 3.26.0:
      `auto` already followed brightness (now `follows brightness` in the menu); `muted` goes neutral and stronger over
      a vivid wallpaper (`muting`).
- [x] **Visualizer menu, phase 6: the lyrics container's own background.** (p3) [feature] (done 2026-12-04 20:33) sleeve work: a cover or
      veil behind the lyrics container alone (opacity, animation), then text options (size, color, fades). Exposed
      in the lyrics submenu once sleeve has it. Asked for in ~/git/sleeve/TODO.md (2026-12-04): "A background for the
      lyrics area alone" and "Lyric text options a page can set".
      Done (3.31.0) against sleeve 0.57.0: `sleeve.lyrics_background`, the text and lyrics-background style names
      (each sent only to a sleeve that takes it), and the lyrics slot's background, text size, color and glow.
- [x] **Menus on the rofi fork's row features.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 03:31) Every button gets details that follow the
      highlight in the info box (full label, what it does, the value), the preset list shows each preset's description and
      screenshot as it is highlighted (no `i` mode), breadcrumbs replace the title path, disabled buttons are rofi's own,
      and numeric settings step with Left/Right in place. The lyrics slot adds sleeve's word style, word ease and sung-word
      color and glow. Each submenu combination tested. Gated on `rofi -version` `+nh.N`; the persistent window stays
      phase 7.
      Done (3.35.0): `forkView` and `share/rofi/backdrop-fork.rasi` from nh.31, the walk over every customize slot,
      button and choice found visualizer 2 turned on with visualizer 1 empty landing in visualizer 1 (fixed in
      `slotsOf`).
- [x] **Automatic preset: a grace between songs.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 05:08) The user saw
      the layout change abruptly when a song ended: lyrics not known yet counted as none. A different pick now waits
      up to `visualizer.auto.song_grace` seconds while playback is stopped or the next song's lyrics are being looked for.
- [x] **Now-playing panel settings apart from the lyrics.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 05:16) A now panel
      menu: layout, position, size (`--now-scale`) and margin (`--now-margin`). Its own text size, cover size, colors,
      glow, backing and opacity need sleeve: asked of the sleeve session, see the next item.
- [x] **Now panel styling from sleeve.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 07:10) Asked of the sleeve session after the softer
      backings: `--now-text-scale`, `--now-cover-scale`, `--now-color`/`-dim`, `--now-glow`, a panel backing like the
      lyrics' (with the soft shapes), `--now-opacity`, `--now-weight`. Widen `SLEEVE_STYLE_NAME` for the names it
      gives and add them to `nowPanelEntries`, gated on its version.
- [x] **Word looks and effects from sleeve 0.77.0.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 05:30) The sleeve
      session offered the current line's color and the sung word's color, glow, size, lift and effects; the user chose a
      words submenu. In `wordsMenu`, gated on 0.77.0; the lyrics menu has the line color.
- [x] **Fade between presets.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 05:43) Preset switches fade the visualizer
      windows out and in over `visualizer.fade_ms`.
- [x] **Fade between wallpapers.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 05:51) `next` and the playlist cut hard: fade through
      black by ramping mpv's brightness around a load.
- [x] **More veils, cover animations and dynamic shades.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 05:55) Six more
      shades from the wallpaper's brightness, every preset cover animation as a veil, and a strength for any veil.
- [x] **Opacity for each part of the lyrics page.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 07:01) The user wants every part's opacity
      set on its own: the lyrics, the current line, the coming and past lines, the glow, the lyrics background, the now
      panel (its cover and text), the page background. Asked of sleeve (2026-12-05); `--lyrics-background-opacity` will be
      a new name (`--lyrics-backing-opacity` is the backing vocals). Add steppers gated on its version when it lands.
- [x] **Slow pan and zoom on still images.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 06:01) A slow drift and zoom over an image's
      duration, as a setting off by default.
- [x] **Lyric colors from the wallpaper.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 06:07) A `wallpaper` choice for the
      text, line and word colors from the daemon's wallpaper sample, sent live with `sleeve ctl display`.
- [x] **Time-of-day rules.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 06:12) A time condition for the automatic preset's rules
      (night: dimmer and calmer).
- [x] **Smoother song changes in sleeve.** (p3) [feature] (added 2026-12-05) (done 2026-12-05 07:14) A crossfade of the cover and lyric colors
      when the song changes: a sleeve request.
- [x] **Softer lyrics backings from sleeve.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 07:05) The user asked for lyrics backings
      without hard borders: fading edges (done in the menu: edge and corners) and a blurry or shadowy backing. They
      chose three that need sleeve, which the sleeve session queued for about 0.78.0: an oval pool fading from the
      middle (no corners), a blurred halo hugging each line of text (no container), and the cover blurred inside the
      pool. When its reply gives the names, values and version, add them to the lyrics menu gated on it, widen
      `SLEEVE_STYLE_NAME` for the new variables, and note any GPU cost (blur) beside the load handling.
- [x] **Gradient lyric colors.** (p2) [feature] (added 2026-12-05) (done 2026-12-05 04:51) The user asked for gradients among the lyric text
      colors. sleeve takes only `auto` or one `#rrggbb` (`fixedColor`, src/renderer/main.ts); the sleeve session queued
      gradients for about 0.76.0 and will send the syntax, how each `--lyrics-words` style takes it, and the shadow rule.
      Then add gradient choices to `LYRICS_COLORS` (and the sung and coming colors if sleeve takes them there), gated on
      that version like the word options, with a swatch of the stops.
- [x] **Web page: sleeve's word options.** (p3) [feature] (added 2026-12-05) (done 2026-12-05 07:22) The web Visualizer page offers the lyrics'
      alignment but not `lyrics_words`, `lyrics_word_ease` or the sung color and glow the menu now sets (sleeve 0.67.0 to
      0.69.0); add them to `share/web/visualizer.js` behind the same version gates.
- [x] **Menu from styleFields.** (p3) [refactor] (added 2026-12-05) (done 2026-12-05 07:42) `src/visualizer/styleFields.js` lists the sleeve
      settings with their choices and changes for the web page, and `MenuCommand`'s lyrics, words, backing, opacity and
      now panel menus build the same from the same constants. Build the menus' entries from the fields too (keys, icons
      and steps laid over them), so a new sleeve option is added once.
- [x] **Visualizer menu, phase 7: rofi's persistent mode.** (p3) [feature] (added 2026-12-04) (done 2026-12-05 08:32) Once the rofi fork has live info and
      breadcrumbs (~/git/rofi/TODO.md), one rofi with `-persist` and `-control-socket` for the visualizer menus: info
      as the highlight moves, the path as breadcrumbs, screenshots per highlighted preset.
      Unblocked 2026-12-05: the fork (njhoffman/rofi, branch next; `rofi -version` ends in `+nh.N`) has all of it, here
      nh.35, charon nh.32. `-persist` with `-persist-events select` and `-control-socket` (nh.10: `message`, `prompt`,
      `rows`, `select`, `close`), socket `theme` (nh.11), the `details` widget and row option (nh.16, nh.31), `breadcrumb`
      (nh.17, socket `breadcrumb`, a clicked crumb exits with its index), `preview` per row (nh.18), `rows` keeping the
      highlight by `info` (nh.32). Also of use: row steps for live values (nh.22), disabled rows (nh.23), `-history`
      (nh.34), and `-take-screenshot-quit ready[:ms]` (nh.25) in place of fixed waits in `menu.integration.test.js`.
      Gate each on `+nh.N`, as the config repo's `~/.config/rofi/FORK.md` table does; the contract is in the fork's man
      pages and `~/git/rofi/CHANGELOG.md`. Two workarounds go with it: `crumbs` in `MenuCommand.js` (titles until rofi
      shows breadcrumbs, which it has since nh.17) and the `i` key in visualizer.md (rofi reported no change of focus;
      `-persist-events select` does since nh.10). Sketch from the rofi session: `rofi -dmenu -persist -persist-events
      select -control-socket $SOCK -format i -breadcrumb visualizer/customize`, rows with `\0info\x1f<preset>\x1fpreview
      \x1f<shot.png>\x1fdetails\x1f<summary>`, answering `select` with `message` and navigating with `rows` + `breadcrumb`.
      Blocked again 2026-12-05 (checked against nh.40): rofi fixes at open what differs between these menus: the grid's
      columns, lines and element height, `-show-icons`, which banner widget shows (`box-banner`, `preview` or none) and
      the `-kb-custom-N` keys. Asked for in ~/git/rofi/TODO.md (shape, widgets and keys on an open menu). Rows, `active`,
      `disabled`, `hotkey`, steps, select events, the prompt, breadcrumbs and the status line already change live. A
      smaller step needed none of it, done in 3.57.0: `KeptRofi` keeps one rofi for menus of one shape, so a step, a
      pick that redraws and Escape back to a menu of that shape change it over the socket; another shape opens a new
      one. Left: one window for every shape, once the rofi items land. nh.41 (2026-12-05) has the socket's `keys`
      (`keys kb-custom-1=Tab kb-custom-2=q,Q`, space separated, each the full set, `keys` alone restores the startup
      keys), so keys can leave the shape once forkView gates on +nh.41; the grid and banner wait for its `layout`.
      Done in 3.58.0 on nh.42: `layout` (`forkLayout`, every part set each time, since layouts add up) and `keys`
      (`forkKeys`, the whole set) draw menus of any shape in the open rofi; only the theme or `menu.rofi_args` opens
      a new one.
      rofi nh.43 (2026-12-05) ends a -persist rofi once its stdout's reader is gone, so a SIGKILLed backdrop no longer
      leaves a window holding the keyboard (charon gets it with the next fork push).
- [x] **Menu: rofi fork nh.44 to nh.53.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 23:43) Newer fork features the menu could use, each
      gated on `+nh.N` beside `FORK_SINCE` / `LAYOUT_SINCE` (both machines have nh.53 from 2026-12-08). nh.45: the
      socket's `select N` on a row the filter hides is kept and applied once the row shows, so `rows` + `select` after
      typing no longer lands on row 0. nh.47: `-persist-events input` (`input<TAB>text` lines, 50 ms debounce) with
      `-no-filter` lets the open rofi answer what is typed (rows over the socket), a search without
      `MenuCommand.closeView` and a text prompt. nh.49: `-sort -sorting-method prefix`, rows starting with the typed
      text first, the rest in input order (playlists, presets). nh.50: `-on-menu-closed CMD` (`{result}`, `{entry}`,
      `{input}`) runs once the window is gone; check whether it fits the i3 workspace the menu leaves empty. nh.51:
      `-multi-select` with `\0selected\x1ftrue` rows and `kb-select-all/none/invert`, which have no default keys
      from nh.53 (pass them, e.g. `-kb-select-all Alt+a`): rate or remove several playlist items in one pass.
      nh.44: `-on-*` hook arguments keep row text whole (no quoting needed). The contract is the fork's man pages and
      `~/git/rofi/CHANGELOG.md`.
      3.62.0: nh.49's prefix sort in every fork menu (`PREFIX_SORT_SINCE`, in the base arguments, so no new window).
      3.63.0: nh.50's `-on-menu-closed` (`closedHookArgs`, `CLOSED_HOOK_SINCE`) runs the menu's i3 restore only once the
      menu's process is gone, since the kept rofi also closes for a new theme or a text prompt; checked on Xvfb with a
      SIGKILLed reader. Left: nh.51 (multi-select), questions below.
      3.73.0: nh.47's input events: save preset's name typed in the open menu (`typePresetName`, `INPUT_SINCE`), the
      layout adding an entry to the input bar and the keys freeing h j k l and H L while it shows.
      3.79.0: nh.51's multi-select in the playlist menu (`MULTI_SELECT_SINCE`), several tags at once, in a rofi of its own
      since the flag is set at start. nh.44 and nh.45 need nothing: the only hook backdrop passes uses no patterns, and
      nh.45 fixes rofi's side of the `select` backdrop already sends.
- [x] **Typing does nothing in the fork's menus.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 21:40) `backdrop-fork.rasi`'s input bar has no
      `entry`, so typed text goes nowhere: 3.62.0's prefix sort (nh.49) never applies, as an Xvfb run showed while
      adding nh.47 (typing hello left every row shown). Letters are mostly menu keys and h j k l move, so an entry
      would type only the unbound ones; decide whether menus should filter at all, else drop `-sort -sorting-method prefix`.
      Done (decided 2026-12-08: / to filter): list menus marked `filter` bind `/`, which redraws them with an entry and no
      letter keys (`typing`), rofi filtering with the prefix sort; Escape leaves the filter.
- [x] **Menu keep, skip, speed and dim act on whatever plays now, not the item shown.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) The kept rofi stays open while the daemon moves on; `keep`/`skip` read `current()` again, so after 90 s on #412 pressing `s` trashes #413. Pass the shown media id and refuse (redraw) when the current one differs.
- [x] **`backdrop restart` moves a systemd-managed daemon out of its unit.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) DisplayService.restartDaemon SIGTERMs it (a clean exit, so `Restart=on-failure` does nothing) and spawns a detached daemon in the caller's cgroup: `systemctl --user stop backdrop` no longer stops it and a later start fails on daemon.lock. Also `just install`'s `restart --if-stale`. Restart through systemctl when backdrop.service is active, as restartWeb does.
- [x] **Log rotation moves the live log to `backdrop1.log`, while every hint names `backdrop.log`.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) winston's File transport with maxsize 5 MB, written by several processes, goes on in numbered files: here backdrop.log stopped on 2026-12-05 at 5 MB and backdrop1.log is live. start, sendControl, the exit error and `visualizer reload` all point at the stale file.
- [x] **`skip`, `next`, `prev`, `go-next` and `mode` with `--json --line` act, then fail.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:07) `wantsJson` throws only in `printPlaying`, after the service acted (skip has trashed the item), exiting 1 so a script retries and skips another. Check it first, in the preAction hook.
- [x] **`--monitor` completion offers overlay window names.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:07) CompletionCommand greps every `"name"` in state.json, which now includes monitors' `overlays`. Take `monitors[].name` only (a `monitors` kind for `complete-values`).
- [x] **`visualizer preset` crashes when the daemon exits during the request.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:07) `sendControl` returns null when state.json goes; VisualizerCommand's `report` reads `state.visualizer` (TypeError). Say the daemon stopped, as ScreensaverCommand does.
- [x] **Handler return codes are ignored.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:07) `audio status --follow` resolves 1 when `fs.watch` fails (inotify limit), but `action()` drops it: exit 0 with nothing on the terminal, breaking polybar/i3 loops. Apply a numeric return as the exit code, and print the reason.
- [x] **`.allowUnknownOption()` on speed/dim is no longer needed.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 23:07) Commander 15 parses negative numbers in leaf commands; the option hides typos (`--monitr`). Remove it (index.js:229, :237).
- [x] **A menu without a kept rofi leaves the workspace switched when killed.** (p3) [risk] (added 2026-12-08) (done 2026-12-08 23:07) Only KeptRofi handles SIGTERM/SIGINT/SIGHUP; with panelView/minimalView a signal skips `open()`'s finally, leaving the empty workspace focused and rofi holding the keyboard. Install the handlers for the menu's lifetime.
- [x] **Stale "Not used yet" comment in GLAVA_FEATURES.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 23:07) GlavaVisualizer.js:39 names a TODO item that no longer exists, above features now used (statusFd, strictCheck, pipedDefaults); only listDefines and pipedSettings are unused.
- [x] **A malformed cookie from another localhost app breaks the web UI.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) auth.js:30 `parseCookies` runs `decodeURIComponent` on every cookie unguarded; browsers send 127.0.0.1 cookies to every port, so another dev server's `x=50%` makes every request a 500 (URIError). Decode only `backdrop_token`, or in a try.
- [x] **The Config page never shows `offload` and `audio_relay`.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) share/web/config.js `SECTIONS` lists display, library, load, screensaver, menu, web, output, sources; the API returns offload.* and audio_relay.* and the page drops them. Add both, and have the browser test check every section of `configFields()` renders.
- [x] **The web token can run any command through config keys.** (p3) [security] (added 2026-12-08) (done 2026-12-08 23:09) `PATCH /api/config` writes `display.mpv_args` (`--script=`), `xwinwrap_args`, `menu.rofi_args`, `offload.worker_command` and `audio_relay.watch_command`, so a leaked token is a shell, not the "full control of backdrop" docs/specs/web.md D5 weighs; and the cookie reaches every 127.0.0.1 port. Make command and argument keys read-only from the web; note the cookie's port scope in D5.
- [x] **An unhandled read-stream error can crash `backdrop web`.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:09) server.js:361,372 `createReadStream(...).pipe(response)` has no error listener: a screenshot or thumbnail removed between stat and open ends the process. `stream.pipeline`.
- [x] **EventHub leaks mpv connections.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:09) events.js: a client whose `observeProperty` rejects is neither closed nor kept, so each state change opens another; and `start()` runs `syncSockets()` outside `this.syncing`, so a socket can be connected twice (doubled events). Close on failure; chain start's sync.
- [x] **The Library page can show results for older filters.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:09) share/web/library.js `load()` has no sequencing: a slower earlier `/api/media` answer lands last. A request counter or AbortController.
- [x] **Every `mocha --dry-run` leaves a /tmp/bd-test-* dir.** (p3) [test] (added 2026-12-08) (done 2026-12-08 23:09) test/helpers/setup.js creates the XDG dirs on import and removes them in a root afterAll hook, which --dry-run skips; test-progress counts tests with --dry-run (80 empty dirs here). Create them in a root beforeAll, or remove on process exit.
- [x] **events.test.js waits a fixed 20 ms for a file read.** (p3) [test] (added 2026-12-08) (done 2026-12-08 23:09) test/web/events.test.js:95 asserts the new sockets after `wait(20)`; under load the threadpool read finishes later. Poll with `until`.
- [x] **docs/specs/web.md's API table is out of date.** (p3) [docs] (added 2026-12-08) (done 2026-12-08 23:09) Missing `DELETE /api/visualizer/presets/:name`, `reset` for `/api/durations`, `yaml` for `/api/visualizer/live`, `host` in `GET /api/config`; thumbnails are made two at a time; D4 names `playing`/`state` events where only `state` with the whole snapshot is sent.
- [x] **visualizer.md names `styleArgs`, which is gone.** (p3) [docs] (added 2026-12-08) (done 2026-12-08 23:09) docs/specs/visualizer.md:481; it is `styleOf` with `styleNames()` now.
- [x] **The web interface can still set commands to run.** (p2) [security] (added 2026-12-10) (done 2026-12-10 14:56)
      The command keys were made read-only (section 8, done), but not `screensaver.on_enter`, `on_leave` and
      `display.smooth_rife`, nor `sleeve.command`, `projectm.command`, `lavfi.command`, `lavfi.xwinwrap` and
      `lavfi.args` through `POST /api/visualizer/live`. It takes a leaked token (Host, Origin and token checks
      are sound). Mark the first read-only, refuse the rest from the web, and test against one list of every key
      that runs something. Done (3.101.1).
- [x] **Pick several playlist tags in the kept rofi.** (p3) [feature] (added 2026-12-10) (done 2026-12-10 15:27)
      The tags menu closes the kept rofi and opens one of its own for `-multi-select`. With rofi nh.57's `multi
      on|off` and its event for the end of an accept, it can stay. Done (3.102.0).
- [x] **`--json --line` prints a stack trace.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:17) The `preAction` hook (src/index.js) calls `wantsJson`, which throws (mediaView.js) outside `this.action()`: "Application error" with the full stack, nothing logged. Catch in the hook and report as `action()` does.
- [x] **Non-ASCII tags, keywords and queries match case-sensitively.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:17) SQLite `lower()` folds ASCII only, so `--tag Ünïcode` misses `ünïcode` (DatabaseManager.mediaConditions), and `--query` passes the JS check then matches nothing. Lowercase in JS before binding.
- [x] **notify-send can read a message as a switch.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:17) `notifyError` and `notifyLoad` (src/utils/notify.js) pass summary and body without `--`, and several errors start with `--` ("--count goes with..."), so the notification fails. Add `'--'` as `sendReplacing` does.
- [x] **`current`/`next`/`mode --json` leave out `bounce_state`.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:17) `playingJson` calls `mediaJson` without `config`, though docs/specs/json.md promises the field in the CLI's JSON. Pass the config through `printPlaying` and DisplayCommand; give `rating.at` as ISO UTC like `history.started_at`.
- [x] **Relative config paths resolve against the caller's cwd.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:20) `ConfigManager.normalize` expands only `~` and `$VAR`: a relative `paths.*` or `library.import_dirs` differs between the daemon (cwd `~` under systemd) and each CLI run, so purge's trash check and imports diverge. Resolve against the config file's folder, or refuse relative paths in the schema.
- [x] **database.md is six schema versions behind.** (p3) [docs] (added 2026-12-12) (done 2026-12-12 09:20) docs/specs/database.md says user_version 9; it is 15. Missing `media.bounce`, `imported_files.ffprobe_version`, the v12 indexes, `plays`, `media.preview_url`, `sync_log`/`ratings.origin`, and most settings keys (`playlist_filter`, `mode_hold`, `notify_*`, the offload switches, `sync.*`).
- [x] **Web previews are written non-atomically and never pruned.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:20) `previewFile` (src/web/server.js) writes `thumbnails/previews/<id>.jpg` with `outputFile`: two requests write it at once and a crash leaves a truncated picture served from then on; purge reads only top-level thumbnail names, so previews of downloaded or removed items stay. Write and rename, one fetch per id, prune in purge.
- [x] **The rofi integration test fails under load.** (p3) [test] (added 2026-12-12) (done 2026-12-12 09:20) `menu.integration.test.js` failed once in a full run (rofi could not open the Xvfb display `:1`) while other heavy processes ran, and passed alone. Wait for the Xvfb socket before starting rofi, or give the display a free number. Seen again at a load of 26 on 12 CPUs: the typing test got `['hell', 'hello']` for `['hello']` (an input event read mid-word); wait for the input to settle before reading it.
- [x] **doctor --fix can move the whole library to stray/.** (p2) [risk] (added 2026-12-30) (done 2026-12-30 00:37) `checkStrays` (`src/commands/DoctorCommand.js:300`)
      matches files to rows by `path.resolve` only. With `paths.media` reached through a symlink or bind mount, or
      changed while the old path still resolves, every file misses its row and `--fix` moves them all; importing
      `stray/` again only finds duplicates. Compare `realpath` (or dev and inode), skip a file whose sha256 matches a
      row, and refuse when strays are a large share of the folder.
- [x] **doctor --fix moves files under the daemon and the importer.** (p3) [risk] (added 2026-12-30) (done 2026-12-30 00:37) Unlike `SyncService.follow`, it
      refreshes no playlist, so a queued item fails to load and is dropped until a restart; and it takes no import
      lock, while `Importer` copies with the source's mtime, so the 5-minute guard does not cover an import in
      progress. Refresh playlists through DisplayControl and hold `ImportLock` while fixing.
- [x] **doctor --fix exits 0 when a move fails.** (p3) [bug] (added 2026-12-30) (done 2026-12-30 00:37) The "could not move N" check is a `warn`
      (`DoctorCommand.js:375`), and only `fail` sets the exit code. Make it a `fail` under `--fix`.
- [x] **retry --hung MONITOR with no daemon clears the hangs, then fails.** (p3) [bug] (added 2026-12-30) (done 2026-12-30 00:37) `DisplayService.retry`
      (`src/services/DisplayService.js:322`) calls `clearHangs()` before the "daemon is not running" check for a
      monitor. Check first; the test passes only because the table is empty.
- [x] **Library dialog: n after a skip opens the page's first item.** (p2) [bug] (added 2026-12-30) (done 2026-12-30 00:40) After a skip, `changed()`
      reloads the grid and the rated item leaves `items` (the default filter shows new and kept), so `findIndex`
      is -1 and `n` opens `items[0]`, `p` nothing (`share/web/library.js:283`). Keep the rated item's index before
      rating and step from it. A browser test: skip, then n.
- [x] **Library dialog: n and p stop at the page's edge.** (p3) [feature] (added 2026-12-30) (done 2026-12-30 00:40) Load the next or previous page and open
      its first or last item, as the menu walks the whole list.
- [x] **History page keys.** (p3) [feature] (added 2026-12-30) (done 2026-12-30 00:40) The History tiles have rating and Play again buttons but no keys;
      1/2/3/s on the focused tile and u, as on Now playing (`onKeys`). A browser test for its buttons too.
- [x] **A misplaced comment in LibraryService.** (p3) [cleanup] (added 2026-12-30) (done 2026-12-30 00:40) The comment above `remove` describes `play()`.

## 9. Music visualizer

- [x] **A monitor's own wallpaper while the visualizer is off.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 05:38) With the visualizer turned off, DP-0's `still` preset (visible: false, wallpaper: stills) no longer gives DP-0 its stills: a look's wallpaper applies only while the visualizer runs, so DP-0 plays video. Decide whether a monitor's own preset should keep its wallpaper with the visualizer off.
- [x] **Every visualizer submenu button: name, icon, value.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 05:04) Most buttons in customize's engine menus and module settings put the value where the name belongs (the module settings show only `glava's`, `on` or a number, with no key). Wanted as the main customize menu: the name with its key, the icon, the value on the small last line; GLava's default shown as `default`; one icon per kind (every color, tint and palette setting the paintbrush, size and position one, speed and time one, switches one).
- [x] **One lyrics condition in save auto.** (p3) [feature] (added 2026-12-12) (done 2026-12-12 05:10) The lyrics and words buttons become one, stepping any, none, timed (lines or words), lines only, word times.
- [x] **Automatic preset per monitor.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 05:10) Rules can name `monitor: primary | secondary | any` and `view: empty` (that monitor's workspace has no windows, within desktop); rules are checked per monitor and each gets its own pick, under a preset assigned by hand. Needs an i3 watch of each output's visible workspace in the daemon. The menu's own empty workspace (menu.workspace) never counts as empty. Decided with the user 2026-12-12.
- [x] **Monitor controls in the menus.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 05:15) A monitors submenu in the visualizer menu (each monitor's state; off and on, its own preset, back to the one for all), an off switch for the monitor under the pointer in the main menu, a monitor target row in customize (changes go to that monitor's own preset), and the monitor condition in save auto.
- [x] **A preset per monitor.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 00:56) One preset covers every monitor today. Wanted: `backdrop visualizer preset NAME -m MONITOR` (and the menu's load preset, with a target row stepped through all and each monitor) shows that preset on one monitor while the others keep the preset for all; `--clear -m MONITOR` gives the monitor back. Decided with the user (2026-12-12): the screensaver takes over every monitor and the assignments come back when it ends; the automatic preset drives the monitors without one; assignments last until the daemon restarts, are carried across `backdrop restart`, and `visualizer.monitor_presets` sets the ones it starts with; the desktop-wide settings (`wallpaper:` hiding, streams and filters, `only_while_playing`, `silence_grace`, `wallpaper_dim`) follow each monitor's own preset. Done (3.108.0): `visualizer preset NAME -m MONITOR`, the load preset's target row, `visualizer.monitor_presets`, restart carries them; see "A preset per monitor" in docs/specs/visualizer.md. Not yet seen on the real desktop.
- [x] **Turn backdrop off on one monitor.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 01:27) A preset with `visible: false, wallpaper: false` blanks a monitor only while the visualizer runs and not in the screensaver. Wanted: `backdrop stop -m MONITOR` (and `start -m`) leaving that monitor to the desktop, no wallpaper and no visualizer, through visualizer toggles and the screensaver, until started again or the daemon restarts (carried by `backdrop restart`). Done (3.109.0): `stop -m` / `start -m`, the daemon's `monitorsOff`, `monitors_off` in state.json, carried by restart (`--monitors-off`). The menu and web page have no switch for it yet.
- [x] **Try a preset per monitor on the real desktop.** (p2) [test] (added 2026-12-12) (done 2026-12-12 08:01) Give HDMI-0 lyrics-stage and leave DP-0 on bars: the wallpaper stops on HDMI-0 alone, sleeve shows there, the screensaver takes both and gives HDMI-0 back after, and `backdrop restart` keeps it.
      2026-12-12: HDMI-0 on lyrics-stage, DP-0 on bars: HDMI-0's wallpaper stopped alone, sleeve and its GLava pair ran
      there; the screensaver took both (HDMI-0's wallpaper back for it) and gave HDMI-0 its preset back on leaving;
      `backdrop restart` kept both. No song played, so sleeve's lyrics were not seen. A restart during the
      screensaver lost the chosen preset (fixed in 3.112.2, `screensaver.preset_before`).
- [x] **Flaky preset_elsewhere test.** (p3) [test] (added 2026-12-12) (done 2026-12-12 05:38) `VisualizerManager sleeve instances preset_elsewhere ... goes under one chosen meanwhile` fails about one run in three (`expected 'both' to equal 'roomy'`), at 3.107.1 as well: its `settled()` does not wait for the switch under the song on another device.
- [x] **Menu walk tests time out under load.** (p3) [test] (added 2026-12-12) (done 2026-12-12 05:04) Given 10 s. The customize walks' lyrics slots take 1.5-1.9 s alone and pass the 2 s limit at a load of 25 (at 3.107.1 too); give the walk a longer timeout or make it lighter.
- [x] **Sampling a cover can hang the daemon.** (p1) [bug] (added 2026-12-12) (done 2026-12-12 00:08) `decode` in `src/visualizer/palette.js` runs ffmpeg with no timeout, and `sampleCover` reads the player's art URL (sleeved's HTTP server, or the peer's through the SSH tunnel) inside the daemon queue (`lyricsMessage`, `sampleTheCover`). A stalled response or a half-dead tunnel blocks every later queued task: control requests, screensaver on and off, preset switches.
      Done (3.107.1): the palette's ffmpeg (covers and wallpaper samples) is killed after 15 s with an error saying so.
- [x] **A typo in `screensaver.preset` turns the visualizer off.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 00:10) `screensaver.preset` and `preset_without_lyrics` take any name and nothing checks it against the presets (`doctor` neither); entering the screensaver then fails `switchLook`, falls to `reload`, and the whole screensaver runs without a visualizer and without a word. Warn on load, as for unknown keys.
      Done (3.107.1): loading the config warns of a `screensaver.preset` or `preset_without_lyrics` that names no preset (the CLI, the daemon and doctor show warnings).
- [x] **The automatic preset switches outside the daemon queue.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 06:28) `wallpaperLoaded` (from `onFileLoaded` and the screen start) calls `AutoPreset.decide` without awaiting and outside the queue, against `VisualizerManager`'s rule that preset switches never run beside a reload or another switch. In the screensaver with `next_on_song` and prefer wallpaper, a new song starts one decide per monitor plus the lyrics one; with `fade_ms` the override is set only after the fade, so they all run `switchLook` together. Enqueue it.
- [x] **Renaming the preset in force turns the visualizer off.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 06:29) A saved config is checked without the running `presetOverride`, then `refresh()` builds settings with it: rename or delete in the file the user preset the auto pick or the menu made current, and the check passes, `refresh` throws and the visualizer stays off until a preset is set by hand. Drop an override that no longer names a preset, falling back to `visualizer.preset`.
- [x] **The song grace can run out early.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 06:30) `AutoPreset` keeps `unsettledSince ??= now` across unsettled spans that touch: paused longer than `song_grace`, then skipped to another song while paused, the new song's lyrics loading counts from the old timestamp and the pick drops at once to a no-lyrics look, the flicker the grace is for. Restart the clock when the track changes.
- [x] **A sleeve display change lost on a timeout is not sent again.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 06:31) `SleevePages` rethrows a `display` request that timed out (3 s, no `ENOTCONN`), dropping a visibility, veil or lyric-color change until sleeved's next hello. Fall back to `sleeve ctl` or retry once.
- [x] **A wallpaper that fails to sample is sampled on every event.** (p3) [perf] (added 2026-12-12) (done 2026-12-12 06:33) `WallpaperColors` caches no failure, so with one undecodable item every lyrics, music or cover event runs ffmpeg again and logs the failure until the next item. Remember the failure per item.
- [x] **Turning the visualizer on does not pick the automatic preset.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 06:34) `decide()` skips while `visualizers.active` is false, and `start --visualizer` does not call it, so the preset from before stays until the next song. Decide on start.
- [x] **Wallpaper presets are never sampled for the automatic rules.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 06:44) A screen showing a wallpaper preset's stream has no `screen.media`, so with prefer wallpaper the `image` rules never match and nothing says why. Sample the screen as shown, or say in `visualizer auto` why the image is unknown.
- [x] **Preset screenshot names come from preset names unchecked.** (p3) [security] (added 2026-12-12) (done 2026-12-12 00:10) `presetShotPath` joins `visualizer-<name>.jpg` as given, so a user preset named with `/` or `..` writes outside the thumbnails folder or fails. Encode the name.
      Done (3.107.1): `/` and `%` in the name are encoded in the screenshot's file name, so it stays in the thumbnails folder; other names map as before.

Backdrop places GLava above its wallpaper and below every window, on each monitor, and drives its options. GLava stays
the renderer, behind an adapter; the reasoning is in `docs/specs/visualizer.md`.

- [x] **GLava's gallery presets as a picker.** (p2) [feature] (added 2026-12-11) (done 2026-12-11 15:02) Read glava's 76 `*.preset` files as its color styles are read, instead of rewriting each look as a built-in.
      They are in `~/.local/share/glava/presets`, the user's own in `~/.config/glava/gallery/presets` (glava 1.48's preset editor saves there). A file is
      `# title:` and `# shows:` lines, then `-m`, `-D`, `-r` and `--pipe` lines: the module and defines make a live change, `setgeometry`, `setdecorated` and
      `setbg` are the gallery window's and dropped. `paletteStyles.js` has the reading. Decide what a file's own color define does under
      `palette.source: wallpaper`, which refuses raw ones. Looks with no built-in yet: the vertical and outward graphs, `bars-blocks`, `bars-beat`, `radial-ripples`,
      `radial-mist`, `circle-orb`, `halo-minibars`, `wave-neon` and more.
      Done (3.104.0): `galleryPresets.js`, the instance menu's `gallery` (p) and the web page's gallery group; a preset's own colors switch to `palette.source: config`.
- [x] **Autogain.** (p2) [feature] (added 2026-12-11) (done 2026-12-11 14:52) glava 1.31's `setautogain LEVEL` (0 to 1, 0 off) scales the sound so quiet and loud tracks fill the window alike.
      An instance option (`autogain`, with attack and release in seconds), the menu and the web page, gated on an `autogain: [1, 31, 0]` in `GLAVA_FEATURES`
      and sent live (`#request setautogain 0.6`). It suits a desktop whose volume changes; from glava 1.35 it leaves vu's meters alone.
      Done (3.104.0): `autogain` per instance, in the settings submenu and the web page's sound group.
- [x] **How GLava follows the sound.** (p3) [feature] (added 2026-12-11) (done 2026-12-11 14:52) Typed options, the menu and the web page for `setgravitystep` (how fast bars fall), `setsmoothfactor`, `setavgframes` and `setmirror`.
      They are only reachable as raw `requests` now. glava's `bars-heavy`, `bars-fine` and `bars-mono` presets show them. `keep_stereo` counts only with
      `setmirror`. They change on a `#reload`, so no restart is needed (next item).
      Done (3.104.0): `sound` per instance (`gravity_step`, `smooth_factor`, `avg_frames`, `mirror`).
- [x] **Change an instance's requests and channel without a restart.** (p3) [perf] (added 2026-12-11) (done 2026-12-11 14:52) From glava 1.26 the pipe takes every `#request`, at once or at the next `#reload`; backdrop restarts for both (`reloadLines`).
      At once: `setchannel`, `setautogain` and its two, `setbg`, `setidle`, `setframerate`. At the reload: the rest, though the audio ones restart
      glava's capture and the window ones make a new window, where a restart is as good. A request dropped from the config has no undo on the pipe: restart for that.
      Done (3.104.0): `requestLines`, `LIVE_REQUESTS` and `RELOAD_REQUESTS` in `GlavaVisualizer.js`.
- [x] **Module options GLava has and backdrop lacks.** (p3) [contract] (added 2026-12-11) (done 2026-12-11 14:45) circle's `offset_x`/`offset_y` (glava 1.36), halo's `fit` (1.44), and the channels swapped (`INVERT`) in bars, radial and circle.
      In `MODULE_OPTIONS`, `DEFINE_FEATURES` (the offsets for circle alone) and `moduleSettings.js`. Also: circle's `bass_pulse` is gated on 1.27 (`beatFlash`)
      and came in 1.36, so an older glava's `--check --strict` fails on it; and two `GLAVA_FEATURES` comments say "not used" of what is (`pipedSettings`) or lack a use (`listDefines`).
      Done (3.103.1): `flip` in radial and circle, `swap_channels` in bars (its `flip` is `FLIP`), circle's offsets and `bass_pulse` gated per module (`MODULE_DEFINE_FEATURES`), halo's `fit` on `haloFit`.
- [x] **Module options missing from the settings menu.** (p3) [feature] (added 2026-12-11) (done 2026-12-11 14:56) Options the config takes but the settings submenu and the web page do not show (`MODULE_SETTINGS` in `moduleSettings.js`).
      graph: direction, outline, highlight, anti_alias, join_channels. radial: radius, line, bars, width, rotate, offsets. circle: radius, line, rotate, fill,
      smooth. wave: thicknesses. vu: style, reference, peak_lamp, segments, floor, gap, widths. halo: radius, line, sectors, particles, rotate, offsets. bars: width, gap, outline,
      direction, flip. Check first which the rest of the instance menu has; particles and sectors are there for radial and not halo.
      Done (3.104.0): every option the TODO named, in `MODULE_SETTINGS`; values below zero as a pick list.
- [x] **A test that the module options match glava.** (p3) [test] (added 2026-12-11) (done 2026-12-11 14:49) Nothing says when glava gains a setting: each release so far was read by hand.
      For each module, `glava --list=defines -m MODULE` (1.18) against `MODULE_OPTIONS`, with a list of those left out on purpose (radial's `BAR_OUTLINE`);
      skipped without glava, as the other integration tests are. Also start each built-in GLava preset and fail on a `pipe` event of state `unused`
      (1.38: a binding no shader reads), which the manager passes over. Done (3.103.1): `test/visualizer/glavaDefines.integration.test.js`.
- [x] **GLava 1.48.0's flow and pulse color modes.** (p3) [feature] (added 2026-12-10) (done 2026-12-10 14:15) `flow` and `pulse` in `palette.mode` (`PALETTE_MODES`), gated on glava 1.48, in the menu and on the web page as `drift` is from 1.31; `palette.period` applies to flow. Done (3.100.0).
- [x] **GLava's color styles as a picker.** (p3) [feature] (added 2026-12-10) (done 2026-12-10 14:15) The 25 `*.style` files glava 1.48.0 installs in `~/.local/share/glava/styles`: a colors menu entry and web field that sets an instance's `palette.mode`, its colors and `palette.period` from one (`docs/specs/visualizer.md`, the fork's later features). Also reads, never writes, the gallery's own in `~/.config/glava/gallery/styles` when there; its ratings are personal and stay out of this repo. Done (3.100.0): `src/visualizer/paletteStyles.js`, with `palette.colors`.
- [x] **Horizontal lyrics.** (p2) [feature] (added 2026-12-10) (done 2026-12-10 11:45) sleeve 0.97.0's `--lyrics-direction horizontal` (the song in one row, the word sung held in place) as `sleeve.lyrics_direction` next to `lyrics_align`, sent live as `direction` by `SleeveVisualizer.displayChange` and gated on the version; also `--lyrics-row-gap` and `--lyrics-fade-side` in the styles taken. Done (3.99.0).
- [x] **A ticker look for horizontal lyrics.** (p3) [feature] (added 2026-12-10) (done 2026-12-10 11:45) A preset or lyrics menu entry: a row of lyrics in a bottom or middle band (`lyrics_area`) with an optional `lyrics_background`, its colors picked for what the band lies on. Needs horizontal lyrics. Done (3.99.0): the `lyrics-ticker` preset.
- [x] **The lyrics veil under horizontal lyrics.** (p3) [feature] (added 2026-12-10) (done 2026-12-10 11:45) The veil is shaped for a column of lines: decide whether a row gets a band-shaped one. Done (3.99.0): sleeve's veil is flat over its whole window, so the row gets a band by its page being one (`lyrics-ticker`).
- [x] **GLava 1.46.0's ring effects and bass settings.** (p3) [feature] (added 2026-12-10) (done 2026-12-10 11:26) In the section's settings, the menu and the web page, with glava 1.46.0 or later (all off by default). Choices and whole numbers, defines only: CENTER (NONE, ORB, RIPPLES, WAVE, SCOPE, MIST, SPARKS, MINIBARS) and BEAT_RING (0 to 100) for halo, radial and circle; radial's PARTICLES (0 to 4), SECTORS, PARTICLE_SHAPE (DOT, STREAK) and SMOKE (0 to 100); the colors CENTER_COLOR, and radial's PARTICLE_COLOR and SMOKE_COLOR. Numbers that can also change live over the pipe: bass_swell (bars, graph, wave, radial, circle, halo), center_opacity and center_amplify (halo, radial, circle), ring_amplify (halo), radial's particle_lift, spread, particle_size, particle_life, particle_gain, beat_swell, smoke_speed and smoke_scale, and circle's spread and particle_size. Presets to borrow from glava's: halo-nova, halo-circle-mist, halo-scope, radial-inferno, radial-embers, radial-sparks, circle-wave, bars-bass. Done (3.98.0).
- [x] **Decide the visualizer engine.** (p2) [docs] (done 2026-10-30 17:06) GLava, behind an adapter: the only candidate with transparency, a
      desktop-layer window and click-through on X11 by itself. Frozen upstream (last commit 2021-06, no maintained
      fork as of 2026-10-30); the mpv lavfi fallback is recorded. Done in `docs/specs/visualizer.md` (2.20.0).
- [x] **Run GLava from the daemon.** (p2) [feature] (done 2026-10-30 17:06) `visualizer` config section; `VisualizerManager` runs one instance
      per monitor after its wallpaper, restarts it (five times a minute, then gives up until reload), follows hotplug
      and stops with the daemon. Done in 2.20.0.
- [x] **Keep GLava stacked above the wallpaper.** (p1) [bug] (done 2026-10-30 17:06) 2.20.0 relied on start order after misreading the stack
      (`xwininfo -children` lists top to bottom), which left GLava under the wallpaper. Done in 2.22.0: each instance is
      restacked directly above its wallpaper over an X connection (`src/display/x11.js`) after every start of either.
- [x] **Placement per monitor.** (p2) [feature] (done 2026-10-30 17:06) `placement` (anchor, width, height, margin) or `rect`, in pixels or
      percent, resolved per monitor and passed as `setgeometry`; per-monitor overrides under `monitors`. Done in 2.20.0.
- [x] **Visualizer options from backdrop.** (p2) [feature] (done 2026-10-30 17:06) Module choice, typed bars options, raw `defines` and
      `requests`, written into a generated config root (`XDG_CONFIG_HOME` pointed at the runtime dir). Done in 2.20.0.
- [x] **Typed options for the other modules.** (p3) [feature] (done 2026-10-30 18:40) graph, radial, circle and wave have typed options
      (`MODULE_OPTIONS` in `src/visualizer/settings.js`), written only when set; unknown options are rejected. Done in 2.24.0.
- [x] **Stacking is only checked by hand.** (p3) [test] (done 2026-10-31 02:48) Unit tests use a fake X connection; placement was verified live
      on picom and i3 on 2026-10-30. An integration test on Xephyr or Xvfb (skipped without them, glava or a GL
      context) should start the daemon with the visualizer and check the order of the root's children, also after
      killing mpv and after `stop/start --wallpaper`.
      Done in 2.29.1: `test/display/stacking.integration.test.js` runs a real daemon (xwinwrap, mpv) on Xvfb with a
      stand-in visualizer window (`test/fixtures/standin-visualizer.mjs`) that lowers itself after mapping as GLava
      does, since GLava opens no window under Xvfb; GLava's own stacking is not covered. Disabling the restack in
      `place()` fails the start case; the mpv-restart and wallpaper on/off cases pass either way (a new xwinwrap
      lowers itself below the visualizer), so they guard the restart paths and the visualizer surviving
      `stop --wallpaper`, not the restack itself.
- [x] **Apply more config sections live.** (p2) [feature] (done 2026-10-31 03:17) The config watcher (2.23.0) applies only the `visualizer`
      section. Extend `Daemon.applyConfigChange` to the display keys the daemon reads per item (`order`, `image_duration`,
      `video_duration`, `notify`, `allow_upscale`) by taking them into the running config, and `display.monitors` by
      running `reconcileMonitors`. Keys a running mpv cannot take (`mpv_args`, `xwinwrap_args`) and `paths` should log
      and notify "restart the daemon to apply" instead. Validate each section first, as the visualizer one is.
      Done in 2.31.0: `applyConfigChange` loads and checks the whole file (`readConfig`), then applies by kind
      (`LIVE_SETTINGS` in `src/display/Daemon.js`), also `library.min_width/min_height`, `import_dirs`, `trash_days` and
      `default_import_rating`. Checked live: `image_duration: 4m` applied as 240 s, an `mpv_args` change notified.
      Reloading a playlist for an eligibility change restarts the item on screen.
- [x] **Live value channel into GLava (--pipe).** (p2) [feature] (done 2026-10-31 02:10) Foundation for every color item below. Start each instance
      with `--pipe=fg:vec4 --pipe=bg:vec4` (and more bindings as needed) and keep its stdin open in `VisualizerManager`;
      writing `fg = #rrggbbaa\n` changes the color without a restart. The typed color options already emit `@fg:`/`@bg:`
      defaults (`gradientColor` in `src/visualizer/settings.js`); gradients need two bindings (`fg`, `fg2`) since a pipe
      value is one vec4. Expose `setColors(name, { fg, fg2, bg })` on the manager, and resend the current values after
      a restart. Check GLava 1.6.3 reads stdin with `setopacity "native"` and keeps reading after the first value.
      Checked 2026-10-31 (GLava 1.6.3-93, picom, a FIFO sine wave, `--pipe=fg:vec4`): `fg = #rrggbbaa` lines change
      the bars live and keep working seconds later. With `--pipe` GLava draws nothing until the first value
      arrives (the `@fg:` default is ignored; the same instance without `--pipe` draws at once), so the manager must
      write the colors right after each spawn. GLava does not open a window under Xvfb (it loops on X requests before
      reading its config), so this was checked on the real display with an on-top test window.
      Done in 2.27.0, bound only with `palette.source: wallpaper`. GLava also takes one line per read and drops
      the rest of what arrived together, so lines go out 100 ms apart, and reads a `@name:` default up to
      whitespace, so the gradient is written `mix(@fg:A , @fg2:B , ...)`.
- [x] **Colors from the wallpaper.** (p2) [feature] (done 2026-10-31 02:10) On each load, take the dominant colors of the item (from the menu
      thumbnail the daemon already makes, e.g. `ffmpeg -vf palettegen=max_colors=8` or a k-means over a downscaled
      frame) and send the visualizer a palette over the pipe: `visualizer.colors: wallpaper | fixed`, with a rule for
      which color to use (dominant, most saturated, complementary). Sample only the strip under the visualizer's
      placement and enforce a minimum contrast against it, so the bars never vanish into the image they cover
      (the problem behind the faint-bars issue of 2.21.0). Cache the palette per media id in the database.
      Done in 2.27.0 as `visualizer.palette` (`source`, `pick`, `min_contrast`), sampling the media file rather than
      the menu thumbnail (a middle crop that misses the bottom strip). Not cached: one ~0.2-0.5 s decode per load at
      the lowest CPU priority. Saturation is capped by chroma when lightening, and a near-black or near-white way out
      loses to the other, both found on library items.
      Checked live on 2026-10-31: the restarted daemon took colors from video #1017 1.7 s after start (3.22:1 and
      3.01:1 against a mid-grey strip) and recolored on `backdrop next`.
- [x] **Animated color transitions.** (p3) [feature] (done 2026-12-04 20:26) With the pipe channel, fade from the old palette to the new one over
      `visualizer.transition` seconds on a wallpaper change, instead of jumping. GLava takes one stdin line per read and
      drops the rest of what arrived together (found in 2.27.0), so the manager writes a line per 100 ms: a fade gets
      about 10 steps a second, 5 with a gradient (`fg` and `fg2`), not the 30 Hz first planned. Check whether a shorter
      gap holds up (GLava reads once per frame) before designing the steps.
      The same loop gives slow effects: hue drift ("rainbow"), time-of-day palettes (warm evening, cool night), or a
      short brightness pulse on a track change.
      Done (3.30.0): `palette.transition` (1.5 s by default, 0 jumps) fades a recolor at the existing 100 ms line gap
      (`fadeColors`); hue drift was already `palette.source: cycle`. The rest is the item below.
- [x] **Slow color effects, and a shorter line gap.** (p3) [feature] (added 2026-12-04) (done 2026-12-05 08:43) Left from the color transitions: time-of-day
      palettes (warm evening, cool night) and a short brightness pulse on a track change (`NowPlaying`'s 'lyrics' for a
      new song), through the same pipe. Also try GLava with lines closer than 100 ms on the desktop (it reads once a
      frame), for smoother fades; GLava opens no window under Xvfb, so it cannot be checked here.
      Done in 3.59.0: `palette.tint` (by the hour, over any source, 30 s fades at its edges) and `palette.song_pulse`
      (opt-in). The fade step stays 40 ms (decided 2026-12-05): shorter only if a fade shows steps on the desktop.
- [x] **Colors from the album art.** (p3) [feature] (done 2026-12-04 20:22) Take the palette from the now-playing cover instead of the wallpaper
      (`visualizer.colors: album`): read `mpris:artUrl` through `playerctl metadata` on track change (Spotify, mpd
      via mpDris2, browsers), extract the dominant colors as for wallpapers, send them over the pipe. Fall back to
      the wallpaper palette when no art is available.
      Done (3.29.0): `palette.source: cover`, the cover sampled once per song by `daemon/NowPlaying.js` (sleeved's follow,
      moved out of AutoPreset so it runs for the colors with the automatic preset off), contrast kept against the
      wallpaper under the instance, the wallpaper's colors without a cover; `cover <pick>` in the colors menu.
- [x] **Several visualizers at once.** (p2) [feature] (done 2026-10-30 19:23) Allow a list of instances, each with its own module, placement,
      monitors, opacity and options: `visualizer.instances: [{ name: base, module: bars, placement: {anchor: bottom} },
      { name: ring, module: radial, placement: {anchor: center, width: 600, height: 600} }]`, the current single-section
      form staying as shorthand for one instance. `VisualizerManager` keys entries by monitor and instance name; each
      gets its own config root (module settings differ per instance) and window title, and is placed above the
      wallpaper in list order. `status` and `--json` list them per monitor.
      Done in 2.25.0: `visualizer.instances`, section keys as defaults, stacked in list order.
- [x] **Presets.** (p2) [feature] (done 2026-10-30 19:23) Named visualizer looks under `visualizer.presets` (module, options, colors, placement,
      opacity), applied with `backdrop visualizer preset <name>` (live, like the other control requests, until a
      daemon restart), `visualizer.preset: <name>` as the default, and `backdrop visualizer preset --next` to cycle.
      Ship a few built-in ones (subtle bottom bars, centered radial, full-screen wave) users can copy. Later: a preset
      per mode (video/image), per tag or query, or remembered per media item like speed and dim.
      Done in 2.25.0: `visualizer.presets`, built-ins in `src/visualizer/presets.js`, `backdrop visualizer preset`. Per mode, tag or item still open.
- [x] **Visualizer rofi menu.** (p2) [feature] (done 2026-10-31 02:31) A second menu (`backdrop menu visualizer`, or a key from the main menu)
      in the same panel style: on/off, preset picker, module picker, opacity and amplify steps, anchor picker, color
      source (fixed, wallpaper, album) and a few color swatches. Changes apply live through control requests and
      last until the daemon restarts; a "save" button writes the current look into the config as a preset.
      Needs the control channel to grow past signals (see "CLI and menu controls").
      Done in 2.28.0: `backdrop menu visualizer` and `z`; changes as `visualizer_set` control requests (control.json
      already carried JSON, so no new channel was needed), kept per instance until restart, `reset`, and `save` into
      `visualizer.presets` by a line splice that keeps the config's comments. Color source "album" left out (no such
      source yet). Every change restarts the instance (GLava reads its settings at start), about a second.
- [x] **Show the visualizer only while audio plays.** (p3) [feature] (done 2026-10-30 19:23) Stop or hide instances when the audio source is
      idle (PulseAudio/PipeWire sink not RUNNING, via `pactl subscribe`) and bring them back when sound starts, with
      a short grace period. Saves GPU on a silent desktop and removes the flat line of an idle module.
      Done in 2.25.0: `only_while_playing` and `silence_grace` (`src/visualizer/audio.js`).
- [x] **Dim the wallpaper while music plays.** (p3) [feature] (done 2026-10-31 14:40) Optionally lower the wallpaper's brightness by
      `visualizer.wallpaper_dim` while the visualizer has audio, and restore the item's own dim when it stops, so
      the bars stand out without changing their colors. Reuses the per-item dim path in the daemon.
      Done in 2.38.0: a floor over the item's dim while the visualizer is on and has sound (the audio watcher now runs
      for either setting), restored from the database after; `backdrop dim` reads `musicDim` from the state. Instant:
      mpv's `brightness` has no fade.
- [x] **Visualizer as the screensaver.** (p3) [feature] (done 2026-11-05 17:17) Let a screensaver playlist be a visualizer preset: a full-screen
      instance (e.g. radial or wave, `placement: {anchor: fill}`) over a dimmed or black wallpaper when idle, ties in
      with project 7.
      Done differently: `screensaver.preset` picks any preset, with `screensaver` and `screensaver-projectm` built in.
- [x] **CLI and menu controls.** (p3) [feature] (done 2026-10-31 14:40) `backdrop visualizer reload` (SIGHUP), `start/stop --wallpaper/--visualizer`
      and `backdrop visualizer preset` (control requests) exist, and presets cover switching modules. The visualizer menu
      (2.28.0) has on/off and preset buttons; a menu button for the wallpaper part is left. More requests would outgrow the signal-per-action
      scheme and its single `control.json` (see "Control requests can be lost"); a control socket in the runtime dir
      is the next step.
      Done in 2.36.0: a wallpaper on/off button (`w`) in the visualizer menu, faded while the visualizer is off (both
      off stops the daemon). The control socket moved to "Control requests can be lost".
- [x] **`backdrop visualizer check`.** (p3) [feature] (done 2026-10-31 02:48) A mistake in raw `defines`, or a GLava version whose shaders differ,
      only shows as GLava exiting with code 1 and no message, then being given up on after five restarts. Start each
      instance of the section and of every preset at 1x1 for two seconds, as was done by hand on 2026-10-30, and report
      which ones exit, before they reach the screen. Run it from `visualizer reload` with `--check`.
      Done in 2.29.0 (`src/visualizer/check.js`): all at once, each target against only its own preset, with GLava's
      output (which does name a bad define: "Shader compilation failed ... syntax error"). Checked live on the real
      display: a broken preset fails alone with exit 1, and `reload --check` refuses.
- [x] **Warn when no compositor runs.** (p3) [feature] (done 2026-10-31 02:48) The visualizer needs one for its transparency; without it the area
      around the bars is solid black over the wallpaper. Check for an owner of the `_NET_WM_CM_S<screen>` selection
      (GetSelectionOwner over the existing X connection) when the visualizer starts, log a warning, and show it in
      `status`.
      Done in 2.29.0: checked on every placement (picom often starts after the daemon), logged on change, `compositor`
      in the visualizer summary, a `status` line and `daemon.compositor` in `status --json`.
- [x] **Every visualizer menu change restarts GLava.** (p3) [perf] (done 2026-10-31 14:40) Opacity, amplify, module and the rest go through
      `setLive` and `reload()`, so each step in the menu blanks the visualizer for about a second. Opacity is a window
      property (`X11.setOpacity`) and colors already change over the pipe; apply those two without a restart and keep the
      restart for settings GLava reads at start.
      Done in 2.37.0: opacity and the wallpaper pick (`palette.pick`, `min_contrast`) apply to running instances, from
      the menu and from a saved config file (`VisualizerManager.refresh`); everything else still restarts.
- [x] **Fixed visualizer colors restart GLava.** (p3) [perf] (done 2026-11-04 05:20) A swatch or a `colors` change compiles into a `#define`,
      so it restarts the instance. Piping colors for fixed palettes too (`--pipe` always on, values from the config)
      would make them live, at the cost of GLava drawing nothing until the first piped values arrive at every start.
- [x] **Wallpaper colors do not follow `backdrop dim`.** (p3) [bug] (done 2026-10-31 14:40) The contrast check uses the item's dim from when it
      loaded (`sampleMedia` stores it); `backdrop dim` on the playing item changes the brightness without a recolor, so
      the picks can lose contrast until the next load. Recolor when the daemon sees a dim change (DisplayControl sets it
      over mpv directly, so the daemon would need a control request or to observe mpv's `brightness`).
      Done in 2.38.0: the daemon observes mpv's `brightness`, recolors on a change, and checks contrast against it.
- [x] **Fade the music dim.** (p3) [feature] (done 2026-11-21 22:23) `wallpaper_dim` switches mpv's `contrast` in one step when music starts or
      stops; stepping it over half a second or so would look smoother (mpv has no fade for it).
      Done (v2.94.1): `Daemon.fadeContrast` steps mpv's contrast ten times over 500 ms; a load sets the new item's at once.
- [x] **The stacking test's later cases do not exercise the restack.** (p3) [test] (done 2026-11-05 16:50) In
      `test/display/stacking.integration.test.js` the mpv-restart and wallpaper off/on cases pass even with the restack
      disabled, because a new xwinwrap lowers itself below the visualizer. Have the stand-in lower itself again whenever a
      window maps (watch the root's SubstructureNotify), as GLava might, so those cases need `place()` too.
      Done: the stand-in lowers itself whenever any window maps.
- [x] **Stack other programs' overlay windows.** (p2) [feature] (done 2026-11-02 15:28) sleeve's lyrics overlay needs a place above or
      below the visualizer, and the wallpaper's colors behind it. Done in 2.41.0: `_BACKDROP_OVERLAY` marks
      (`below`/`above`), `backdrop restack`, overlays and their colors in `state.json` and `status`.
- [x] **The stacking overlay test is flaky under load.** (p3) [test] (done 2026-11-04 05:20) "stacks marked overlays below and above the
      visualizer on a restack request, and follows a change of mark" in `test/display/stacking.integration.test.js`
      failed once in a full `npm run test:brief` on 2026-11-02 (stacking order assertion) and passed on three runs alone;
      likely the restack is read before the X server applied it. Wait for the expected order with a deadline instead.
      Measured 2026-11-04 at a load around 10: it fails 3 runs of 12 alone on v2.43.0. Not a read too soon after all: `state.json` listed overlays as they happened to map, not bottom to top as
      documented, so the test was right. Fixed in `findOverlays`.
- [x] **Tune the auto veil on real wallpapers.** (p2) [test] (added 2026-11-05) (done 2026-12-11 23:29) `veilBackground`'s limits (0.45 to 0.75, mean luma 0.3) were set from one wallpaper and a contact sheet at the old 0.3 floor, not seen since. Check lyrics contrast on bright and busy ones, and whether it should weigh the lyrics area over the whole window.
      2026-12-11: the numbers above are old: the veil now weighs the lyrics area (`area`, its 90th-percentile luma) with
      alpha 0.35 to 0.85 toward luma 0.35 (`VEIL_*` in `palette.js`). A pass on workspace 3 found no song playing; needs
      lyrics on screen over bright and busy wallpapers.
      Done (no change, 3.106.2): lyrics-veil with a song's lyrics on screen over the 3 brightest videos in the library
      (thumbnail mean luma 0.69 to 0.76, near-white skies), the 3 busiest, and 6 dusk ones from the playlist. The lyrics
      and the now-playing card read clearly on all 12. On the bright ones the veil reaches its 0.85 cap and the sky
      turns flat slate with the clouds faint; a lower cap would show more wallpaper but fade the past lines.
- [x] **The visualizer menu offers GLava's controls for projectM.** (p3) [bug] (done 2026-11-07 23:16) `MenuCommand` tests `look.engine === 'sleeve'` and otherwise shows module, amplify and colors, so a `projectm` instance gets controls that do nothing or fail. It needs its own branch, with `fps` and `preset_duration`.
      Done (2.60.0): `instanceLook` gives projectM its `fps` and `preset_duration`, and the menu and the Visualizer page show those instead of module, amplify and colors.
- [x] **projectM has not run through backdrop on the real desktop.** (p2) [test] (added 2026-11-05) (done 2026-12-11 23:29) The window was tried alone under Xvfb. Unseen: placing and stacking in `screensaver-projectm`, what it costs on the GPU, and whether `PULSE_SOURCE=@DEFAULT_MONITOR@` hears the music rather than a microphone.
      2026-12-11: screensaver-projectm seen on the desktop for its screenshot (milkglass full screen under the lyrics,
      stacked right). milkglass takes the source as `--source` (`@DEFAULT_MONITOR@` here, `backdrop_relay.monitor` as the
      relay's client) and paused for silence when nothing played, so it hears the monitor. Its cost is still unmeasured:
      the pass found no music (0% CPU, 120 MiB of GPU memory while paused).
      Done (no change, 3.106.2): with a song relayed from charon, milkglass listened to `backdrop_relay.monitor` and
      drew to the music, full screen under the lyrics and bars. Over 20 s: 2% CPU, 9% of the GPU's SM, 106 MiB of GPU
      memory.
- [x] **`reference_height` covers only bars, radial and circle.** (p3) [feature] (done 2026-11-14 01:57) `SCALED_DEFINES` leaves wave and graph in pixels, so they do not follow the monitor, and a shader default left unset (radial's gradient of 95) stays in pixels too.
      Done (2.82.0): wave's MIN/MAX_THICKNESS and AMPLIFY, graph's VSCALE and GRADIENT and circle's AMPLIFY scale; an unset one takes its value from the installed shader file (`shaderDefines`). Not yet seen on the real desktop.
- [x] **Presets repeat the veil layout.** (p3) [refactor] (done 2026-11-14 01:57) `lyrics-veil` and `screensaver` are the same instances, written out twice with the ring's numbers, so tuning one leaves the other behind; `lyrics-stage` shares the rects. Build them from one constant.
      Done (2.82.0): `veil({ cycle })`, `SIDE_RECTS`, `VEIL_RING` and `CYCLE_BARS`; every built-in preset comes out as before.
- [x] **A long-lived X connection for stacking.** (p3) [refactor] (done 2026-12-05 00:15) backdrop opens a connection per placement and learns
      of overlays only from `backdrop restack`. One connection watching the root's SubstructureNotify and
      PropertyNotify (`_BACKDROP_OVERLAY`) would find overlays and their mark changes by itself, replace the 500ms
      settle recheck with GLava's own map and restack events, and drop `xdotool search`. It needs reconnecting when
      X restarts and a filter for the event volume; worth it if more overlay programs appear or the settle
      recheck proves flaky.
      Deferred 2026-11-04: neither has happened (the overlay test's flake turned out to be the order in `state.json`, not the recheck). Kept deferred 2026-11-05: still neither, and GLava cannot run under Xvfb, so the risky parts could only be tested on the real desktop.
      Done (3.33.0): `src/display/X11Watcher.js`, started by the manager's first configure. Window changes place every
      monitor again after 100 ms; windows in order are left alone, the 500 ms recheck runs only without the connection,
      and more than 20 placements in 10 s pause following it for 30 s. The stacking test on Xvfb runs with it and no
      restack requests. The window search is still `xdotool` (GLava's goes with `--print-window`, in the fork item below).
- [x] **The rofi panel test is flaky under load.** (p3) [test] (done 2026-11-05 16:50) `test/commands/menu.integration.test.js` "panel view
      parses the theme strings and returns a bound key" failed once in a full run on 2026-11-02 with "rofi did not
      open a window", then passed in a full rerun and 3 of 3 runs alone. Likely a fixed wait for rofi's window;
      wait on the window with a longer deadline instead.
      Done with the item above, which is the same wait.
- [x] **Overlay marks inside a window manager's frame are untested.** (p3) [test] (done 2026-11-05 16:50) `X11.overlays()` also looks at the
      direct children of top-level windows, for a managed window in a frame; the integration test only covers
      unmanaged windows. Add a case under a nested window manager, or a unit test with a fake tree.
      Done: a unit test with a fake tree, `test/display/x11.test.js`.
- [x] **Patch updates for axios and playwright-core.** (p3) [chore] (added 2026-12-05) (done 2026-12-05 02:40) `npm outdated` (review 2026-12-05):
      axios 1.21.1 to 1.22.0, playwright-core 1.65.1 to 1.65.2. Update, run the full suite and the browser test.
      Done (3.34.2), with `npm audit fix` for a low-severity minimatch advisory (11.0.10, through mocha only).
- [x] **A killed test run leaves the integration mpv running.** (p3) [test] (added 2026-12-05) (done 2026-12-05 02:37) `test/display/mpv.integration.test.js`
      stops its `--idle` mpv in `afterEach`, so a run killed between (Ctrl-C, a stopped Monitor) leaves it orphaned
      for good: one from 2026-12-04 10:59 was still idle the next day with its `/tmp/bd-int-*` directory. Have
      `startMpv` end its children on SIGINT/SIGTERM too, or give mpv a watchdog (exit when the socket directory goes).
      Done (3.34.1): `startMpv` runs mpv under `setpriv --pdeathsig KILL`, so the kernel ends it with the test process
      whatever kills that; a test SIGKILLs a node holding one and sees mpv go (without setpriv it survived).
- [x] **Drop stale piped colors while GLava's pipe is full.** (p3) [bug] (added 2026-12-05) (done 2026-12-05 02:37) A GLava before 1.16.5 stops reading
      `--pipe` while hidden (`setidlehide`), paused under a full-screen window or minimized, so `palette.source: cycle`
      (a write every 250 ms) fills the pipe; Node then queues every later write in memory, and GLava applies the whole
      backlog at once when it shows again. When `stdin.write` returns false, keep only the newest colors and send them
      on `drain`. glava 1.16.5 reads the pipe while hidden, so this matters only for older ones (charon has 1.16.3; this machine has 1.16.5
      now).
      Done (3.34.1): `pipeWrite` waits for `drain` (or `close`/`error`) after a write that returns false; sends meanwhile
      only set the newest colors, which go out once, without a fade.
- [x] **A second engine for when GLava breaks.** (p3) [feature] (added 2026-10-31) (done 2026-12-08 20:21) Deferred 2026-12-05: the fork is kept up, so a GLava break can be fixed there; build it if that stops, or for its looks (showcqt, avectorscope). Upstream GLava has had no commits since 2021 (the
      fork, njhoffman/glava, is kept up since 2026-12, which makes this less pressing); a Mesa or distro change could
      stop it for good. The adapter seam allows another engine: mpv's lavfi visualizers (`showcqt`,
      `showfreqs`, `avectorscope`) reading the PulseAudio monitor, in an `xwinwrap -argb` window with a colorkey for
      transparency, reusing the daemon's mpv machinery. Few styles, but nothing to lose if GLava goes. `engine: projectm` (2.50.0) is a stopgap for the look but not for bars: it is opaque and far costlier.
      Probed 2026-12-05 on the desktop here (mpv 0.41, picom), into a null sink so nothing was heard:
      - Delay: `av://pulse:<source>` with `--lavfi-complex=[aid1]showfreqs=...,format=rgba[vo]` and
        `--rebase-start-time=no` lets `now - time-pos` measure capture to screen. Defaults: 2.7 s; `--profile=low-latency
        --cache=no`: 850 ms; adding `--untimed` and `--demuxer-lavf-o=fragment_size=1024`: 25-40 ms, as good as GLava.
      - Transparency: `--vo=gpu --gpu-context=x11egl --background=none` picks a 32-bit visual (the default context gave
        24-bit), and inside `xwinwrap -argb -ov -b` both windows are 32-bit; the dump has alpha 0 off the bars, 255 on
        them. No colorkey needed. Not yet looked at by eye over the wallpaper.
      - CPU (FFmpeg draws on the CPU): showfreqs 74% of a core at 2560x1440, 23% at 1280x720, 7% at 640x360 scaled up
        by mpv; showcqt 49% and 16%. GLava here: 7%. So draw at a fraction of the monitor and let mpv scale.
      - Colors take effect only at start (restart on a palette change, decided 2026-12-05). mpv warns "Track 1 can't be
        selected twice" with `[aid1]` in lavfi-complex; harmless.
- [x] **Use the glava fork's newer features.** (p2) [refactor] (done 2026-12-05 00:39) Each gated on `glava --version`, keeping today's way for
      an older glava. Both machines run the fork since 2026-12-04 (here 1.12.1, charon 1.12.0: both need a newer build first).
      - 1.12.1: lines written together are applied in the frame they arrive, so `PIPE_GAP_MS` between lines and the
        resend of the first colors once the window is up can go (fades could then step every frame); names match whole
        and a piped value reaches every shader stage. Every line backdrop pipes is `name = value` already, which 1.12.1
        needs (a value alone now goes to the binding `_`).
      - 1.13.0: `--check` compiles a module offscreen and exits 0 or 1 with the errors, in place of the 1x1-window probe
        in `check.js`; `setchannel left|right|mono|both` in place of the per-channel PulseAudio remap sources.
      - 1.14.0: `--print-window` prints the window id once mapped, in place of the xdotool title search and
        `SETTLE_MS`; `-D NAME=VALUE` overrides a module's #define and `--config-dir DIR` replaces `XDG_CONFIG_HOME`, in
        place of the per-instance config root and `applyDefines` (and of setting `PULSE_COOKIE` back).
      - 1.15.0: a config directory needs only the files it changes (a missing `:` include or `util/` falls back to the
        installed ones), so a root with just `rc.glsl` works if one is still needed: no more linking every shader.
        `glava/rc.glsl` is also looked up in `$XDG_CONFIG_DIRS`.
      - 1.16.0: `setreference HEIGHT` scales every module's pixel sizes by `screen.y / HEIGHT` (`PX(v)`), the same
        defines as `SCALED_DEFINES`, in place of `scaledDefines`; a `-D` override must be written `PX(300)` to keep
        scaling, a plain number stays in pixels.
      Done (3.34.0): `GLAVA_FEATURES` in `GlavaVisualizer.js`, the version read by the manager on each configure. Also
      `setlatency` (1.14) for `latency_ms`. `--config-dir`/`-D` and `setreference` only with `shader_dir: auto` (a shader
      directory of the user's own keeps the root and `scaledDefines`); `USE_ALPHA` is left out of `-D` for the fork's
      bars, which lack it. All 16 distinct GLava instances of the built-in presets compile with `--check` on 1.16.1.
      - Not a feature but a finding (glava session, PulseAudio 17 and PipeWire 1.6): an explicit `setsource` is moved
        with the default sink like `auto`, so a remap source or a named monitor does not stay put when the user switches
        outputs; `setchannel` (1.13.0) removes the remap sources, and `onSink` restarting the one-speaker instances is
        then unneeded.
- [x] **Change GLava's settings without restarting it.** (p1) [feature] (added 2026-12-08) (done 2026-12-08 12:18) every option but opacity and colors restarts the instance, about a second blank
      glava 1.23.0 (`softReload`, `pipeCommands`): with `--pipe` on, `#define NAME VALUE` lines then `#reload` recompile
      the module in the same window and GL context, keeping the audio (60 ms on Xvfb; a few frames on the desktop);
      `#request setgeometry X Y W H` moves and resizes the window at once. So `runsWith`/`takeLive` can take most of
      what `startSettings` sends to a restart today: module options and `SCALED_DEFINES` (as `-D` values now, then
      `#define` lines), placement and size (`setgeometry`, then `place()` again for the stacking), `setidle`,
      `setchannel`. Still a restart: the module (`-m`: glava refuses `#request mod` on the pipe; a glava item would keep
      non-live requests for the next reload), opacity mode, window type and states, the audio source, latency and
      rate (a reload restarts GLava's audio for those, a restart is as good). A reload re-emits `ready` on
      `--status-fd` with the same window id, so the stacking need not be redone. Every instance needs `--pipe` from
      the start, which 1.21.0 makes safe (next item). Gate on `GLAVA_FEATURES.softReload`, restarting as today for an
      older glava. Test with a fake glava reading its stdin, and once on the desktop.
      3.60.0: gated on glava 1.26.0 (`reloadRequests`, which also keeps `#request mod` for the reload), so the module
      switches in place too; layout via `sync`'s `move()`; a bare `--pipe` for instances that pipe nothing. The
      numeric bindings of the next item would make amplify and sizes live without even a reload.
- [x] **Pipe every instance from the start.** (p2) [refactor] (added 2026-12-08) (done 2026-12-08 19:51) every instance reads stdin since 3.60.0; the bindings remain
      glava 1.21.0 (`pipedDefaults`): a piped binding keeps its default until its first value, so `--pipe` no longer
      means drawing nothing (0) until backdrop writes. Turn `--pipe` on for every GLava instance (colors, background,
      and the numeric settings of 1.19.0, `pipedSettings`: `--pipe=amplify:float` and the rest, named after the
      setting in lower case), so fixed colors and the menu's amplify, size and gradient steps change live with no
      reload at all. `glava --list=defines -m MODULE` (1.18.0) lists which settings a module pipes (`@name:` in their
      values).
      Done (3.65.0) for the numeric settings: `settingBindings` reads them from the module's settings file (no
      `--list=defines` needed), `pipesSettings` from 1.21 binds them with the value as the binding's default, and
      `reloadLines` sends `name = value` for a change of only those. Not done: fixed colors and the background still
      bind only when set, so setting a first fixed color or a background restarts GLava (next item).
- [x] **Bind the colors from the start too.** (p3) [refactor] (added 2026-12-08) (done 2026-12-08 21:44) From glava 1.21 `--pipe=fg:vec4` keeps
      the module's own color expression until a value comes, so `fg`/`fg2` and `background` could be bound for every
      GLava instance and a first fixed color or background sent live, instead of the restart `pipesFixedColors` and the
      manager's piped-count check cause now (`settings.js`, `VisualizerManager`'s "number of piped colors").
      Waiting (decided 2026-12-08: ask glava for @fg2): every module but bars has no `@fg2` binding, so `--pipe=fg2:vec4`
      matches nothing there; the glava session adds one in a release after 1.34 (`fg2Binding` in `GLAVA_FEATURES`).
      Done with glava 1.35.0 (`colorBindings`): `bindsColors` binds fg, fg2 and background always, the manager sends the
      module's own colors when none are configured; checked with a 1.35.0 build's `--check --strict`.
- [x] **Place GLava by monitor with glava 1.33's setmonitor.** (p3) [refactor] (added 2026-12-08) (done 2026-12-08 21:11) `GLAVA_FEATURES` gains
      `setmonitor: [1, 33, 0]`. `#request setmonitor NAME` (or `--monitor`) with `setgeometry` in percent of the monitor
      (`setgeometry 0 75% 100% 25%`) replaces the pixel geometry backdrop works out from xrandr, and GLava places its
      window again on a monitor change (`placed` and `monitor` status events). Keep the pixel way for older glava.
      Contract: docs/specs/visualizer.md, the 1.33.0 rows.
- [x] **Drop COMMANDS_BINDING from glava 1.33.** (p3) [refactor] (added 2026-12-08) (done 2026-12-08 20:59) glava 1.33.0 names the bare `--pipe` binding's
      uniforms `_IN_0`/`_SET_0`, so it compiles on NVIDIA again; from 1.33.0 the bare `--pipe` can open the pipe for
      commands instead of `--pipe=backdrop:float`. glava now refuses binding names starting with `_` or holding `__`:
      check `settingBindings` never builds one.
- [x] **Offer glava 1.34's vu module.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 21:03) `GLAVA_FEATURES` `vu: [1, 34, 0]`. Add `vu` to the
      module list, the menu and presets (meters along a monitor's edge; `STYLE NEEDLE` or `LEDS`; `VU_REFERENCE`
      dBFS for 0 VU, a binding `vu_reference`). Its sizes `METER_GAP`, `SEGMENT_GAP`, `SCALE_WIDTH`, `NEEDLE_WIDTH`
      are `PX` bindings for `SCALED_DEFINES`. LEDS take `PALETTE`/`COLOR_MODE`, so `palettePlan` applies; NEEDLE's
      colors are fixed defines. With `setautogain` the meters read the gained level.
- [x] **Bloom from glava 1.34.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 20:59) `GLAVA_FEATURES` `bloom: [1, 34, 0]`. Every module takes `BLOOM`
      (percent, a whole number: a define, since glava tests it with `#if`, so a change is a reload), `BLOOM_RADIUS`
      (`PX(@bloom_radius:14)`: `SCALED_DEFINES`, piped) and `BLOOM_REACT` (`@bloom_react:60`, piped). A menu entry
      and a preset or two; it costs one more pass per frame, so check the load section's levels.
- [x] **Vertical visualizers along a monitor's edge.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 21:09) glava 1.34.0 `MIRROR_YX 1` in graph and
      wave (bars had it): a placement down the left or right edge (`FLIP 1` for bars, `INVERT 1` for graph on the
      right; wave is centered). With setmonitor and percent geometry (`setgeometry 92% 0 8% 100%`) it stays on the
      edge.
- [x] **Follow GLava through --status-fd.** (p2) [refactor] (added 2026-12-08) (done 2026-12-08 19:43) in place of --print-window and reading its output
      glava 1.22.0 (`statusFd`): `--status-fd=3` with a pipe on fd 3 gives JSON lines: `ready` with the window id and
      geometry once mapped (again after each reload), `error` with kind, file, line and message for each shader or
      config error, `audio` (opened, waiting), `reload` and `exit` with the status. Replaces `--print-window` and the
      xdotool fallback, `exitIsConfigError`'s guessing, and lets a failing preset's notification name the file and
      line. `visualizer check` can add `--strict` (`strictCheck`) so a `-D` that matches no `#define` fails.
      Done (3.64.0): `followsStatus` from 1.22 for every instance; `ready` gives the window (no `--print-window`; the
      title search stays the fallback), `error` events name the file and line on a config error exit (`statusError`,
      `giveUp`), `check` runs `--strict`. `exitIsConfigError` still reads the exit status, which is what the `exit`
      event carries too.
- [x] **graph fails to compile with the fork's 1.32 shaders.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 19:59) `backdrop visualizer check`
      on 2026-12-08: `graph` fails with `error C7528: OpenGL reserves names containing '__'` in `gravity_pass.frag`,
      `average_pass.frag` and `pass.frag` under `~/.local/etc/xdg/glava/util` (installed 19:32 that day); the same with
      and without 3.64.0. A glava fork bug (NVIDIA's compiler refuses `__` names): fix it there.
      Cause found: a bare `--pipe` (graph had nothing else bound), whose default binding's name has `__`. Fixed here in
      3.66.0 by binding `--pipe=backdrop:float` instead (`COMMANDS_BINDING`); reported to the glava session.
- [x] **GLava's palettes for colors that change.** (p2) [feature] (added 2026-12-08) (done 2026-12-08 19:59) "many more colors including ones changing over time" (phase 3)
      glava 1.24.0 (`palettes`): every module takes `COLOR_MODE` (`HEIGHT` gradient, `SPECTRUM` by frequency, `LEVEL`
      by bar height, `CYCLE` through the palette, `HUE` turning the gradient's hue), `PALETTE` (one to eight colors)
      and `PALETTE_PERIOD` (seconds) as `-D` values. `palette.source: cycle` could hand its turning to `HUE` instead of
      writing colors every 250 ms (no writes while hidden or idle, and smoother); the menu's color submenu could offer
      the modes, a palette from the wallpaper's main colors (more than two stops), and the period. A piped `fg` still
      overrides the palette, so the wallpaper source keeps working as it is. GLava's presets/ (1.25.0) show each mode.
      Done (3.66.0): `palette.mode`/`period` with source config, cycle as `HUE` (`palettePlan`); wallpaper and cover
      keep their piped, fading colors (decided 2026-12-08). The menu's color submenu does not offer the modes yet (next item).
- [x] **Palette modes in the menu.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 20:37) The color submenu could step `palette.mode` and
      `palette.period` for an instance with source config (3.66.0), as the web Config page already can as keys.
- [x] **Retire the old GLava setup.** (p3) [chore] (done 2026-10-30 18:40) The i3 `exec glava` is gone, the `glava.*` aliases were removed in
      `~/.shell` 0.23.1 and `~/.config/glava` was deleted (2026-10-30; still in the dotbare history).
- [x] **The frozen-milkglass check never runs.** (p2) [bug] (added 2026-12-10) (done 2026-12-10 14:56)
      `Daemon.js:674` calls `this.visualizer?.checkFrozen?.()`; the field is `visualizers`, so 3.95.0's check
      does nothing. Correct it with a daemon-level test, once sure every milkglass with `takesCommands` answers
      `stats`, or an older one would be killed. Done (3.101.1).
- [x] **A restart during a song on another device keeps that look.** (p2) [bug] (added 2026-12-10) (done 2026-12-10 14:56)
      `state.visualizer.preset` is the `preset_elsewhere` look while it shows, and `backdrop restart` (every
      `just install`) passes it as `--preset`, so it becomes the chosen preset (3.101.0). Publish the chosen one
      apart, and restart with that. Done (3.101.1).
- [x] **The web Visualizer card goes stale while a button in it has focus.** (p3) [bug] (added 2026-12-10) (done 2026-12-10 14:56)
      `visualizer.js` `render()` skips the card being edited, and a clicked button counts: "Stay on preset"
      stays unpressed and locks again, "Next preset" keeps the old name, so a rating gets a 409. Skip only for
      an input, select or textarea. Done (3.101.1).
- [x] **One closed window stops a fade or placement for the rest.** (p3) [bug] (added 2026-12-10) (done 2026-12-10 14:56)
      A "Bad window" error on one entry leaves the shared X11 callback in `fade()` and `place()`, so the others
      keep the opacity they had reached, perhaps 0 (in the log on 2026-12-10; 19 placements on 2026-12-04/05).
      Catch it per window. Done (3.101.1).

### sleeve as an engine

Contract: `docs/specs/sleeve.md`, agreed 2026-11-04 with sleeve 0.33.0, which already does its side (tried by hand on a real
desktop). Built in 2026-11-04 apart from the desktop check; tried against real sleeve under Xvfb.

- [x] **Sleeve as the wallpaper layer.** (p2) [feature] (done 2026-11-04 04:27) sleeve's side shipped in 0.36.0; the contract is "The wallpaper layer" in
      `docs/specs/sleeve.md`. Here: typed `visualizer.sleeve` `lyrics_area`, `now_area`, `background` and `map_below`, passed at start, the first
      three also over `sleeve ctl display` (`look` in `SleeveVisualizer.js`); `--map-below` for a whole-monitor instance; a check of `sleeve --version`,
      reporting an older sleeve rather than exiting 2 on an unknown option; and colors sampled under the lyrics area rather than the whole
      window. Stacking sleeve with no mpv wallpaper already works here (`place`), since it does not lower itself.
- [x] **Hiding keeps a background.** (p3) [bug] (done 2026-11-04 05:20) Since sleeve 0.35.0 `--hide` hides the lyrics and the panel only. `only_while_playing` with a `cover`
      instance therefore leaves it moving, and costing up to 8%: decide whether silence should also take away the background for those, or stop them.
      Decided 2026-11-04: it stays, since on an opaque window that background is the wallpaper. The user can still choose `transparent`.
- [x] **Choose the engine per instance.** (p2) [feature] (done 2026-11-04 03:30) `engine` is section-wide (`SHARED_KEYS` and `settings.js`), so bars
      and lyrics cannot run together. Make it an instance setting, inherited from the section as the others are; keep
      `engine` at the top meaning every instance. Checks that assume GLava (`glava`, `audio`, modules, `defines`) must only
      apply to GLava instances.
- [x] **`SleeveVisualizer` adapter.** (p2) [feature] (done 2026-11-04 03:30) `src/visualizer/`, offering `prepare()` (nothing to prepare) and
      `command(monitor, geometry)` with the contract's options, its window title as for GLava and `--instance` from the
      monitor and instance names. Typed settings under `visualizer.sleeve` (`now`, `now_position`, `lyrics_align`,
      `no_sandbox`, `command`), checked in `settings.js`.
- [x] **Colors to a sleeve instance.** (p2) [feature] (done 2026-11-04 03:30) `VisualizerManager` writes `fg = #rrggbbaa` lines; sleeve takes
      `{ background, main }` JSON lines instead (the shape overlays get in `state.json`). Send them whenever the strip under
      it is sampled, without GLava's one-line-per-100-ms pacing.
- [x] **Live changes without a restart.** (p2) [feature] (done 2026-11-04 03:30) Add the sleeve settings to what `applyLive` can take: run `sleeve ctl
      display` rather than restarting (a start takes about 2 s), and send them again when the daemon starts, since sleeved
      forgets them when it restarts. `startSettings` should treat only what `sleeve ctl` cannot change as needing a restart.
- [x] **Hide rather than stop for silence.** (p2) [feature] (done 2026-11-04 03:30) `only_while_playing` stops instances; for sleeve it should run
      `sleeve ctl display --hide` and `--show`.
- [x] **Menu, presets and doctor.** (p3) [feature] (done 2026-11-04 03:30) `backdrop menu visualizer` for preset, position and alignment; a built-in
      preset with lyrics above the bars; `visualizer check` for the new engine; `doctor` noting a missing `sleeve`, an
      uninstalled shell, the AppArmor block (status 2), and a `sleeve-shell.service` running at the same time, which would
      draw the lyrics twice.
- [x] **The load section cannot see GPU cost.** (p3) [perf] (done 2026-11-04 05:20) Load averages count no GPU time, and sleeve's own figures (`docs/specs/sleeve.md`, Cost) put a cover background at up to 16% of the
      render engine: the `image` level leaves it animating and the `off` level is the only one that lightens it. `gpu.js` already reads memory per mpv; a threshold on render-engine busy time, or
      dropping sleeve's cover to a still or see-through background at the `image` level, would cover it. Worth doing if a moving cover becomes the usual setup.
      Done 2026-11-04 by dropping to a dark color at `image`. A real threshold on render-engine time, from each client's `drm-engine-render` in fdinfo, waits until this proves too blunt.
- [x] **Bars wait for a slow lyrics window.** (p3) [perf] (done 2026-11-04 05:05) `place` finds a monitor's windows one at a time before stacking any, so GLava stays under the wallpaper until sleeve's window
      exists: about 2 s idle, but 12 s measured at a load of 15 under Xvfb. Stack what is found, then again as the rest appear.
- [x] **sleeved restarting forgets live changes.** (p3) [bug] (done 2026-11-04 05:05) `sleeve ctl display` changes last until sleeved restarts: a page then goes back to its start options, and a hidden one shows again.
      The contract asks backdrop to send them again when it starts, which it does, but it cannot tell when sleeved alone restarts. `sleeve line` survives restarts over the socket, so watching
      that socket is one way, and the contract now backs it ("Changing a running instance"): every connection starts with `hello`, so a new one means a sleeved that forgot. A daemon
      restart or `visualizer reload` puts it right meanwhile.
- [x] **Drop the resize of sleeve's window.** (p3) [cleanup] (done 2026-11-05 16:50) sleeve 0.39.2 sizes a monitor-sized window exactly (1920x1080 on the real desktop), so `resizes` in `SleeveVisualizer.js` and its `xdotool windowsize` in
      `VisualizerManager.js` are no longer needed there. `atLeast` compares only major and minor, so it cannot tell 0.39.1 from 0.39.2: drop the workaround outright, raising "Requires sleeve" in `docs/specs/sleeve.md`, or compare the patch too.
      Done: dropped outright, with 0.39.2 noted in `docs/specs/sleeve.md`.
- [ ] **Try it on the real desktop.** (p2) [test] (added 2026-11-04) Veil, lyrics, ring and bars have now been seen together on the laptop panel (2026-11-05): stacking order, polybar hidden, ring scale and the veil's color.
      Still unseen there: colors following the wallpaper over several wallpapers, a wallpaper restart under sleeve, `lyrics-stage` and `lyrics-now` (the opaque layouts, whose seam 0.39.2 should have removed), and all of it with audio on the desktop's sink, since the music was on a phone.
      2026-12-12: on minerva with music relayed from charon (2026-12-11), the veil and lyrics were seen over 12
      wallpapers (bright, busy and dusk), and screensaver-projectm with lyrics and bars stacked right. Still unseen: GLava's
      colors following the wallpaper, a wallpaper restart under sleeve, `lyrics-stage` and `lyrics-now`.
- [x] **One-speaker sources stay on the old output.** (p2) [bug] (done 2026-11-10 16:09) `ChannelSources.sync` (`src/visualizer/channels.js`)
      resolves `auto` to the default sink's monitor only when the visualizers start or sync, and nothing syncs again
      when the default output changes (headphones, Bluetooth, HDMI). The `channel: left`/`right` rings then read the
      old sink's monitor and lie flat; if that sink goes away, PulseAudio unloads the remap module and the instance
      reads a source that no longer exists. Fix: `audio.js` already follows `pactl subscribe` server changes; on a
      changed `get-default-sink`, call `syncChannels` again and restart the instances whose master moved.
      Done (2.75.1): `AudioWatcher` reports a new default sink (`onSink`) and runs for one-speaker instances alone;
      `VisualizerManager.onSink` stops those instances and syncs, which makes the sources again from the new monitor.
- [x] **Remap sources outlive a crashed daemon.** (p3) [bug] (done 2026-11-10 16:09) `syncChannels` (`src/visualizer/VisualizerManager.js`)
      returns early when no instance wants a channel and `channelsMade` is unset, which it always is on a fresh start,
      so `backdrop_left`/`backdrop_right` modules a killed daemon left loaded stay until the sound server restarts.
      Fix: run one `sync([])` on start when `pactl` is there (cheap: one `list short modules`).
      Done (2.75.1): `ChannelSources.clear()` runs once per start with `audio: pulseaudio`, silent without pactl.
- [x] **`doctor` does not mention `channel` for pactl.** (p3) [docs] (done 2026-11-10 16:09) Its `pactl` check (`src/commands/DoctorCommand.js`)
      asks for it only for `only_while_playing` or `wallpaper_dim`; an instance with `channel: left`/`right` needs
      it too (without it, the instance quietly shows both speakers).
      Done (2.75.1): `followsOneSpeaker` (`src/visualizer/settings.js`) checks the section, its preset and the
      screensaver's presets; the default `screensaver-instrumental` look makes pactl wanted whenever the visualizer is on.

- [x] **GLava's capture forces a 5 ms audio quantum.** (p1) [bug] (done 2026-11-14 20:06) Seen 2026-11-14 on charon (PipeWire 1.4.7, Bluetooth
      SBC sink): each GLava capture stream asks for 128 frames at 22050 Hz, which pulls the whole graph down to a
      256-frame quantum (about 5 ms at 48 kHz) instead of 1024, and `pw-top` showed 17,796 xruns on GLava's stream,
      566 on Spotify's and 162 on the sink, heard as stutter in playback. Fix: give the spawned GLava a larger latency
      through its environment in `GlavaVisualizer.js` (`PULSE_LATENCY_MSEC`, e.g. 50; a `visualizer.latency_ms`
      option), then check that `pw-top` shows the graph back at 1024 and GLava's ERR count staying flat.
      Done (2.84.0): `visualizer.latency_ms` (default 30, `null`/0 for GLava's own) sets `PULSE_LATENCY_MSEC` on each
      GLava, over the daemon's environment. Checked on charon: the sink back at 1024, GLava's stream at 661 frames
      (30 ms at 22050 Hz); over 45 s the sink's ERR stayed flat and GLava's and Spotify's rose by a handful (was 22,653).
- [x] **Check sleeve's and projectM's capture quantum.** (p3) [test] (done 2026-11-14 20:15) Both capture audio too (`SleeveVisualizer.js`,
      `ProjectmVisualizer.js`); run each on the real desktop and see in `pw-top` whether its stream lowers the graph's
      quantum below 1024 the way GLava's did. If one does, give it the same `PULSE_LATENCY_MSEC` from `latency_ms`.
      Checked 2026-11-14 on charon: sleeve opens no audio stream (`lyrics-only` left only Spotify, graph at 2048).
      projectMSDL (`screensaver-projectm`) asks for 480 frames at 44100 Hz (about 11 ms) and pulls the sink to a
      512 quantum, with no new xruns in 30 s. Fix: `PULSE_LATENCY_MSEC` in `ProjectmVisualizer.command`'s env, then
      check through the daemon (a projectMSDL started from a shell stalled after loading its config, never opening audio).
      Done (2.84.1): `ProjectmVisualizer.command` sets `PULSE_LATENCY_MSEC` from `latency_ms`; through the daemon
      projectMSDL asks for 1323 frames at 44100 Hz (30 ms), the sink stays at 1024, no new xruns in 30 s.
- [x] **Visualizer menu treats several instances as one.** (p2) [bug] (done 2026-11-21 09:42) Escape in an instance's menu left for the main
      menu, its "turn off" turned the whole visualizer off (radial off took the lyrics with it), and a sleeve
      instance's status printed its sent colors as `[object Object]`. Done (2.91.0): a top level with load, save and
      reset, an own menu per instance with show/hide (`visible`), Escape back to the top, and load trying presets live.
- [x] **Empty bars beside lyrics for a song on another device.** (p2) [bug] (done 2026-11-21 09:42) Spotify Connect playing on a phone
      leaves sleeved with a song and lyrics but nothing in the local output, so GLava drew nothing. Done (2.91.0):
      the built-in lyrics presets set `only_while_playing`, and in silence sleeve stays up while sleeved says a song
      plays, so only GLava and projectM stop.
- [x] **A look of its own for a song on another device.** (p3) [feature] (added 2026-11-21) (done 2026-12-10 14:45) Beyond stopping the bars (2.91.0): a
      setting naming a preset to switch to while sleeved says a song plays and the output is silent, as the
      screensaver switches to `preset_without_lyrics`, for a layout that gives the lyrics the room the bars had.
      Done (3.101.0): `visualizer.preset_elsewhere`, laid over a look with a sleeve page.

- [x] **Preset pictures and descriptions.** (p2) [feature] (done 2026-11-21 21:07) The load menu shows each preset's screenshot and
      description, `i` shows one in full; the daemon takes screenshots after 30 s of a preset with sound on an
      uncovered monitor (`PresetShots.js`, `X11.uncoveredArea`); the web Visualizer page has a gallery (2.92.0).
- [x] **Preset screenshots on the real desktop.** (p2) [test] (added 2026-11-21) (done 2026-12-11 22:15) Only Xvfb and fakes have run them. Leave a preset on an
      empty i3 workspace with music for 30 s and check `visualizer-<preset>.jpg` in the thumbnail folder: polybar
      cropped, picom's transparency as shown, nothing else in it.
      Done (3.106.2): 71 taken on minerva's workspace 3 on 2026-12-11, all 960x524 (2560x1440 less polybar's bars),
      GLava's windows over the wallpaper as on screen, no other window in them. radials drew a song's lyrics across its
      left ring, its sleeve veil showing them: it and screensaver-instrumental now show none, as cover-radials. graph's
      showed only its peaks, low along the bottom edge (a quiet moment, or polybar over its base): not changed.
- [x] **Sleeve windows outlive a killed backdrop.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 19:28) backdrop stops its instances by
      process group, but a SIGKILLed or crashed daemon leaves its sleeve windows on screen. From sleeve 0.85.1 a
      `--managed` window stops when a piped stdin ends (`docs/specs/sleeve.md`, Lifetime), and backdrop pipes stdin
      only with `pipe` set (`VisualizerManager.js`, `piped`). Pipe it for every sleeve instance, writing nothing without
      `pipe`, so each goes with the daemon; GLava would need the same through a wrapper.
      Done (3.61.2): `VisualizerManager.start` pipes stdin to every sleeve instance (written to only with `pipe`). GLava
      is left as it was: it does not stop when its stdin ends, which would be a change in the glava fork.
- [x] **Late cover colors from sleeve.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 19:27) Since sleeve 0.85.0 a page retries a cover that
      failed to load (after 2, 10 and 30 s), and sleeved's `cover` message for the track comes when it loads (spec, The
      cover's colors). NowPlaying waits a second for it (`sleeveColors`), then samples here, which fails too while the
      cover will not load; `coverMessage` then keeps the late colors in `sleeveCover` but leaves `coverColors` null and
      tells no one, so `palette.source: cover` stays without colors for the song. Take a late message for the song
      playing when `coverColors` is null (and the automatic preset is not the user, which needs a sample: resample then),
      and `tell('cover')`. Test with a fake sleeved sending the cover after the wait.
      Done (3.61.2): `coverMessage` hands a message no song waits for to `lateCover`, in the daemon's queue: the song
      playing without colors takes them, or with the automatic preset samples the cover here again, then tells 'cover'.
- [x] **Undoing a live sleeve change leaves the page on it.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 20:05) When a SLEEVE_LOOK key goes from set to unset and was not a start option, takeLive (VisualizerManager.js:491-501) sends a look without it and sleeved keeps the earlier change; styleChange covers style names only. Reproduced: menu sets `now: card, background: cover`, then menu reset (setLive(null)); backdrop runs `sleeve ctl display --instance DP-3-main` with nothing, sleeve refuses it ("display needs something to change", exit 1) and the page keeps the card and cover until restarted. Send `reset: true` with the whole look when a non-start key is dropped; test this case.
- [x] **Style names from sleeve 0.78 to 0.82 are not gated by version.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 20:04) styleArgs (SleeveVisualizer.js:215-219) gates now (0.49), text (0.56), background (0.57), sung (0.68) and word (0.77) names only: the opacities (0.78), the panel look (`--now-color`, `--now-background*`, 0.80), `--song-fade` (0.81) and `--now-halo*` (0.82) go to any sleeve taking --style. A relay server's older sleeved refuses the whole display (a bundled --hide lost with it); an older local sleeve exits 2 at start and the page is given up. Contradicts docs/specs/sleeve.md (209-211); the menu gates them (styleFields.js *_SINCE), the adapter does not. A case per gate.
- [x] **The screensaver's lyrics check ignores the audio relay.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 20:06) Screensaver.js:111-118 follows the local sleeved's socket with no route: on a relay client (charon playing minerva's music) the local sleeved sees no player, so it reads "no lyrics" and shows preset_without_lyrics while the routed pages show lyrics, and never follows a route change. Read daemon.nowPlaying's lyrics (relay aware) or follow route.socket; a relay case in Screensaver.test.js.
- [x] **Every page change spawns a `sleeve ctl` process.** (p3) [perf] (added 2026-12-08) (done 2026-12-08 20:40) SleevePages.js:132-140 runs `sleeve ctl display` per page for every wallpaper sample, remind, lighten and show or hide: 0.40 s and about 114 MB peak each (measured). The contract allows `{type:'display', id, ...}` over the watcher's open socket, whose reply says ok or the error; that also drops the exit-code-by-version reading, which goes stale when sleeve is upgraded across 0.87 while backdrop runs (adapter.version is read in prepare only).
- [x] **`visualizer check` sleeve windows outlive a SIGKILL.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 20:34) check.js:92 spawns with stdin `instance.pipe ? 'pipe' : 'ignore'`; the manager's fix does not reach it. Pipe stdin for sleeve there too, so sleeve 0.85.1+ ends the 1x1 windows when the check is killed.
- [x] **`visualizer.sleeve.command` is ignored outside the adapter.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 20:34) DoctorCommand.js (35, 376-377), MenuCommand.js:764, VisualizerService.js:28 and check.js:39 run `sleeve` from PATH: with `command` pointing at a checkout and no sleeve on PATH, doctor skips its sleeve checks, the check says not installed, and the menu and web page gate options on the wrong version or none. Neither uses the relay server's version (manager.sleevedVersion).
- [x] **doctor checks sleeved.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 20:47) Whether sleeved runs (`sleeve ctl` exits 3 since 0.87.0), whether it is older than the installed sleeve (not restarted after an upgrade), and whether the local or server sleeve is older than the look's options need (they are dropped quietly); the version floor is still 0.33/0.36. Pairs with a `sleeve ctl ping`/`version` asked of sleeve.
- [x] **One follower of sleeved rather than three.** (p3) [refactor] (added 2026-12-08) (done 2026-12-08 21:21) SleevePages.watch, NowPlaying and Screensaver each follow sleeved and parse every `lyrics` message, which carries every candidate and rejected one with lines and word times, sent again on partial answers and overlays and over the relay's tunnel. One shared follower; sleeve is asked for a lighter subscription. Done (decided 2026-12-08: backdrop only, no sleeve change): `SleevedHub`, one connection per socket, replaying the hello and snapshot to a late follower.
- [x] **Sleeve pages gated on a stale `sleeve --version` after an upgrade.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 21:58) From sleeve's review (2026-12-08, sleeve 0.92.0, checked against the code): SleeveVisualizer.prepare (SleeveVisualizer.js:120) reads it only on configure/reload, and remindSleeved (VisualizerManager.js:789) compares with that, so a newer sleeved hello changes nothing: a new style name stays dropped until `backdrop reload`, while the menu and web page (pageSleeveVersion, read fresh) offer it. Re-read `sleeve --version` when the hello's version differs from the last.
- [x] **Subscribe to lyrics "best" only (sleeve 0.91.0).** (p2) [feature] (added 2026-12-08) (done 2026-12-08 21:58) backdrop reads only result.best (hasLyrics, hasWordTimes), yet every lyrics message carries all candidates and rejected ones with word times, over the relay tunnel too. In SleevedHub's onHello send `{ type: 'subscribe', lines: false, lyrics: 'best' }` after each hello (`lines: false` since a sleeved before 0.91 requires lines and ignores lyrics); the greeting's own lyrics stay whole (send `state` after subscribing if wanted). Mind the hub's snapshot replay.
- [x] **hasWordTimes: sleeve's half-the-lines rule.** (p3) [contract] (added 2026-12-08) (done 2026-12-08 21:58) sleeved.js:57 counts lyrics word-timed when any line has words; since 0.91.0 sleeve does only when at least half the sung (non-blank) lines have them (src/core/words.ts wordTimed, WORD_TIMED_SHARE 0.5), so a yrc with words on 2 of 40 lines gets a word-effects look from `when.words`. Mirror the rule; note it in docs/specs/sleeve.md.
- [x] **sleeved socket decoded per chunk.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 21:58) sleeved.js:136 (`buffered += chunk`) and :41 (readSleevedHello) decode each read on its own: a multi-byte character split across reads becomes U+FFFD, corrupting a trackKey or cover key (cover-colors match, /art/current?key=). `connection.setEncoding('utf8')`.
- [x] **`sleeve ctl display` has no timeout.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 21:58) The exec fallback (SleevePages.js via run, src/display/Monitors.js:4, execFile with none) stalls a page's display queue (entry.displaying) behind a sleeved that greets but never replies. Give it ~15 s (the greeting alone may take 10 s since sleeve 0.90.0); sleeve will time out a ctl reply too.
- [x] **Reconnect to a restarted sleeved sooner.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 21:58) RETRY_MS is a fixed 5 s (sleeved.js:4): sleeved forgets display changes on restart while pages reconnect at once with their start options, so they show the wrong look up to 5 s. First retry ~300 ms, then back off to 5 s.
- [x] **Check the hello's protocol.** (p3) [contract] (added 2026-12-08) (done 2026-12-08 21:58) sleeved's hello `protocol` is never read (SleevedWatcher.hello, readSleevedHello). Warn (and in doctor) when it is not 1, and stop sending commands.
- [x] **docs/specs/sleeve.md Lifetime: the shell follows its process.** (p3) [docs] (added 2026-12-08) (done 2026-12-08 21:58) Since sleeve 0.91.0 Electron quits within ~2 s once the `sleeve shell` process is gone (SLEEVE_SHELL_WRAPPER), so killing only the wrapper no longer leaves a window. sleeve 0.91.0 and 0.92.0 close every `sleeve shell` window within 2 s (Electron's launcher stood between them); 0.92.1 fixes it, checking the wrapper with kill(pid, 0). A version gate or doctor warning for the sleeve engine on 0.91.0/0.92.0.
- [x] **docs/specs/sleeve.md "Changing a running instance" is out of date.** (p3) [docs] (added 2026-12-08) (done 2026-12-08 21:58) It names SleevedWatcher.request and "the connection it keeps open", now a SleevedHub follower; its exit statuses lack 0.90.0's exit 1 for a sleeved that takes the connection but does not greet within 10 s (was 3, now logged as a warning).
- [x] **Dead early return in SleevedWatcher.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 21:58) sleeved.js:135 and :147 return when nothing listens or waits, without clearing `buffered`, so a later request would glue a stale partial line to new data. Never runs today (the hub always passes onMessage); delete it or reset the buffer.
- [x] **doctor: sleeved "not running" on a relay client.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 21:58) checkSleeved warns though the pages load from the server's sleeved through SleevedTunnel. Check the followed sleeved when state.json shows a relay route.
- [x] **A page restart from sleeved's hello runs outside the daemon queue.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 20:34) onHello calls remindSleeved straight from the socket (VisualizerManager.js:739-760, SleevePages.js:80): when the version gates change it stops pages and runs sync() alongside a reload or preset switch in the queue, possibly starting pages from settings mid-change; a route change to an older server restarts the pages twice (local gates, then the server's hello). Queue it.
- [x] **The options table in docs/specs/sleeve.md is broken.** (p3) [chore] (added 2026-12-08) (done 2026-12-08 20:34) The paragraph "backdrop sends an older sleeve only what it takes..." sits inside the table (28-31), so the rows after it (--background, --lyrics-background, --style, --map-below, --no-sandbox) no longer render as a table.
- [x] **Whether the lyrics have word times.** (p3) [feature] (added 2026-12-08) (done 2026-12-08 20:44) With NetEase's word times (sleeve 0.88.0) and word-timed lyrics ranked first (0.89.0), a `words` flag from hasLyrics/NowPlaying (best.lyrics.lines[].words) would let auto rules or presets pick `lyrics_words: pop` or `word` and the word effects only where real timings exist; sleeve estimates them otherwise.
- [x] **No cover wait without a sleeve page.** (p3) [perf] (added 2026-12-08) (done 2026-12-08 20:34) NowPlaying.js:223 waits COVER_WAIT_MS (1 s) on every new song for a cover message no page will send when the manager runs no sleeve page (GLava with palette.source: cover). Skip the wait then, accepting that a browser tab's page is missed.
- [x] **A preset edited in force keeps its old screenshot.** (p3) [feature] (done 2026-11-21 22:23) A screenshot is taken once per switch,
      keyed by the preset's name, so editing the preset in the config while it is in force leaves the old picture
      until the next switch. Key `PresetShots` on the look (`fileLook`) instead of the name.
      Done (v2.94.1): `PresetShots` keys a screenshot on the preset and the manager's `fileLook`.
- [x] **The whole cover in lyrics-cover.** (p3) [feature] (done 2026-11-22 05:00) `lyrics-cover` cropped a square cover to the screen, losing
      about 44% of its height. Done (v3.3.0): sleeve 0.48.0's `--art-fit: contain` puts the whole cover beside the
      lyrics, by `style` over the cover look, so a look picked in the menu keeps it.
- [x] **sleeve's cover looks per preset.** (p2) [feature] (done 2026-11-22 04:13) `lyrics-stage` promised the cover as the background but showed a
      wash of its colors (sleeve drew it at 64 px), and backdrop could not pick sleeve's look, which lived in the user's
      `style.css` alone. Done (v3.1.0): `sleeve.style` passes sleeve's stylesheet variables (sleeve 0.46.0, contract
      in `docs/specs/sleeve.md`, Style); `lyrics-stage` shows the cover sharp, and `lyrics-cover` and `lyrics-swirl`
      (Sunamu's turning covers) are new.
- [x] **A menu control for sleeve's style.** (p3) [feature] (done 2026-11-22 04:48) `sleeve.style` is config only: the menu and the web
      Visualizer page cannot try a cover look (swirl or flow, sharp or blurred) without editing the config. A small
      choice of looks per sleeve instance, laid over the preset's style, would do.
      Done (v3.2.0): `sleeve.cover` names a whole look (blurred, flow, swirl, sharp) with `style` laid over it; the
      menu's `b` and the web page's Cover pick it live, only where the background is the cover.
- [x] **The swirl cover look was a still wash.** (p2) [bug] (done 2026-11-28 00:20) lyrics-swirl showed an even, nearly still tint of the cover's
      colors at Sunamu's sizes (layers twice the window, the cover drawn at 64 and blurred, a turn a minute).
      Done in 3.6.2: layers of 1.2, the cover at 160 with blur 2, a turn in 35 s, tuned live with sleeve ctl at the same cost.
- [x] **Now-playing panels in the lyrics presets.** (p2) [feature] (done 2026-11-28 00:20) Only lyrics-now and the veil looks showed the panel,
      at sleeve's laptop size, so lyrics-now looked like the rest on 1440p. Done in 3.7.0 with sleeve 0.49.0's
      `--now-scale`: a caption, a card or a large card per preset (`nowPanel` in `presets.js`), each placed by its layout
      and checked by screenshot. New panel forms (a large-cover card, a bottom strip) are in sleeve's TODO.
- [x] **Sunamu's background as presets.** (p3) [feature] (done 2026-11-28 00:52) Done in 3.8.0: `lyrics-sunamu` is Sunamu's
      `ui/sunamu/Background.css` through sleeve's `sleeve-art-swirl-css`; `lyrics-new-sunamu` is that with charon's custom
      theme (`~/.config/sunamu/themes/custom/background.css`) laid over it in its electron scene's widget mode, where
      Sunamu's own rule for the turning copies does not apply, so they are sharp, and the whole is at half opacity.
      3.9.0 adds `-tinted` twins with sleeve 0.50.0's `--swirl-tint: cover`, Sunamu's multiply by the cover's dark vibrant.
- [x] **Pick the visualizer preset automatically.** (p2) [feature] (done 2026-11-28 05:11) Asked for on 2026-11-28. Decide, in this order:
      (1) full screen or screensaver, or a background behind other windows: behind windows, never lyrics, and only the few
      looks that suit it; (2) whether the song has timed lyrics: none, never a lyrics preset (a non-lyrics look such as
      two radials with bars along the bottom); (3) a preference for the album art or the wallpaper as the background: the
      wallpaper's brightness and colors set the veil's opacity and tint; (4) the nature of the cover or wallpaper (black
      and white, bright, dark, very colorful, ...), each with its preset. The user will name rules as songs and
      wallpapers come up. Rules so far: a black and white cover with the album art preferred: lyrics-sharp-duotone over
      every other preset. Design questions are in the conversation of 2026-11-28 (what counts as full screen, where rules
      live, how a manual pick interacts, which looks suit a background).
      Done in 3.14.0 (`daemon/AutoPreset.js`, `autoRules.js`, `workspaceWatcher.js`): off by default (`visualizer auto`,
      menu `u`), the wallpaper followed by default (`visualizer prefer`, menu `f`, `$mod+Ctrl+Shift+Left`); full screen is
      the screensaver or no window on any monitor's visible workspace; behind windows only `bars`; only a preset kept in
      the menu's load holds, until the next song or change of view; the user's rules go in `visualizer.auto.rules`.
- [x] **cover-radials draws a song's lyrics through its left ring.** (p2) [bug] (done 2026-11-28 06:37) Meant for songs without lyrics (the
      automatic preset picks it only then), but picked by hand, or with lyrics found late, sleeve shows them in the
      middle, over the ring (seen live 2026-11-28 with card). Hide the lyrics in this preset or give them room.
      sleeve has no way to leave the lyrics out (an area must have a size; no `now` mode drops them): asked for in
      sleeve's TODO ("Leave the lyrics out"); then set it in cover-radials, rather than an off-screen lyrics area.

      Done in 3.16.0: `lyrics_area: none` (sleeve 0.54.0) in cover-radials; an older sleeve is not sent it and still
      shows the lyrics. Also sends a sleeve before 0.53.0 the nearest panel it has for `card`, `strip` and `center`.
- [x] **The wallpaper's brightness and colors set the veil.** (p2) [feature] (done 2026-12-04 19:59) The rest of step (3) of the automatic
      preset: with the wallpaper followed it picks `lyrics-veil` but keeps the preset's veil; the wallpaper's sample
      (`daemon.samples`, `imageStats`) should set the veil's opacity (more over a bright one) and tint, as a live change
      the next pick drops.
      Done before it was ticked: `lyrics-veil`'s background is `auto`, worked out from each wallpaper sample (opacity
      from its brightness, tint from its hue), and `muted` (3.26.0) adds its saturation; no live change is needed.
- [x] **A restart's preset can time out while sleeved restarts.** (p3) [bug] (done 2026-12-04 19:35) `backdrop restart` starts the daemon, then
      sends the preset that was in force (`DisplayService.restart`, `sendRequest`). On 2026-11-28 sleeved was restarted a
      moment before, the switch to a sleeve look waited on it, and the request timed out ("The daemon did not answer"),
      leaving no preset; the same switch a moment later took 1 s. Wait for the daemon to report the preset applied for
      longer, or retry the request once, or have the daemon restore the preset itself at start (it knows it from its last
      state) so the CLI sends nothing. Done in 3.25.1: restart passes it on the new daemon's command line (hidden
      `daemon --preset`/`--no-preset`), which starts on it; state.json is gone by then.
- [x] **Report a visualizer drawn without the GPU.** (p2) [feature] (done 2026-12-04 10:10) On 2026-12-04 the sharp lyrics looks stuttered with
      sleeve's Electron GPU process at 100% of one core: an unattended upgrade at 06:30 had installed NVIDIA's 580.196
      userspace over the loaded 580.178 kernel module ("Driver/library version mismatch"; `glxinfo` fails), so every GL
      process started since (sleeve shell, and GLava or mpv after a restart) fell back to software. Electron reported
      `gpu_compositing: disabled_software` and ran its GPU process with `--use-gl=disabled`. Nothing said so: add a
      `doctor` check (`nvidia-smi` exit status and its mismatch message, or a `glxinfo -B` failure), and have sleeve
      shell log `app.getGPUFeatureStatus().gpu_compositing` when it is software, so the daemon can notify and avoid
      the heavy swirl presets (the auto preset could prefer a still cover). The fix itself is a reboot.
      Done in 3.20.0 with sleeve 0.55.0: the shell's stderr line, the daemon's notification and still covers
      (`VisualizerManager.noteOutput`, `lightened` now load or software), `state.json` `visualizer.software`, and doctor's
      `GPU driver` check (fails on the mismatch) and `visualizer GPU` warning.
- [x] **The cover's tint turns dark covers black.** (p2) [bug] (done 2026-11-28 03:27) A second, 100 s look at every swirl preset (2026-11-28)
      found `lyrics-blurred-tinted` nearly black on a dark, grey cover (Joey Fehrenbach, Indigo Road: brightness 0.02,
      1% change), while the tinted looks shone on colorful ones (the tinted swirl deep red, soft-tinted deep blue). The
      tint multiplies each copy by the cover's dark vibrant, around lightness 0.26, and the blurred looks then halve the
      brightness again. Options: in sleeve, scale `--swirl-tint: cover` so its brightest channel is 1 (keeping its hue,
      losing Sunamu's darkening); or raise `--swirl-brightness` in the tinted presets (0.5 to about 0.9); or take
      node-vibrant's plain Vibrant swatch, lighter, when the dark one is near black. Decide by trying each on a dark cover.
      Done in sleeve 0.52.0 and 0.52.1 (backdrop 3.13.2 notes): the tint is the hue of the dark vibrant at full strength,
      its brightest channel full. Simulated on Indigo Road (dark vibrant #110e07) and Cold War Kids: full strength 0.15
      and 0.14 brightness against 0.01 and 0.06 before; lightness 0.5 a little darker; brighter presets (option 2) no help
      on the dark cover. Partial strength washed out the blurred looks and turned the sharp ones olive. The text's colors
      now follow the tinted cover, after a white cover went deep blue under dark text.
- [x] **Pick the swirl variations to keep.** (p3) [chore] (done 2026-11-28 02:17) 3.10.0 added seven to try (soft, steady, offset, vivid, bright,
      duotone, swirl-slow). Keep the ones that earn it and drop the rest; if steady wins, make linear turns the default in
      every swirl preset rather than a preset of its own. A saturation boost only for pale covers would beat a fixed vivid
      preset (sleeve would measure the cover's colorfulness, as it does its detail).

- [x] **sleeve refuses --swirl-tint-color.** (p2) [bug] (done 2026-12-04 20:40) sleeve works it out since 0.50.0 and refuses it, so a style
      holding it made `sleeve shell` exit 2; `visualizer.sleeve.style` passed it. Done (3.31.1): refused like the other
      computed names, and docs/specs/sleeve.md says an older sleeve refuses a newer name rather than ignoring it.
- [x] **The cover from the local sleeved, not playerctl.** (p2) [bug] (done 2026-12-04 20:40) `NowPlaying`'s cover here comes from
      `playerctl metadata mpris:artUrl` with no player named: nothing under MPD, and maybe another player's (a
      browser). sleeved serves the playing key's cover at `/art/current?key=` (the MPRIS URL, an embedded picture, a
      cover file in the folder): use `serverArtUrl` against the local sleeved too.
      Done (3.31.1): `NowPlaying.coverUrl` asks sleeved here at 127.0.0.1:6620 (sleeve's default URL, which the page
      uses too), so playerctl is no longer needed for covers.
- [x] **Gate sleeve features on the sleeved the page loads from.** (p2) [bug] (done 2026-12-04 20:40) The version gates in
      `SleeveVisualizer` read the local `sleeve --version`, but with the audio relay `ctl display` goes to the
      server's sleeved; an older one there refuses a whole display holding `lyricsBackground` or a newer style name,
      and `SleevePages.remind` then loses its `visible: false` too. sleeved's hello carries its `version` (sleeve
      docs/protocol.md), which `SleevedWatcher.hello` drops: gate on the lower of the two while the relay routes.
      Done (3.31.1): `onHello(version)`, `manager.sleevedVersion` (forgotten on a route change), the adapter's gates
      as getters over `olderVersion`, and a hello that changes them restarts the sleeve pages (`remindSleeved`).
- [x] **Track keys from playback messages.** (p3) [refactor] (done 2026-12-04 22:14) `serverArtUrl` cuts the key from a lyrics message's
      `player:key` at the first colon; a playback message's `track.key` is the key itself, with no parsing to get wrong.
      sleeve dropped the idea of a key on `lyrics` messages (2026-12-04): read `playback.track.key`, which the cover
      colors above need too.
      Done (3.32.1) another way: sleeve 0.59.1 puts `trackKey` on `lyrics` messages, which `NowPlaying` reads for the
      cover and its colors, cutting `key` only for an older sleeve.
- [x] **Follow songs through sleeved in the screensaver.** (p3) [refactor] (added 2026-12-04) (done 2026-12-05 07:50) `trackWatcher.js` follows songs with
      `playerctl --all-players --follow`, which misses MPD and reacts to any player (a browser tab); the screensaver
      already has a `SleevedWatcher` whose key changes are the songs sleeve shows.
- [x] **Cover colors from sleeved.** (p3) [feature] (done 2026-12-04 21:00) sleeve 0.58.0 serves them: `GET /art/colors?key=<playback.track.key>`
      (`{ background, main: [{ color, share }] up to 6, darkVibrant }`, 404 before a page has sampled the cover) and a
      WebSocket `cover` message once per track (also in the greeting); none while no sleeve page is open. Plan, for the
      user to confirm: with `palette.source: cover`, the hello saying 0.58.0 or later and no automatic preset on, wait up
      to about a second after a new key for `cover` (on the socket `NowPlaying` already follows), map `main` to the
      weighted colors `coverPaletteColors` picks from, and fall back to the ffmpeg sample otherwise. The automatic preset
      still decodes the cover for `imageStats` (colorful, muted, black and white), so the saving is only without it,
      unless sleeve also serves those figures. Contract first in docs/specs/sleeve.md.
      Done (3.32.0), as planned: the `cover` message only (no polling of /art/colors), `darkVibrant` unused.
- [x] **`visualizer check` and `doctor --visualizer` hang when an instance's program is missing.** (p1) [bug] (added 2026-12-08) (done 2026-12-08 22:43) check.js:98 waits for `exit`, which a failed spawn never emits (only `error` and `close -2`); after runMs it sees `exitCode` set and awaits forever. A user preset with `engine: sleeve` and no sleeve, or a lavfi instance without xwinwrap. Resolve on `close` too.
- [x] **A visualizer whose spawn fails stays in entries, reported running.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) Same cause in VisualizerManager (949): `handleExit` never runs, so the entry is neither failed nor restarted, `describe()` says running and `hidesWallpaper` stays true: a bare desktop with `wallpaper: false` and sleeve not installed. Give up on the entry when `error` comes with no pid.
- [x] **onAudio/onSink sync outside the daemon queue, racing reloads and preset switches.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) `reload()` stops all and awaits `configure()`'s version reads and prepares before swapping settings; music starting meanwhile runs `sync()` with the old adapters, and the reload's sync keeps entries of the same name and geometry (bars, ring, lyrics), so the old look stays. Enqueue them, as sleeved's hello is.
- [x] **AudioWatcher does not re-read the state after `pactl subscribe` restarts.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:13) audio.js:52: after pipewire-pulse restarts, events in the gap are lost and `playing` stays stale (dim and only_while_playing wrong). Recheck after listening again, and clear that timer on stop.
- [x] **SleevedTunnel can leave an ssh tunnel running when stopped mid-open.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:13) SleevedTunnel.js:84: a stop during `findPort`/`fs.remove` is followed by the spawn, and nobody kills that ssh. Check `running` again just before spawning.
- [x] **SleevedHub sends nothing to a follower joining a foreign or ungreeted link.** (p3) [risk] (added 2026-12-08) (done 2026-12-08 23:13) `join` replays only when `watcher.ready`, false for a sleeved of another protocol, so a late follower gets no hello, snapshot or close; and any first line counts as greeted, even one that is no hello. Keep a `link.greeted` set by `hello()`, and replay on it.
- [x] **Visualizer output split into lines per chunk.** (p3) [bug] (added 2026-12-08) (done 2026-12-08 23:13) VisualizerManager.js:936 `String(chunk).split('\n')` breaks lines across reads, so sleeve's GPU/software line or GLava's `--print-window` id can be missed. Keep a remainder per stream, as `followStatus` does, with setEncoding.
- [x] **`helloOrTimeout` waiters pile up.** (p3) [cleanup] (added 2026-12-08) (done 2026-12-08 23:13) A timed-out waiter stays in `helloWaiters` until the next hello; each route change with no sleeved adds one. Remove it on timeout.
- [x] **`fade_ms` has no upper bound, and its fade blocks the daemon queue.** (p3) [risk] (added 2026-12-08) (done 2026-12-08 23:13) `setPreset` awaits the fade inside the queue, so `fade_ms: 40000` stalls every control request 40 s per switch; `silence_grace` and `auto.song_grace` past ~24.8 days overflow setTimeout. Cap them in the schema.
- [x] **Bind `fg2` only for the GLava modules that read it.** (p3) [contract] (added 2026-12-08) (done 2026-12-08 23:13) glava 1.37 warns at every start and soft reload when a `--pipe` binding no shader stage reads (`--pipe=fg2: no shader stage reads @fg2`, and a `pipe unused` status event). Only bars, graph and radial read fg2; circle, wave and vu read fg alone, so backdrop's fg2 binding (`bindsColorsFor`, `pipeNames`) fills the log for them. Bind and send fg2 only for those three modules (the glava session agreed to keep the warning).
- [x] **Bind the glow's settings only while the glow is on.** (p3) [contract] (added 2026-12-09) (done 2026-12-09 05:14) glava 1.38 warns at each start of `--pipe=bloom_radius`/`bloom_react`, which every module bound with `BLOOM 0` (its stage compiled out). `pipedBindings` leaves them out while `BLOOM` resolves to 0; turning the glow on is a `#define BLOOM` reload, which carries them as defines.
- [x] **Follow glava's idle and monitor status events.** (p3) [feature] (added 2026-12-09) (done 2026-12-09 07:23) glava master (after 1.38.0) sends `--status-fd` events for idle on/off and the monitor being present. Gate on the release that has them; idle could replace the `only_while_playing` guess for GLava instances, and a missing monitor could restart the instance on its new geometry.
      3.80.0: with only_while_playing a 1.39 GLava keeps running in silence (setidle, setidlehide), hidden on its idle
      events; a monitor present event places the windows again (glava moves its own window back, so no restart).
- [x] **Change GLava's frame rate live.** (p3) [feature] (added 2026-12-09) (done 2026-12-09 07:23) glava master (after 1.38.0) takes `#request setframerate` on the pipe. Once released, send it for a frame rate change instead of restarting, and to lower the rate under load (`LoadShedding`) before stopping the visualizer.
      3.80.0: glava.framerate (0 glava's own) and glava.load_framerate (default 20, 0 off), sent live from 1.39.
- [x] **Catch up with glava 1.40's module settings and gallery presets.** (p3) [feature] (added 2026-12-09) (done 2026-12-09 09:31) About 20 settings glava gained from 1.27 to 1.40 (beat flash, bass pulse, drift stops, the glow's tint, vu's layout, peak needle and dial colors, wave's channel, circle's inner fill, the outline and alias factors) as typed module options, each gated on its glava version, with a `settings` submenu in the instance menu; glava's gallery looks as built-in presets; `meters` kept side by side (1.40's AUTO stacks LED ladders in a wide window) beside a new `meters-stacked`.
      3.81.0: as above, presets meters-stacked, dials-stacked, glow-tinted and wave-mix.
- [x] **Add glava 1.42's halo module.** (p3) [feature] (added 2026-12-09) (done 2026-12-09 10:00) Particles rising off a ring over drifting smoke, gated on 1.42 as vu is on 1.34, with its typed options, the settings submenu and a built-in `halo` preset after glava's gallery one.
- [x] **Add glava 1.43's halo settings.** (p3) [feature] (added 2026-12-09) (done 2026-12-09 14:33) `rise`, `particle_shape`, `smoke_speed` and `smoke_scale`, gated on 1.43, in the settings submenu, with glava's gallery looks as the `halo-spectrum` and `halo-drift` presets.
- [x] **Lyrics text style settings in the lyrics menu.** (p3) [feature] (added 2026-12-09) (done 2026-12-09 10:12) sleeve's stylesheet variables for the lyrics text that backdrop has no entry for (audited against sleeve 0.93.0 by sleeve's session; the user chose the lyrics text ones only, flow-background tuning and cover animation/fit stay config-only). Add each to `styleFields.js` (so the rofi lyrics menu and the web page get it), gated on the sleeve version that brought it, and gate it in the adapter's `styleArgs` as well: `--lyrics-weight`, `--lyrics-current-weight` (0.56.0); `--lyrics-fade-top`, `--lyrics-fade-bottom`, `--lyrics-clear-top`, `--lyrics-clear-bottom` (0.38.0, so whatever sleeve takes --style); `--lyrics-scrim-blur`, `--lyrics-scrim-edge` (0.45.0, likewise); `--lyrics-count-in` (0.70.0); `--lyrics-backing-size`, `--lyrics-backing-opacity` (0.72.0); `--lyrics-swell-size`, `--lyrics-pulse-glow` (0.77.0). Meanings and defaults are in sleeve's README and `src/renderer/style.css`; every value must pass sleeve's STYLE_VALUE (letters, digits, spaces and `. , % ( ) # + -`).

- [x] **projectM through milkglass.** (p2) [feature] (added 2026-12-09) (done 2026-12-09 15:06) `engine: projectm` runs milkglass (github.com/njhoffman/milkglass) when installed: presets stepped and kept from the menu, another with each song, a live frame rate that drops to 15 under load.
- [x] **projectM's presets from the command line.** (p2) [feature] (added 2026-12-09) (done 2026-12-09 15:21) `backdrop visualizer projectm next|previous|lock|unlock` (the `projectm` control request the menu sends), for i3 keys and polybar.
- [x] **Rate projectM presets.** (p2) [feature] (added 2026-12-09) (done 2026-12-09 15:21) skip and 1 to 3 stars for the preset showing, through milkglass 0.2.0's `rate N FILE` (it stores the ratings itself): in the menu's projectM slot, a command for keys, and undo by `rate none`. FILE comes from the `preset` event, since every monitor's milkglass gets the line. The menu's `keep preset` (lock) then needs another name.
- [x] **milkglass 0.3's look and placement.** (p2) [feature] (added 2026-12-09) (done 2026-12-09 15:45) Gate on 0.3.1: `--transparency N` (the wallpaper through the dark parts; must be given at the start), `tint` from `palette.source`, `geometry` for live moves (`movesLive`), `--idle N` with its `idle` event (`on: true|false`, not GLava's `state`), `folders A|B` per preset or mood, `blend N`. Settings, the projectM slot's menu and docs.
- [x] **Pick a projectM preset from the menu.** (p2) [feature] (added 2026-12-09) (done 2026-12-09 15:45) milkglass takes `preset FILE`; the library is thousands of files in category folders, so a filtered list by folder first.
- [x] **milkglass's presets on the web page.** (p3) [feature] (added 2026-12-09) (done 2026-12-09 15:45) Next, previous and keep on the Visualizer page, as in the menu; state.json has what shows (`projectm`).
- [x] **A GLava preset after a sleeve one is placed late.** (p2) [perf] (added 2026-12-09) (done 2026-12-10 02:54) 1.95 to 2.9 s from the command in the 3.90.0 benchmark, against 0.8 to 0.9 s after another GLava preset: its window is found in 0.25 s, and `findAndPlace` ends more than a second later. Done: placing waited for mpv's first frame (`window-id`); xwinwrap's window (`wid`) is known at once, and kept as the daemon starts it (3.97.1), since mpv answers nothing while it opens its own. 0.79 to 0.89 s, measured.
- [x] **Two live GLava switches take 1.95 s.** (p2) [perf] (added 2026-12-09) (done 2026-12-10 02:54) `wave` to `wave-mix` and `glow-bars` to `glow-tinted`, every time since 3.89.0 (under 1.4 s in 3.87.0): GLava is kept running, and `setPreset` waits for something. Done: the switch waited for the 1.5 s blend into the new palette's colors (`palette.transition`), which a switch now skips.
- [x] **Benchmark the sleeve switches with sleeved 0.94.0 or later.** (p3) [perf] (added 2026-12-09) (done 2026-12-10 04:01) The 3.89.0 and 3.90.0 runs had sleeved 0.89.2, so no page took another preset's look through `--replace`. Done: the 3.97.0 run; all 18 switches between lyrics presets in the mixed round kept the page.
- [x] **projectMSDL resets the idle clock.** (p2) [bug] (added 2026-12-09) (done 2026-12-09 21:46) SDL resets X's idle clock every 30 s while projectMSDL runs, so no screensaver or display sleep comes; it also ended two benchmark runs. `SDL_VIDEO_ALLOW_SCREENSAVER=1`.
- [x] **Keep sleeve's page where its text colors or place differ.** (p3) [perf] (added 2026-12-09) (done 2026-12-09 20:56) The 312 lyrics switches that still start the page again: 288 change `palette.source` (a page told the wallpaper's colors keeps them, so the next look's text could be picked for the wrong background) and 168 change its place, some both. Done: backdrop moves the window through X, and colors told matter only for a see-through look without its own (`staleColors`). 858 of the 870 switches keep the page, with this machine's config; it had been 508, not the 558 counted before, which had missed presets that name their own wallpapers.
- [x] **Keep sleeve's page through more lyrics switches.** (p2) [perf] (added 2026-12-09) (done 2026-12-09 18:35) 3.88.0 keeps the page for 245 of the 870 switches between lyrics presets. The rest differ in what is fixed at a start: mostly a `--style` name or option the next preset leaves out, which `ctl display` cannot take back off a page started with it (`lostStartOption`). A sleeve change that replaces the start options, not only adds to them, would keep most; `palette.source` (288) and placement (168) block others. Done with sleeve 0.94.0's `display --replace`: 508 of the 870 switches keep the page.
- [x] **Each sleeve page start warns that the GPU is gone.** (p2) [bug] (added 2026-12-09) (done 2026-12-09 20:43) sleeve's shell says `disabled_software` as it starts and has the GPU within a second, on nearly every page start in both benchmarks. `noteSoftware` believes it at once: a warning in the log, covers sent still and moving again, and once a run a notification that the GL driver is broken. Wait a second or two before acting on it.
- [x] **Run the benchmark again on 3.89.0.** (p3) [perf] (added 2026-12-09) (done 2026-12-09 20:31) Needs the machine left alone. The harness and the 3.87.0 records are in `~/.local/state/backdrop/benchmarks/`, the figures to compare in `docs/benchmarks/2026-12-09-v3.87.0.md`.
- [x] **Switch presets without restarting what both have.** (p1) [perf] (added 2026-12-09) (done 2026-12-09 18:17) `setPreset` always runs `reload()`, which stops every instance and starts the new ones: a switch to a lyrics preset takes 2.4 s (benchmark 2026-12-09), 1.2 s of it sleeve's window opening, even from one lyrics preset to another. Take the new preset as a live change (`runsWith`, `takeLive`) when the instances allow, and keep the ones both presets have.
- [x] **Faster command startup.** (p2) [perf] (added 2026-12-09) (done 2026-12-09 18:17) Any `backdrop` command takes 0.46 s before it does anything, against 0.05 s for bare node: half of a `next` (0.94 s to the first frame) or a GLava preset switch (1.0 s). `src/index.js` imports every command; import the one that runs.
- [x] **Keep sleeve's version between switches.** (p2) [perf] (added 2026-12-09) (done 2026-12-09 18:17) `SleeveVisualizer.prepare` runs `sleeve --version` at every switch, 0.41 s of it. Ask again only when the binary changed.
- [x] **Stopping the daemon takes 2 s.** (p3) [perf] (added 2026-12-09) (done 2026-12-09 18:17) 2.0 to 2.1 s every time in the benchmark, so it looks like a fixed wait.
- [x] **milkglass's `scale`.** (p2) [perf] (added 2026-12-09) (done 2026-12-09 15:52) milkglass 0.4.0 draws at a share of the window's size and stretches it (`--scale`, `scale N`): a `projectm.scale` setting, and a lower one under load beside the 15 fps. The benchmark's half-scale run says what it saves.
- [x] **Run milkglass through the real daemon.** (p2) [test] (added 2026-12-09) (done 2026-12-09 15:45) Tried alone on the GPU and with stand-ins in the tests; not yet stacked over a wallpaper by a running daemon.
- [x] **Matching the wallpaper's colors does nothing after a tint.** (p2) [bug] (added 2026-12-10 00:35) (done 2026-12-10 00:43) The colors had been sent for the tint, so turning `projectm.match_colors` on sent none.
      Done (3.93.0).
- [x] **projectM preset names break on an accent.** (p3) [bug] (added 2026-12-10 00:35) (done 2026-12-10 00:43) `followStatus` made text of each read by itself, so a letter cut by a read's end came out wrong, and ratings then missed the file.
      Done (3.93.0).
- [x] **What milkglass complains of is not seen.** (p2) [bug] (added 2026-12-10 00:35) (done 2026-12-10 00:43) Its errors were kept for an exit that gives up. No preset fitting the traits looked like nothing happening.
      Done (3.93.0): logged, and having no preset to show is in the menu, the web page and state.json (`problem`).
- [x] **A restart loses the projectM preset.** (p3) [feature] (added 2026-12-10 00:35) (done 2026-12-10 00:43) A reload began on another one, unlocked.
      Done (3.93.0): it starts on the preset it showed, locked if it was, unless it exited over it.
- [x] **milkglass 0.6's settings on the web page.** (p3) [feature] (added 2026-12-10 00:35) (done 2026-12-10 00:43) Done (3.93.0): the presets' look and colors, and the pointer.
- [x] **`doctor` does not check milkglass.** (p3) [feature] (added 2026-12-10 00:35) (done 2026-12-10 00:43) Done (3.93.0): its version and its analysis, as the projectM instances in use need them.
- [x] **Pictures in the projectM preset menu.** (p3) [feature] (added 2026-12-10 00:35) (done 2026-12-10 00:58) Done (3.94.0). `milkglass --analyze` keeps one of each in `~/.local/share/milkglass/pictures`, named by the file's hash (FNV-1a 64); the `analysis` file there maps files to hashes.
- [x] **A frozen milkglass is not noticed.** (p3) [bug] (added 2026-12-10 00:35) (done 2026-12-10 01:10) Done (3.95.0). It may hang in the driver or a preset and stay on the desktop; the `stats` command, which nothing uses, would tell, and give `backdrop status` its frame rate.
- [x] **Several looks at a time in the menu.** (p3) [feature] (added 2026-12-10 00:35) (done 2026-12-10 01:10) Done (3.95.0). `looks ▸` sets one trait; `projectm.traits` takes a list.
- [x] **No flashing presets by default.** (p3) [feature] (added 2026-12-10 00:35) (done 2026-12-10 02:05) Done (3.96.0). Some presets flash twice a second and more; `traits: [-flashing]` leaves them out, but takes knowing of it.
- [x] **A look changed in silence can leave GLava invisible.** (p2) [bug] (added 2026-12-10) (done 2026-12-10 15:27)
      A soft reload while GLava idles forgets the idle state, so `idle off` never comes when sound returns within
      `silence_grace`, and `entry.idle` keeps the window at opacity 0 until the next silence (glava 1.39 to 1.48).
      Clear it on `reload` or `ready` and place the window again. Done (3.102.0).
- [x] **A failed reload can be matched to the wrong settings.** (p2) [bug] (added 2026-12-10) (done 2026-12-10 15:27)
      `GlavaVisualizer.reloadLines` expects one event per `#reload`, but two in one frame give one event, and one
      adapter serves a process on each monitor, so `confirmed` goes out of step. Match by glava 1.49's `#reload ID`;
      before it, take one event as confirming all written to that process. Done (3.102.0).
- [x] **Use glava 1.49's longer pipe lines and `#undef`.** (p3) [feature] (added 2026-12-10) (done 2026-12-10 15:27)
      A reload line over `GLAVA_PIPE_LINE_MAX` restarts GLava in a new window, and so does a dropped define whose
      file gives no default to send back. By version gates: the longer limit, and `#undef NAME` for a dropped
      define. Done (3.102.0).
- [x] **Take a cover's colors again when the cover changes.** (p2) [bug] (added 2026-12-10) (done 2026-12-10 15:27)
      From sleeve 0.99.0 a song's cover may come or change after its title: a second `cover` message for the same
      key, and `playback.track.artUrl`. `NowPlaying` took the first colors only, and sampled the cover once a song. Done (3.102.0).
- [ ] **Check the automatic preset and the song pulse on radio.** (p3) [chore] (added 2026-12-10)
      From sleeve 0.99.0 each song of a radio stream or one-page web player has its own key.

- [x] **A projectM complaint stays after it is mended.** (p3) [bug] (added 2026-12-10) (done 2026-12-10 15:27)
      `problem` ("no presets to show") is cleared only by the next `preset` event, so after the traits or folders that
      caused it are set back it stays in the menu, the web page and state.json until the preset changes: for good
      while locked. Clear it when one of those settings changes. Done (3.102.0).
- [x] **`doctor` does not say that flashing presets cannot be left out.** (p3) [feature] (added 2026-12-10) (done 2026-12-10 15:27)
      `checkMilkglass` asks for an analysis only for wanted traits, not for unwanted ones such as the default
      `-flashing`, which does nothing without (charon, unless it has been run there). Done (3.102.0).
- [x] **Deal slow projectM presets again from backdrop.** (p3) [feature] (added 2026-12-10) (done 2026-12-10 15:27)
      milkglass's `retry-slow` (0.7.0) is reachable only over its stdin: an entry in the menu's `look` and a
      `visualizer projectm` command. Done (3.102.0).
- [x] **Sleeve 0.100.0's container and lettering styles.** (p2) [feature] (added 2026-12-11) (done 2026-12-11 12:47) Take up sleeve 0.100.0's new `--style` names: the contract, the allowlist, presets, menus and the web page.
  Asked for by the sleeve session on charon (2026-12-11); sleeve 0.100.0 is tagged there and not pushed, and minerva has 0.99.2. An older sleeve refuses
  the new `--now-*` names and its page does not start, so all of them go only to 0.100.0 or later (`SLEEVE_STYLE_SINCE` in
  `src/visualizer/slots.js`). New looks: oval, frosted, side fade, record panel, depth, crawl.
- [x] **The error for an unknown sleeve style names only a few of those taken.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 12:47) `sleeveStyle` in `src/visualizer/settings.js` says `--art-*, --flow-*, --swirl-* or --lyrics-scrim*`.
  It has not followed the list since the lyric text, opacity and now panel names joined it, so a mistyped `--now-colour` reads as though no `--now-*` name
  were taken. Name the families, or the closest name.
- [x] **No screenshot of screensaver-projectm.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 16:01) The screenshot pass on an empty workspace (2026-12-11) took 63 of 67 presets;
  screensaver-projectm started (milkglass full screen) and had no shot in 75 s, with nothing logged above debug. Likely `PresetShots.capture`
  takes milkglass's window as covering the monitor (`uncoveredArea`, `own` from `entry.window`), or its entry has no window found. Run it with
  debug logging to see which. (screensaver and screensaver-instrumental show only in the screensaver, so the desktop pass cannot take them.)
  Done (3.104.1): backdrop's own notification for each projectM preset (12 s, one per preset's 30 s) covered the monitor at
  each look, which came every 30 s in step with it. Covered only by notification popups, it looks again at the next 5 s tick;
  a screenshot that waits now says why at info (`Visualizer preset screenshot waits`, with the covering window).
- [x] **The projectM screenshot shows the lyrics over black.** (p3) [bug] (added 2026-12-11) (done 2026-12-11 16:09) The one taken of screensaver-projectm
  (2026-12-11 16:01) has milkglass's layer black. A dark preset or one mid-switch, or x11grab not catching milkglass's window
  (transparency, hidesWallpaper): take it again a few times and compare with what is on screen.
  Done (3.104.2): x11grab catches milkglass fine. The black one was taken at 22:01:01 while milkglass idled in
  silence (`--idle=10`, 22:00:51 to 22:01:03): the relayed stream was quiet between songs while the sound here still
  counted as playing. A screenshot now waits while an instance idles in silence; the one taken again shows the preset.
- [x] **See the sleeve 0.100 and 0.101 presets on the real desktop.** (p2) [test] (added 2026-12-11) (done 2026-12-11 21:32) The nine new lyrics presets have been seen only headless, over sleeve's demo song.
  Judge `lyrics-fade` over a real wallpaper (headless shows no see-through page), and the cost of the blur in
  `lyrics-frosted` and `lyrics-record`. Then decide whether the automatic preset may pick any (it does not now).
  Blur cost measured 2026-12-11 on minerva (2560x1440, music playing, 40 s each after 15 s, one run): sleeve's page
  process tree at 87% CPU under lyrics-oval (the cover, no blur; first, so warming up), 69% under lyrics-frosted and
  69% under lyrics-record; the whole GPU at 24%, 25% and 21%. Neither blur costs anything measurable over the cover
  page without one. Both drew as meant (the frosted pane over the sharp cover; the round cover turning on its glass
  panel).
  lyrics-fade over four wallpapers (stormy sea, dark clouds, grey beach, bright overcast sky): the lyrics read over all;
  the now-playing card had no backing and washed out over the bright sky, so it got a dark rounded one (3.106.1).
  The automatic preset picks frosted and record (3.106.0, the user's call): the cover-with-lyrics rule takes
  soft-tinted, frosted and record in turn, one a song.
- [x] **Take up sleeve 0.102.0's answers to the contract notes.** (p2) [contract] (added 2026-12-11) (done 2026-12-11 16:32) Once sleeve 0.102.0 is on minerva, gate each on it.
  It is tagged on charon and not pushed (2026-12-11). `sleeve styles --json` gives every variable's default:
  read them there rather than copy the non-1 opacities into `PART_OPACITIES` (`src/visualizer/slots.js`). The mask
  edge's `normal` becomes `auto` (`LYRICS_MASK_EDGES`), keeping the expression for 0.100 and 0.101. The lyrics gradient
  shows with no lyrics background, so `styleFields` can drop "pick a background first" for it.
  Done (3.105.0): sleeve 0.102.0 fast-forwarded onto minerva from charon. `readStyleDefaults` gives the opacity fields
  their unset values (`partFallback`, the copy kept for older sleeves); the normal mask edge sends `auto` from 0.102.0
  and either reads back as normal (`lyricsMaskEdges`, `maskEdgeName`); a lyrics gradient alone counts as a background
  for every lyrics background field but the opacity, the scrim included.
- [x] **A GLava that stops reading its pipe holds the daemon queue.** (p1) [bug] (added 2026-12-12) (done 2026-12-12 09:04) `pipeWrite` waits for drain/close/error with no limit (VisualizerManager.js), and `sendColors`/`fadeColors` return that chain while blocked; queued tasks await it (the lyrics message's cover recolor and song pulse, `AutoPreset.decide` through `sampleScreen`). glava before 1.16.5 stops reading while hidden, so a song change then freezes every CLI request. Do not await color writes from queued paths, or bound the drain wait and drop stale colors.
- [x] **A rule saved from the menu does not trigger a new automatic pick.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:12) `saveAutoRule` sends `{ reload_config: true }`, which only reloads the visualizer section; the file watcher's `ConfigChanges.apply` then finds the section unchanged and skips `rulesChanged`, so `decide()` never runs (SIGHUP's reload has the same gap). Call `autoPreset.decide()` after a reload when `visualizer.auto` changed.

- [x] **Artist pictures in the presets.** (p2) [feature] (added 2026-12-12) (done 2026-12-30 00:18) musicman 1.155.0 keeps portraits and
      wide backgrounds of artists, and sleeve is to serve one as `/art/artist?key=&kind=` with page looks for it
      (sleeve TODO, section 17). Give presets looks that use them: a full-screen background of the artist under
      the visualizer or lyrics, the portrait where the cover goes, falling back to the cover when sleeve answers
      404 or is older. Gate on sleeved's hello version, as the other sleeve features are; contract first in
      docs/specs/sleeve.md.
- [x] **sleeved's cover wants the token.** (p2) [contract] (added 2026-12-28) (done 2026-12-28 20:54) sleeve 0.108.0 answers 401 on
      `/art/current` and `/art/colors` without the token its WebSocket already wants (sleeve TODO, "The cover is
      served without the token"), which would leave `palette.source: cover` and the automatic preset without a
      cover. sleeved says the token in its hello over the Unix socket (since 0.105.0), here and through the relay's
      forwarded socket: pass it from `SleevedWatcher.hello` and `SleevedHub` to the followers (`onHello(version,
      token)`), and have NowPlaying add `&token=` to the cover URL (`serverArtUrl`). Contract in docs/specs/sleeve.md.
      Done in 3.116.0 (docs/specs/sleeve.md, audio-relay.md).
- [x] **styleFields' test times out under load.** (p3) [test] (added 2026-12-28) (done 2026-12-29 23:33) "styleFields offers the containers
      and lettering from sleeve 0.100.0" (test/visualizer/styleFields.test.js) takes about 0.6 s alone and passed the
      2 s mocha limit once while sleeve's suite ran beside backdrop's. Give it a timeout of its own, or keep what it
      runs (sleeve's style values) out of the test's own time.
- [x] **The page background picker has no artist looks.** (p3) [feature] (added 2026-12-30) (done 2026-12-30 00:42) `VEILS` (`src/visualizer/slots.js:39`)
      offers only `cover <look>`, so the menu and web cannot set `background: artist`, and picking a cover look on
      `artist-stage` swaps the artist back to the album cover. Add `artist <look>` entries from sleeve 0.110.0
      (`ARTIST_SINCE`) and keep the artist when a look is picked.
- [x] **Tests for artist backgrounds in the helpers.** (p3) [test] (added 2026-12-30) (done 2026-12-30 00:42) `withStrength`/`strengthOf` with `artist@x`,
      `stillBackground`, `staleColors`, and settings refusing `artist@1.5`; and a sleeve page started while
      lightened with a cover behind the lyrics alone, on a sleeve whose version is known.

## 11. Two machines

- [x] **`offload --host` fails unless the command is exactly `backdrop worker`.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 00:08) `OffloadService.remote` quotes the backdrop command taken from `offload.worker_command` as one word, so `~/.local/bin/backdrop worker` runs `'~/.local/bin/backdrop'` (no tilde expansion) and `node /opt/backdrop/src/index.js worker` looks for a program of that whole name; every `offload ACTION --host` then fails with "not found". The workers themselves are fine (`remoteCommand` leaves it unquoted).
      Done (3.107.1): the backdrop command goes unquoted, as the workers run it; the test runs the quoted command through bash.
- [x] **A worker host serving two clients deletes the other's input.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 06:34) `removeStale` in `src/offload/worker.js` deletes anything in `in/` older than 24 h by mtime, but uploads keep the source's (often old) mtime (`rsync --times`): job A deletes job B's input while B waits for the lock, and B fails as an item failure instead of going back. Judge staleness by the upload time (touch on arrival) or per-job directories.
- [ ] **An offloaded job has no overall deadline.** (p3) [risk] (added 2026-12-12) `RemoteEncoder.work` waits on the heartbeat only; a worker that hangs after sending `done` keeps the SSH session and the encode slot forever. End the session a while after `done`.
- [x] **The forwarded sleeved port is open to every local user.** (p3) [security] (added 2026-12-12) (done 2026-12-12 12:30) `SleevedTunnel` forwards the peer's sleeved TCP port to 127.0.0.1 with no access control; the socket follows the runtime dir's permissions, the port does not. Forward only the socket where sleeve can use it.
  2026-12-12 look: not fixable in backdrop alone. The pages load a WebSocket URL (`sleeve --url`), which a page cannot
  open over a Unix socket, and sleeved's own port 6620 on 127.0.0.1 has no access control on any machine either: it
  takes commands (seek, display, offsets, demo), not only reads. The tunnel gives the client the exposure sleeved
  already has where it runs. A fix belongs in sleeve: a token the pages send, read from a 0600 file in the runtime dir
  (backdrop would pass it with `--url`), or the shell proxying the page's WebSocket to the socket.
  Done (sleeve 0.105.0, backdrop 3.114.1): sleeved's WebSocket wants a token, kept 0600 beside its socket and said in
  hello over the socket only; backdrop gives the shell the forwarded socket (`--socket`), so it asks the server's sleeved.
  The forwarded port still answers HTTP (the page's files, the cover) to anyone, but takes no commands without the token.

minerva (the always-on desktop, NVIDIA) is the source of truth; charon (the laptop) offloads encodes to it and syncs
ratings with it. Media is not synced: either machine can fetch and encode again. Agreed 2026-11-15.

      Done in 3.11.0 after an 80 s look at each: steady and the untinted sharp look dropped, the tinted pair renamed
      lyrics-blurred and lyrics-sharp, the rest without "sunamu", linear turns for the sharp looks only; the notes went
      into each preset's details.
- [x] **Encode worker over SSH.** (p2) [feature] (done 2026-11-15 02:24) `backdrop worker`: a stateless JSON-over-stdio process, reached as
      `ssh minerva backdrop worker`. The shared encode slot (`daemon/Bounce.js`, `daemon/Smooth.js`) gets a host list
      (e.g. `offload.hosts: [minerva, local]`) and falls back to the local slot when minerva cannot be reached. A job
      carries the sha256, kind, speed, fps and the requester's target size; Pexels sources are fetched by the worker
      itself, local imports streamed over the connection. A protocol version is exchanged on connect.
      Done in 2.88.0 (`src/offload/`, `docs/specs/offload.md`), with sources uploaded by rsync for every item.
- [x] **See and switch the offload workers.** (p2) [feature] (done 2026-12-04 02:50) Done in 3.17.0: `backdrop status` lists the workers
      running here (job records in `<paths.worker>/jobs`) and the hosts asked; `backdrop offload` switches taking jobs
      (`accept`), sending them (`send`), pauses every encode (`pause`/`resume`) and ends the workers here (`stop`),
      with `--host` for the other machine. Agreed 2026-12-04: switches in the database over config defaults, no
      long-running worker service.
- [x] **Progress in the offload job records.** (p3) [feature] (done 2026-12-04 20:12) `<paths.worker>/jobs/<pid>.json` says what a worker
      makes and since when, not how far along. Have `smoothVideo` and `reverseVideo` report RIFE's chunk n of m and
      ffmpeg's `-progress` percentage through a callback the worker writes into the record (at most every few
      seconds), and show it in `backdrop status` and `backdrop offload`.
      Done (3.28.0): `reverseVideo`/`smoothVideo` report `{ done, total }` chunks (`onProgress`), the worker writes them
      as `progress` at most every 3 s and always the last, and the job line says `12 of 40 chunks (30%)`. Chunks, not
      ffmpeg's `-progress`: one is a few seconds of video, fine enough for a job of minutes.
- [ ] **The worker fetches Pexels sources itself.** (p3) [perf] (added 2026-11-15) Off the LAN, uploading each video from the laptop is
      the slow part of an offloaded job. For a Pexels item the job could carry the chosen variant's URL and the
      worker download it (`src/offload/worker.js`), falling back to the upload for local imports.
- [x] **Rating sync.** (p2) [feature] (added 2026-11-15) (done 2026-12-12 08:19) Schema v12 (v11 went to import retry): a host id per database and a change log keyed by (host, sequence)
      Done (3.113.0, `docs/specs/sync.md`): schema v15 (`sync_log`, `ratings.origin`, host id in settings), `backdrop sync`
      over SSH with `sync.peer`, the daemon spawning it within 15 s of a change and every 5 minutes, files following the
      status, items kept elsewhere downloaded here, local imports matched by sha256 and applied once imported.
      for ratings, undo events and per-item attributes (speed, bounce; dim stays per machine). Peers exchange entries
      after each host's high-water mark (`ssh minerva backdrop sync --serve`); ratings merge as a set union, attributes
      last writer wins. Items match on (source, source_id), or sha256 for local imports; verdicts for media a machine
      does not have become rows with no file, so a remote skip stops a download, and a remote skip of a file it has
      trashes it. Status must come from the latest rating by `created_at`, not row id.
- [x] **charon's glava is behind.** (p3) [chore] (added 2026-12-05) (done 2026-12-10 12:51) charon runs glava 1.16.3 from `/usr/local`, this
      machine 1.16.5. 1.16.5 reads the pipe while hidden, keeps piped values over a reload and waits for a missing
      PulseAudio source instead of exiting. Pull and build `~/git/glava` there; the install needs sudo.
      2026-12-08: pulled and built there (1.32.0, `make PREFIX=/usr/local`, in `build-make`); left to install:
      `ssh -t charon 'cd ~/git/glava && sudo make PREFIX=/usr/local install'`.
      2026-12-10: the root install is gone; charon runs 1.48.0 from `~/.local/bin`.
- [ ] **Reach minerva off the LAN.** (p3) [chore] (added 2026-11-15) Tailscale is installed on charon but tailscaled was not running
      (2026-11-15). Bring up both machines on the tailnet so `ssh minerva` works anywhere; nothing in backdrop changes.
      2026-12-12: tailscale is no longer installed on charon, and tailscaled is not running on minerva.
- [x] **Share the music between the two machines.** (p2) [feature] (done 2026-11-28 03:04) `audio_relay` (3.13.0, `docs/specs/audio-relay.md`):
      the machine playing spotify, mpd or musicman alone is the server; the other relays its music over SSH into a null
      sink for its visualizer, shows the role in polybar (`audio-role` module) and sends its audio keys there
      (`~/.config/i3/bin/audio_route.sh`). Both playing, or neither, keeps each local.
- [ ] **Try the audio relay both ways on the real desktop.** (p2) [test] (added 2026-11-28) Unit tests fake pactl and ssh. Check on charon
      and minerva: roles switching on play and pause, the grace between tracks, the relay lag against the speakers,
      a dropped link (charon off the LAN) falling back to local, and the keys from the client.
      2026-12-11: one direction seen working: Spotify on charon, minerva the client (`audio status`: client of
      charon), the relay sink running, sleeve's lyrics through the tunnel, and milkglass hearing
      `backdrop_relay.monitor`. Still unseen: minerva serving charon, role switches, lag, a dropped link, the keys.
- [x] **A paused Spotify can keep the server role.** (p3) [bug] (added 2026-11-28) (done 2026-12-10 14:15) `src/audio/streams.js` counts an uncorked stream as
      playing; Spotify can leave its stream uncorked while paused, so the roles may stay for a while after a pause.
      If it shows on the desktop, sample the level of the player's stream (`parec --monitor-stream`) before
      counting it. Done (3.100.0): by the player's own word instead (`playerctl`), which a
      quiet passage cannot fool; charon's Spotify answers it over SSH.
- [x] **Lyrics presets are blank while the relay plays the peer's song.** (p2) [bug] (done 2026-12-04 10:56) As the relay's client
      (Spotify on charon, nothing local), the sound reaches the visualizer but sleeved here follows only local
      players, so a lyrics preset draws an empty page, and with `hidesWallpaper` the desktop is a dark screen.
      Seen 2026-12-04 with `lyrics-sharp-duotone`. Either point the client's sleeve at the server's sleeved (its
      WebSocket over SSH, as `PeerLink` does) or, until then, keep lyrics presets out while the role is client.
      Fixed in 3.21.0: `SleevedTunnel` forwards the server's sleeved port and socket, and the pages load from it.
- [x] **The automatic preset samples no cover on a client.** (p3) [bug] (done 2026-12-04 15:41) `AutoPreset.coverUrl` asks `playerctl`
      here, which has no player while the relay plays the server's song, so the cover rules never apply there.
      Sample the server's sleeved art through the tunnel instead (`<route.url>art/current?key=...`), once the key
      the lyrics messages carry is confirmed to be the one `/art/current` takes. Fixed in 3.21.2: the lyrics key is
      `player:track key` and `/art/current` takes the track key, so `serverArtUrl` drops the prefix.
- [x] **Saved offload settings may never reach the daemon.** (p3) [bug] (done 2026-11-28 03:56) `LIVE_SETTINGS` lists `offload.*` as
      taken, but `ConfigChanges.applySettings` compares only `display`, `library` and `paths` and copies `sources`,
      `menu`, `output`, `screensaver` and `web`, so a saved `offload.hosts` change seems to stay unread until a
      restart. Check, and copy `offload` with the other sections read when used.
      Fixed in 3.13.3: `offload` is copied with the sections read when used.
- [x] **projectM ignores the visualizer source.** (p3) [bug] (done 2026-11-28 03:56) `ProjectmVisualizer` starts projectM on SDL's
      PulseAudio default, so neither `visualizer.source` nor the audio relay reaches it. Pass the source through
      `PULSE_SOURCE` in its environment.
      Fixed in 3.13.3: `PULSE_SOURCE` follows the section's source and the relay.
- [x] **A dropped SSH link marks an encode failed until restart.** (p2) [bug] (added 2026-12-08) (done 2026-12-08 22:43) RemoteEncoder.work: ssh exit 255 after `started` (Wi-Fi drop, host reboot), or a failed download of a finished copy, returns null, and Bounce.js:187 / Smooth.js:353 add the item to `failed`: never reversed or smoothed again, even here, until the daemon restarts. Treat them as unavailable (lost(), OffloadUnavailable) so the job is requeued.
- [x] **Local fallback inside a smoothing job skips the load gates.** (p3) [risk] (added 2026-12-08) (done 2026-12-08 23:18) Smooth.js:316: a job begun offloaded has `remote = true`; its reversal calls `reverseAnywhere` with `local: true`, and if the host goes the reversal runs here with neither `pause()` nor the gate able to stop it. Pass `local: !this.remote` and requeue on UNAVAILABLE, as Bounce does.
- [x] **Stopped smoothing jobs keep their PNG frame folders.** (p3) [perf] (added 2026-12-08) (done 2026-12-08 23:18) smooth.js:253: a job stopped by load or pause keeps `work/in` and `work/out` (lossless PNGs, GBs at 4K) while it waits, uncounted by `smooth_cache_gb`. Only the `p*.mp4` parts are needed to resume; remove the folders.
- [x] **Any failed upload drops the offload host.** (p3) [risk] (added 2026-12-08) (done 2026-12-08 23:18) RemoteEncoder.js:212: every rsync failure calls `lost()`, including exit 23/24 when a rating moves the file mid-upload, so every queued encode runs here for up to 5 min. Re-stat the source and requeue it; keep `lost()` for connection exits (255, 12, 30, 35).
- [x] **Saving an `audio_relay` setting can freeze the daemon.** (p1) [bug] (added 2026-12-10) (done 2026-12-10 14:56)
      `ConfigChanges` applies the change inside the daemon's queue, where `AudioRelay.reconfigure` awaits
      `useSleeved(null)` and `useSource(null)`, which queue again: on the relay's client the queue waits for
      itself and every control request times out until the daemon is killed (reproduced).
      `ControlRequests.apply` calling `daemon.stop()` with an encode running may do the same. Run these outside
      the queue, and make the test fakes' `enqueue` serial, which hid it. Done (3.101.1).
- [x] **Rating sync review fixes.** (p1) [bug] (added 2026-12-12) (done 2026-12-12 08:50) From the 3.113.0 review, fixed in 3.113.1: the backfill dedupe that could leave the machines with different statuses (rows restored), kept items that cannot download holding every slot (a day's wait), the undo check scanning the whole log, sequence numbers reused after a restore from a backup, peer media fields written unfiltered, `--serve` ignoring the lock, `done` sent only after the file moves, and a dead inbox entry after a kept download.
- [x] **Files can be stranded when a sync dies after its commit.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 09:23) Entries commit before `follow` moves files and updates playlists; a kill, the 15-minute child limit or a crash in between leaves the status changed and the file in the old folder, never retried (a skipped file stays in the library, never purged). Add a reconcile pass to each sync for items whose file sits in the wrong managed folder for their status.
- [x] **Undo misplaces the file when a synced rating exists.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 09:23) `RatingService.undo` moves the file to `previous_path` or a folder from `getLatestRating` in id order, while the status comes from `statusOf` by `created_at` and counts the peer's ratings: an older peer skip sends the file to the inbox while the item is skipped (never purged), a newer one fails undo with "moved since this rating". After `undoLastRating`, move the file to the recomputed status's folder, as `follow()` does, and order `getLatestRating` like `statusOf`.
- [x] **Synced ratings miss the item that holds the file.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 09:23) `mediaForItem` matches `pexels:N` only by source and id: an item imported here locally gets a second, fileless row (a kept download then comes out a duplicate), and a row that is `duplicate_of` another takes the rating instead of the original. Fall back to the payload's sha256 and follow `duplicate_of`.
- [x] **Kept downloads have no disk-space or rate limit.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 09:25) 10 per sync caps a run, not an hour: a rating session starts a sync within 15 s of each change, each downloading 10, and nothing checks free space (minerva had 25 GB free for 210 kept videos). Check `fs.statfs` against a reserve before downloading, and add `sync.download_limit` (an hourly or byte budget).
- [x] **Clock skew and same-second ties decide status differently on each machine.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:27) The latest rating and speed/bounce winner come from each machine's clock at one-second resolution, ties falling back to the local row id, which differs between machines. Break ties by origin (host:seq), and stamp new changes with max(now, newest received + 1 s).
- [x] **The sync log grows forever.** (p3) [perf] (added 2026-12-12) (done 2026-12-12 09:27) Each rating entry carries the item's variants and tags JSON, and entries for items that never arrive (`applied = 0`) are read and sorted again on every sync. Compact entries both sides have seen (keep the latest per item and kind), and age out stale pending rows.
- [x] **Entries this version rejects are lost for good.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 09:27) `applyEntries` drops entries failing `validEntry` (a kind a later version adds), and the peer's high-water mark moves past them once a later valid entry is stored, so they are never sent again. Store unknown kinds with `applied = 0`, or bump `SYNC_PROTOCOL` with every new kind.
- [x] **sync dies on EPIPE when the peer exits after hello.** (p2) [bug] (added 2026-12-30) (done 2026-12-30 00:44) `SyncService.exchange`
      (`src/services/SyncService.js:166`) handles the child's `error` but not its stdin's: writing `entries` to a
      peer that exited crashes `backdrop sync`, and `sync-status.json` keeps the last result. Add
      `child.stdin.on('error', ...)` as PeerLink and RemoteEncoder do; a test with a peer that dies after hello.
- [x] **The relay's restart delay survives a stop.** (p3) [bug] (added 2026-12-30) (done 2026-12-30 00:44) `RelayPipe.start()` resets `restarts` and
      `lastError` but not `delay`, so after a relay that flapped to `maxDelay` is held off and started again, its
      first failure waits the whole `maxDelay`. Reset it there. Also a test that `audio_hold` ends a running relay.

## 12. Completion data (2026-12-12)

- [x] **Completion data, the help-format v1 addendum.** (p2) [feature] (added 2026-12-12) (done 2026-12-12 07:01) The
  "Completion data" rule now in `~/.claude/CLAUDE.md`'s --help format (settled with the fzf-tab
  session on 2026-12-12; fzf-tab's list and preview show it):
  - Every item `backdrop`'s zsh completion offers has a description and something to preview:
    subcommands their line-1 summary and their help, switches their Switches entry, and literal
    values (fields, tags, modes, names from the tool's data) a one-line summary in the list and a
    page of their own, `backdrop help TOPIC`: help-format v1 (line 1 `backdrop TOPIC - summary`, Usage,
    Description, Examples), fast and side-effect free, an unknown topic exits non-zero.
  - The data lives in the same spec as the help, man page and completions; a test fails when an
    item lacks its summary or its page.
  - Subcommands and switches in separate completion groups (zsh tags), never one mixed group.
  - Where `backdrop` has fields: the forms exact and the same everywhere, `FIELD:VALUE` filters
    (`~FIELD:VALUE` excludes), `FIELD=VALUE`, `FIELD=+VALUE` and `FIELD=-VALUE` assign.
  - Every Examples entry a whole command starting with `backdrop`, copyable as typed (quoted values
    quoted), its explanation line under it at indent 6: fzf-tab's examples group (shell 0.232.0)
    offers them as completions filtered by the words typed, the explanation as the description.

## 13. Deep scan (2026-12-12, second pass)

Display daemon:

- [x] **CLI playlist commands load a monitor's playlist into the span.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 14:13) while spanning, state.json gives each real monitor `socket: span.sock`, so `mode`, `playlist`, `appendMedia` and `refreshMedia` (`src/display/DisplayControl.js:296-412`) load a real monitor's playlist (its min size, no `spanFits`) into the span's mpv, once per monitor, the last winning; `syncSpan` sees the same geometry and never corrects it. Write the span (or a marker) into state and collapse monitors sharing a socket into it; a DisplayControl span test.
- [x] **A monitor changed or added while span waits stays black.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 14:13) `reconcileMonitors` (`src/display/Daemon.js:642-669`) starts no wallpaper on a re-added monitor when span is chosen (`!this.spanChosen()`, :663), leaving it to `syncSpan`, which returns early when nothing spans (:566). A resolution change or new monitor with no wide item leaves it black until the next hotplug. Base :663 on `spanning()`, or have `syncSpan` start missing screens when `want` is false.
- [x] **A failed mpv restart leaves an unsupervised screen; at startup it fails the daemon.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 14:13) `startScreen` adds the screen to `this.screens` (Daemon.js:909) before connecting; when `handleExit`'s restart throws (:1438-1447) only a log line follows, and the half-started xwinwrap+mpv run with `client: null`, skipped by Health and never retried. In `startUp` one monitor's failure fails the whole daemon. Use `startWallpaper()` (stops the screen, `scheduleRetry`) in both.
- [x] **Schedule and night-dim timers fire late after suspend.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 14:13) `Schedule.js:44-47` and `Dims.js:33-47` set one `setTimeout` to the next wall-clock boundary; Node's timers are monotonic, which stops during suspend, so a 07:00 switch after sleeping 23:00-08:00 comes near 16:00. Detect wall-clock jumps on an existing interval (or each health tick) and apply the schedule and night dim again.
- [x] **The /tmp fallback runtime dir is not checked for its owner.** (p2) [security] (added 2026-12-12) (done 2026-12-12 15:14) without `XDG_RUNTIME_DIR` (ssh without pam_systemd, cron, su) it is `/tmp/backdrop-<uid>` (`ConfigManager.js:20-25`), and `ensureDir(dir, 0o700)` sets the mode only on creation: another local user who made it first can plant tmp-file symlinks for `writeJson`, control requests, a fake state.json (the CLI signals its pid) or fake mpv sockets. `lstat` it and refuse unless a real directory owned by us with mode 0700.
- [x] **control.js and nextFilters.js load the whole daemon.** (p3) [perf] (added 2026-12-12) (done 2026-12-12 15:20) both import `readState`/paths from `Daemon.js` (`src/display/control.js:2`, `nextFilters.js:2`) instead of `state.js`/`runtimeFiles.js`, about 80-90 ms more on every `next`, `keep`, `skip`, menu step and web call. Import from those, and extend `test/cliStartup.test.js` to the modules DisplayControl reaches.
- [x] **Playlist edits read the whole mpv playlist per entry.** (p3) [perf] (added 2026-12-12) (done 2026-12-12 20:16) `removeEntry` and `refreshEntries` (`src/display/Playlist.js:527-619`) read `playlist` once or twice per entry, so `syncPlaylist` removing k of n moves k*n entries of JSON inside the daemon queue (after a `library.min_*`/`allow_upscale` change or `copies --sync`). Read once, remove from the highest index down, check `playlist/N/id` only.
- [x] **Stream wallpapers ignore music-dim and night-dim changes.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 14:13) `applyDims` (`src/display/daemon/Dims.js:60`) skips screens without `screen.media`, so a stream keeps the dim from `onStreamLoaded`. Fade streams to `contrastFor(shownDim(null))` too.
- [x] **One closed mpv connection stops an import's appends to every monitor.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 14:13) `importDirs` (Daemon.js:876-888) appends to each screen in one try; a screen restarting or starting throws, the rest miss the new items, and ImportWatcher schedules no other pass. Catch per screen and skip ones without an open client.
- [x] **Remember items dropped for hanging across restarts.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:38) `dropped`/`hangs` (Daemon.js:1382-1401) are in memory, so a file that hung mpv comes back after every restart and costs two more ~35 s hang cycles. Keep a hang count per item in the database, leave items past the limit out of `playlistMatch`, show them in doctor/status, and clear them on a size/mtime change or a `retry`.
- [x] **Say what the daemon is busy with when a request times out.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:34) write `queue: { task, since }` into state.json and name it in `sendControl`'s timeout, status and doctor ("busy with Bounce.js:286 for 40 s") instead of only "see the log" (`src/display/control.js:53-55`).

Visualizer and audio:

- [x] **The relay sink is not made again after the sound server restarts.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 14:13) only `start()` runs `makeSink()` (`src/audio/RelayPipe.js:46-55`); a pipewire-pulse/PulseAudio restart removes the `backdrop_relay` null sink, and `open()`'s respawns play into nothing while `AudioRelay.apply` sees no change, until the role changes or the daemon restarts (possibly into the default sink, out of the speakers). Run `makeSink()` at each `open()` and set the visualizer's relay source again; a test losing the sink between opens.
- [x] **MusicWatcher's overlapping reads can report an older snapshot last.** (p3) [risk] (added 2026-12-12) (done 2026-12-12 15:27) `recheck()` (`src/audio/MusicWatcher.js:91-106`) does not stop a read in flight, and a slow `playerctl` (2 s timeout) lets an earlier read finish last, flipping `active` and the relay role back. Number reads and drop stale ones (same pattern, smaller window, in `src/visualizer/audio.js:63-69`).
- [x] **A missing pacat makes the relay log into the peer every 30 s forever.** (p3) [cleanup] (added 2026-12-12) (done 2026-12-12 15:20) `open()` (RelayPipe.js:89-121) spawns ssh before pacat, and an ENOENT retries without end. Stop on ENOENT until a reconfigure, and have doctor flag missing pacat/parec with `audio_relay` set.
- [x] **Visualizer output keeps an unbounded partial line.** (p3) [risk] (added 2026-12-12) (done 2026-12-12 15:20) `rest` in `VisualizerManager.js:1462-1526` and `buffered` in `sleeved.js:149-160` hold everything after the last newline; an engine writing `\r` progress or binary grows daemon memory. Cap them (e.g. 64 KB).
- [x] **A lighter relay stream.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:43) the relay sends 48 kHz s16le stereo (~1.5 Mbit/s) uncompressed all day for a visualizer; `audio_relay.rate`/`channels`, or an optional Opus leg, would suit a Wi-Fi link.
- [x] **Relay health in audio.json, `audio status` and doctor.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:42) pipe and lyrics-tunnel restarts and last errors reach only the log; add `relay: { up, restarts, lastError, since }` and `lyricsTunnel: { up, lastError }` so polybar and doctor can tell "client, relay down" from working.
- [x] **A manual relay role.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:42) `backdrop audio hold server|client|auto`, a database setting over `decideRole` (`src/audio/roles.js`), shown in audio.json and the menu: pin the visualizer to the other machine's music while both play, or stop a flapping relay.

Library, sync and offload:

- [x] **A purged item can never be downloaded again.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 14:13) purge (`src/library/purge.js:44`) nulls the path but keeps `sha256`; a later download (kept on the peer, or a peer undo) finds the item itself through `getMediaBySha256` and `markDuplicate(id, id)` throws (`DownloadCommand.js:251-255`), and sync repeats the full download every 24 h. Treat `duplicate.id === media.id` as the same content and place the file.
- [x] **The star filter and stats still take the latest rating by row id.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 14:13) `DatabaseManager.js:575` (`MAX(id)`, the playlist filter's and web Library's min rating) and `:916` (`getDetailedStats`) were not moved to `LATEST_RATING`; after a sync an older peer rating with a higher id drops a 3-star item out of a 3-star filter and counts it as a 1. Use `ORDER BY ${LATEST_RATING} LIMIT 1`; a sync test with out-of-order `created_at`.
- [x] **Purge can null a file's path when a sync or undo moves it meanwhile.** (p3) [risk] (added 2026-12-12) (done 2026-12-12 15:27) purge (`purge.js:20-46`) works from a snapshot and counts ENOENT as purged; a file moved out of the trash in between is orphaned and its undo lost. Re-read the row in the transaction and null only the same path with status skipped.
- [x] **ffprobe has no timeout and runs under the import lock.** (p3) [risk] (added 2026-12-12) (done 2026-12-12 15:20) `probe.js:81` (and `DownloadCommand.js:247`): a stalled ffprobe on a bad file or slow mount holds `import.lock`, so `backdrop import` waits forever and the daemon's watched imports skip. A timeout with SIGKILL (`runBounded`), recording the file as failed.
- [x] **Sync's client moves files before sending its entries, inside the timeout.** (p3) [risk] (added 2026-12-12) (done 2026-12-12 20:16) `exchange()` (`SyncService.js:173-252`) awaits `follow()` (a move, a full playlist reload and an append per item) before writing its own entries; a first sync or a long session passes `EXCHANGE_TIMEOUT_MS` and fails. Follow after the exchange as `serve()` does, with one playlist refresh per sync.
- [x] **`stranded()` checks every synced item on every sync.** (p3) [perf] (added 2026-12-12) (done 2026-12-12 20:16) a `DISTINCT item` over the whole log plus several queries per item (`SyncService.js:211-225`), every interval and after each change. One SQL join, or only items since a high-water mark.
- [x] **A synced keep stays on a row whose download turned out to duplicate another.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 20:09) `markDuplicate` (`DatabaseManager.js:771-783`) moves only search results, so the original never becomes kept. Apply the duplicate's sync ratings to the original and follow it.
- [x] **Re-running a search keeps every old result set.** (p3) [perf] (added 2026-12-12) (done 2026-12-12 20:16) each run adds a `searches` row and all its results (`SearchCommand.js:54,85`), and unrated, undownloaded pending rows are never pruned. Replace a repeated search's results; prune old pending rows no search references.
- [x] **Doctor could find stray library files.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:45) files in media/, trash/ or the inbox that no row names, or in the wrong folder for their status (left by a failed move back, a follow into an occupied name), with `--fix` to import or trash them.
- [x] **Tests for sync and purge against concurrent changes.** (p3) [test] (added 2026-12-12) (done 2026-12-12 20:09) purge while a file moves; peer ratings older than local ones, checked through the min-rating filter and stats.

Command line, menu and config:

- [x] **`start` and `stop` bypass `backdrop.service`.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 15:14) only `restart` goes through the unit (`restartUnit`); `stop` (`DisplayService.js:121-138`) SIGTERMs a systemd daemon, which exits cleanly so the unit stays down, and `start` (:77-117), also the web page's start button (`server.js:259,315`), spawns a detached daemon in the caller's cgroup: `systemctl --user stop backdrop` no longer reaches it, the unit's next start is refused on daemon.lock, and one started from the web page dies with `backdrop-web.service`. With the unit enabled or active, `start`/`stop` run `systemctl --user start|stop backdrop`; otherwise spawn through `systemd-run --user --scope`.
- [x] **Saving a key fails when its section is empty or flow-style.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 15:14) `spliceYaml` (`ConfigManager.js:149-187`) throws "display is not a block mapping" for `display:` with every key commented out (which the loader accepts) or `display: {order: random}`; every write fails on it: the web Config page, saving a preset, `encodes gate`, the daemon's load conversion. Render the block in place of a null or flow value; tests for both.
- [x] **Config writes from different processes can overwrite each other.** (p3) [risk] (added 2026-12-12) (done 2026-12-12 15:27) `editFile` (`ConfigManager.js:571-599`) orders edits within one process only; the web server, menu, `encodes gate` and daemon each read, splice and rename, and the later rename drops the earlier change. A `FileLock` on `config.yaml.lock`.
- [x] **`restart` can SIGTERM an unrelated process from a stale web.json.** (p3) [risk] (added 2026-12-12) (done 2026-12-12 15:20) `readWebInfo` (`src/web/info.js:17-20`) checks only that the pid lives; after a killed `backdrop web` and a reused pid, `restart` (run by `just install`) signals a stranger. Record and compare the `/proc` start time, as `readState` does.
- [x] **A text-prompt rofi stays open when the menu is killed.** (p3) [risk] (added 2026-12-12) (done 2026-12-12 15:20) `askText` (`MenuCommand.js:441-459`) is not in `openRofis`, so pressing the menu key again during "save preset" (minimal style, non-fork, fork before nh.47) leaves the prompt holding the keyboard. Add it to `openRofis`.
- [x] **Completions offer neither `help` nor `help TOPIC`.** (p3) [contract] (added 2026-12-12) (done 2026-12-12 20:16) neither script lists `help`, and the `topics` kind of `complete-values` is used only by tests; `backdrop help <Tab>` completes nothing. Complete command names and topics with their summaries; a test.
- [x] **Completion breaks on `--switch=VALUE` and variadic switches.** (p3) [contract] (added 2026-12-12) (done 2026-12-12 20:16) zsh specs have no `=` form, so `--monitor=<Tab>` offers nothing; bash counts `=` and the value as operands, and `--query A B` shifts operand positions (`CompletionCommand.js` `optionSpecs`, the bash `position` loop).
- [x] **`visualizer` ignores switches and operands that do not apply.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 15:27) `visualizer reload calm`, `preset calm --check`, `auto on -m DP-1` exit 0 and drop the extra (`VisualizerCommand.js:38-47`); refuse them as `encodes` does.
- [x] **`--type` help has two parentheticals.** (p3) [contract] (added 2026-12-12) (done 2026-12-12 15:20) `download`/`pending --help` print `(images, videos, both) (default: both)` (`src/index.js:401,409`); v1 wants `(images, videos, both; default: both)`.
- [x] **`history` misaligns the playing row on a terminal.** (p3) [cleanup] (added 2026-12-12) (done 2026-12-12 15:20) `padEnd` counts the ANSI codes of `fmt.green('playing')` (`HistoryCommand.js:43-45`); use `padVisible`. Also the stale comment at `MenuCommand.js:114` (speeds go up to 2).

Web interface:

- [x] **Library page speed and bounce changes never sync.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 15:14) `LibraryService.adjust` (`src/services/LibraryService.js:99`) writes through `updateMedia`, not `setSpeed`/`setBounce`, so no `sync_log` entry is made and an older peer value can overwrite it. Use those (and `setDim`); a test checking `sync_log`.
- [x] **Now page buttons act on whatever plays when the request lands.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 15:14) keep/skip/speed/dim/bounce post no item id (`share/web/now.js:115-129`) and `RatingService` rates `current(monitor)`: a double-click on Skip trashes the next, unseen item. Send the shown id and answer 409 on a mismatch, as `VisualizerService.projectm` does; disable the buttons while a request is pending.
- [x] **Stopping `backdrop web` mid-download keeps downloading.** (p2) [bug] (added 2026-12-12) (done 2026-12-12 15:14) the job (`SearchService.js:53-75`) is never cancelled; after SIGTERM closes the database the loop fetches and hashes each remaining file and deletes it, holding the unit in "deactivating" (a SIGKILL leaves `.partial` files). An AbortController passed to `transfer`, aborted and awaited in `WebCommand.run`; it also allows a Cancel button.
- [x] **Pages show "reconnecting" forever after `backdrop web` restarts.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 15:27) each run makes a new token; the EventSource gets 401 and closes for good while the pill says reconnecting (`share/web/common.js:100-111`). On `CLOSED`, probe `/api/state` so the "open the address it printed" toast shows; optionally keep the token across a version restart.
- [x] **Any website can overwrite the stored token.** (p3) [security] (added 2026-12-12) (done 2026-12-12 15:27) common.js stores any `?token=` without checking it, so a site opening `127.0.0.1:7737/?token=x` replaces the good one (a nuisance, not access). Store it only after it passes a check.
- [x] **One event stream per tab can use up the browser's 6 connections.** (p3) [risk] (added 2026-12-12) (done 2026-12-12 20:09) with all six pages open, other requests wait indefinitely. Close the EventSource while a tab is hidden, or share one stream through a BroadcastChannel.
- [x] **Thumbnail requests share one queue, cached and abandoned ones included.** (p3) [perf] (added 2026-12-12) (done 2026-12-12 20:09) `limited(thumbnail, 2)` (`server.js:62,424-481`) wraps the cached check too, queued jobs run after their client left, and one id can be made twice at once. Serve cached ones before the limiter, skip closed responses, dedupe by id.
- [x] **The web server misses config changes made elsewhere.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 20:09) only the visualizer section is re-read; after a hand edit or a CLI change of `video_loop`, `allow_upscale` or `order`, the pages and `next`/`play` disagree with the daemon. Watch the config file and `reloadSection` the changed sections.
- [x] **An SSH tunnel on another local port is refused.** (p3) [docs] (added 2026-12-12) (done 2026-12-12 15:27) `allowedHosts(port)` (`src/web/auth.js:27-37`) takes only the server's port in Host, so `ssh -L 8000:127.0.0.1:7737` gets 403 though web.md suggests a tunnel. Say the port must match, or a loopback-only `web.allowed_hosts`.
- [x] **One failed download poll ends the Search page's progress.** (p3) [bug] (added 2026-12-12) (done 2026-12-12 15:20) `share/web/search.js:86-90` stops polling and re-enables Download while the job runs, and the next click gets 409. Keep polling on a failed poll.
- [x] **A History view in the web interface.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:49) `GET /api/history` from the `plays` table: each monitor's recent plays with thumbnails, time shown and rating, with rate and play-again buttons.
- [x] **Keyboard shortcuts on the Now and Library pages.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:50) the menu's keys (n/p, 1-3, s, u) for the focused card and the details dialog; after the Now page's item-id check, so a fast key cannot rate the wrong item.

## Completed

### 1. Existing bugs and tech debt (completed 2026-11-05)

- [x] **CLI crashes on startup: ImportCommand.js is empty.** (p1) [bug] (done 2026-10-21 19:12) Won't fix: superseded by the redesign (option 2, decided 2026-10-21); rewritten in project 5. `src/commands/ImportCommand.js` is 0 bytes, but `src/index.js` imports `{ ImportCommand }` from it.
      ES module linking fails, so every command dies, not just `import`. The 1.1.0 changelog describes
      an implemented import command, so the file was likely lost; rewrite it (see project 5) or recover it.
- [x] **addVideo/addImage insert into renamed tables.** (p1) [bug] (done 2026-10-21 19:12) Won't fix: superseded by the redesign (option 2, decided 2026-10-21); tables replaced by the new schema in project 2. `src/database/DatabaseManager.js:139,166` still use `INSERT INTO videos` / `INSERT INTO images`.
      The tables were renamed to `pexel_videos` / `pexel_images` in 1.1.1, so every new search result fails to save.
      `addVideo` also lists a removed `ratings` column (13 columns, 12 values). Fix the SQL and add tests that insert.
- [x] **undo leaves the rating in the database.** (p2) [bug] (done 2026-10-21 19:12) Won't fix: superseded by the redesign (option 2, decided 2026-10-21); rating commands reworked in project 3; the new undo must delete the rating row. `src/commands/RatingCommand.js:119-122` moves the file back but only comments that the rating should be removed.
      Stats and `--rated` lists stay wrong after undo. Add `DatabaseManager.removeRating()` and call it.
- [x] **Filename-to-id parsing breaks on dotted names.** (p2) [bug] (done 2026-10-21 19:12) Won't fix: superseded by the redesign (option 2, decided 2026-10-21); the current file comes from mpv in project 3, so filename parsing goes away. `src/commands/HookCommand.js:89` uses `basename.split('.')[0]`.
      A file like `ocean.waves.4k.mp4` resolves to `ocean`. Use `path.parse(name).name`.
- [x] **Hard-coded CLI version.** (p3) [bug] (done 2026-10-21 19:12) `src/index.js` passes `.version('1.0.0')` while `package.json` is 1.1.1. Now read from `package.json`.
- [x] **Startup requires every hook and the API key for all commands.** (p2) [refactor] (done 2026-10-21 19:12) `validateConfig()` in `src/index.js` exited if any hook or `api_key` was missing, even for `list` or `stats`.
      Removed with the hooks; ported commands must check the credentials they need (e.g. the Pexels source checks its own key).
- [x] **No tests for commands.** (p2) [test] (done 2026-10-27 14:46) Search, download, rating, import, removal, lists and stats have command tests;
      CLI subprocess tests cover registration, offline operation and failing exit codes. Real mpv tests cover rating and playback transitions.
- [x] **Changelog lives in docs/specs.** (p3) [docs] (done 2026-10-27 15:14) `docs/specs/changelog.md` duplicates the new root `CHANGELOG.md` and embeds prompts. Removed; the root `CHANGELOG.md` already summarizes 1.0.0 to 1.1.1.
- [x] **No version tags.** (p3) [chore] (done 2026-10-27 14:46) Releases 1.0.0 to 1.1.1 exist only in docs; every release from v2.0.0 on has an annotated `vX.Y.Z` tag.
- [x] **Stale .claude/preferences.json.** (p3) [chore] (done 2026-10-27 15:14) Untracked generated file still names `pexels-cli` and describes jest/eslint/prettier setups the repo does not use.
      Agents may read it as project guidance that contradicts `AGENTS.md`. Deleted and added to `.gitignore` in case the tool regenerates it.
- [x] **GETTING_STARTED.md describes one machine.** (p3) [docs] (done 2026-10-27 15:14) It records a 2026-10-23 check of this machine's tools and test count, which goes stale and means nothing on another checkout.
      Replaced with a prerequisites list and a `command -v` check; limitations updated for purge, missing files and health checks.
- [x] **No self-check command.** (p3) [feature] (done 2026-10-31 03:17) A `backdrop doctor` could report missing tools, X11 availability, config errors,
      a stale `state.json`, and library rows whose files are missing (the daemon only drops those from playlists).
      Done in 2.32.0: `backdrop doctor` (`src/commands/DoctorCommand.js`), read-only, `--json`, `--visualizer`; also a daemon
      behind the CLI's version and processes a crash left (`findOrphans`). On this machine it found the daemon a
      version behind after a bump.
- [x] **Config is validated lazily.** (p3) [refactor] (done 2026-10-31 03:17) Values are checked where they are used (`trash_days` at purge, `output.*` at startup), so a typo like
      `image_duration: 5m` only fails inside mpv. Validate the whole config in `ConfigManager.normalize()` with messages naming the key, and test each section.
      Done in 2.30.0: `src/config/schema.js` checks every key outside the visualizer section when the config loads and
      fails with every problem listed (tolerant for `backdrop doctor`); durations take 90/90s/5m/1h. The checks that
      were spread over Playlist, notify, purge, workspace and MenuCommand call it. A bad visualizer section stays a
      warning, as the daemon already ran without it.
- [x] **Unknown config keys are ignored silently.** (p2) [bug] (done 2026-10-31 01:24) A `visualization:` section (meant as `visualizer:`) was
      accepted without a word on 2026-10-30, so the visualizer stayed off with nothing in the log or `status`. The
      visualizer section rejects unknown keys since 2.24.0/2.25.0; top-level sections and the other sections still do
      not. Warn on unknown keys in `ConfigManager.loadConfig()`, naming the closest known key (as `closestQueries` does
      for queries), from the CLI and in the daemon log. Part of the lazy-validation item above.
      Done in 2.26.0: `unknownKeys()` checks the file against the defaults (visualizer excepted); warnings on stderr,
      in `status` and `status --json`, the daemon log, and a notification for each one a save adds.
- [x] **axios has known vulnerabilities.** (p1) [chore] (done 2026-10-31 01:24) `npm audit` (2026-10-30) reports high-severity advisories for
      axios 1.0.0-1.19.0 (DoS, SSRF through NO_PROXY, prototype pollution) and, through it, critical `form-data`
      4.0.0-4.0.5 and moderate `follow-redirects` <=1.15.11; the Pexels adapter uses it for every API call and download.
      1.21.0 is in range (`npm update axios`), then run the source tests and one live `search-images`.
      A recheck on 2026-10-31 found 15 advisories in all: runtime `yaml` 2.8.0 (deep nesting stack overflow, 2.9.1
      fixes it) and `tmp` through `inquirer` 8.2.6 (8.2.7 fixes it) are also in range; dev-only `serialize-javascript`
      needs mocha 12 (see the dependencies item). The `package.json` floors (`axios ^1.6.2`, `yaml ^2.3.4`) still
      admit vulnerable versions; raise them with the fix.
      Fixed in 2.25.1: `npm audit fix` and raised floors; only the mocha chain (dev) remains. A live `search-images`
      ran clean on axios 1.21.0.
- [x] **An empty config section crashes every command.** (p2) [bug] (done 2026-10-31 01:42) A section with all its keys commented out,
      e.g. `library:` alone, parses as null; `deepMerge` replaces the defaults with it and `normalize()` fails on
      `config.library.import_dirs` ("Failed to load config: Cannot read properties of null"), so even `stats` exits.
      Treat a null section as empty in `deepMerge`/`loadConfig` and test each section; part of the lazy-validation item.
      Fixed in 2.26.2: a null over a mapping default keeps its defaults, over a list default is an empty list.
- [x] **Subprocess and mpv tests fail under heavy load.** (p3) [test] (done 2026-10-31 13:47) `test/display/mpv.integration.test.js` failed once
      during a full `npm test` on 2026-10-30 and passed three runs alone. Its fixed waits likely race a busy machine;
      replace them with polling on mpv properties. On 2026-10-31, at a load average of 17, `test/commands/cli.test.js`
      ("runs offline commands ...") hit its 15 s timeout twice: each `node src/index.js` took about 1.8 s instead of
      0.3 s, and the test runs many. Give subprocess-heavy tests a timeout scaled to the number of runs, or run the
      commands in one process where they need no isolation.
      Done in 2.33.0: the mpv test already polled (no fixed waits were left); `waitFor` now allows 15 s (the
      video-duration check 10 s) under a 30 s suite timeout. `cli.test.js` starts each test at 5 s and every `run()`
      adds 5 s to it (Mocha reads the timeout when a synchronous test ends, so the budget scales with the runs).
- [x] **inquirer is six majors behind.** (p3) [chore] (done 2026-10-31 13:47) Left from the dependency upgrade (2026-10-31: `npm outdated` shows
      only inquirer 8.2.7 vs 14, and fs-extra and winston minor releases in range). Originally: commander 11 (15 current),
      inquirer 8 (14, ESM-only with a new prompt API, used by the interactive lists), mocha 10 (12), chai 4 (6, ESM-only),
      sinon 17 (22). None is urgent; upgrade commander and the test stack together in one change, inquirer separately
      since its API changed.
      2.26.1 moved commander to 15 and the test stack to mocha 12, chai 6 and sinon 22 with no test changes; left:
      inquirer 14 (`ListCommand`, `SearchCommand`), and mocha 12's own moderate `minimatch` advisory (upstream).
      inquirer 14 is ESM-only with a new prompt API (`@inquirer/prompts`); both commands take `prompt` as an injected
      option, so the change is contained there.
      Done in 2.33.0: `inquirer` replaced by `@inquirer/prompts` 8 (what inquirer 14 wraps); `src/utils/prompts.js`
      `ask()` turns Ctrl-C (`ExitPromptError`) into null, which `list --interactive` treats as Exit and `search-*`
      as a quiet stop. The commands take `select` / `input` instead of `prompt`.
- [x] **Daemon.js has grown to about 1040 lines.** (p2) [refactor] (done 2026-10-31 12:57) It holds playback supervision, hotplug, health checks,
      CPU sampling, imports, purge, control requests, durations, the config watcher and live settings (2.31.0), the
      wallpaper sampling for visualizer colors (2.27.0), crash cleanup and the visualizer glue; it grew by about 180
      lines on 2026-10-31 alone. Move the control-request handling and durations (`applyControl`, `applyDurations`,
      `setWallpaper`), the config watcher and live settings (`watchConfig`, `applyConfigChange`, `applySettings`,
      `LIVE_SETTINGS`) and the color sampling (`colorsFor`, `sampleScreen`) into their own modules with the daemon passed
      in, as `VisualizerManager` already is, so each can be tested without starting a daemon. Raised to p2: every
      new daemon feature lands here.
      Done in 2.32.3: `src/display/daemon/` holds `ControlRequests`, `ConfigChanges` (with `LIVE_SETTINGS`),
      `WallpaperColors` and `Health`, each given the daemon; its state stays on the daemon and its methods forward, so no
      test changed. `Daemon.js` is about 790 lines. The move dropped the `modeOfKind` import in `Health.js` (a decoder
      test caught it); checked live after.
- [x] **No CI.** (p3) [chore] (done 2026-11-05 15:54) Nothing runs `npm test` on push. Add a GitHub Actions workflow on Node 22.13 and current Node, installing mpv and ffmpeg so the
      integration tests run instead of being skipped. Since 2.27.1 and 2.29.1 the rofi and stacking tests also need Xvfb,
      rofi, xdotool, ImageMagick and xwinwrap (not packaged on Ubuntu; build it in the workflow or keep that test local).
      `.github/workflows/test.yml` is written, keeping the stacking test local; its first run (2.50.2) found the sqlite warning on Node 22.13 and a timing failure in an Importer test, and 2.50.3's branch run passed on both Node versions.
- [x] **ConfigManager.save() would wipe the config's comments.** (p3) [refactor] (done 2026-10-31 13:47) `save()` writes `YAML.stringify(userConfig)`,
      dropping every comment and the user's layout (the commented reference in a hand-kept config). Nothing calls it today
      (`setInFile` / `spliceYaml`, 2.28.0, is the safe path). Remove it, or make it write through `spliceYaml` per changed
      key, before something starts using it.
      Done in 2.33.0: removed with its two tests; `setInFile` is the only writer of an existing config.
- [x] **Tests could act on the running daemon.** (p1) [test] (done 2026-10-30 15:30) `makeConfig()` left `paths.runtime` at the real
      `$XDG_RUNTIME_DIR/backdrop`, so tests read the live `state.json` (the mpv integration test only passed through it)
      and could write beside it. Fixed: `makeConfig()` points it at a missing directory; tests that need state set their own.
- [x] **Tests default to the real data and cache paths.** (p2) [test] (done 2026-10-31 01:42) `makeConfig()` still leaves `paths.data`,
      `paths.thumbnails`, `paths.logfile` and the media folders at their XDG defaults; a test that forgets to override
      one writes into the user's library. Point every `paths.*` at a per-run temp directory in `makeConfig()`.
      Fixed in 2.26.3: `test/helpers/setup.js` points every XDG variable at one temp directory for the run and
      removes it afterwards; `test/helpers/isolation.test.js` checks every default path lands inside it.
- [x] **Stray pexels.log.** (p3) [chore] (done 2026-10-28 20:35) A 0-byte `pexels.log` from pexels-cli sits in the repo root (ignored by `*.log`). Deleted.
- [x] **A killed `visualizer check` leaves its visualizers running.** (p3) [bug] (done 2026-11-05 15:25) It starts them detached and stops them at the end, so killing it midway (a `timeout`, Ctrl-C) leaves GLava and
      sleeve in 1x1 windows, with their `bd-vcheck-*` directory. Happened on 2026-11-05 with 19 of them. Done: it stops them and removes the directory on SIGINT and SIGTERM. A SIGKILL or crash still leaves them.
- [x] **Ad-hoc mpv probes leave orphaned players.** (p3) [chore] (done 2026-11-05 15:25) Four headless `mpv --no-config --vo=null --idle=yes`
      processes (about 35 MB each) ran for 7+ hours, adopted by init, with sockets under `/run/user/1000/bdh.*` and a
      Claude scratchpad. They came from one-off `hook.mjs` probes in Claude session 7383774a (2026-11-03), which ran
      `D=$(mktemp -d .../bdh.XXXX); node hook.mjs $D ...; rm -rf $D`: that removed the socket directory but never stopped
      the mpv it had started. The daemon is not affected (it spawns players in their own process group and `killGroup`s
      them on stop). Fix: give probes and real-mpv tests a shared helper that starts mpv and kills it on exit
      (`trap 'kill $pid' EXIT` in shell, an `after()` / `process.on('exit')` kill in node). Clear the current ones with
      `pkill -f 'mpv --no-config --vo=null --idle=yes'`. Done: `startMpv` in `test/helpers/mpv.js`, the shell form in `AGENTS.md`, and the four running were ended on 2026-11-05.

### 2. Rename to backdrop (completed 2026-11-05)

- [x] **Rename project and repo to backdrop.** (p1) [chore] (done 2026-10-21 19:12) Package, bin, CLI name, README, CLAUDE.md and specs renamed; GitHub repo renamed to `njhoffman/backdrop` and origin updated.
      `SETUP_GUIDE.md` removed; the old spec is kept as `docs/specs/legacy-pexels-cli.md`. Breaking change, so this ships as 2.0.0.
- [x] **Move the local checkout.** (p2) [chore] (done 2026-10-21 22:20) Moved to `~/ghq/github.com/njhoffman/backdrop`; `~/git/backdrop` symlink replaces `~/git/pexels-cli`.
- [x] **Decouple config and paths from Pexels.** (p1) [refactor] (done 2026-10-21 19:12) Move `~/.config/pexels.yaml` to `~/.config/backdrop/config.yaml` and `~/.local/share/pexels`, `~/.cache/pexels` to `backdrop`.
      Put source credentials under a `sources:` map (`sources.pexels.api_key`, `sources.unsplash.access_key`), keep `PEXELS_API` as a fallback.
      Done: XDG paths (`paths` not written to the file), `sources`/`library`/`display`/`screensaver` sections; see `docs/specs/config.md`.
- [x] **Source-neutral database schema.** (p1) [refactor] (done 2026-10-21 19:12) `media`, `ratings`, `searches`, `search_results`, `sequences` on built-in `node:sqlite`; see `docs/specs/database.md`.
      No data migration: backdrop starts with an empty database (decided 2026-10-21).
- [x] **Port old commands onto the new layer.** (p1) [refactor] (done 2026-10-27 14:46) Search/Download, List, Stats and Rating use the new schema
      and are registered alongside Import and Display. HookCommand is removed; `go-next` uses mpv IPC.
      Lists default to text with optional interactive rating/M3U export; stats work offline. See `docs/specs/sources.md`.
- [x] **Trash purge.** (p2) [feature] (done 2026-10-27 15:13) `backdrop purge [--dry-run]` and the daemon (at start and every 24h) delete trash files older than `library.trash_days` (0 disables).
      Rows and ratings stay with a null path so searches do not resurrect the item; only files inside `trash/` are touched.
- [x] **Unknown commands exit 0 silently.** (p3) [bug] (done 2026-10-21 22:20) Fixed once display commands were registered. With no subcommands registered, `backdrop bogus` prints nothing and exits 0.
      Commander rejects unknown subcommands once any are registered; add a test for this when the first command is ported.

### 6. Resolution-aware quality filter (completed 2026-11-05)

- [x] **Never upscale.** (p1) [feature] (done 2026-10-27 14:46) Search/download and playback filter against configured xrandr monitors;
      `--resolution WIDTHxHEIGHT` supports headless source commands. `display.allow_upscale` is the explicit override.
- [x] **Pick the best download variant.** (p2) [perf] (done 2026-10-27 14:46) Download the smallest variant by pixel area that meets all target
      monitor dimensions and the library minimum.
- [x] **Store measured dimensions.** (p2) [feature] (done 2026-10-27 14:46) Download/import probe real dimensions, kind and duration with ffprobe;
      a later source search preserves measurements for files already downloaded.

- [x] **Upgrade downloads for larger monitors.** (p3) [feature] (done 2026-10-27 17:55) Downloads are sized for the largest monitor at download time and never refetched, so a later, larger monitor skips them.
      Add e.g. `backdrop download --upgrade`: for kept remote items below the current target, pick a larger stored variant, replace the file atomically and keep ratings, speed and history. Local imports cannot be upgraded.
      Done: `download --upgrade` sets the old file aside until the database commits, and refreshes playlists afterwards.

### 10. Web interface (completed 2026-11-27)

- [x] **Design the web interface.** (p2) [docs] (done 2026-11-07 21:43) Write `docs/specs/web.md` before any code: a `backdrop web` command serving on 127.0.0.1 only, the server (`node:http` with no framework, or a small one such as fastify),
      the front end (plain HTML with a little vanilla JS or htmx, versus a bundled SPA, which the project has no build step for), live updates (server-sent events from `state.json` changes), and
      authentication (a random token in the URL or a cookie, since any local program can reach a localhost port). List which commands it covers in its first version.
      Done: `docs/specs/web.md`. Its own `backdrop web` process on `node:http`, vanilla JS with no build, server-sent events, a token with Host and Origin checks, port 7737 with a free-port fallback; no autostart, video previews or `remove` in the first version.
- [x] **Move command logic into services.** (p2) [refactor] (done 2026-11-07 21:54) The first step of the web interface (`docs/specs/web.md`, D6): rating (rate, skip, undo, advance) and display (playing item, mode, durations,
      parts on and off) move into `src/services/`, returning data; `RatingCommand`, `DisplayCommand` and `MenuCommand` call them and print. No behavior change: the existing tests pass unchanged.
      Done: `RatingService` and `DisplayService`; the commands print their results and the menu calls them directly. The existing tests passed unchanged, plus service tests of the returned data.
- [x] **The menu drops playlist warnings.** (p3) [bug] (done 2026-11-14 01:57) A rating from the menu whose playlist update fails returns the warning (`RatingService` `warnings`), which the menu discards, as it discarded the printed one before. Show it with `notifyError`, as the menu does for errors (`MenuCommand.attempt`).
      Done (2.82.0): `done` passes `warnings` on and `attempt` notifies them, and those of `error.done` on a failure after the rating.
- [x] **Now playing and monitor controls.** (p2) [feature] (done 2026-11-07 22:02) Per monitor: the playing item with its thumbnail (`paths.thumbnails`), next/prev, mode, wallpaper and visualizer on/off, keep 1-3/skip/undo,
      speed, dim and bounce, and the image and video durations, through `DisplayControl` and `RatingCommand` as the menu does (`src/commands/MenuCommand.js`).
      Done: `backdrop web` (2.54.0), with live updates; seen working against the daemon on 2026-11-07. Not yet: next's filters from the page, which come with the library browser.
- [x] **The durations' Reset also drops next's filters.** (p3) [feature] (done 2026-11-07 23:16) `POST /api/durations { clear: true }` is `next --clear`, the only way `nextFilters.js` drops stored durations, so it clears `--query`/`--tag` too.
      Add a way to drop only the durations (`resolveNextFilters` with a `clearDurations` option), and use it from the page.
      Done (2.60.0): `resolveNextFilters` takes `clearDurations`, and the page's Reset sends `{ reset: true }`; `{ clear: true }` still does what `next --clear` does.
- [x] **`status` and `doctor` do not know about `backdrop web`.** (p3) [feature] (done 2026-11-07 23:06) `web.json` records the running server, as the spec intends for them; `status` could print its address (without the token unless asked) and `doctor` find a stale `web.json` whose process is gone.
      Done (2.59.0): `status` shows the address without the token, and `status --json` has `web`; `doctor` is left alone, since a stale `web.json` is ignored and replaced by the next `backdrop web` (`src/web/info.js`).
- [x] **Library browser.** (p2) [feature] (done 2026-11-07 22:24) A grid of thumbnails with the list commands' filters (kind, status, rating, `--query`/`--tag`/`--keywords` through `src/library/match.js`), each item's details as in `docs/specs/json.md`,
      rating and per-item speed/dim/bounce, and "play next" (`queueMatching`). Thumbnails for items never played need making on demand (`thumbnailFor`), which is slow for a large page: page it.
      Done (2.55.0): the Library page, 48 items a page, thumbnails made two at a time as they come into view, a dialog to rate, adjust and play an item on a monitor, and "play next matching" with the page's filters.
- [x] **The library sorts only by id and size.** (p3) [feature] (done 2026-11-07 23:16) `LibraryService.list` sorts newest, oldest or largest in JavaScript after `findMedia`; sorting by rating, playback cost or last played needs those in the query (`findMedia` has no ORDER BY options or OFFSET), which also stops loading every match for each page once the library grows past a few thousand items.
      Done (2.60.0): `findMedia` takes `order` (`MEDIA_ORDERS`: newest, oldest, largest, rating, played, cost) and `offset`, and `countMedia` counts, so a page reads only its rows; the page offers the new orders.
- [x] **Visualizer presets editor.** (p2) [feature] (done 2026-11-07 22:37) The built-in and config presets (`src/visualizer/presets.js`, `presetsOf`), each instance's look with live changes (`visualizer_set` control requests),
      reset, and save as a preset (`ConfigManager.setInFile`, which keeps comments), covering what the visualizer menu does plus the settings it has no room for.
      Done (2.56.0): the Visualizer page, on `VisualizerService`, which the menu now shares: on/off, preset, reset, save as preset (409 and a confirm for an existing name), and per instance module or sleeve's now/panel/lyrics, amplify, opacity, position and colors with color pickers and swatches.
- [x] **Presets cannot be deleted or renamed.** (p3) [feature] (done 2026-11-07 23:16) Neither the menu nor the Visualizer page can drop a saved preset; it takes an edit of the file. `ConfigManager.removeInFile` (2.58.0) can now remove the key: add a delete on the page and the menu (with a confirm, refusing the active preset or a built-in one).
      Done for deleting (2.60.0): `VisualizerService.deletePreset` (refusing built-in presets and the one in use), a Delete on the page and `x` in the menu's preset list. Renaming is still a save under the new name and a delete.
- [x] **The Visualizer page edits only the menu's settings.** (p3) [feature] (done 2026-11-07 23:16) Settings such as `placement.size`/`margin`, `palette.min_contrast`, the radial and circle shapes or sleeve's `veil` have no control yet; a generic field per instance key (from `INSTANCE_KEYS` and each module's options) would cover them without a hand-made control each.
      Done (2.60.0): each instance has an Advanced box taking any change as YAML, checked like the controls (`changeYaml`), with its settings now shown beside it.
- [x] **Config editor.** (p3) [feature] (done 2026-11-07 22:58) Forms for the display, library, load and screensaver sections, checked with `validateConfig` (`src/config/schema.js`) before `setInFile` writes them; the daemon's config watch applies them,
      and settings that need a restart (`LIVE_SETTINGS` in `daemon/ConfigChanges.js`) are marked as such.
      Done (2.58.0): the Config page on `ConfigService`, every setting but the visualizer's with its control from the checks' info, default, "set in the file" and when it applies; saved together, checked with the whole config; Reset removes the key (`removeInFile`); the API key is write-only.
- [x] **The Config page edits only the settings the checks know.** (p3) [feature] (done 2026-11-07 23:16) `screensaver.streams` (a list of mappings) shows read-only, and sources other than Pexels or keys the checks lack are not listed. A YAML field for such values, checked by parsing, would cover them.
      Done for lists of mappings (2.60.0): `screensaver.streams` is edited as YAML, parsed by the server. Sources other than Pexels are still not listed; none has an adapter yet.
- [x] **Stats and status pages.** (p3) [feature] (done 2026-11-07 23:06) What `status`, `stats` and `doctor` print: playback cost by kind and decoder, load level, screensaver, and the bounce cache once it reports its size.
      Done (2.59.0): the Status page, from `StatsService` (which also gives `stats --json`), `DoctorCommand.check()` on request, and the snapshot's daemon, load and screensaver state.
- [x] **Run it as a service.** (p3) [chore] (done 2026-11-07 23:06) A `systemd` user unit for `backdrop web` (`SystemdCommand`), or the daemon serving it itself behind a config switch; decide in the design.
      Done (2.59.0): `backdrop systemd --web` prints `backdrop-web.service`; `backdrop web --open` opens the running server's page.
- [x] **Tests for the web interface.** (p3) [test] (done 2026-11-07 23:16) Request handlers driven with the fakes the command tests use (`test/helpers/fakes.js`), so routine runs stay offline, and one optional browser test skipped
      when no headless browser is installed, like the rofi and Xvfb integration tests.
      Done: route tests (`test/web/server.test.js`) and `test/web/pages.browser.test.js`, every page in headless Chrome through `playwright-core` (2.60.0), skipped without a browser.
