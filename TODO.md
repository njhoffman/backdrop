# TODO

Roadmap for turning pexels-cli into **backdrop**: a source-agnostic wallpaper and screensaver
manager that displays everything through mpv IPC sockets. Section 1 covers bugs found while
surveying the current code; the remaining sections are the planned redesign, roughly in
dependency order.

Reviewed: 2027-01-01

Categories: risk cleanup contract security ux robustness

## 3. Display engine on mpv sockets

- [ ] **Judge smoothed videos by eye.** (p2) [test] (added 2026-11-08) The copies' frame counts and joins are checked, but nobody has watched one at speed 0.5 on the desktop, nor compared it with the blending, which mpv times against a display clock it measures badly through xwinwrap. If RIFE's artifacts show on fast motion, try the `rife-v4` model or a lower `smooth_fps`.
- [ ] **RIFE is slow on integrated graphics.** (p3) [perf] (added 2026-11-08) Now on the CPU by default (2.79.0), about five times slower again. About one 1080p frame a second on the Iris Xe, so a 20 s clip at 0.5 takes about 30 minutes and the 39 slowed videos about a day. Try `-j` thread counts (load:proc:save), RIFE's half-resolution flow for 4K-sourced copies (`-u` off, `-x`), or the smaller `rife-v4` model, timing each on the same clip.
      Tried `-j` on 2026-11-08 (6 frames of 2560x1440 to 16, factor 3, the daemon paused, three rounds): `1:2:2` (the default), `1:1:2`, `2:2:2`, `2:4:4` and `4:8:4` all took 23.6-25.6 s, the spread within a round. RIFE is bound by the GPU, so threads change nothing; left at the default. What remains is the work itself: the smaller model, or fewer pixels.
      Tried the models on 2026-11-08 (same frames, daemon paused): rife-v4.6 26.0 s, v4.6 with `-u` 24.6 s, rife-v4 23.1 s, within the noise; one frame alone takes 7.5 s, about 5 s of it loading the model. v2/v3 only double the frames, and the lite models of the TNTwise fork are trimmed newer models, no lighter than v4.6. What helped: a 30 fps target (2.65.0), half the frames for a 0.5 video; #153 (0.3x of 25 fps) took 13.2 min at 30 against about 26 at 60.
      2026-11-27, the same 6 frames of 2560x1440 to 16 with rife-v4.6 on minerva (RIFE 20221029 installed at
      `display.smooth_rife`, which was missing there): GTX 960 with `-j 1:1:1` 9.7-10.9 s, with the default `-j`
      8.1-8.7 s, the 12-core CPU 74-78 s (beside an unrelated x265 encode). So minerva's GPU is about 2.4 times
      Charon's iGPU and 7 times its own CPU. 3.6.0 adds per-machine settings (`hosts` in the config), which let the
      shared file give minerva `smooth_gpu: 0` and charon `offload.hosts: [minerva]`; Charon's smoothing then runs on
      minerva's GPU and never on its own. Open until a smoothed copy has come back to charon that way.
- [ ] **Judge the bounce seam by eye.** (p2) [test] (added 2026-11-07) mpv sets up the decoder again where the video meets its reversed copy. On the desktop (2026-11-07, 2732x1440 at 24 fps, VAAPI) no frame dropped at the seam or the loop,
      but nobody has watched for a visible hitch, nor tried 4K at 60 fps or software decoding. If it shows, encode the copy to match the original's codec settings, or try `--demuxer-cache-wait`/a larger `--demuxer-readahead-secs`.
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
- [x] **An mpv that dies while starting gets two owners, or a 10-minute black screen.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 15:47) `handleExit` restarts a screen without checking that its own `startScreen` is still running.
      `src/display/Daemon.js:956` (startScreen), `:717` (startWallpaper), `:1487` (handleExit). Dying before its
      socket opens: the old `connect` polls the same path while a second mpv starts there after 1 s, so both
      starts attach to it, load the playlist and record plays twice; if the old connect fails instead, the catch
      stops `this.screens.get(name)`, the new healthy screen. Dying after the connect: the catch drops the
      screen and waits 10 minutes, skipping the five-restart budget. Both reproduced with fakes (2026-12-31).
      Perhaps related to the hotplug item above, without evidence. Fix: abort the connect when the child exits
      or the screen is replaced, clean up only the screen this start made, send a death during a start through
      the restart budget. Tests: exit during `connect`, exit during `observeProperty`, a screen replaced while
      the old connect fails.
- [x] **A preset of streams loses every stream after a network outage.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 15:50) Any load error removes the entry for good, so with the network down each stream goes and the monitor stays black.
      `Daemon.js:1432` (onLoadFailed); `syncScreenPlaylist` returns early for streams and the health check does
      not look for an empty playlist, so nothing loads them again. Traced; with real mpv a refused URL gives
      end-file error in 2-4 s. Fix: keep a stream list and reload it after a growing delay, playing the library
      meanwhile. Test: every stream fails, the library plays, the streams return.
- [x] **start --wallpaper does nothing for a given-up monitor.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 15:47) The notification for a given-up monitor recommends it, but `setWallpaper` returns early since the wallpaper is already on.
      `src/display/daemon/ControlRequests.js:173`, the notice at `Daemon.js:1510`; the CLI reports success.
      Reproduced (no spawn). The done item "A given-up monitor cannot come back without a full restart" lists
      this route as working. Fix: with it already on, still start the monitors that have no screen; or name
      `backdrop retry` in the notice. Test: give up, send `{ wallpaper: true }`.
- [x] **A hung mpv delays every stop by 15 s.** (p2) [risk] (added 2026-12-31) (done 2026-12-31 15:47) `stopScreen` waits for `quit` with the client's 15 s timeout before it signals the process group.
      `Daemon.js:1806`. `backdrop stop`, a hotplug, a hiding preset and load shedding all wait; the last three
      hold the daemon queue, so CLI requests time out too. The crash path allows only 5 s, then exits leaving
      that wallpaper running. Reproduced with a socket that never answers (SIGTERM at 15.0 s). Fix: give `quit`
      0.5-1 s, then signal. Test: a client whose `quit` never settles.
- [x] **Deleting a cached copy drops the video instead of playing the original.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 15:50) Playlist entries hold `edl://` URLs; if the bounce or smooth cache is cleaned under the daemon, each such entry fails and is removed.
      `Daemon.js:1432`, `src/display/Playlist.js:518`. The library file is fine, but the item stays out until
      the playlist is loaded or synced again. The gap between removing a copy and `swap` in `Bounce.prune` and
      `Smooth.prune` can do the same. mpv's failure on an EDL with a missing part reproduced, the drop traced.
      Fix: when a failed EDL entry's `entryPath` exists, put the plain file in its place and queue the copy
      again. Test: end-file error on an EDL whose original exists.
- [x] **While spanning, every monitor gets colors from the whole wallpaper.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 15:53) The sample covers the span, but `stripPixels` is given the real monitor, so the full picture is scaled onto each.
      `src/display/daemon/WallpaperColors.js:53-109`, `:129-157`. A half black, half white picture gives both
      monitors `#808080` (reproduced). Affects visualizer colors, the veil and overlay colors; ffmpeg also runs
      once per monitor for the same picture, and `onContrast` (`Daemon.js:1189`) asks for overlays on "span", so
      state.json misses a dim. Fix: pass the shown screen's monitor, sample once per screen, use
      `shownOn(screen)`. Test: the two-tone picture.
- [x] **Rating, mode and playlist reloads lose a preset's image duration.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 15:53) `DisplayControl.imageDuration()` reads only the `next` duration or the config, never the wallpaper preset's.
      `src/display/DisplayControl.js:358`; keeping an inbox image calls `refreshMedia`
      (`src/services/RatingService.js:146`), which set 300 where the preset asked for 900 (reproduced). Fix:
      resolve it per monitor in the daemon's order: preset, `next`, config. Test: `refreshMedia`, `mode` and
      `playlist` with such a preset.
- [x] **Enabling power in a running daemon reads the battery once.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 15:53) With `power.enabled: false` at start no timer is made, so after turning it on, unplugging does nothing until a restart.
      `Daemon.js:530`, `:1275`, the power branch of `src/display/daemon/ConfigChanges.js`. Reproduced. Fix: keep
      the timer and set it again in `power.reconfigure()`, which makes `poll_seconds` live too. Test: enable
      live, change the fake reading, expect a hold.
