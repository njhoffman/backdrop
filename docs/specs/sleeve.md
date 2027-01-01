# sleeve as a visualizer engine

What sleeve (`~/git/sleeve`, synced lyrics) promises so backdrop can run it as a visualizer, the way it runs GLava.
Agreed 2026-11-04. Requires sleeve 0.33.0 or later (`sleeve --version`), and 0.36.0 for the wallpaper layer below (0.39.2 for a window exactly the monitor's size). Changing what is below is a breaking change for
the other side: add freely, but change or remove only with a version note in both CHANGELOGs.

This is separate from the overlay contract in `visualizer.md`, where sleeve starts its own window and backdrop only
stacks it. Use one or the other: an instance with this engine, or sleeve's own overlay (`sleeve-shell.service`), not both.

## Starting

```sh
sleeve shell --managed --geometry 2560x800+0+320 --title backdrop-visualizer-DP-3-lyrics --instance DP-3-lyrics \
  [--now lyrics|minimal|full|card|strip] [--now-position PLACE] [--lyrics-align left|center|right] \
  [--lyrics-direction vertical|horizontal]
```

| Option | Meaning |
| --- | --- |
| `--managed` | a program starts, places and stops this window; sleeve stacks nothing, marks nothing and never runs `backdrop restack` |
| `--geometry` | required; the X form `WxH+X+Y`, absolute |
| `--title` | the window's title, exactly and for good, to find it by (`xdotool search --name`) |
| `--instance` | the name `sleeve ctl display --instance` knows this window by; use the backdrop instance's name with its monitor, unique across monitors |
| `--now` | what shows besides the lyrics: `lyrics` (default here: nothing else), `minimal` (a line with artist and title), `full` (cover, title, artist, album, seek bar, times); since 0.53.0 `card` (a large cover, the text and seek bar beneath it) and `strip` (title, artist, seek bar and times on one line across the area, along its top edge for a `top-*` position, else its bottom), all sized by `--now-scale` |
| `--now-position` | where that panel stands: `top-left` (default), `top-center`, `top-right`, `center-left`, `center` (since 0.53.0), `center-right`, `bottom-left`, `bottom-center`, `bottom-right`; the lyrics keep clear of it, except in the `center`, where `--now-area` and `--lyrics-area` keep them apart |
| `--lyrics-align` | the lyrics' alignment; `left` by default |
| `--lyrics-direction` | since 0.97.0: `vertical` (default), line under line, or `horizontal`, the whole song in one row moving right to left, the word sung held at the point `--lyrics-align` sets (a third in, the middle, or two thirds in); best in a strip (`--lyrics-area 100%x30%+0+70%`). Live: `ctl display --direction`, and `direction` in a `display` change. Its style variables are `--lyrics-row-gap` (the space between lines, 2.5em) and `--lyrics-fade-side` (the fade at the row's sides, 10%, for `--lyrics-fade-top` and `-bottom`). backdrop sends it, and the two names, only to 0.97.0 or later (`sleeve.lyrics_direction`) |
| `--lyrics-area`, `--now-area` | since 0.34.0: where each goes inside the window; see The wallpaper layer. Since 0.54.0 `--lyrics-area none` (and `ctl display --lyrics-area none`) leaves the lyrics out, with their messages, for a page showing only the panel or the cover; `--now-area` never takes it |
| `--background` | since 0.35.0: what fills the window; see The wallpaper layer |
| `--lyrics-background` | since 0.57.0: what lies behind the lyrics area alone, over the window; see The lyrics background |
| `--style NAME=VALUE` | since 0.46.0: one of sleeve's stylesheet variables, once for each; see Style |
| `--map-below` | since 0.36.0: map the window at the bottom of the stack; see The wallpaper layer |
| `--no-sandbox` | passed to Electron; see Requirements |

backdrop sends an older sleeve only what it takes, since one refuses an unknown value and the page would not start: before
0.53.0, `full`, `minimal` and `center-left` for `card`, `strip` and `center`; before 0.54.0, no `--lyrics-area none`, so the
lyrics fill the window (`fitted` in `SleeveVisualizer.js`).

Options left out fall back to the user's `~/.config/sleeve/style.css`, then the defaults above. An option given here
wins over that file, so leave out what the user should set there.

Exit status: 0 stopped by a signal; 2 a bad option, the shell not installed, or Electron's sandbox blocked, each with a
line on stderr saying what to do, and no use retrying; 1 anything else.

## The window

- Override-redirect, so i3 never manages it: no tiling, no frame, on every workspace. It stays wherever it is stacked and
  does not lower itself: place it once it is found (`ConfigureWindow`, as for GLava). It does not re-stack after mapping.
- Transparent around the text, so a compositor is needed; otherwise the transparency shows black. Clicks pass through.
- `_NET_WM_WINDOW_OPACITY` works on it as on GLava.
- It has no `_BACKDROP_OVERLAY` property, so `backdrop restack` and `state.json`'s `overlays` do not see it.

## Lifetime

- Measured 2026-11-04 on Iris Xe: the window exists about 2 s after the start, about twice GLava's time, and its page
  fills in within a moment of that. Allow for it in `windowAttempts`.
- SIGTERM stops it cleanly: 159 ms measured, status 0, no children left. `sleeve shell` is one process with Electron under
  it, so kill the process group as for GLava.
- Since sleeve 0.85.1 it also stops, status 0, when its stdin is a pipe or a socket and that ends: the program holding the
  other end is gone (SIGKILLed, crashed), and nothing else would stop the window. So hold stdin open for as long as the
  window should live, and close it to stop the window if you like. A stdin of `/dev/null` (spawn's `ignore`) or a
  terminal never ends it, so a start without stdin goes on as before, outliving its program as before.
- Since sleeve 0.91.0 Electron also quits within about 2 s once the `sleeve shell` process itself is gone
  (`SLEEVE_SHELL_WRAPPER`), so killing only that process no longer leaves a window behind. 0.91.0 and 0.92.0 got this
  wrong and close every `sleeve shell` window within 2 s (Electron's launcher stood between them); 0.92.1 fixes it, checking
  the process with `kill(pid, 0)`. Do not run the engine against those two: `backdrop doctor` warns of them (3.76.0).
- Because a start is slow, do not stop it for silence: hide it (below). `only_while_playing` should use `--hide` and `--show`.
- Since 0.35.0 a hidden window keeps its background, which goes on moving and costing: on an opaque window that background is the
  wallpaper. A `transparent` window draws nothing while hidden, as before, and nearly stops costing anything. If an instance with a
  `cover` background should really go quiet in silence, change its background as well, or stop it.
- Since 0.55.0 the shell writes `sleeve shell: drawing without the GPU (gpu_compositing: <status>)` to stderr when
  Chromium composites in software (a broken GL driver, such as NVIDIA's userspace upgraded under a loaded kernel
  module), and `sleeve shell: drawing with the GPU again` if that changes back. In software, one core draws every frame:
  a moving cover at 1440p stutters with that core at 100%. The daemon matches the first line, notifies once and keeps
  covers still (as under load) until the instance reports the GPU again or restarts.

## Colors

Unlike GLava, it takes the wallpaper's colors whole and picks its own text colors from them. Write to its stdin, whenever
they change, one JSON object a line, with the same shape as an overlay's `colors` in `state.json`:

```json
{"background":"#102030","main":[{"color":"#aabbcc","share":0.6}]}
```

A value sent before the page is ready is kept and passed on. A bad line is logged and skipped. No stdin at all is fine:
the text keeps its default colors and shadow. Ending a piped stdin stops the window (since 0.85.1; see Lifetime). It does not read GLava's `fg = #rrggbbaa` lines.

## Changing a running instance

```sh
sleeve ctl display --instance DP-3-lyrics --preset full --position bottom-left --align center
sleeve ctl display --instance DP-3-lyrics --lyrics-area 33%x100%+0+0 --now-area 67%x100%+33%+0 --background '#10203099'
sleeve ctl display --instance DP-3-lyrics --style=--art-animation=sleeve-art-swirl --style=--art-size=   # see Style
sleeve ctl display --instance DP-3-lyrics --hide      # or --show; hides the lyrics and the panel, the background stays
sleeve ctl display --instance DP-3-lyrics --reset     # back to its start options and style.css
```

Without `--instance` it applies to every sleeve page; an instance's change wins over that for the instance, and `--reset`
without `--instance` forgets them all. It takes effect on the next frame, with no restart. Exit status: 0 done, 1 refused
(a value it does not know, named on stderr), 2 a usage error (an option this sleeve does not take, as an older one says of
a newer option), 3 sleeved not running. Before sleeve 0.87.0, 2 meant sleeved not running and an unknown option was 1.
Since 0.90.0 it exits 1 also for a sleeved that takes the connection but does not greet within 10 s (it was 3, which
backdrop logged at debug; it is now a warning). From sleeve 0.93.0 `ctl` also gives up after 30 s without a
reply (exit 1, "sleeved did not reply to <command> in 30 s"). backdrop gives the command 45 s (15 s in 3.76.0), past
both limits, so a sleeved that greets but never answers cannot hold a page's later changes behind it, and sleeve's own
reason is what gets logged.

The same goes over sleeved's socket as `{"type":"display","instance":"DP-3-lyrics","preset":"full"}`
(`docs/protocol.md` in sleeve). backdrop sends it that way (since 3.69.1) over the one connection to sleeved the daemon keeps for each socket
(`SleevedHub`, since 3.73.0): the pages' follower sends it (`request`, a reply matched by its `id`;
`SleeveVisualizer.displayChange` builds it), and `sleeve ctl display` runs only while that connection is down: a `ctl`
process took about 0.46 s and 114 MB each.

`backdrop doctor` (3.71.0) reads sleeved's hello over one short connection (`readSleevedHello`): not running, or a
version older than the installed `sleeve --version` (not restarted since an upgrade), is a warning. It also builds each
sleeve instance's start command under the version in use (the older of the installed sleeve and the sleeved the daemon
follows, from `state.json`) and under one past every gate, and names what the first leaves out. Changes last until sleeved restarts, which forgets them: backdrop should send what it
wants again when it starts, and treat the start options as what survives.

To notice sleeved restarting on its own, stay connected to its Unix socket (`$XDG_RUNTIME_DIR/sleeve/sleeved.sock`, one JSON message a
line, both ways). Every connection starts with a `hello` message, so a connection that closes and comes back with a new `hello` means a
sleeved that has forgotten its changes: send them again then. A client that sent changes itself also sees each `display` message.

backdrop's hub (3.76.0):
- tries again 300 ms after a connection is lost, doubling up to 5 s while sleeved stays away, so pages that came back
  with their start options get their looks soon;
- reads the hello's `protocol`: another than 1 is a warning (and one from `backdrop doctor`), and no command is sent;
- after each hello, sends `{"type":"subscribe","lines":false,"lyrics":"best"}` (sleeve 0.91.0), since backdrop reads only
  `result.best` and the candidates with their lines and word times came with every lyrics message; `lines: false` since a
  sleeved before 0.91.0 refuses a subscribe without it. The greeting's own lyrics came before it, whole;
- reads the socket as UTF-8 across reads, so a character split between two is not lost;
- reads `sleeve --version` again when a hello names another version than the last (an upgrade), as the pages gate
  their options on the older of the two;
- on a relay client, `backdrop doctor` asks the server's sleeved through the tunnel (`state.json` `visualizer.sleevedSocket`).

## sleeved

The lyrics come from the daemon `sleeved`, a user service of its own, which backdrop neither starts nor stops. The window
works without it and picks up when it appears, showing nothing until then on the overlay. `sleeve ctl` exits 3 until it runs (2 before sleeve 0.87.0).

### The cover's colors

Since 0.58.0 sleeved sends the colors of the playing track's cover (sleeve's docs/protocol.md): a `cover` message
`{ type: 'cover', key, colors }` once per track (and again when its cover changes, below), when a sleeve page (a window, an overlay, a browser tab) has
sampled the cover, and in the greeting while they are known, and `GET /art/colors?key=` on its HTTP port. `key` is the
track key (`playback.track.key`; a lyrics message's `trackKey` from sleeve 0.59.1, which backdrop reads, else its `key` after
`player:`, wrong for a player whose name holds a colon); `colors` is `{ background, main, darkVibrant }`,
`main` up to six `{ color: '#rrggbb', share }` commonest first, shares of the whole cover as it is (no tint or dim).
backdrop's `palette.source: cover` takes `main` as its clusters (`sleeveClusters`) when the followed sleeved's hello says
0.58.0 or later, waiting up to a second after a new song for the message, and samples the cover itself when none comes
(no page open, no cover, an older sleeve) or the automatic preset needs what the cover is like, which only a sample gives.

Since 0.85.0 a page whose cover failed to load (Spotify's server busy, the network down for a moment) tries again after
2, 10 and 30 seconds, and the `cover` message for the track comes when it loads: possibly well after the song began,
and after backdrop's own sample here failed the same way. A `cover` message for the track playing is good whenever it
comes; one for another track is stale.

Since 0.99.0 a cover may come or change after the song's title (`mpris:artUrl` late, or another):
`playback.track.artUrl` changes for the same key, `/art/current` then serves the new one (a 404 is not final), and
once a page has sampled it a second `cover` message comes for the key. backdrop takes those colors in place of the
first, or samples the cover again itself where it did (`NowPlaying.artMessage`). Each song of a radio stream or a
one-page web player has a key of its own from then on, so the automatic preset and the song pulse follow them.
`playback.track.isrc` (Spotify, from musicman) is not read.

Since 0.108.0 sleeved answers `401` on `/art/current` and `/art/colors` without the token its WebSocket wants since
0.105.0 (`?token=`, or `&token=` after the key), unless it runs with `--no-token`. Its hello says the token over the
Unix socket only, here and through the relay's forwarded socket, and says none when it wants none. backdrop (since
3.116.0) passes the hello's token to the followers of the connection (`onHello(version, token)`, a late follower
too) and adds it to the cover URL it samples (`serverArtUrl`); a hello without one leaves it out, as an older sleeve
wants.

