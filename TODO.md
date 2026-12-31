# TODO

Roadmap for turning pexels-cli into **backdrop**: a source-agnostic wallpaper and screensaver
manager that displays everything through mpv IPC sockets. Section 1 covers bugs found while
surveying the current code; the remaining sections are the planned redesign, roughly in
dependency order.

Reviewed: 2026-12-30

Categories: risk cleanup contract security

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

## 4. Media sources

- [ ] **Unsplash source.** (p2) [feature] (added 2026-10-21) Official API, images only; requires an access key and attribution/download-tracking per their guidelines.
- [ ] **Other free sources.** (p3) [feature] (added 2026-10-21) Only sites with a public API qualify; scraping is out (decided 2026-10-21).
      That excludes MoeWalls and wallsflow.com (checked 2026-10-21: `/api/` redirects to the homepage, no developer docs).
      Candidates: Wallhaven (API with resolution filters), Pixabay (API, has video). Pick after the interface exists.

## 5. Local library import

- [ ] **Pre-calculate average brightness.** (p3) [feature] (added 2026-10-31) Measure each item's average brightness once and store it, so later
      features can react to how light the wallpaper is: automatic dim/opacity defaults for bright items (`background: auto` already works this out per load from `sampleMedia`, for one frame), and terminal
      (Alacritty) opacity that follows the wallpaper. Measure at import/download and in `backdrop rescan` (a schema v10
      `media.brightness` column, 0-1 luma): images from one downscaled decode, videos averaged over a few frames (ffmpeg
      `signalstats` YAVG, or the `sampleMedia` decode in `src/visualizer/palette.js` at several timestamps), since one frame
      misrepresents videos that change a lot. Open questions: whole-frame average vs the region under a window (palette's
      `stripPixels` already does regions); and how to drive the terminal: rewriting `picom.conf` opacity rules means a
      picom reload per change, while `alacritty msg config window.opacity=N` or setting `_NET_WM_WINDOW_OPACITY` (which picom
      honors) changes it live without touching the file.

## 7. Screensaver

- [ ] **Idle trigger: try it for real.** (p2) [feature] (added 2026-11-05) Built and off by default (`screensaver.idle`, `idle_minutes`, `max_load`), tested only with fakes. It should also not start over a fullscreen window
      or a video call, and it ends only with Escape like the key does; decide whether input should end an idle start.
- [ ] **Polybar once came back in the screensaver.** (p2) [bug] (added 2026-11-05) A capture on 2026-11-05, about 27 s into a real entry at load 20, showed polybar on screen and no ring or bars, with the veil up.
      A later entry logging the stacking and polybar's map state every 0.5 s for 22 s stayed correct throughout, as did a run without the workspace switch, so polybar's return is unexplained.
      2026-12-12: not seen again in a month of screensaver use, nor in the 71 preset screenshots of 2026-12-11 (all
      cropped below polybar's top bar with it hidden). Keep open one more month, then drop. The missing ring and bars are probably silence: the music was playing on a phone, so nothing reached the desktop's sink, and the ring's thin circle is easy to miss under the veil.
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

## 9. Music visualizer

Backdrop places GLava above its wallpaper and below every window, on each monitor, and drives its options. GLava stays
the renderer, behind an adapter; the reasoning is in `docs/specs/visualizer.md`.

### sleeve as an engine

Contract: `docs/specs/sleeve.md`, agreed 2026-11-04 with sleeve 0.33.0, which already does its side (tried by hand on a real
desktop). Built in 2026-11-04 apart from the desktop check; tried against real sleeve under Xvfb.

- [ ] **Try it on the real desktop.** (p2) [test] (added 2026-11-04) Veil, lyrics, ring and bars have now been seen together on the laptop panel (2026-11-05): stacking order, polybar hidden, ring scale and the veil's color.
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

## 11. Two machines

- [ ] **An offloaded job has no overall deadline.** (p3) [risk] (added 2026-12-12) `RemoteEncoder.work` waits on the heartbeat only; a worker that hangs after sending `done` keeps the SSH session and the encode slot forever. End the session a while after `done`.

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
- [ ] **Try the audio relay both ways on the real desktop.** (p2) [test] (added 2026-11-28) Unit tests fake pactl and ssh. Check on charon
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