- [x] **Time asleep counts as time played.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 15:53) Play time and the load and idle windows use the wall clock, and `checkClock` corrects only the schedule, dims and tints.
      `Daemon.js:1209`, `:1264` (recordPlay), `:1396`, `src/display/IdleGate.js:75`,
      `src/display/LoadGovernor.js`. After an 8 h suspend, history records 28,800 s for one item (reproduced);
      traced: a hang forgotten as a clean play, a speed change ending the video at once, the idle gate opening
      on its first reading. Fix: move these marks forward by the jump in `checkClock`, or use `monotonic`.
- [x] **A slow stream can be killed as "drew no frame".** (p3) [risk] (added 2026-12-31) (done 2026-12-31 15:50) A `path` with no video output 15 s after the start is a kill, and mpv sets `path` before a stream answers.
      `Daemon.js:1040-1084`. Plausible: seen with a server that never answers, not timed with a real yt-dlp
      lookup. Fix: 60 s for `screen.stream`, or wait for `file-loaded`. Test: a stream not configured at 15 s is
      left alone.
- [x] **After a duration change the item playing cuts instead of fading.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 16:10) `applyLimits` gets `elapsed` but no position, so the fade is timed from the start of the item.
      `Daemon.js:1404`, `ControlRequests.applyDurations`, `Playlist.js` `plannedPlay`; needs `display.fade_ms`.
      40 s into a 60 s play the fade was set 60 s ahead, not 20 (reproduced). Fix: subtract `elapsed` when no
      position is given. Test: that case.
- [x] **A library folder that goes away for a moment leaves the monitor black.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 22:51) Every load error drops that entry (`onLoadFailed`), so an unmounted disk empties the playlist and nothing reloads it when it is back; streams have `StreamRetry`, files do not. Notify once and reload on a backoff.
- [x] **One passing encode failure loses hours of chunks and rules the item out.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 22:51) A RIFE crash, a full disk or a killed ffmpeg deletes every finished chunk and starts over with x264 (`smooth.js`, `reverse.js`), then the item stays in `failed` until a daemon restart. 33 RIFE failures over 18 items since 2026-12-10, most fine on a later try. Keep the chunks, retry the chunk, expire `failed`, and hold the queue on a full disk.
- [x] **The log hides why an encode failed.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 22:51) Only the first line of the error is kept, which is the command itself; RIFE's own last line, exit code and signal are dropped, in `smooth.js`, `reverse.js` and `worker.js`.
- [x] **Smoothing and reversing run on battery.** (p2) [improvement] (added 2026-12-31) (done 2026-12-31 22:51) An idle unplugged laptop is when the idle gate opens. Hold local jobs while `power.enabled` and on battery, unless forced.
- [x] **A paused smoothing job for the item playing loses its place.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 22:51) `Smooth.kick` takes it out of `urgent` and `requeue` does not put it back, so with a full cache it is dropped until its next play.
- [x] **The bounce switch ignores a monitor's own video duration.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) `planSwitch` asks `videoDuration()` without the monitor (`daemon/Bounce.js`).
- [x] **A failed state write after an mpv restart stops the daemon.** (p3) [risk] (added 2026-12-31) (done 2026-12-31 23:31) The last `writeState` of `handleExit` has no catch, so a full runtime folder ends every wallpaper.
- [x] **Wallpaper colors go stale when a monitor changes its mode.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) Samples are kept by monitor and item, cropped for the old shape, until the next item. Put the size in the key.
- [x] **A music dim fade recolors at each of its ten steps.** (p3) [perf] (added 2026-12-31) (done 2026-12-31 23:31) About 18 ms a step for a full-screen page, and a log line each. Recolor once, for the contrast it ends at.

## 4. Media sources

- [ ] **Unsplash source.** (p2) [feature] (added 2026-10-21) Official API, images only; requires an access key and attribution/download-tracking per their guidelines.
- [x] **download --upgrade fetches the same wrongly listed file every time.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) `upgradeItem` neither keeps the measured size nor tries the next variant, as `download` does.
- [x] **What a download measured is forgotten.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) Searching again writes the source's listing over corrected sizes, and a video just under `min_duration` is fetched whole on every run.
- [x] **A full disk does not stop a download run.** (p3) [risk] (added 2026-12-31) (done 2026-12-31 23:31) Each remaining item is still requested and fails. Stop as on a 429 and say so once.
- [x] **Interrupted downloads leave .partial files nothing removes.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) Ctrl-C and the sync timeout skip the cleanup, and `doctor` leaves them out on purpose.

## 5. Local library import

- [x] **Pre-calculate average brightness.** (p3) [feature] (added 2026-10-31) (done 2027-01-01 03:27) Each item is measured once (3.141.0: brightness, contrast,
      color, detail, main colors, motion and how uneven it is; `look:` tags for the filters), and wallpapers and projectM presets can be evened out by it
      (3.142.0, `display.even_out`; projectM needs milkglass 0.13).
- [x] **Evening out goes by what a projectM preset drew for the analysis, not by what it draws now.** (p2) [bug] (added 2027-01-01) (done 2027-01-01 03:50) "Serge + cope - the
      drain" is 0.63 bright in `~/.local/share/milkglass/analysis` (made-up music) and about 0.11 on screen with a song, lyrics panel included, so `display.even_out`
      at 100 darkened it to 0.05. Fix: milkglass measures its own frames (a small mipmap of its texture, a few times a second) and eases its level toward a
      target backdrop sends (`even BRIGHTNESS COLOR STRENGTH`), which also follows presets that change with the music; `presetLevel` then only serves
      an older one.
- [ ] **Terminal opacity that follows the wallpaper.** (p3) [feature] (added 2027-01-01) Alacritty could go more opaque over a bright wallpaper, by the item's
      measured brightness (`measures`). Rewriting `picom.conf` opacity rules means a picom reload per change, while `alacritty msg config window.opacity=N` or
      `_NET_WM_WINDOW_OPACITY` (which picom honors) changes it live without touching the file.
- [x] **A purged local import cannot be brought back by importing it again.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 16:14) The item keeps its sha256, so the import only records a duplicate.
      `src/library/Importer.js:253`. When the other machine later keeps it, it is kept here with no file, and
      `fetchKept` leaves local items out. Reproduced; the same for source items was fixed 2026-12-12. Fix: when
      the existing item has no file and is kept, copy the file in and set its path. Decide: should a file named
      on the command line bring back one still skipped (a folder scan should not)?
      Decided 2026-12-31: a file named on the command line does, with the import rating; a folder scan does not.
- [x] **Near-duplicate detection.** (p3) [feature] (added 2026-12-31) (done 2026-12-31 16:24) Only identical bytes count as a duplicate; the same picture at another size, crop or encoding is rated twice.
      Store a small perceptual hash (dHash of one downscaled decode; a few frames for videos) at import,
      download and `rescan`, and list close pairs with `backdrop doctor` or a list filter, keeping the larger.
      Never merge or skip by itself. The decode could be shared with the average brightness item above.
- [x] **Automatic database backups.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 16:17) Ratings exist only in `backdrop.db`, and doctor says "restore the database from a backup" though backdrop makes none.
      The two copies beside the live database were made by hand (`pre-sync-20261212`, `pre-move-20261226`), and
      sync covers ratings, not imports, tags or history. `VACUUM INTO` a dated file before a schema migration
      and weekly from the daemon, the last few kept, checked by doctor. Do "A rating made after restoring a
      backup never reaches the peer" (section 11) with it.
- [x] **Undo takes back an import's own rating instead of your last one.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 22:51) `getLastRating` counts the rating an import gives (`is_default`), so after a skip and a watched import, `undo` un-keeps the imported file and the skip stays.
- [x] **A file whose import failed for a passing reason is never tried again.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 22:51) A full disk marks it `failed`, which `Importer.recheck` ignores, and an ffprobe timeout marks it `unsupported`. Only `import --retry` helps, and nothing says so.

## 7. Screensaver

- [ ] **Idle trigger: try it for real.** (p2) [feature] (added 2026-11-05) Built and off by default (`screensaver.idle`, `idle_minutes`, `max_load`), tested only with fakes. It should also not start over a fullscreen window
      or a video call, and it ends only with Escape like the key does; decide whether input should end an idle start.
- [ ] **Coexist with locker and DPMS.** (p3) [feature] (added 2026-10-21) Decide interaction with the screen locker and monitor sleep, and inhibit during fullscreen apps or media playback.
      Decide with the idle screensaver above: on 2026-11-04 there is no locker or idle tool running here and DPMS is off, so there is nothing to coexist with yet.