### The artist's pictures

Since 0.110.0 sleeved serves pictures of the playing track's artist, which musicman keeps (`musicman artists`, its
`artist_picture_files` view, docs/09-contract.md there): `GET /art/artist?key=<playback.track.key>&kind=portrait|background`,
with the token as `/art/current` takes it. `background` is a wide picture (width at least 1.5 times the height),
`portrait` one placed like a cover. sleeved picks one of the artist's pictures of that kind at random and keeps it for
the whole track; it answers 404 when the key is not the track playing, when there is no musicman database, or when
the artist has none. The artist is found by name in musicman's database: the track's artist as it is, then the first
of several (`A, B`, `A & B`, `A feat. B`). An artist musicman never looked up is looked up once through `musicman
artists pictures NAME --format=json` (about 7 s), which a request waits for up to 6 s; the lookup goes on past that, and a page asks once more 10 s after a 404 (0.110.1). The pictures live where
musicman runs (charon); a relay client's pages ask the server's sleeved through the tunnel, as for the cover.

A page shows them where a look asks, each falling back to the cover when sleeved answers 404 or is older:

| Setting | Meaning |
| --- | --- |
| `background: artist`, `artist@0.6` | the artist's wide picture in place of the cover: blurred, dimmed and animated by the same `--art-*` settings, over sleeve's own color or at that opacity; the colors behind the text are worked out from it |
| `lyrics_background: artist`, `artist@0.6` | the same, behind the lyrics alone |
| `--now-art: artist` (style) | the artist's portrait in the now panel's cover place; `cover` (the default) the album cover |