## 8. CLI experience and packaging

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
- [x] **The menu gets the printing commands instead of the services.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 14:39) `index.js` builds `MenuCommand` with `DisplayCommand` and `RatingCommand`, so turning a monitor off fails and playlist picks report an error.
      `src/index.js:124-130`; `MenuCommand` expects `DisplayService` and `RatingService` (its defaults,
      `src/commands/MenuCommand.js:1054`). `b` in the monitor picker (`:1508`) and "turn off here" (`:1622`) say
      "this.display.setMonitorOff is not a function"; a playlist tag applies, then notifies "Cannot destructure
      property 'monitors'"; playlist warnings after a rating are lost. Reproduced with a fake rofi. Fix: pass
      the services, sharing one `DisplayControl`. Test: build the menu through index.js's wiring; the unit tests
      stub these methods and pass.
- [x] **mode fails when the target monitor is off or hidden.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 16:10) After `stop -m B`, `backdrop mode image -m B` exits 1 with "The wallpaper is off while the preset hides it".
      `src/services/DisplayService.js:493` looks only at `hiddenWallpapers` for a monitor named with `-m`,
      missing one that is off, and one hidden or off under the pointer; `switchTo` throws before the mode is
      stored. `next -m B` gives the same wrong reason (`src/display/DisplayControl.js:125`). Reproduced for
      `-m`. Fix: resolve the monitor first, take `socket: null` as not showing, set the mode and reload the
      others; give `wallpaperOff` a case naming `backdrop start -m NAME`.
- [x] **restart can stop the daemon and then refuse to start it.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 16:10) `start` checks the visualizer section only when parts are named, which is after `restartDaemon` has sent SIGTERM.
      `src/services/DisplayService.js:170-191`, `:93`. With a mistake in the section and the running parts
      differing from the config (visualizer turned on live with `enabled: false`), restart leaves no wallpaper;
      `just install` runs it. Reproduced with fakes; the systemd path is not affected. Fix: check before `stop`,
      or start without the visualizer and warn. Test: no signal is sent.
- [x] **CI skips the real-daemon tests without saying so.** (p2) [test] (added 2026-12-31) (done 2026-12-31 16:12) hotplug, placement, stacking and milkglass need `xwinwrap`, which the workflow does not install, and the run stays green.
      `.github/workflows/test.yml` names only the stacking test as local, and installs Xephyr for a hotplug test
      that cannot run. The apt step is `continue-on-error`, so a failed mirror also drops the mpv and rofi tests
      silently. Fix: build xwinwrap in the job (cached), install zsh and sqlite3 by name, and a
      `BACKDROP_REQUIRE=mpv,rofi,hotplug,placement` list that turns a skip into a failure. The skip conditions
      are traced; no CI log was read.
- [x] **stop says "Not running" while a daemon is starting.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 18:46) `start` reads `daemon.lock` and says "Still starting"; `stop` does not, exits 0, and the daemon comes up anyway.
      `src/services/DisplayService.js:129`. Reproduced with a held lock and no state.json. Fix: end the lock's
      holder and wait, once SIGTERM is known to be handled at every point of `Daemon.start`. Test: a held lock
      without state.
- [x] **The load-preset menu highlights the wrong preset after the first try.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 18:45) Trying one inserts a `keep` row above the list, but the remembered raw index is restored.
      `src/commands/MenuCommand.js:1269`, `:2925-2960`. After picking `bars` the highlight is on `subtle`, so
      Enter to keep it tries `subtle`. Reproduced. Fix: set `menu.selected` from the preset's index plus the
      offset. Test: the entry selected after the first try.
- [x] **Completion does not offer preset names.** (p3) [contract] (added 2026-12-31) (done 2026-12-31 18:48) `completion --help` says it completes presets, but `visualizer preset <Tab>` offers nothing, nor `retry <Tab>` monitors.
      `src/utils/helpText.js:414`, `src/utils/helpTopics.js:19-60`, `src/index.js:219`; the generated bash has
      `2) COMPREPLY=()` for `visualizer`. `auto`, `prefer` and `projectm` lack their words too. Fix: a `presets`
      helper in `complete-values` with descriptions, the second operand chosen by the action word, monitors for
      `retry`. Test both shells, with summaries and pages for new fixed words.
- [x] **doctor misses the programs that the relay, sync and offload need.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 18:49) With `audio_relay` on only `playerctl` is checked; `pacat`, `parec`, `ssh` and `rsync` never are, `pactl` only for the visualizer.
      `src/commands/DoctorCommand.js:44-60`. The done item about flagging a missing pacat or parec shows only as
      "relay down" while a daemon runs as client. Fix: add them to `TOOLS` with matching `wanted` conditions.
      Test each condition.
- [x] **config.md is behind the config.** (p3) [docs] (added 2026-12-31) (done 2026-12-31 18:50) It puts the inbox under `$XDG_CACHE_HOME` (under data since 2.67.0) and leaves out whole sections.
      `docs/specs/config.md:253`: no `audio_relay`, `power`, `offload.accept`/`send`, `display.span`,
      `schedule`, `rating_weights`, `notify_actions` or `wallpapers`, no `thumbnails`, `bounce` or `smooth`
      path, and "Saving" says the file is written in two places only. json.md has no row for `copies --json` or
      `audio --json`; the man page's paths lack `worker`. Test: every default and path appears.
- [x] **Dependency updates.** (p3) [chore] (added 2026-12-31) (done 2026-12-31 18:51) axios 1.23, x11 4.5 and playwright-core 1.66 together; @inquirer/prompts 10 (two majors) on its own.
      x11 is the exposed one (`terminate`, `close`, `sync`, `fixes` in `src/display/x11.js` and
      `X11Watcher.js`), and CI cannot catch a break, so run stacking, placement and hotplug locally. For
      prompts, check its Node range still has 22.13 and Ctrl-C still throws `ExitPromptError`, which `ask()`
      matches by name; add a test running the real package in a pty. Changelogs not read yet.
- [x] **The installed zsh completion stays old after some releases.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 19:46) `zsh-complete
  generate` (in `~/.shell`) makes it again only when `src/index.js` has another mtime or size, and 3.123.0 changed the
  completion without touching that file. Fix: `just install` touches it, or `zsh-complete` takes its
  `zsh-complete-watch` line in a `//` comment too and `index.js` names `package.json`.
- [x] **@inquirer/prompts 10 needs a newer Node.** (p3) [chore] (added 2026-12-31) (done 2026-12-31 20:27) 9.0 and later ask for Node 22.22.2, 24.15
  or 26; backdrop supports 22.13 on, so it stays on 8.8.2. Take it when the minimum in `package.json` goes up (README and
  AGENTS name it too); `test/utils/prompts.test.js` runs the real package, Ctrl-C included.

- [x] **The kept-rofi customize test can time out beside other suites.** (p3) [test] (added 2026-12-31) (done 2026-12-31 16:11) `menu.integration.test.js:569` passed its 30 s limit once with three parts of the suite running at once.
      Alone it takes 2-3 s and passed 3 of 3, then again in a full rerun of its part. Its own waits (20 s for the window,
      15 s per key) add up to more than the limit, so mocha's timeout hides which one was stuck: give the whole test one
      deadline below 30 s that names the step.
- [x] **The Library browser test can time out under load.** (p3) [test] (added 2026-12-31) (done 2026-12-31 16:11) `pages.browser.test.js:315` waited 15 s for the first `.tile` in one full run at load 32, then passed three times alone.
      Unexplained: the page's requests are answered by stubs, so 15 s is long even then. Since 3.120.2 a wait that times
      out lists the page's requests, its state, the event streams and the load (`withEvidence`): read that when it next
      fails, before raising `STEP_MS`. Not seen in 16 runs, four at a time at load 14 (2026-12-31).
      Found 2026-12-31: a page opened before the server had answered the first one lost the token (401, no tiles); a slow
      first snapshot reproduces it. `sessionStorage` now carries it for the tab until the server takes it.
- [x] **doctor can crash on a damaged database before its restore hint.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 22:51) `checkLibrary` goes on to unguarded queries after the integrity check failed, and nothing is printed. Return after `checkBackups`.
- [x] **One invalid config value blocks stop, status, next and skip.** (p2) [improvement] (added 2026-12-31) (done 2026-12-31 22:51) Only `doctor` loads the file tolerantly, so the running daemon cannot even be stopped. At least `stop` and `status` should warn and go on.
- [x] **Changing a setting deletes the comment on its line.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) `setInFile` writes the whole line again (`order: random # why`). Replace only the value.
- [x] **A key in a flow-style section cannot be reset.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) `removeInFile` throws for `display: {order: random}`, and setting one throws for `display: ~`.
- [x] **status does not say which monitor's wallpaper is off.** (p3) [improvement] (added 2026-12-31) (done 2026-12-31 23:31) The line has no monitor name, leaves out its visualizers, and blames the preset for any unknown reason.
- [x] **A full hostname under hosts warns of an unknown key.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) `sectionKey` splits `hosts.minerva.lan` at its dots.
- [x] **An apostrophe in a saved query breaks bash completion.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) `compgen -W` parses quotes and `$(...)` in the words; read them with `mapfile`.

## 9. Music visualizer

- [ ] **Tints for the veil.** (p3) [feature] (added 2027-01-01) `display.veil` darkens alone. A tint over whatever is the background needs each of them to draw it: mpv has live shader
      parameters only with `--vo=gpu-next`, sleeve and milkglass would need a setting.
- [x] **One veil over whatever is the background.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 12:13) `display.veil`: off, light, medium or strong, each the most the bright end of the background may
      show, so a bright one is subdued and a dark one comes through as it is, with a few tints. Worked out from the wallpaper, cover, artist picture or projectM preset showing and applied inside
      it (mpv, sleeve's cover, milkglass), so lyrics and visualizers are never under it. Takes the place of `display.even_out` and of sleeve's worked-out backgrounds (`VEIL_KINDS`).
- [x] **The background as a choice of its own.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 12:44) Wallpaper, each cover look, each artist look and projectM in one list (now split between the veil menu, `wallpaper: false` and
      instances), swappable on any preset and random like GLava's presets and the styles.
- [x] **Presets as arrangements only.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 12:21) 103 built-in presets come to 35: those differing in cover look, colors, lettering or visualization go, their names still working
      unlisted with the look they had. One list grouped by arrangement, no lyrics and visualizer-only groups, no `random from`. The user's saved presets stay.
- [ ] **The look in force does not survive a crash or a reboot.** (p2) [feature] (added 2027-01-01) Styles, random
      modes and ratings are in the database; the preset, monitors' own presets and unsaved changes pass only through
      `backdrop restart`, and the projectM preset showing not even then. So a login brings yesterday's styles over the
      config's preset. To decide: a setting such as `visualizer.resume`.
- [ ] **Looks chosen by the song's mood and tempo.** (p2) [feature] (added 2027-01-01) `autoRules` knows view, lyrics,
      cover and time, not the song. musicman has tempo, key and mood scores for the whole library: a `mood` and a
      `tempo` condition. Waits for musicman's `song_features` view (its TODO, in its contract first).
- [ ] **One store for the ratings of sleeve's styles, and what each costs.** (p3) [contract] (added 2027-01-01) The
      same styles are rated here and in sleeve, and random picks cannot leave out heavy ones under load or on battery.
      In `docs/specs/sleeve.md` first; goes with "Cheaper GLava presets under load".
- [ ] **Sampling a heavy wallpaper fails and leaves the page without veil and colors.** (p3) [robustness] (added 2027-01-01)
      "ffmpeg took over 15 s" 16 times in the log, and `WallpaperColors.sampleScreen` marks the item
      failed for as long as it shows. Fix: fall back to the thumbnail or the stored measure.
- [ ] **The info label measures when nobody sees it.** (p3) [perf] (added 2027-01-01) With `always`, `InfoLabel.tick`
      counts frames for a second and starts `nvidia-smi` about every 4 s, behind windows, locked and on battery too.
      Fix: pause it then (`WorkspaceWatcher`).
Backdrop places GLava above its wallpaper and below every window, on each monitor, and drives its options. GLava stays
the renderer, behind an adapter; the reasoning is in `docs/specs/visualizer.md`.
- [x] **One monitor's preset change fades every monitor's visualizers.** (p2) [bug] (added 2027-01-01) (done 2027-01-01 09:28) `VisualizerManager.changePreset` fades all entries
      With random presets on one monitor the other's blink each time, though nothing there changes. Fade only the monitors whose look changes.
- [x] **Random GLava presets pass by monitors with a preset of their own.** (p2) [bug] (added 2027-01-01) (done 2027-01-01 09:28) `Randomizer.pickLook` reads the main preset only
      With one on every monitor nothing is ever picked, while the info label says it changes every minute.
- [ ] **A daemon start with the audio relay starts every visualizer twice.** (p2) [bug] (added 2027-01-01) `Daemon.js` syncs the visualizers, then `audioRelay.begin()`
      sets their source and sleeved's route, which restarts them (log: halo at 13.83 and 14.56 s, lyrics at 13.84 and 15.65). Decide the role first, with a limit of about 1 s.
- [ ] **A projectM look resumes a preset its settings exclude.** (p3) [bug] (added 2027-01-01) `projectmKept` goes by monitor and instance name; compare traits, folders, playlist and min_rating too.
- [ ] **A window never found holds up its monitor's placement.** (p3) [bug] (added 2027-01-01) Each `place()` searches again for 5 to 15 s, and callers in the daemon's queue wait for it.
- [ ] **A window closed while stacking ends the placement.** (p3) [bug] (added 2027-01-01) `stack` and `inOrder` take no `windowGone`; 12 "X restack failed: Bad window" in the log, around the info label's redraws.
- [ ] **Covers can stay still after a sleeve that drew without the GPU restarts.** (p3) [bug] (added 2027-01-01) `handleExit` does not call `applyLightened()`, so `shownLightened` stays true.
- [x] **Random GLava presets follow the gallery's ratings.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 09:28) `~/.config/glava/gallery/ratings.tsv` (preset, style, 0 to 3): pick by it as `pickRated` does, never one rated 0; rate there from the keys too.
- [ ] **Draw GLava slower behind windows.** (p2) [perf] (added 2027-01-01) A monitor whose workspace has windows (`WorkspaceWatcher`) gets a lower `setframerate`, as under load: the terminals are see-through, so not a stop.
- [ ] **Pictures in the GLava gallery menu.** (p3) [feature] (added 2027-01-01) From glava-gallery's clips: `~/.cache/glava/gallery/index.json` (glava 1.63.0) has each preset's clip by style, and its cost.
- [ ] **Cheaper GLava presets under load.** (p3) [perf] (added 2027-01-01) `~/.local/state/glava/gallery-bench.json` has each one's cost; random picks could leave out the dear ones while the load is high.
- [x] **Take a GLava preset file live.** (p3) [feature] (added 2027-01-01) (done 2027-01-01 11:25) For glava-gallery's page: `visualizer try FILE` shows a look on the desktop before `visualizer import`.
- [ ] **Write a look as a GLava preset file.** (p3) [feature] (added 2027-01-01) For glava-gallery's page: open one of backdrop's looks there, to edit it with the page's controls.

### sleeve as an engine

Contract: `docs/specs/sleeve.md`, agreed 2026-11-04 with sleeve 0.33.0, which already does its side (tried by hand on a real
desktop). Built in 2026-11-04 apart from the desktop check; tried against real sleeve under Xvfb.

- [x] **Try it on the real desktop.** (p2) [test] (added 2026-11-04) (done 2027-01-01 02:28) Veil, lyrics, ring and bars have now been seen together on the laptop panel (2026-11-05): stacking order, polybar hidden, ring scale and the veil's color.
      Still unseen there: colors following the wallpaper over several wallpapers, a wallpaper restart under sleeve, `lyrics-stage` and `lyrics-now` (the opaque layouts, whose seam 0.39.2 should have removed), and all of it with audio on the desktop's sink, since the music was on a phone.
      2026-12-12: on minerva with music relayed from charon (2026-12-11), the veil and lyrics were seen over 12
      wallpapers (bright, busy and dusk), and screensaver-projectm with lyrics and bars stacked right. Still unseen: GLava's
      colors following the wallpaper, a wallpaper restart under sleeve, `lyrics-stage` and `lyrics-now`.
- [ ] **Check the automatic preset and the song pulse on radio.** (p3) [chore] (added 2026-12-10)
      From sleeve 0.99.0 each song of a radio stream or one-page web player has its own key.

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
- [x] **Commands to GLava wait behind a running color fade.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 19:32) `sendCommands` chains on `entry.writing`, which holds the whole fade, sleeps included: up to 30 s for a tint or wallpaper change.
      `src/visualizer/VisualizerManager.js:1416`, `:1669`. A preset or menu change, a move after a monitor
      change and the lower frame rate under load all wait, when the colors stay the same (new ones cut the fade
      short). Reproduced: a reload during a 3 s fade was written after 2.99 s. Fix: let queued commands out
      between fade steps, in order. Test: a reload during a fade goes out within a step.