backdrop sends these only to a sleeve that is 0.110.0 or later here and in sleeved (`ARTIST_SINCE`, by the hello's
version), and sends `cover` in their place before, since an older sleeve refuses `artist`. The style fields offer the
artist backgrounds from 0.110.0 and show the panel's Picture field as "needs sleeve 0.110.0" before. The built-in
presets `lyrics-artist` and `artist-stage` use both. `palette.source:
cover` and the automatic preset keep reading the album cover.

Since 0.85.0 sleeved also answers `{ "type": "ping" }` at once with an empty reply, for a client that wants to know a
connection still works; an older one answers `Unknown command`, which says as much. backdrop's watcher needs none: a
Unix socket closes with sleeved, and the tunnel's (SleevedTunnel) closes when SSH's keepalive gives up.

## Requirements

- sleeve's shell installed (`just shell-install` in its checkout), and `sleeve` on `PATH` (a link to
  `src/cli/index.ts`) or a configured path.
- On Ubuntu, AppArmor blocks Electron's sandbox until `just shell-sandbox` has run once (sudo). Without it the start exits
  2 with that advice, unless `--no-sandbox` is given.

## `backdrop visualizer check`

A 1x1 window for two seconds is fine, with `--managed --geometry 1x1+0+0`. Since a start takes about 2 s, the check sees a
running process rather than a page, which is what it asks of GLava too. A status of 2 is the useful failure.