- [x] **A sleeved restart mid-song switches the look away from lyrics and back.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 19:32) Closing the connection reports "no lyrics" for the same track, so the song grace does not hold the look.
      `src/display/daemon/NowPlaying.js:151-178`, `AutoPreset.js:75`. The "loading" message after the reconnect
      is ignored since the song is not new. Reproduced with a fake follower: lyrics-veil, radials, lyrics-veil.
      Unchecked: that a real sleeved sends a loading lookup after its restart. Fix: lyrics and words unknown
      (null) on close. Test: that sequence changes no preset.
- [x] **visualizer check ignores projectm.command.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 19:46) With milkglass outside PATH and its path configured, it says neither program is installed and runs nothing.
      `src/visualizer/check.js:42`, `:79`, `:88`; the engine honors it (`ProjectmVisualizer.js:212`).
      Reproduced. Fix: resolve the command per instance, as `sleeveCommand(section)` does. Test: a command given
      by path, neither name on PATH.
- [x] **Preset screenshots are taken while covers are held still.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 18:29) `blocker()` checks `suspended` but not `lightened`, so a cover look can be saved as a flat dark picture.
      `src/visualizer/PresetShots.js:72`. Reproduced that nothing blocks it; the picture itself is not seen.
      Fix: block while `lightened` when the look has a sleeve cover background. Test beside "suspended for the
      load".
- [x] **A raw color #define with a wallpaper-colored preset warns on every recolor.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 19:46) The define wins and `pipe` is null, but the instance still counts as piping colors, and `pipeColors` throws.
      `rawColorDefine` in `src/visualizer/settings.js` covers only `source: cycle`;
      `src/visualizer/palette.js:464`. Throw reproduced, the repeated "Visualizer colors failed" traced. Fix:
      cover every source, and return null from `colorsFor` without a pipe.
- [x] **After a failed GLava reload, resetting a live setting can send nothing.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 19:46) A change made through a binding never updates `confirmed`, so a later `reload_failed` rewinds `held` past it.
      `src/visualizer/GlavaVisualizer.js:624`, `:823-834`. Amplify 200 to 250, a bad define, back to 200 sends
      `[]` (reproduced in the adapter; unchecked that GLava keeps the 250). Fix: record binding-only changes in
      `confirmed`, or in the last pending entry.
- [x] **A live GLava request sent while a reload fails is forgotten.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 20:19) GLava keeps it, but the adapter goes back to the settings before the reload, so setting it back sends nothing.
      `reloadFailed` in `src/visualizer/GlavaVisualizer.js`: `LIVE_REQUESTS` and the channel are compared with
      `this.instance`, which is rewound; glava keeps "the live requests applied since" (`glava.c`, reload_failed).
      From reading both, not reproduced. Fix: keep the live requests through a failure as piped values are.
- [x] **noteSoftware can run a visualizer sync outside the daemon queue.** (p3) [risk] (added 2026-12-31) (done 2026-12-31 20:19) sleeve's stderr handling calls `applyLightened()` directly, which can `sync()` during a queued preset switch.
      `src/visualizer/VisualizerManager.js:665-678`. Traced, no double start produced. The audio and
      sleeved-hello callbacks go through `this.enqueue` for this reason. Fix: the same here. Test: the call goes
      through the injected `enqueue`.
- [x] **The screensaver's look stays after start --visualizer.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 22:51) Entered with the visualizer off, leaving only turns it off; the next `setEnabled(true)` skips `configure()` and shows the screensaver's settings on the desktop.
- [x] **A monitor's own preset ignores its wallpaper_dim.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 22:51) `Dims.shownDim` uses the main look's `musicDim`; `musicDimOn` is computed and never read.
- [x] **A visualizer given up on is never tried again.** (p2) [improvement] (added 2026-12-31) (done 2026-12-31 22:51) Five exits in a minute (a GPU reset, a resume) leave it gone until a reload. Retry on a timer as the wallpaper does, and in `backdrop retry`.
- [x] **Each random gallery pick stalls the daemon.** (p2) [perf] (added 2026-12-31) (done 2026-12-31 22:51) It parses every GLava preset again, about 0.8 s of blocked work in the queue. Keep them by version and folder date.
- [x] **The automatic preset ignores a changed monitor layout.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) `reconcileMonitors` never calls `autoPreset.decide`, and a changed primary alone is not noticed.
- [x] **After one monitor's GLava restarts, changes can miss the other.** (p3) [bug] (added 2026-12-31) (done 2027-01-01 00:09) One adapter serves both, but `started`, `held` and `sentLive` describe only the last process started. Not seen on a real GLava.
- [x] **Sound that starts while the audio watcher starts can be missed.** (p3) [risk] (added 2026-12-31) (done 2026-12-31 23:45) The state is read before `pactl subscribe` runs, and checked again only after a reconnect.

## 10. Web interface

- [ ] **The web page gets no live updates when it starts before the runtime folder exists.** (p2) [bug] (added 2027-01-01)
      `WebCommand.run` listens, which starts the event hub, before `ensurePrivateDir`, and `EventHub`
      tries `fs.watch` once (reproduced); the folder is gone after each boot. Fix: make the folder first, and watch
      again after an error as `ConfigChanges.watch` does.
- [ ] **Ratings, random modes and saving what shows on the web page.** (p3) [feature] (added 2027-01-01) The control
      requests are there; the web API has no routes for them.
- [x] **Search page: picking results by hand never enables Download.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 14:39) The change event arrives as `running` in `updateButtons(running)`, and an Event is truthy, so the button stays disabled.
      `share/web/search.js:34`, `:44`. Only "Select all waiting" enables it, and unticking one box disables it
      again: everything or nothing, since the page was added. Reproduced in Chrome. Fix: `() =>
      updateButtons()`. Test: `pages.browser.test.js:430` checks only the button's text; assert it is enabled,
      click it and check the ids.
- [x] **Config page: Reset on one setting discards every other unsaved edit.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 19:31) The reset handler renders the whole form again from the answer, without a message.
      `share/web/config.js:147`. Reproduced: an edited `library.trash_days` went back when `display.order` was
      reset. Fix: put the pending values back after the render, or replace only that row; a `beforeunload`
      warning while edits are pending fits here too.
- [x] **Visualizer page: a card does not follow your own change.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 19:31) `render()` skips the card holding the focused select or radio, which is the one just used.
      `share/web/visualizer.js:84`. "From the wallpaper" leaves the pick list hidden; bars to radial leaves the
      bars title and fields until a later snapshot. Reproduced. Fix: always render the card whose own change was
      answered, skip it only for other snapshots, and redraw on `focusout`. Test: the source radio and the
      module select.
- [x] **Config page: YAML settings cannot be cleared or set to null.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 19:46) An empty box or `null` becomes `[]`, which is refused for mappings and nullable settings.
      `src/services/ConfigService.js:101`. `night_dim` with both inputs, `rating_weights` and `wallpapers` with
      an empty box (reproduced). Only Reset works, which cannot override a shared value for one host. Fix: null
      for nullable fields, `{}` for mappings.
- [x] **A refused change leaves the control showing the refused value.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 19:46) `act()` only shows a toast, and the server sends a snapshot only after a success.
      `share/web/common.js`; the Now page's switches, speed, dim and bounce, the Visualizer controls and the
      Library dialog. Reproduced for three. Fix: on an error draw again from the last snapshot. The Library page
      likewise changes `page` before its load succeeds, so a failed Next leaves the address on page 2 and the
      next press skips a page.
- [x] **Search page: a slow earlier search replaces the newer results.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 14:39) `search()` has no request counter, unlike the Library and History pages; `poll()`'s re-read has the same gap.
      `share/web/search.js:51`, `:91`. Reproduced: Download would then fetch from the wrong list. Fix: one
      ticket for both.
- [x] **Search page: picks made during a download are lost when it ends.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 14:39) `poll()` ends with `render()`, which rebuilds every tile unticked.
      `share/web/search.js:91`. Reproduced. Fix: keep the picked ids still waiting. One change and one browser
      test with the two search items above.
- [x] **The event stream can send an older snapshot last.** (p3) [risk] (added 2026-12-31) (done 2026-12-31 20:19) Each debounce starts its own `snapshot()` with nothing ordering them, and one mpv can take 5 s to answer.
      `src/web/events.js:72`, `:114`. Reproduced with a slow first snapshot; the page keeps the old item until
      the next change. Fix: one snapshot at a time with a "run again" flag, which also stops them piling up.
      Test: `events.test.js` with a delayed first one.
- [x] **Event stream snapshots use an outdated config.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 19:46) `refreshConfig()` runs only for `/api/` requests, and an open Now page makes none.
      `src/web/server.js:77`, `:311`. After a hand edit to `video_loop` the snapshot still said `loop`
      (reproduced); default durations, eligible counts and config warnings go the same way. Fix: await it in the
      hub's snapshot callback. Test: change the file, then `hub.changed()`.
- [x] **Keyboard focus and error messages get lost when pages redraw.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 19:46) The preset gallery and History tiles are rebuilt on each snapshot, so focus drops to the body whenever a wallpaper advances.
      `renderGallery` in `share/web/visualizer.js`, `renderPlays` in `share/web/history.js`. The toast also sits
      outside the Library's modal dialog, dimmed under its backdrop. Reproduced. Fix: update elements by key or
      put the focus back; make the toast a `popover`.
- [x] **Open tabs reconnect after backdrop web restarts.** (p3) [feature] (added 2026-12-31) (done 2026-12-31 20:19) Every upgrade makes a new token; `web --open` stores it, but the tabs already open keep theirs until reloaded.
      `share/web/common.js:10` reads the token once. On a `storage` event for it, or a 401 when the stored one
      differs, take the stored one and reopen the stream. Test: two pages in one browser context.
- [x] **The web pages blame the system load for every held mode.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) On battery, or with a preset that names a wallpaper kind, Now and Status still say the load is high. Give the reason in `DisplayService.status()`.

## 11. Two machines

- [ ] **Sync the ratings of looks.** (p3) [feature] (added 2027-01-01) `preset_ratings` and `style_ratings` stay on
      each machine; `sync_log` carries those of wallpapers. A new kind of entry raises `SYNC_PROTOCOL`.
- [x] **An offloaded job has no overall deadline.** (p3) [risk] (added 2026-12-12) (done 2026-12-31 20:19) `RemoteEncoder.work` waits on the heartbeat only; a worker that hangs after sending `done` keeps the SSH session and the encode slot forever. End the session a while after `done`.

minerva (the always-on desktop, NVIDIA) is the source of truth; charon (the laptop) offloads encodes to it and syncs
ratings with it. Media is not synced: either machine can fetch and encode again. Agreed 2026-11-15.

      Done in 3.11.0 after an 80 s look at each: steady and the untinted sharp look dropped, the tinted pair renamed
      lyrics-blurred and lyrics-sharp, the rest without "sunamu", linear turns for the sharp looks only; the notes went
      into each preset's details.
- [ ] **The worker fetches Pexels sources itself.** (p3) [perf] (added 2026-11-15) Off the LAN, uploading each video from the laptop is
      the slow part of an offloaded job. For a Pexels item the job could carry the chosen variant's URL and the
      worker download it (`src/offload/worker.js`), falling back to the upload for local imports.
- [ ] **Reach minerva off the LAN.** (p3) [chore] (added 2026-11-15) Tailscale is installed on charon but tailscaled was not running
      (2026-11-15). Bring up both machines on the tailnet so `ssh minerva` works anywhere; nothing in backdrop changes.
      2026-12-12: tailscale is no longer installed on charon, and tailscaled is not running on minerva.
- [x] **Try the audio relay both ways on the real desktop.** (p2) [test] (added 2026-11-28) (done 2027-01-01 02:28) Unit tests fake pactl and ssh. Check on charon
      and minerva: roles switching on play and pause, the grace between tracks, the relay lag against the speakers,
      a dropped link (charon off the LAN) falling back to local, and the keys from the client.
      2026-12-11: one direction seen working: Spotify on charon, minerva the client (`audio status`: client of
      charon), the relay sink running, sleeve's lyrics through the tunnel, and milkglass hearing
      `backdrop_relay.monitor`. Still unseen: minerva serving charon, role switches, lag, a dropped link, the keys.
- [x] **sync dies on EPIPE when the peer exits after hello.** (p2) [bug] (added 2026-12-30) (done 2026-12-30 00:44) `SyncService.exchange`
      (`src/services/SyncService.js:166`) handles the child's `error` but not its stdin's: writing `entries` to a
      peer that exited crashes `backdrop sync`, and `sync-status.json` keeps the last result. Add
      `child.stdin.on('error', ...)` as PeerLink and RemoteEncoder do; a test with a peer that dies after hello.
- [x] **The relay's restart delay survives a stop.** (p3) [bug] (added 2026-12-30) (done 2026-12-30 00:44) `RelayPipe.start()` resets `restarts` and
      `lastError` but not `delay`, so after a relay that flapped to `maxDelay` is held off and started again, its
      first failure waits the whole `maxDelay`. Reset it there. Also a test that `audio_hold` ends a running relay.
- [x] **Importing a file here overrides the other machine's rating.** (p1) [bug] (added 2026-12-31) (done 2026-12-31 14:39) An import logs `default_import_rating` as an ordinary rating stamped now, so it beats an earlier skip or 3 on both machines.
      `src/library/Importer.js:308`, `addRating` in `src/database/DatabaseManager.js:638`, `src/sync/log.js:88`.
      Reproduced: A skips a wallpaper, B imports the same file later, and it is kept at 2 on both, its file
      moved out of A's trash; a 3 becomes a 2. sync.md says the import applies the waiting entries;
      `test/sync/log.test.js:112` passes only because it uses `addMedia` with no rating. Fix: mark it a default
      in the payload and rank it below any rating a person gave, or leave it out of the log and skip it when the
      log has ratings for that sha256. Decide: defaults backfilled by schema v15 cannot be told apart for
      certain. Test through the real `Importer`, both orders, for a skip and a 3.
- [x] **A sync that moves a file but cannot save its path orphans the item.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 19:31) `follow()` moves, then calls `updateMedia`; if that throws, the row names the old path for good.
      `src/services/SyncService.js:254`. Reproduced with "database is locked"; the next sync tries the old path
      and fails again. `RatingService.moveAndCommit` moves the file back. Fix: share that, and adopt a file
      already at the target when the source is gone.
- [x] **A failing offload upload is retried in a tight loop.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 19:31) An rsync error outside the connection codes keeps the host and puts the job back at the front, which starts at once.
      `src/offload/RemoteEncoder.js:215`, `src/display/daemon/Bounce.js:168`, `Smooth.js:287`. rsync's 11 (disk
      full there) gave 66 uploads in 0.5 s with a fake (Bounce run, Smooth read); it also blocks every other
      encode. Keep the deliberate retry for a source moved mid-upload (23, 24). Fix: requeue at once only when
      the path changed, else drop the host until its next check or give up after 2-3.
- [x] **A silent sync client blocks all syncing on the peer.** (p2) [risk] (added 2026-12-31) (done 2026-12-31 19:31) `serve()` holds `sync.lock` and waits for the client with no time limit.
      `src/services/SyncService.js:111-140`. A laptop suspended there leaves a live process holding the lock:
      the peer's own syncs return busy and clients hear "a sync is running there". Lock reproduced; how soon
      sshd notices is unchecked. Fix: `EXCHANGE_TIMEOUT_MS` on both reads. Test: a client that sends only its
      hello.
- [x] **Sync downloads the same unusable items in full every night.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 19:31) A kept item whose file fails the size check is tried again after 24 h, for ever.
      `DOWNLOAD_RETRY_MS` in `src/services/SyncService.js:25`, the check at
      `src/commands/DownloadCommand.js:266`. Minerva's log has #537, #587, #744 and #833 (Pexels videos listed
      as 2560x1440) fetched and refused each night from 2026-12-27 to 12-30. Fix: remember the variant refused
      for its real size and skip it until the monitors or `allow_upscale` change; try the next larger variant;
      show such items in `sync status`. Find out why the listed and probed sizes differ.
- [x] **Sync holds kept downloads back without telling anyone.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 19:31) Below `sync.min_free_gb` kept items wait, and only the log says so, every 5 minutes.
      `downloadAllowance` in `src/services/SyncService.js:78`. On minerva it lasted from 2026-12-12 to 12-27:
      4,154 identical warnings and nothing in `sync status` or doctor. Fix: put the reason and the number
      waiting into `sync-status.json`, show them in `sync status` and doctor (which has no sync check; add a
      failed or old last sync), notify once, and log only when it starts and ends.
- [x] **One rate limit holds back kept items nobody tried for a day.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 19:31) A 429 ends the run at the first item, but `fetchKept` marks the whole batch as failed for 24 h.
      `src/services/SyncService.js:300`, `DownloadCommand.js:223`. 1 tried, 5 held (reproduced); an internet
      outage does the same (traced). Fix: mark only items the summary names as refused, short or without a
      variant; a short wait for a 429 or a connection error.