## The wallpaper layer

Built in sleeve 0.34.0 to 0.36.0, agreed 2026-11-04. The user wants to choose between these, sometimes on the same day, so none replaces
the others:

1. **In its own window over the wallpaper.** A window about the size of the lyrics, over mpv's wallpaper.
2. **As the backdrop itself.** The window takes the whole monitor and the lyrics only part of it, say the left third. The rest is left for
   GLava and whatever else, which backdrop stacks above it.
3. **As a layer between the two.** mpv's wallpaper at the back, sleeve over the whole monitor with a see-through background, and GLava on
   top. The wallpaper shows through sleeve's background while the lyrics stay solid.

backdrop stacks any order the user lists, so sleeve never needs to know what is above or below it, and a new neighbour asks nothing more of it.

### Areas

`--geometry` stays where the window is; `--lyrics-area` and `--now-area` say where content goes inside it, on `sleeve shell` and `sleeve ctl
display`, and as `lyricsArea` and `nowArea` over the socket. An area is `WxH+X+Y` relative to the window, each part pixels or a percentage of
the window: `33%x100%+0+0` is the left third, `67%x100%+33%+0` the rest. The default is the whole window.

- Text wraps and sizes to its area, within the same 22 to 44 px as a window, so a left third looks like a window that size. Nothing but the
  background paints outside the areas.
- `--now-position` places the panel inside `--now-area`. When the panel stands inside the lyrics' area, the lyrics keep clear of it; otherwise
  they ignore it.
- An area partly outside the window is clipped to it. One with no size, or a form it cannot read, is a bad option: status 2 at the start and
  status 1 from `ctl`, naming the value.
- Any geometry works, including one spanning monitors; one window per monitor is backdrop's choice.

### Background

`--background` says what fills the window, on `sleeve shell` and `sleeve ctl display`, and as `background` over the socket:

| Value | Meaning |
| --- | --- |
| `transparent` | nothing: what is behind the window shows |
| `#rrggbb`, `#rrggbbaa` | a color, and its alpha |
| `cover` | the current track's cover over sleeve's own dark color: opaque |
| `cover@0.6` | the cover at that opacity, over what is behind the window |

- The alpha is the background's alone: text and the panel stay solid. `_NET_WM_WINDOW_OPACITY` fades the whole window, so it cannot do this.
- `cover` is the blurred treatment a window shows, not the plain picture, and follows the user's `--art-*` settings in their `style.css`,
  `--art-animation: sleeve-art-flow` and its `--flow-*` included, unless a `--style` (since 0.46.0) sets them for this page.
- Without `--background`, the window is transparent under `--managed`, so nothing changes for an existing instance.
- The window's background is flat over the whole window, whatever `--lyrics-area` is. So a band of veil behind a row of lyrics is a page that is a
  band (`lyrics-ticker`: `placement` across the bottom, `background: auto`), which also has its veil and text colors worked out from the
  wallpaper under the band alone. In a page filling the monitor, `lyrics_background` with a color makes the band.
- backdrop's `background: auto` stays on backdrop's side: it works out a veil from the wallpaper (`veilBackground` in `palette.js`) and only ever sends
  `#rrggbbaa`, with `#0a0f1a99` until it knows the wallpaper. `auto@0.5` is that veil with its alpha times 0.5 (any factor up to 1), for a look with no text to read over it. sleeve gets a new one over `sleeve ctl display` for most new wallpapers, so changing it has to stay cheap.

### Style

Since 0.46.0, `--style NAME=VALUE` on `sleeve shell` and `sleeve ctl display`, once for each name, and `style` over the socket
(`{"style": {"--art-size": "512"}}`), set sleeve's stylesheet variables for one page, over the user's `style.css`:

| Names | What they change |
| --- | --- |
| `--art-*` | the cover: `--art-animation` (`none`, `sleeve-art-flow`, `sleeve-art-swirl`, `sleeve-art-swirl-css`, `sleeve-art-drift`, `sleeve-art-breathe`), `--art-size` (the side it is drawn at, 16 to 1024), `--art-blur`, `--art-scale`, `--art-opacity`, `--art-dim`, `--art-saturation`, `--art-fade`; since 0.48.0 `--art-fit: contain` (the whole cover, sharp, over the background, in the larger free side beside the lyrics area) with `--art-fit-position` (`auto`, `left`, `center`, `right`), `--art-fit-margin`, `--art-fit-radius`, `--art-fit-shadow` |
| `--flow-*` | `sleeve-art-flow`'s and the swirl's speed, resolution and frame rate, and the flow's bend |
| `--swirl-*` | `sleeve-art-swirl`: `--swirl-period`, `--swirl-delay`, `--swirl-size`, `--swirl-brightness`, `--swirl-timing`, and `--swirl-blur` and (since 0.50.0) `--swirl-tint` (`none`, `cover` or `#rrggbb`; the shader swirl too since 0.51.0; `cover` at full strength, its brightest channel full, since 0.52.0) |
| `--now-scale`, `--now-margin` | since 0.49.0: the now-playing panel's size and its distance from the window's edge |
| `--now-halo`, `--now-halo-size` | since 0.82.0 (refused before): a soft pill behind each line of the panel's text and its times, as `--lyrics-halo` does for the lyrics: an alpha 0 to 1 (0 off) and how far it reaches (0.35em). The now panel menu's `halo` (a) and `halo size` (z) set them, and the web page's now panel group |
| `--song-fade` | since 0.81.0 (refused before): a time, 800ms by default, `0` or `off` to cut. On a change from one song to another the now panel dips out and back (multiplying `--now-opacity`) with its text and cover swapped at the bottom, its colors ease and the new lyrics fade in over half of it. The window's cover crossfades over `--art-fade` (900ms, a CSS time); the lyrics menu's `song fade` sets both to the same (`songFadeChanges`, `0ms` for off) |
| `--now-text-scale`, `--now-cover-scale`, `--now-color`, `--now-color-dim`, `--now-glow`, `--now-weight`, `--now-title-weight`, `--now-background`, `--now-background-padding`, `--now-background-radius`, `--now-background-edge`, `--now-background-shape` | since 0.80.0 (refused before): the panel's text and cover sizes on top of `--now-scale`, its colors (`auto` or `#rrggbb`; no gradients, which the lines' ellipsis cannot draw), a glow in the text's color, weights, and a backing (`none`, `#rrggbb` or `#rrggbbaa`, with padding, corners, an edge fading in and `rect` or `ellipse`), over which the auto colors are worked out. The now panel menu sets each, the backing in its `backing` submenu |
| `--lyrics-background-shape`, `--lyrics-background-blur`, `--lyrics-halo`, `--lyrics-halo-size` | drawn since 0.79.0 (taken, and ignored, from 0.56.0): the lyrics background and scrim as `rect` or an `ellipse` fading out over `--lyrics-background-edge`; a blur of the window's cover behind the background (needs a background, nothing on an overlay, about double the compositor's time under a moving cover); a soft pill behind each row of the words in their shadow color at an alpha 0 to 1, reaching its size (0.35em) past them. The lyrics menu's `backing` submenu picks each |
| `--lyrics-opacity`, `--lyrics-current-opacity`, `--lyrics-coming-opacity`, `--lyrics-past-opacity`, `--lyrics-glow-opacity`, `--lyrics-background-opacity`, `--background-opacity`, `--now-opacity`, `--now-cover-opacity`, `--now-text-opacity` | since 0.78.0: an opacity for each part, 0 to 1 or a percentage, 1 by default (an older sleeve refuses the names). The lyrics menu's `part opacity` and the now panel menu's `opacity` (key o) step all but `--lyrics-background-opacity`, which the lyrics menu's `background opacity` covers through the veil's strength; the config takes all ten |
| `--lyrics-scrim*` | the scrim behind the lyrics over a busy cover: `--lyrics-scrim` (`auto` or 0 to 1), `--lyrics-scrim-blur`, `--lyrics-scrim-edge` |
| `--lyrics-*` text | since 0.56.0: `--lyrics-scale` (the text's size, 1 as the area gives it), `--lyrics-color` (the current line and the words sung) and `--lyrics-color-coming` (the lines and words to come), each `auto` or `#rrggbb`, `--lyrics-weight` (every line, 700), `--lyrics-current-weight`, `--lyrics-current-glow` (a length, `0px`), and the edge fades `--lyrics-fade-top` (20%), `--lyrics-fade-bottom` (24%), `--lyrics-clear-top` (8%), `--lyrics-clear-bottom` (0%). A fixed color is kept whatever is behind it; sleeve strengthens its shadow as contrast falls |
| `--lyrics-count-in` | since 0.70.0: the count-in after a break of 5 s or more, three dots filling over the next line's last seconds: a time (`3s` by default, `800ms`) or `off` |
| `--lyrics-backing-size`, `--lyrics-backing-opacity` | since 0.72.0: backing vocals, a line's parts in parentheses: their size against the line (`0.8em`) and how much of their color shows (`0.7`); `1em` and `1` draw them as the rest of the line |
| `--lyrics-background-*`, `--lyrics-art-*`, `--lyrics-flow-*`, `--lyrics-swirl-*` | since 0.57.0, with `--lyrics-background`: its edge (`--lyrics-background-edge`, a fade in from each side, `0%` hard) and corner radius (`--lyrics-background-radius`), and its cover's look, each name standing for the window's `--art-*`, `--flow-*` or `--swirl-*` of the same name on that layer alone |
| `--lyrics-background-X` and `--now-background-X`: `falloff`, `mask`, `gradient`, `shadow`, `inner-shadow`, `border`, `saturate`, `brightness`; `--now-background-blur`, `--now-background-opacity` | since 0.100.0 (the panel's refused before, the lyrics' ignored): the containers. `falloff` (`linear`, `smooth`) is how the edge fades; `mask` (`auto` or a CSS gradient, `#000` shows) stands in for shape and edge; `gradient` lies over the fill (the panel's shows without one, and from 0.102.0 the lyrics' too; before, the lyrics' needs a background, `#00000000` for the gradient alone, and backdrop's fields wait for one); `shadow` is `x y blur color` with no spread, and needs room between the area and the window's edge; `saturate` and `brightness` act only with a blur. A panel blur costs what the lyrics' does under a moving cover |
| `--lyrics-mask`, `--lyrics-mask-edge`, `--lyrics-margin`, `--lyrics-anchor` | since 0.100.0: the lyrics inside their background. The mask (`auto`, `on`, `off`) fades the text out with it: **from 0.100.0 an ellipse does so by default** (`off` is as before); about `20cqw` of margin keeps the lines inside one. The anchor is how far down the sung line stands (`auto` or a percentage). The mask edge's default is the expression `max(var(--lyrics-background-edge), 25%)`, which from 0.102.0 is `auto`: backdrop sends either for `normal` by the version and reads both back as it |
| `sleeve styles --json` | since 0.102.0: every style variable with its default. backdrop reads it with the version for the opacity fields' unset values (`readStyleDefaults`, `partFallback`), keeping its own copy of the ones not 1 for an older sleeve |
| `--lyrics-font`, `-font-style`, `-case`, `-letter-spacing`, `-line-gap`, `-outline`, `-rest-scale`, `-rest-blur`, `-current-background`, `-tilt`; `--now-font`, `--now-letter-spacing` | since 0.100.0: the lettering, font names unquoted; `rest` is every line but the one sung |
| `--lyrics-{sung,word,ahead,effects,translation,count-in,message,shadow}-opacity`, `--art-fit-opacity`, `--now-{title,artist,album,source,seek,track,times,badge,shadow}-opacity` | since 0.100.0: the rest of the opacities, 1 but for translation and badge (0.75), album and times (0.8) and track (0.25) |
| `--now-cover-radius`, `--now-cover-shadow`, `--now-cover-spin`, `--art-vignette`, `--lyrics-art-vignette` | since 0.100.0: the panel's cover (`50%` round, `8s` a turn while playing) and covers darker toward their corners |
| `--lyrics-background-blend` | since 0.101.0: a CSS blend mode of the lyrics background with the window behind it in the page; other than `normal` its blur shows nothing, text colors are worked out without it, and it does not reach the wallpaper under a see-through page |

Since 0.101.0 `--lyrics-word-effects` also takes `flicker`, `jitter`, `type` and `focus`. An older sleeve refuses a list holding any of
them, so backdrop leaves them out for it (`SleeveVisualizer.wordEffects`; `none` when no other is left).

The lyrics menu's `text` submenu (the `text` group of `styleFields`, also on the web page) sets the lyric text's own names
by steps of sleeve's defaults: `--lyrics-weight`, `--lyrics-current-weight`, the fades and clear strips at the top and
bottom, `--lyrics-scrim-blur` and `--lyrics-scrim-edge` (disabled while a lyrics background stands in for the scrim),
`--lyrics-count-in`, the backing vocals' size and opacity, and `--lyrics-swell-size` and `--lyrics-pulse-glow` (disabled
until their word effect is on). Flow-background tuning and the cover's animation and fit stay config-only.