- [x] **A rating made after restoring a backup never reaches the peer.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 16:17) It reuses a sequence number the peer already holds for another change, so the peer takes it as seen.
      `logChange` in `src/database/DatabaseManager.js:367`, `src/sync/log.js:14`. 3.113.1 helps only once a sync
      has returned the old entries. Reproduced: the two stay different with no error. Fix: when the peer's
      `seen` for this host is above our own highest, take a new `sync.host` and renumber the entries that
      collide. Test: restore a copy, rate, sync twice.
- [x] **Speeds can swap between machines for a file imported on one.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 19:46) `sha256:HASH` here and `pexels:N` there are the same item, but "latest wins" compares only equal keys.
      `src/sync/log.js:172`, `changeTime` in `DatabaseManager.js:357`; bounce too. A 0.5 then B 0.75 ends with A
      0.75 and B 0.5 (reproduced). Fix: compare across every key that resolves to the row. Test: both
      attributes, both orders.
- [x] **Sorting by rating uses the row id, not the latest rating.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 14:39) `MEDIA_ORDERS.rating` was missed when the filters moved to `LATEST_RATING` on 2026-12-12.
      `src/database/DatabaseManager.js:18`; the Library page's sort and which videos Smooth takes first. An
      older rating arriving by sync sorts a 3 below a 2 (reproduced). Fix: use `LATEST_RATING`, defined above
      it. Test: `findMedia({ order: 'rating' })`.
- [x] **A finished offload copy is encoded again when only its download failed.** (p3) [perf] (added 2026-12-31) (done 2026-12-31 20:19) The worker has deleted the source by then and never looks for an existing `out/` file.
      `src/offload/RemoteEncoder.js:237`, `src/offload/worker.js:188-213`. The retry uploads and encodes again,
      hours for RIFE, while the copy sits there for a day. Traced. Fix: a small record beside each finished
      copy, checked before the upload. Test: the same job twice encodes once.
- [x] **Reconfiguring the audio relay can leave the lyrics on a dead tunnel.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 19:46) If the tunnel becomes ready while `stop()` is ending the pipe, the pages get the route and nobody takes it back.
      `src/display/daemon/AudioRelay.js:102`. A narrow race, reproduced with `onReady` fired from a fake
      `stop()`. Fix: ignore `onReady` once stopping, or `useSleeved(null)` again after the stop.
- [x] **Stopping the relay while its pipe restarts leaves the null sink.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 17:59) `reopen()` is inside `makeSink()` when `stop()` lists the modules to remove, so the sink loads afterwards.
      `src/audio/RelayPipe.js:93`, `:117`. A narrow race, reproduced with a fake pactl. Fix: await a pending
      `reopen()` before `release()`.
- [x] **The sync, database and offload specs are behind the code.** (p3) [docs] (added 2026-12-31) (done 2026-12-31 15:54) database.md lacks `hangs`; sync.md describes the old backfill.
      sync.md: a backfilled rating of the same value is kept since 3.113.1. database.md: also `sync.downloads_recent`. offload.md lists progress under "Not yet" though it
      was done in 3.28.0, and its failure codes lack `refused` and `stopped`. Test: database.md names
      `SCHEMA_VERSION` and every table.
- [x] **A change to the sync settings never reaches the daemon.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 22:51) `ConfigChanges.applySettings` leaves `sync` out, while the Config page says it applied: a new `sync.peer` needs a restart, unannounced.
- [x] **A laptop suspended during an offloaded encode loses that item.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 22:51) The worker ends after 90 s without a heartbeat and says nothing, so the client counts it as the item's failure rather than queueing it again.
- [x] **Sync holds its lock through the downloads.** (p3) [improvement] (added 2026-12-31) (done 2027-01-01 00:09) Up to 15 minutes in which ratings do not go out and the other machine's sync fails. Download under a lock of its own.
- [x] **A stalled download makes sync wait a day for the item.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:31) "Download stalled" has no error code, so it does not count as a lost connection.
- [x] **A relay change starts the lyrics page twice.** (p3) [perf] (added 2026-12-31) (done 2026-12-31 23:45) `setRelaySource` reloads everything, sleeve included, then `setSleevedRoute` starts the pages again.
- [x] **The relay's sink goes before the visualizer leaves it.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:45) 17 false "Audio source not found" warnings; a hidden visualizer may show for a moment. Switch the source first.
- [x] **An unreachable machine is logged at every retry.** (p3) [improvement] (added 2026-12-31) (done 2027-01-01 00:09) About 1,300 lines a day from `PeerLink`, 288 from sync. Warn once, and when it changes.
- [x] **Stopping the daemon while the relay starts can leave ssh running.** (p3) [risk] (added 2026-12-31) (done 2026-12-31 23:45) `begin()` checks nothing after its awaits, so a `stop()` in between misses the link it then makes. Narrow, not reproduced.

## Visualizer menu and galleries

- [ ] **Keys act on the backdrop preset when the info label is off.** (p2) [bug] (added 2027-01-01) `KeyTargets.on`
      offers GLava only once `infoLabel.presets` is loaded, which with the label off (the default) only `?` or `I`
      does: after a start, `L` changes the preset and `0` rates it instead (reproduced). Fix: `loadGallery()` in
      `VisualizerKeys.pressed` before `targets.chosen`.
- [ ] **A key whose work fails lights as done.** (p2) [bug] (added 2027-01-01) `Daemon.enqueue` catches every error,
      so `KeysPanel.light` sees no failure and only the log has it (reproduced): `S` with a config that cannot be
      written, styles without a sleeve new enough. Fix: catch in the queued function, answer `false`, and say why.
- [ ] **One failed `glava --version` hides its gallery until a restart.** (p3) [bug] (added 2027-01-01) `loadGallery`
      keeps its first answer, an empty one too (reproduced), and presets added later are missed. Fix: keep no empty
      one; `readPresets` caches by itself.
- [ ] **`visualizer random ... now` says it changed when it did not.** (p3) [bug] (added 2027-01-01) `Randomizer.pick`
      throws for a person's request and catches it itself; the command prints success regardless. Fix: throw it on,
      and print the name picked.
- [ ] **Rating a look 0 leaves it on the screen.** (p3) [ux] (added 2027-01-01) "0 skips it" holds for wallpapers and
      projectM; presets, GLava and styles only keep the rating (reproduced for presets). Fix: step on after a 0.
- [ ] **A look just picked by key can be replaced a second later.** (p3) [ux] (added 2027-01-01) The random timer runs
      on after `H` or `L` (reproduced). Fix: start it again.
- [ ] **An undo key.** (p2) [feature] (added 2027-01-01) `0` moves a wallpaper to the trash with one key and only
      `backdrop undo` brings it back. `RatingService.undo` and projectM's exist; looks need their last rating kept.
- [x] **Show milkglass's display names.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 07:48) Presets show by file names of up to 155 characters in
  notifications, the panel and the menu, where milkglass 0.18.0 has a short, unique name for each.
- [x] **The info label says what is held back and why, unsaved changes and the wallpaper.** (p2) [feature]
  (added 2027-01-01) (done 2027-01-01 07:38) `display.info_label_wallpaper` takes the wallpaper's line off.
- [x] **Play milkglass's playlists.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 07:28) Made in milkglass-gallery by rating, measures, traits and
  colors: `projectm.playlist`, and `playlist ▸` in the menu's projectM look.
- [x] **A panel of what is known of the projectM preset.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 07:14) Its ratings, traits, colors and measures, which
  only milkglass-gallery shows. `I` on an empty workspace, until `I` again (`daemon/PresetPanel.js`).
- [x] **A shuffle icon on the info label for what is randomized.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 06:56) After each
  name that changes by itself, and beside the random lines.
- [x] **Random presets for one monitor never come.** (p1) [bug] (added 2027-01-01) (done 2027-01-01 06:49) `Randomizer.pickPreset` calls `some` on
  the daemon's Map of monitors, so each pick fails; and random presets for every monitor go on, changing the styles, where
  every monitor has a preset of its own.
- [x] **Randomize GLava presets, lyrics presets, backdrop presets and styles apart.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 06:43)
  Random presets always change the styles of the text too, whatever the setting for styles says. Give styles a choice of
  their own (off, with each preset, every song or few minutes), presets a choice of which to pick from, one menu page for
  all of it, and name each on the info label.