`src/renderer/style.css` in sleeve lists each with its default. A sleeve older than a name's version does not know it and refuses it, as any name it does not take, so backdrop sends
each only to a sleeve of that version or later: the older of `sleeve --version` here and the version in the hello of the
sleeved the page loads from (the server's with the audio relay), restarting its pages when a hello lowers it. sleeve refuses (status 1 from `ctl`, 2 from `shell`) any other name,
`--art-layer-opacity`, `--lyrics-scrim-alpha`, (since 0.50.0) `--swirl-tint-color` and (since 0.57.0) `--lyrics-veil` (it works those out), and a value with anything but letters, digits, spaces and
`. , % ( ) # + -`, `url(` among them, or over 100 characters. Pass `NAME=VALUE` joined to the flag (`--style=--art-size=512`) or after it.

- A change merges with the page's earlier changes name by name; an empty value (`--style=--art-size=`) drops a name a change set. A name
  given at the start stays under any change until the page restarts, as the other start options do.
- `--art-size` and `--art-blur` apply when the cover is drawn: sleeve draws it again when a change sets either.
- Over a sharp cover (a high `--art-size`, little `--art-blur`) sleeve lays a scrim behind the lyrics area and strengthens the text's
  shadow by itself, as busy as the cover is; nothing for backdrop to do.
- Cost: `sleeve-art-swirl` costs about what `sleeve-art-flow` does; `sleeve-art-swirl-css` costs far more and is for comparing the two.
  A still sharp cover costs next to nothing. backdrop's still color at the load section's `image` level replaces the cover whatever its style.

backdrop sends `style` (`visualizer.instances[].sleeve.style`) only to sleeve 0.46.0 or later; an older sleeve shows the page without it.
The panel's `--now-scale` and `--now-margin` go only to 0.49.0 or later, which first takes them; before it they are left out
and the rest of the style is sent, since a refused name would keep the page from starting. The same goes for the lyric text's
`--lyrics-*` names other than `--lyrics-scrim*` (0.56.0), and for `--lyrics-background-*`, `--lyrics-art-*`, `--lyrics-flow-*` and
`--lyrics-swirl-*` (0.57.0).

### Styles

Agreed by the user 2027-01-01. sleeve's side is in 0.118.0; built here in 3.140.0 (`src/visualizer/styles.js`, `daemon/Styles.js`; how it works is in `docs/specs/visualizer.md`). A preset says everything about where things are and
what moves behind them: the layout, positions and sizes, GLava's instances, the wallpaper, and the page's background with
its cover animation or shader. Picked apart from it are only the looks of the text, a style of each of three kinds: `colors`,
`lettering` (fonts, weight, case, spacing, outline) and `words` (how words show as they are sung). The user's rule: a style
never has to do with position, placement or which shader runs. sleeve's `layout` and `background` styles are so not offered here.

**What sleeve promises**

- `sleeve presets styles --json`: `{ KIND: [{ name, summary, display }] }` on stdout, status 0, without sleeved. `display` is a
  display change as the socket takes it (`background`, `words`, `wordEffects`, `style` and so on). Since 0.118.0 a style of the user's own has `own: true`, and a
  background or color style `hardToReadWith`, the styles of the other kind it is hard to read with. The first of a kind is sleeve's default.
- A style sets only what is of its kind, and each setting and stylesheet variable is of exactly one kind. Styles of
  different kinds so never undo each other, in any order.
- A style's name keeps its look, but for the user's own, which never take a name of sleeve's. One may be added in any version; one is renamed or dropped only with a version note here.
- `sleeve presets properties --json` (0.118.0): `[{ name, kind, label, help, since, default, control }]`, every setting and variable
  with the kind it is of, a line of help, the version it came in (values a setting got later are not told apart), what it is when no look sets it, and its range or values.
  With it backdrop knows what to clear when a style takes the place of a preset's own settings of that kind.
- `background` is more than the page's: also the lyrics' background, `--lyrics-background-*`, the halo, the mask, the scrim, the plate
  (`--lyrics-current-background`) and the now panel's backing. All of it stays the preset's.

**What backdrop does with them**

- It reads both from the installed sleeve, beside its version when a menu or the page needs them (0.3 s), and the daemon keeps what a pick comes to, so its start waits for nothing. A style of the user's own changed later takes effect when picked again. For a page that
  another version of sleeve serves, `since` says what to leave out. New styles show up by themselves. With a sleeve too old, the pickers are left out and the presets look as they do now.
- A preset names a style of each kind to start from, and may have settings of its own over them. A style picked clears all of its
  kind that the preset sets, with null for each name, and nothing of `layout` or `background`.
- A style picked **stays when the preset changes**, until "preset's own" is picked. So it is no live change, which is kept by instance
  name: the picked styles are a layer of their own, over the preset and under the live changes, for the sleeve page of
  whichever preset shows. It outlives `backdrop restart` as the live changes do. One set for every monitor to begin with.
- The three pickers take the lyrics gallery's place. Its 20 looks become styles, or a few styles under one
  name, without what they set behind the words; the user's own `lyric_looks` go on working.
- Presets that differ only in colors, lettering or words become one; those with another background stay presets of their own. An
  old name that goes this way goes on working as its preset with its styles, wherever a name is kept: the
  config's `preset`, `monitor_presets`, `preset_elsewhere`, the rules, `screensaver.preset` and `preset_without_lyrics`, the restart
  handover, the check before a delete, the screenshots' names, and ratings once there are any. A preset the user saved
  under a built-in's name wins over the old name. The user's own presets are left as they are.
- Random styles are one of each of the three kinds, passing over colors that are hard to read on the preset's background
  (`hardToReadWith`, where its background is one of sleeve's). One thing is random at a time: presets leave the styles (since 3.154.0).
- New presets are only the layouts missing here: a few lines low on the screen as subtitles, a strip along the top, and a
  card above the lyrics for a monitor on its side.
- The colors picker marks what is hard to read on the preset's background (`hardToReadWith`): dark ink on anything but paper, light colors on paper.

### The lyrics background

Since 0.57.0, `--lyrics-background FILL` on `sleeve shell`, `--lyrics-background` on `sleeve ctl display` and `lyricsBackground` over
the socket put a background behind the lyrics area alone, over whatever the window's `--background` shows:

| Value | Meaning |
| --- | --- |
| `none` | nothing (the default); `transparent` means the same |
| `#rrggbb`, `#rrggbbaa` | a veil in that color |
| `cover` | the cover, opaque over sleeve's own dark color |
| `cover@0.6` | the cover at that opacity, over the window |

- The cover is a layer of its own, sized by the lyrics area (`--art-scale` is in the area's longer side there), with the window's
  `--art-*`, `--flow-*` and `--swirl-*` unless a `--lyrics-art-*`, `--lyrics-flow-*` or `--lyrics-swirl-*` style name says otherwise:
  `--lyrics-art-size=512`, `--lyrics-art-blur=0`, `--lyrics-art-scale=1` is a sharp cover behind the lyrics over a blurred window.
- Cost: a cover in one place costs one layer, as before. A cover in both the window and the lyrics area draws two, a shader each
  when each has one; backdrop's cost figures for a look apply per layer.
- The lyrics get text colors for what they stand on, worked out from the veil or the cover over the window's colors; the panel
  keeps the window's. The scrim gives way to a lyrics background: nothing for backdrop to do.
- It goes with the lyrics: hidden with `--hide`, and nothing at all with `--lyrics-area none`.
- backdrop sends it only to 0.57.0 or later; an older sleeve refuses it, and the page would not start.

backdrop names whole cover looks with `sleeve.cover` (`blurred`, `flow`, `swirl`, `sharp`; `SLEEVE_COVERS` in `settings.js`), each
setting the same nine names (`--art-animation`, `--art-size`, `--art-blur`, `--art-scale`, `--art-opacity`, `--art-dim`,
`--art-saturation`, `--swirl-period`, `--swirl-size`) so a switch from one to another leaves nothing of the first; `style` lays over the cover's. `blurred` is sleeve's
own defaults, so it overrides those names in the user's `style.css`. sleeve sees only the resulting `--style` names: nothing new on
its side.

### Size

A window is exactly the size asked for since sleeve 0.39.2. Before it, one the size of its monitor came out 1 px short each way, leaving a line of wallpaper at the right and bottom under a
see-through background. backdrop worked around that from 2.50.1 by resizing the window, and no longer does, so use 0.39.2 or later for the wallpaper layer.

### Stacking

backdrop still owns stacking; sleeve never restacks once running, and marks nothing. A window that can now cover a monitor and be opaque would
hide every other window until it is placed, so `--map-below` maps it at the bottom of the stack, once, as GLava does for itself. It needs
`--managed`. Checked by polling the root's stack about every 30 ms: with it, at the very bottom in every sample once mapped; without it, on top.

### Colors

The stdin line is unchanged, and sleeve works out the rest. With a transparent background it should describe what shows behind the window, so
sample the strip under `--lyrics-area`, not the whole window, or a left third gets colors from the entire monitor. An opaque background ignores
the line. A see-through one blends over it (unit tested, and readable over a real veiled wallpaper on 2026-11-05, one wallpaper so far). GLava above sleeve does not affect this.

### Cost

`just bench-gpu` in sleeve measures this in the real shell with a placeholder track, and keeps every run in its `benchmarks/gpu.jsonl`. Averages
on Iris Xe at 2560x1440 with the lyrics in the left third, one or two runs each so far, in percent of the render engine's time:

| Window | Electron's GPU process |
| --- | --- |
| Transparent | 1.0 |
| See-through color | 2.3 |
| Still cover | 2.6 |
| Cover with `sleeve-art-flow` | 8.1 |
| Cover with flow at full size and 60 fps | 14.8 |
| Cover with `sleeve-art-drift` | 15.9 |

The compositor's share could not be told from its noise: picom alone read 15 to 25 with no sleeve window, and 20 to 29 with a transparent one, while
opaque scenes ran at the bottom of the stack and leave it out altogether. Repainting only the areas has not been built, since nothing here calls for it.

A start took 1.5 to 2.8 s in those runs, and 3.7 to 4.1 s during a library run. A stop took 67 to 375 ms.

### Example

The lyrics as the backdrop and bars beside them, no mpv wallpaper:

```yaml
visualizer:
  enabled: true
  instances:
    - name: lyrics
      engine: sleeve
      opacity: 1
      placement: {anchor: fill}
      sleeve: {lyrics_area: 33%x100%+0+0, background: cover}
    - name: bars
      module: bars
      rect: {x: 33%, y: 0, width: 67%, height: 100%}
```

The wallpaper at the back, sleeve over it, GLava on top (list order is stacking order, first lowest):

```yaml
visualizer:
  enabled: true
  instances:
    - name: lyrics
      engine: sleeve
      opacity: 1
      placement: {anchor: fill}
      sleeve: {lyrics_area: 33%x100%+0+0, background: '#10203099'}   # or auto: a veil worked out from each wallpaper
    - name: bars
      module: bars
      placement: {anchor: bottom, width: 100%, height: 25%}
```