- [ ] **Menu tests time out on a busy machine.** (p3) [test] (added 2027-01-01) At a load of 12 to 23 on 8 CPUs, 2 s is too short for the preset menus and completion, and 30 s for `draws every customize menu` (43 s)
  They pass with `--timeout 30000` and 150 s. `test/commands/MenuCommand.test.js`, `CompletionCommand.test.js`, `test/visualizer/settings.test.js`, `menu.integration.test.js`:
  raise the limits, and have a timed-out menu test stop pressing keys once its Xvfb is gone (`xdotool: Can't open display`).
- [x] **Menus with pictures jump as the highlight moves.** (p2) [bug] (added 2027-01-01) (done 2027-01-01 05:19) A button without a picture hid the banner, and the window grew by 249px on the next
  one with. `forkView` gives those the menu's picture or `share/rofi/no-picture.png`, and the theme keeps the banner's room.
- [x] **glava 1.58's settings and module, and presets that use them.** (p2) [contract] (added 2026-12-31) (done 2026-12-31 19:10) The waterfall module, `low_hz`/`high_hz`,
  `palette.mode: channels`, and fifteen built-in presets (`docs/specs/visualizer.md`).
- [x] **GLava's wave has a BRIGHTEN setting backdrop does not offer.** (p3) [feature] (added 2026-12-31) (done 2026-12-31 19:10) New in the glava
  1.57.1 installed here; `test/visualizer/glavaDefines.integration.test.js` fails until `MODULE_OPTIONS.wave` has it, with
  the glava version it needs, a menu and web setting (`moduleSettings.js`) and `docs/specs/visualizer.md`.
- [x] **Command that takes the preset screenshots.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 18:29) `backdrop visualizer shots [--missing | --all | NAME...] -m MONITOR`: steps the presets on a monitor with nothing over it, takes each one's picture, and puts back what was there. 8 presets have none.
- [x] **The details window opens a second late.** (p3) [perf] (added 2026-12-31) (done 2027-01-01 00:09) The first Shift+I of a menu runs `sleeve --version`, which takes over a second, and keys pressed meanwhile are lost. Keep the version by the program's file and date, or take it from the daemon.
- [x] **The details window opens with rows missing.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 21:41) Shift+I on the kept rofi shows some rows only after v is pressed; the tests draw it in a rofi of its own, which hides it.
- [x] **The details window opens compact.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 21:41) Only what differs from its default when it opens, one press of v adding the rest.
- [x] **Cover and artist veils evened out.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 04:51) A white cover comes out bright and a black one nearly black, since each look darkens every cover alike. With `display.even_out`, set a look's darkening from what the song's picture measures, each look keeping its character.
- [x] **Veils follow a video as it plays.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 04:51) A worked-out veil takes a video from the frame sampled at load; sample again every 10 s or so at the normal load level, and fade to the new strength.
- [x] **A panel of the keys on the backdrop.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 04:03) `?` on an empty workspace lists the keys there in the info label's style instead of opening rofi; letters take Shift, each key pressed is lit, and Escape or `q` closes it.
- [x] **Info label: words for the figures, and the veil.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 22:34) `cpu`, `gpu`, `mem` in place of icons, and a line naming the veil when there is one.
- [x] **Info label: figures on the first line, a line per frame rate.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 22:21) CPU, GPU and GPU memory with icons on top; frame rates aligned, their names dimmed.
- [x] **FPS, CPU and GPU in the info label.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 21:41) The frame rate and how busy the processor and graphics card are, under the looks.
- [x] **Info label with the selected presets.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 18:29) Bottom right, one line each for the backdrop preset, the visualizer gallery look and the lyrics look; off, on change, or always. Off by default.
- [x] **Lyrics gallery.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 18:29) Looks for the lyric text alone (font, colors, glow, word effects, backing), over any preset: from the built-in lyrics presets, and saved ones.
- [x] **Randomize for presets, the visualizer gallery and the lyrics gallery.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 18:29) A random button in each, and a setting that picks a new one by itself: off, every song, or every N minutes.
- [x] **Song panel menu: grouped, evenly sized buttons, and no more "now".** (p2) [feature] (added 2026-12-31) (done 2026-12-31 18:10) The now panel becomes the song panel, "now X" the current value, "own" default.
- [x] **A setting's choices keep its description in view.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 18:10) The pick and step menus say only "sets X to Y".
- [x] **Every setting and preset has a clear, short description.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 18:10) The preset list shows dated tuning notes; those belong in the details window. A test finds a button without one.
- [x] **More visualizer regions, in a sensible order.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 18:10) Edges, halves, thirds, corners and center, grouped as they lie on the screen.
- [x] **Shift+I opens a details window in the menu.** (p2) [feature] (added 2026-12-31) (done 2026-12-31 18:29) Aligned and colored: the preset or gallery look highlighted, else what plays on the monitor; `v` shows or hides settings at their defaults.
- [x] **Deleting a preset a rule or monitor uses breaks the visualizer.** (p1) [bug] (added 2026-12-31) (done 2026-12-31 22:51) `deletePreset` checks only the preset in force. One named by `auto.rules`, `monitor_presets` or `preset_elsewhere` makes the section invalid: saves are refused, and the next start has no visualizer. Refuse, naming what uses it.
- [x] **wallpaper on does nothing on a monitor that is off.** (p2) [bug] (added 2026-12-31) (done 2026-12-31 22:51) The menu's `n` sends `start --wallpaper`, which returns at once as the wallpaper counts as on. Turn that monitor on, or say why it is held.
- [x] **Picking a saved lyrics look to replace fails.** (p3) [bug] (added 2026-12-31) (done 2026-12-31 23:45) Chosen with the arrows it counts as typed, and the save throws "exists". Confirm as `savePreset` does.
- [x] **Lyrics presets grouped by layout, and the missing layouts.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 03:00) Load preset's lyrics side opens on a list of layouts, each with its
      presets, which differ mostly in background. New: subtitles low on the screen, a strip along the top, a card above the lyrics for a monitor on its side.
- [x] **Lyric styles picked apart from the presets.** (p2) [feature] (added 2027-01-01) (done 2027-01-01 03:04) Presets keep the layout, GLava, the wallpaper and the page's
      background; sleeve's colors, lettering and words are picked over them and stay when the preset changes, and random presets take random ones. No preset
      goes: without text settings the 46 built-in ones all still differ (counted 2027-01-01). Agreed by the user; the contract is Styles in `docs/specs/sleeve.md`.

## 13. Deep scan (2026-12-12, second pass)

Display daemon:

- [x] **Remember items dropped for hanging across restarts.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:38) `dropped`/`hangs` (Daemon.js:1382-1401) are in memory, so a file that hung mpv comes back after every restart and costs two more ~35 s hang cycles. Keep a hang count per item in the database, leave items past the limit out of `playlistMatch`, show them in doctor/status, and clear them on a size/mtime change or a `retry`.
- [x] **Say what the daemon is busy with when a request times out.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:34) write `queue: { task, since }` into state.json and name it in `sendControl`'s timeout, status and doctor ("busy with Bounce.js:286 for 40 s") instead of only "see the log" (`src/display/control.js:53-55`).

Visualizer and audio:

- [x] **A lighter relay stream.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:43) the relay sends 48 kHz s16le stereo (~1.5 Mbit/s) uncompressed all day for a visualizer; `audio_relay.rate`/`channels`, or an optional Opus leg, would suit a Wi-Fi link.
- [x] **Relay health in audio.json, `audio status` and doctor.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:42) pipe and lyrics-tunnel restarts and last errors reach only the log; add `relay: { up, restarts, lastError, since }` and `lyricsTunnel: { up, lastError }` so polybar and doctor can tell "client, relay down" from working.
- [x] **A manual relay role.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:42) `backdrop audio hold server|client|auto`, a database setting over `decideRole` (`src/audio/roles.js`), shown in audio.json and the menu: pin the visualizer to the other machine's music while both play, or stop a flapping relay.

Library, sync and offload:

- [x] **Doctor could find stray library files.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:45) files in media/, trash/ or the inbox that no row names, or in the wrong folder for their status (left by a failed move back, a follow into an occupied name), with `--fix` to import or trash them.

Command line, menu and config:

Web interface:

- [x] **A History view in the web interface.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:49) `GET /api/history` from the `plays` table: each monitor's recent plays with thumbnails, time shown and rating, with rate and play-again buttons.
- [x] **Keyboard shortcuts on the Now and Library pages.** (p3) [feature] (added 2026-12-12) (done 2026-12-29 23:50) the menu's keys (n/p, 1-3, s, u) for the focused card and the details dialog; after the Now page's item-id check, so a fast key cannot rate the wrong item.
