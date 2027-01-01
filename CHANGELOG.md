# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.162.0] - 2027-01-01

### Added

- A background of its own behind any preset: the wallpaper, the song's cover in each of its looks, a picture of the artist, or projectM. `backdrop visualizer background NAME`, `background` in the
  visualizer menu (`b`) or on the web page. It is on every monitor and stays when the preset changes and over a restart, until `--clear` (`as preset` in the menu).
- Random backgrounds, with every song or every few minutes, like presets, GLava presets and lyric styles: `backdrop visualizer random backgrounds song`, the menus' `randomize`, or R and M with the
  background chosen with J and K, where H and L step through them and 0 to 3 rate them (`backdrop visualizer rate 3 background:cover-swirl`).

## [3.161.0] - 2027-01-01

### Changed

- The presets listed are 35 in place of 103: each is another arrangement of the lyrics, the song, pictures and visualizers. Those that only had another visualizer, colors, lettering or cover
  look are no longer listed, since all of that can be changed on any preset. Their names still work, in your config, in automatic rules and with `backdrop visualizer preset NAME`, and your own
  presets are always listed.
- One list, with lyrics or without: the menu's load preset has every preset in one grid, sorted by arrangement, and `--next`, `--previous`, the keys and random presets go through all of them.
- `lyrics-wave` and `lyrics-panel` are new names, for the arrangements of `lyrics-blurred-swirl` and `lyrics-blurred-sunamu`.

### Fixed

- `artist-ring`: the portrait is in the middle of its ring. It sat 60 pixels above it.

### Removed

- `backdrop visualizer random from` and the menu's `presets from`: random presets are of all that are listed.

## [3.160.0] - 2027-01-01

### Added

- `display.veil` (`off`, `light`, `medium` by default, `strong`) keeps bright backgrounds from getting in the way of what lies over them: a wallpaper, an album cover, a picture of the artist or a
  projectM preset is darkened as far as its brightness needs, and a dark one shows as it is. It is in the background itself, under every lyric and visualizer, and follows a video as it plays.
  Set it with `backdrop visualizer veil LEVEL`, in the menu under customize (`veil`), or on the Config page. The info label says how much darker it makes the wallpaper.

### Changed

- The menu's veil slot is now `background`: the wallpaper, a fixed shade, or the cover or artist in any of their looks.

### Removed

- `display.even_out` and `backdrop visualizer even`, which `display.veil` takes the place of. Delete the key from your config.
- The veils a lyrics page worked out from the wallpaper (`background: auto`, `muted`, `neutral`, `rich` and the others). A preset naming one goes on working, with the wallpaper under `display.veil`.

## [3.159.1] - 2027-01-01

### Fixed

- The keys panel has one `preset` for all presets, with lyrics or without. `R` and `M` on `preset` picked only those without lyrics, and set random back to those each time, since the ones
  with lyrics were a row of their own.

## [3.159.0] - 2027-01-01

### Changed

- Picking a preset for one monitor, in the menu's load preset or with `backdrop visualizer preset NAME -m MONITOR`, turns the random presets of that monitor off,
  which replaced it within a minute or a song before. The menu says so, and Escape takes both back.
- Load preset opens on the monitor under the pointer when every monitor has a preset of its own. It opened on all monitors, where a pick then showed nowhere.

## [3.158.0] - 2027-01-01

### Added

- `backdrop visualizer try FILE` shows a preset file of GLava's gallery on the desktop without saving it, on each GLava visualizer
  that shows; `--clear` drops the unsaved changes. glava-gallery's web page (glava 1.63.0) has a button for it.

## [3.157.0] - 2027-01-01

### Added

- Eleven presets with pictures of the artist, most beside or over the wallpaper rather than in its place: `artist-fade`, `artist-oval` and `artist-horizon` melt a
  wide picture into the wallpaper behind the lyrics, `artist-photo` frames it, `artist-ghost` lays it faintly over the wallpaper, `artist-portrait`,
  `artist-medallion` and `artist-ring` show the portrait (in a ring that moves with the music in the last), `artist-pane` and `artist-swirl` fill the screen, and
  `artist-radials` is for songs without lyrics. An artist with no pictures shows the cover. Needs sleeve 0.110.0 or later.

## [3.156.1] - 2027-01-01

### Added

- `backdrop --help` has a Filters section: tags, named looks, measures and colors. The man page has one too, listing every look, measure and color with examples,
  and backdrop-config(5) shows looks of your own.
- `backdrop help look:quiet`, `backdrop help brightness` and `backdrop help teal`: a page with examples for each look, measure and color word.
- Completions: the looks are a list of their own after `--tag`, each with its item count and what it means; after `--where`, each measure and color is described
  and whole conditions are offered as examples.

### Fixed

- In bash, a tag with a colon (`look:dark`) is completed past the colon.

## [3.156.0] - 2027-01-01

### Added

- Named looks to filter wallpapers by, one press each on the web Library page: `quiet`, `symmetric`, `soft`, `stark`, `warm`, `cool`, `night`, `earthy`, `muted`,
  `jewel`, `smooth` and `flashing` beside the ones there were. Each is a tag (`look:quiet`), so `next`, the playlist, the lists and the menu take it too.
- Your own looks: set conditions on the Library page and save them under a name, or write them in the config as `library.looks`.
- How often a video flashes is measured, as milkglass does for projectM presets: on the `I` panel, the Library page and for `--where "flashes>=2"`.

### Changed

- Skipped items are measured too. Videos are measured once more for their flashes, by the daemon bit by bit or `backdrop rescan` at once.

## [3.155.0] - 2027-01-01

### Added

- `S` on an empty workspace saves all that shows there as a new preset, named by the day (`saved-010127`, then `saved-010127-2`): the preset with
  your changes, the GLava look, the styles of the lyric text and the projectM preset. Nothing on the screen changes, and you can refine it later.
- `projectm.start`: the projectM preset a look starts with and stays on.

## [3.154.1] - 2027-01-01

### Fixed

- The picture at the top of load preset keeps its height with rofi 2.1.2-dev+nh.66, which would otherwise show it smaller, and the buttons under it at another
  height for each screenshot's shape.

## [3.154.0] - 2027-01-01

### Changed

- One thing is randomized at a time: presets, GLava presets or styles. Turning one on turns off the one before, and the others stay as you
  picked them. Of several that were on, the presets go on, else GLava's.
- On an empty workspace, `R` and `M` randomize what `J` and `K` chose, every song or every minute, and `O` stops it.
- `H`, `L` and the ratings `0` to `3` are for what is randomized, unless you choose something else with `J` and `K`. That choice holds until you
  randomize something else.

### Removed

- The keys `B`, `Y`, `G` and `S`, and random styles with each random preset (`visualizer random styles preset`).

## [3.153.2] - 2027-01-01

### Fixed

- A new preset on one monitor no longer fades the visualizers on the others out and in.
- Random GLava presets come on a monitor with a preset of its own too, each monitor getting another one. With such a preset on every monitor,
  nothing changed.

## [3.153.1] - 2027-01-01

### Changed

- Nothing in use: the workspace keys for the wallpaper are now tested with a real daemon and mpv.

## [3.153.0] - 2027-01-01

### Added

- `J` and `K` on an empty workspace choose what the keys change: the preset, the lyrics preset, the GLava preset, the projectM preset, the styles of the
  lyric text or the wallpaper. `H` and `L` then show the one before and the next, and `0` to `3` rate it. The panel `?` opens lists them
  with what shows and your rating.
- Your own ratings for GLava presets and for styles, which random picks follow: one rated higher comes more often, one rated 0 never. GLava's are in
  glava-gallery's file, so both show the same. Also by `backdrop visualizer rate 3 glava:halo-nova` and `style:karaoke`, and with `0` to `3` in the menu's GLava gallery.

### Changed

- `H` and `L` take the place of `P` and `N`, and the switch for random lyrics presets is `Y` instead of `L`.
- The `I` panel names your rating and the community's (the one in a projectM preset's file) apart.

## [3.152.0] - 2027-01-01

### Added

- The web Library page shows what each item was measured as: how much of it each color covers, its main colors and looks, and a bar for brightness,
  contrast, dark, color, detail, symmetry, motion and jerk.
- Filters by those values: sliders and color buttons on the Library page, and `--where` for `playlist`, `next`, `menu` and the lists, as
  `--where "brightness<0.3"` or `--where "dark blue + dark green>30%"`. Colors are hues (`blue`, `teal`), tones (`dark`, `pastel`, `neon`, `jewel`, `muted`, `earth`)
  or both, by the share of the picture they cover. The schedule's rules and wallpaper presets take `where` too.
- Saved playlists: `backdrop playlist --save "deep forest"` keeps a filter under a name, and `backdrop playlist "deep forest"`, the menu's playlist page and
  the Library page play it; what is downloaded later and matches joins it. They are the config's `display.wallpapers`, so a visualizer preset can name one.
- `backdrop playlist` takes `--min-rating` and `--kind`.
- The info label always names the GLava look, by the gallery preset it comes closest to (`halo-nova (changed)`) when it is none exactly, and the panel of `I` names it too.

### Changed

- Every item is measured once more for its colors, in the background over the next hours, or at once with `backdrop rescan`.

## [3.151.1] - 2027-01-01

### Fixed

- Web pages already open stay connected when `backdrop restart` or an install restarts the web interface; they said `disconnected`
  until the page was opened again with its new address.

## [3.151.0] - 2027-01-01

### Changed

- projectM presets go by the short names milkglass 0.18.0 gives them (`Geiss: Solar Flare Reptile`) in the notification, the panel of `I`, the menu and
  state.json's `preset`, in place of file names of up to 155 characters. The menu lists a folder's presets by that name.

## [3.150.0] - 2027-01-01

### Added

- How symmetric each wallpaper is, from left to right, is measured with the rest when it is imported or downloaded (`measured.symmetry`
  with `--json`), as milkglass does for projectM presets. The daemon measures the ones you have again while the machine has
  room; `backdrop rescan` does them at once.
- `F1` on an empty workspace turns the info label on and off; the panel `?` opens lists it.

### Changed

- `I` on an empty workspace also tells about the wallpaper, where no projectM preset shows: its rating, file, looks, colors and measures.
- The panel `I` opens stands right above the info label, and moves with it.

### Removed

- The info label's buttons in the menus: `F1`, or `backdrop visualizer label`, sets it.
- The info label's `projectm` line: `I` shows the projectM preset and its rating.
- Its `waiting` line about random presets; `backdrop visualizer random` still says when they wait.

## [3.149.0] - 2027-01-01

### Added

- The info label says why something you asked for does not happen: random presets that wait because each monitor has a preset of its
  own, and images only or covers held still because the machine is busy, on battery or drawing without the GPU.
- It names the projectM preset showing with its rating, which Shift and 0 to 3 change, and the wallpaper's number and rating
  (`display.info_label_wallpaper`, on by default).
- A `*` after the preset's name on it: the preset has changes that are not saved.

## [3.148.0] - 2027-01-01

### Added

- projectM plays a playlist made in `milkglass-gallery`, by rating, measures, traits and colors: `projectm.playlist`, or `playlist ▸` in the menu's
  projectM `look ▸`. It needs milkglass 0.16.0.

## [3.147.1] - 2027-01-01

### Fixed

- Ctrl-[ closes the panel of keys too, as Escape and `q` do, and so does Escape with Shift held.

## [3.147.0] - 2027-01-01

### Added

- `I` on an empty workspace shows what milkglass has found about the projectM preset, at the bottom left of the monitor: your
  rating and the one in its file, its traits, colors and measures. It follows the preset, and stays until `I` is pressed again.

## [3.146.0] - 2027-01-01

### Added

- The info label marks what is being randomized with a shuffle icon: after the preset, the GLava preset and the styles that
  change by themselves, and beside `random`.

## [3.145.1] - 2027-01-01

### Fixed

- Random presets for one monitor never changed it: each pick failed. They come now, from the menu, the keys and `-m`.
- Random presets for every monitor wait while each monitor has a preset of its own, which they leave alone. They went on
  out of sight, and the styles of the lyrics changed with them. `backdrop visualizer random` says when they wait.
- The info label names the styles that change with another monitor's presets.
- `randomize` in the visualizer menu sets the presets of the monitor under the pointer when it has one of its own.

## [3.145.0] - 2027-01-01

### Added

- Presets, GLava presets and the styles of the lyrics can each be randomized on their own: `randomize` in the visualizer
  menu is now a page with a button for each, and `backdrop visualizer random` takes `presets`, `glava` and `styles`.
- Random presets can be of the lyrics presets, the visualizer presets or all of them, whatever is shown:
  `backdrop visualizer random from lyrics`, or `presets from` on that page.
- On an empty workspace `B`, `L`, `G` and `S` (with Shift) switch random backdrop presets, lyrics presets, GLava presets and
  styles on and off. The panel `?` opens lists them with how often each changes.

### Changed

- Random presets no longer always change the styles of the lyrics. `backdrop visualizer random styles` says when they
  change: `preset` (with each random preset, as before and still the default), every song or few minutes, or `off`.
- The info label names each thing that is random: `lyrics presets every minute`, `styles with each preset`.
- `R` and `M` set how often for everything random that is on, and `O` stops all of it, not the presets alone.
- `random gallery` and `random lyrics` are now `random glava` and `random styles`; the old names still work.

## [3.144.2] - 2027-01-01

### Fixed

- Menus with pictures, as load preset, no longer jump up and down as the highlight moves between buttons with and without one. In load preset the buttons above the
  presets show the screenshot of the preset in force; elsewhere, as `only this folder` in a projectM folder, a plain placeholder.

## [3.144.1] - 2027-01-01

### Fixed

- The log says what a cover's level was set to; the value was lost.

## [3.144.0] - 2027-01-01

### Added

- Evening out (`display.even_out`, `backdrop visualizer even`) takes the covers and artist pictures behind lyrics too: a white cover is darkened and a dark one
  brightened with each song, toward what its look shows of a middling cover. The `collage`, `collage-tinted`, `sharp-tinted` and `duotone` covers stay as they are.
- The veils that follow the wallpaper's brightness follow a video as it plays, not only its start: every 10 s, while the machine is not busy.

## [3.143.1] - 2027-01-01

### Changed

- The notification of a projectM preset shows the preset's colors centered under its picture, with notifyd 0.79; they stood before the traits. Other notification
  servers leave them out.

## [3.143.0] - 2027-01-01

### Changed

- `?` on an empty workspace opens a panel on the backdrop with the keys there are, in the info label's style, instead of the rofi menu. It stays open while keys are
  pressed and lights each one while it is done, red if nothing came of it; Escape, `q` or `?` closes it.
- The letters there take Shift now, so that none is hit by chance: `N`, `P`, `R`, `M` and `O`. The ratings stay `0` to `3`.

## [3.142.1] - 2027-01-01

### Fixed

- Evening out goes by what a projectM preset draws at the time, with milkglass 0.14: one that a song left dark was darkened further, since its analysis, with
  made-up music, had found it bright. Presets need no analysis for it any more.

## [3.142.0] - 2027-01-01

### Added

- Evening out: wallpapers and projectM presets are taken toward the same brightness and color, so that what is behind the lyrics and bars stays alike from one to the
  next. It is off at first: `even out` in the customize menu (`e`) steps it through 25, 50, 75 and 100%, and `backdrop visualizer even 60` or `display.even_out` take
  any strength. A veil goes over that, worked out from the picture as it then shows. projectM presets need milkglass 0.13 and its `--analyze`.

### Changed

- The projectM trait `follows the sound` is now `sound`, as in milkglass 0.12. A config with the old name still works.

## [3.141.0] - 2027-01-01

### Added

- Each item is measured once: how bright, colorful and detailed it is, its main colors, and how much and how evenly a video moves. What that comes to is a
  tag: `look:dark`, `look:bright`, `look:gray`, `look:colorful`, `look:plain`, `look:busy`, `look:calm`, `look:lively` and `look:jerky`. They work wherever tags do,
  as in `backdrop next --tag look:calm` or `backdrop playlist --tag look:dark`; `backdrop tags look:` counts them.
- Imports and downloads measure new items. The daemon goes through the rest of the library, one every 15 seconds while the machine has room; `backdrop
  rescan` does them at once.
- `--json` gives the numbers as `measured`.

## [3.140.0] - 2027-01-01

### Added

- Styles for the lyric text, picked apart from the preset: its colors, its lettering and how the words move, as sleeve 0.118.0 lists them, your own
  included. They stay when the preset changes and after a restart, until set back to "as preset". In the menu under customize, lyrics, `styles`, with sets
  such as karaoke, typed and storybook; on the web page under Styles. Colors hard to read on the preset's background are marked.
- Random presets come with a random style of each kind, without colors that would be hard to read. Escape in load preset puts the styles back too.
- The info label names the styles picked.

### Changed

- The lyrics gallery is now `saved looks`, with the looks you saved. Its built-in looks are styles and sets of styles; those that only changed what is behind
  the words are left to the presets. `visualizer random lyrics` picks styles, and needs sleeve 0.118.0.

## [3.139.0] - 2027-01-01

### Added

- Presets for three more layouts: `lyrics-subtitles` (a few lines low on the screen), `lyrics-strip-top` (the song along the top) and
  `lyrics-tall` (a card with the cover over the lyrics, for a monitor on its side).

### Changed

- The presets with lyrics are grouped by layout: panel left, panel right, left column, song below, song and wave below, song above, card above and
  lyrics alone. Load preset opens on the layout of the preset in use; `g`, or the button naming it, lists the layouts. The web page and `backdrop
  visualizer preset` list them under a heading each. Your own presets are sorted in by where their lyrics and song are.

## [3.138.0] - 2027-01-01

### Added

- Many more fonts for the lyrics and the song panel: some 50 known ones, sans, narrow, serif, typewriter, handwriting and poster letters,
  of which the menu and the web page offer those installed on the machine. The menu draws each in its own letters. A font set in the
  config shows by its name. Weights go up to 900.

### Changed

- Random presets, `n` and `p`, and `visualizer preset --next` and `--previous` stay in the group of the preset shown, visualizer only or with
  lyrics. Load one of the other group to change over.

## [3.137.0] - 2027-01-01

### Changed

- The presets are split into visualizer only and with lyrics. The menu's load preset shows one group at a time, opening on the one of the
  preset in use; `t`, or the button naming the group, goes to the other, and `random now` picks from the group shown. The web page and
  `backdrop visualizer preset` list them under two headings.

## [3.136.0] - 2027-01-01

### Added

- Keys for the visualizer on an empty workspace: `?` opens its menu, `n` and `p` show the next and previous preset, `0` to `3` rate the
  preset (with Shift, the projectM preset), and `r`, `m` and `o` change presets by themselves with every song, every minute or not at all.
  They act on the focused monitor and never take a key from a window, i3, a menu or the lock screen. `display.keys: false` turns them off.
- Presets have ratings, 0 to 3: by key, with 0 to 3 in the preset grid, or `backdrop visualizer rate 3 [PRESET]`. Random presets pick a
  higher rated one more often and never one rated 0, which next and previous pass by too.
- The info label says what changes by itself on that monitor and when: `random  preset every 5 minutes, in 3 min`. It names the preset's rating too.
- `backdrop visualizer preset --previous`.

## [3.135.2] - 2027-01-01

### Fixed

- `backdrop restart`, and the restart after an update, keeps changes made in the visualizer menu that were not saved as a preset.
  They were dropped while the presets stayed.

## [3.135.1] - 2027-01-01

### Fixed

- The veil is always under the visualizers. Turned on over a preset that has none (halo-nova, say), it was drawn over them.
  Over projectM, which fills the monitor, a page with lyrics still goes on top so they can be read.

## [3.135.0] - 2027-01-01

### Added

- `randomize preset` in the visualizer menu, beside `load preset`, and on each monitor's page: another preset with every song or
  every few minutes.
- One monitor can change its preset by itself, with every song or every few minutes: `randomize` in the menu's load preset stays
  there with a monitor as the target, and `backdrop visualizer random presets song -m HDMI-0` does the same. The other
  monitors keep theirs.

### Changed

- In the menu's preset and look grids, the buttons that are no preset (the monitor, random, randomize, info label, keep, none)
  are amber, so they stand out. `random` reads `random now`, since it picks once.

## [3.134.1] - 2027-01-01

### Fixed

- The veils that play with focus are for sleeve 0.116.0, the version they were released in: sleeve 0.115, which does not draw
  them, was sent their settings.

## [3.134.0] - 2027-01-01

### Added

- The visualizer keeps in time with music relayed from the other machine. The relay asks that machine how late its speakers
  play (141 ms for a Bluetooth speaker, say) and shows the music as far behind, or as soon as it can when they are quicker.
- `audio_relay.offset_ms` moves it by hand, at once when saved: below 0 when the bars trail the sound, above when they lead it.
- `backdrop audio status` says how far behind the relayed music plays; `--json` has it in `relay` (`lagMs`, `targetMs`,
  `speakersMs`, `droppedMs`).

### Fixed

- The relayed music no longer falls further behind with each stall of the network, which could leave the visualizer most of a
  second late until the relay started again. What comes too late is dropped, a short skip in the bars.

## [3.133.2] - 2027-01-01

### Changed

- Ratings sync while kept items download. The downloads, which can take 15 minutes, held up both machines' ratings before.
- A machine that is off is logged once, again when the reason changes, and when it is back, rather than at every try: by the
  sync, the audio relay and its lyrics.

### Fixed

- The details window (Shift+I) opens without the wait of over a second the first time. Reading GLava's gallery presets took most
  of it and now takes a twentieth of a second; sleeve's settings are read shortly after the menu opens.
- After GLava started again on one monitor, a later change of settings could leave something out on the others.

## [3.133.1] - 2026-12-31

### Changed

- `visualizer check` runs 16 looks at a time and so takes about a minute with every preset. All at once they took every
  connection the X server has, and programs started meanwhile failed.

### Fixed

- The daemon no longer ends when the X server refuses it a connection; it tries again later.
- When this machine starts or stops playing another's music, the lyrics page beside a GLava stays up rather than starting twice,
  and the visualizer leaves the relay's sink before it goes, which logged "Audio source not found".
- Stopping the daemon just as it starts the relay leaves no ssh behind.
- Music that starts in the moment the visualizer begins to listen for it is noticed.
- A saved lyrics look can be picked with the arrows to be replaced, once confirmed; it said the look exists.

## [3.133.0] - 2026-12-31

### Added

- `status` names the monitor whose wallpaper is off, says the right reason for it, and still lists its visualizers.
- `mode_reason` in `status --json`: why videos are held back (`load`, `battery` or `preset`). The web's Now and Status pages say
  it too, where they blamed the system load each time.

### Changed

- A download whose file turns out smaller or shorter than the source lists tries the next variant with `--upgrade` too, and
  what was measured is kept when the same search runs again, so it is not fetched again on every run.
- A full disk stops a download run with one message, as a rate limit does.
- While the music fades the dim, the visualizer's colors change once rather than at each of its ten steps.

### Fixed

- `visualizer check` no longer fails every preset of the config when `monitor_presets` gives a monitor one of them.
- Partial files of interrupted downloads are removed, by the next download and by the daemon once a day.
- A stalled download counts as a lost connection, so `sync` tries the item again soon rather than a day later.
- Changing a setting keeps the comment at the end of its line, a key in a `{ ... }` section can be reset, and a section left
  empty (`display: ~`) can be given settings.
- A full hostname under `hosts` (`minerva.lan`) no longer warns of an unknown key.
- Bash completion offers saved searches with an apostrophe, and no longer runs anything written in one.
- The automatic preset decides again when a monitor comes, goes or becomes the primary one.
- The visualizer's wallpaper colors are worked out again when a monitor changes its resolution.
- Turning bounce on or off goes by the monitor's own video duration.
- A full runtime folder while mpv restarts no longer ends the daemon.

## [3.132.0] - 2026-12-31

### Added

- Ten veils that play with focus (they need sleeve 0.116.0, which also keeps the dark layer behind the lyrics off where
  the picture is soft): `focus-pull` (the turning cover comes into focus and melts into color again), `focus-trade` (one copy
  sharpens as the other melts), `sharp-over-soft`, `sharp-in-haze`, `sharp-in-shadow` and `bokeh` (one copy sharp and one
  blurred, mixed four ways), `focus-rim` (sharp at the edges, soft under the lyrics), `focus-lens` (the reverse),
  `focus-sweep` (a band of focus drifting across) and `develop` (each song's cover sharpens once from its colors, like a
  photograph). They are in the menu's veils and covers, and as `cover` in the config.
- Seven presets of them: `lyrics-focus-pull`, `lyrics-focus-trade`, `lyrics-sharp-over-soft`, `lyrics-bokeh`, `lyrics-focus-rim`,
  `lyrics-focus-sweep` and `lyrics-develop`.

## [3.131.1] - 2026-12-31

### Fixed

- `backdrop mode` works where there is no screen to ask for the pointer, as over ssh or from cron; since 3.125.0 it failed
  there with two or more monitors.

## [3.131.0] - 2026-12-31

### Added

- `backdrop visualizer import FILE [NAME]`: a preset file of GLava's gallery becomes a preset of the config
  (`visualizer.presets.NAME`), with its settings, colors and any GLSL of its own. `--replace` writes over one of that name.
  The gallery's web page (glava 1.59) exports with it.
- `backdrop retry` also starts a visualizer that kept exiting and was given up on.

### Changed

- On battery no video is reversed or smoothed on this machine, unless `backdrop encodes force` asked for it; `backdrop
  status` says what waits. An offload host still makes them.
- A visualizer that keeps exiting is tried again every 10 minutes, where it stayed gone until a reload.
- `status`, `stop`, `next`, `prev`, `mode`, `retry`, `keep`, `skip`, `undo` and `go-next` work in spite of an invalid value
  in the config file: they warn of it and use the default. An invalid path still stops them.
- The info label's line with `cpu`, `gpu` and `mem` is its last.

### Fixed

- Deleting a preset that an automatic rule, a monitor or the screensaver uses is refused, naming what uses it: it left a
  config the visualizer could not start with.
- A monitor whose files all failed to load, as when the library's disk was away for a moment, shows its wallpaper again
  once they are back; it stayed black.
- A crash of RIFE, a full disk or a killed ffmpeg no longer throws away the finished part of a smoothed or reversed copy.
  RIFE is tried again on the spot, and a video that failed is tried again later rather than never.
- The log says why an encode failed: the tool's own last line, exit code and signal.
- An encode on another machine that lost touch while this one slept is made again rather than left out.
- `undo` takes back your own last rating, not one an import gave.
- A file whose import failed for a passing reason (a full disk, an ffprobe that did not finish) is tried again an hour
  later.
- A change to the `sync` settings reaches the running daemon.
- A monitor with a preset of its own is dimmed by that preset's `wallpaper_dim`.
- After a screensaver that turned the visualizer on for the time, turning it on again shows the desktop's preset.
- Picking a random look of GLava's gallery no longer holds the daemon up for most of a second.
- `doctor` goes on after a check that breaks, so a damaged database still gets its hint on restoring a backup.
- The menu's `wallpaper on` works on a monitor that is off by itself or was given up on, and says what holds the wallpaper
  when the load or a preset does.

## [3.130.0] - 2026-12-31

### Added

- The info label names the veil over the wallpaper, when the look has one, with its strength when it is not full.

### Changed

- The info label's first line says `cpu`, `gpu` and `mem` in place of icons.

## [3.129.1] - 2026-12-31

### Fixed

- The info label's frame rates line up digit for digit, also when one ends in a 1.

## [3.129.0] - 2026-12-31

### Added

- The info label also shows how full the graphics card's memory is (NVIDIA and AMD cards).

### Changed

- The info label's first line is the processor, the graphics card and its memory, marked with icons (words without a Nerd
  Font installed). Each frame rate has a line of its own, the numbers aligned and the names dimmed.
||||||| 3953a23

## [3.128.1] - 2026-12-31

### Fixed

- The info label comes back after a lost connection to the X server or a failed draw, and keeps working however long the
  daemon runs.

## [3.128.0] - 2026-12-31

### Added

- The info label also shows the frames a second the wallpaper and each visualizer on that monitor draw, and how busy the
  processor and graphics card are, every 3 seconds. `display.info_label_stats: false` leaves them out.

### Changed

- The details window (Shift+I) opens with only what differs from its default; `v` adds the settings at their default.

### Fixed

- The first rows of the details window, and of other long lists in the menu, are no longer cut off or blank when they open.

## [3.127.0] - 2026-12-31

### Added

- Web pages already open go on working after `backdrop web` restarts, once any tab has been opened with the new address.

### Changed

- Node.js 22.22.2, 24.15 or 26 (or later in each) is needed, for `@inquirer/prompts` 10.
- Encoding on another machine: a finished copy whose download failed is fetched at the next attempt, instead of sending the
  video and encoding it again.

### Fixed

- Encoding on another machine: a connection that hangs after its job is done is ended after 30 seconds, rather than holding
  up every later encode.
- Web pages no longer go back to an older item when a wallpaper is slow to answer.
- A frame rate, idle or autogain setting put back after a visualizer change GLava refused takes effect.
- Covers held still because sleeve draws without the GPU no longer change in the middle of a preset switch.

## [3.126.2] - 2026-12-31

### Changed

- The projectM contract (`docs/specs/visualizer.md`) records milkglass 0.11.0: milkglasses take in each other's ratings and
  skips, and refuse a word that is no trait.

### Fixed

- Rating sync: speed and bounce no longer swap between the machines for a file imported on one and downloaded on the other;
  the latest change wins on both.
- Web pages: a refused change puts the control back, a Library page that fails to load leaves the address and page number as
  they were, the keyboard focus stays where it was when a page draws again, and messages show above the Library's dialog.
- Config page: a YAML setting (`display.night_dim`, `display.rating_weights`, `display.wallpapers`, `display.schedule`) can be
  emptied or set to `null`.
- Now playing page: a setting edited in the config file shows with the next update.
- `backdrop visualizer check` finds a projectM given by `projectm.command`.
- A color set with a raw `#define` no longer logs "Visualizer colors failed" each time a wallpaper loads.
- A live visualizer setting put back after a change GLava refused takes effect.
- Changing the audio relay's settings as its lyrics connection comes up no longer leaves the lyrics on a closed connection.
- `just install` always brings the zsh completion up to date.

## [3.126.1] - 2026-12-31

### Fixed

- A preset or setting changed while the visualizer's colors fade applies at once, rather than after the fade (up to 30 s).
- The automatic preset keeps its look when sleeved restarts in the middle of a song, instead of leaving the lyrics and
  coming back.

## [3.126.0] - 2026-12-31

### Added

- `backdrop sync status` and `backdrop doctor` say when kept items wait for the other machine's download: how many, and
  whether the disk holds them back (`sync.min_free_gb`), which is also notified once. Doctor warns of a sync that failed or
  has not worked for an hour, too.

### Fixed

- Rating sync: a file moved whose new path could not be saved is moved back, and one an earlier sync left that way is found
  again; a machine that goes quiet in the middle of a sync no longer blocks the other's.
- A download smaller than its source lists it is remembered with its real size, so it is not fetched again every night, and
  the next larger version is tried at once.
- A rate limit or a lost connection no longer makes sync wait a day with kept items it never tried.
- An offload host that cannot take a file (a full disk there) is left alone until its next check, instead of being sent the
  same file over and over.
- Config page: Reset on one setting keeps the unsaved edits of the others, and leaving the page with unsaved edits asks first.
- Visualizer page: a card shows your own change at once, such as the other fields of a module just picked.

## [3.125.0] - 2026-12-31

### Changed

- The details window (Shift+I in the menus) shows every setting at once: the whole look's, each visualizer's with its
  placement, colors, module and raw settings, and hidden visualizers too. `v` leaves only what differs from its default,
  Enter on a heading opens that part alone, and `/` filters.
- A visualizer moved, turned or resized still shows its gallery look as the current one, and keeps its place and size for
  the next look you pick.
- The info label is offered in customize, the preset list and the galleries as well as in the visualizer menu, and the main
  menu's status says what it is set to.

### Fixed

- `backdrop mode`, the menu's mode button and the web page switch between videos and images also under a visualizer preset
  that plays a wallpaper preset of one kind (`still`'s pictures). The choice used to be saved without anything changing. It
  holds until another look is shown, and toggle goes by what the monitor shows.
- A gallery look picked over options set in the `visualizer` section is now recognized as the current one, as are the looks
  that differ from another only in colors or sound. A look that backdrop can only draw as another is no longer offered.

## [3.124.0] - 2026-12-31

### Added

- Fifteen visualizer presets: `aurora`, `bars-pulse`, `bars-channels`, `bassline`, `dunes`, `oscilloscope`,
  `halo-channels`, `halo-comets`, `halo-corner`, `radial-sun`, `duet` (a circle for each speaker), and with glava 1.58
  `waterfall`, `spectrogram`, `embers` and `studio`. Each one's details name the glava version it needs.
- glava 1.58's `waterfall` module, the history of the sound scrolling away, with its options in the config, the menu and
  the web page.
- `low_hz` and `high_hz` (glava 1.57): only the frequencies between them, in every module that draws the spectrum.
- `palette.mode: channels` (glava 1.56): the left channel in the palette's first half of colors, the right in its second.
- The wave's `brighten` (glava 1.54): 0 keeps the line one color however far it swings.
- glava's gallery presets that use any of these show them in full.

## [3.123.0] - 2026-12-31

### Added

- Completion of the visualizer command's operands, in zsh and bash: preset names with their descriptions after `preset`
  and `shots`, and the words `auto`, `prefer`, `random`, `label` and `projectm` take, each with a help page
  (`backdrop help song`). `backdrop retry` completes the monitors.

### Changed

- axios 1.23, x11 4.5 and @inquirer/prompts 8.8.2.
- `backdrop import FILE` no longer brings back an item you skipped whose file was purged from the trash: skipped stays
  skipped. The import says so (`skipped before as #12`).

### Fixed

- The load-preset menu highlights the preset shown, and after a try the one tried; it was on the one above.
- `backdrop stop` while the daemon is still starting stops it, once its start is done. It said "Not running", and the
  daemon came up anyway.
- `backdrop doctor` checks the programs the audio relay, rating sync and offloading run (`pacat`, `parec`, `pactl`, `ssh`,
  `rsync`) where they are on.
- The configuration reference (`docs/specs/config.md`) has every setting and path with its default again, and the JSON one
  `copies` and `audio`; the man page names `paths.worker`.

## [3.122.0] - 2026-12-31

### Added

- The region of a visualizer has many more choices (halves, thirds, quarters, bars, strips, center), in the order they
  lie on the screen, each with a small map of where it is.
- A lyrics gallery: 19 looks for the lyric text alone (font, colors, glow, word effects, backing) over any preset, in the
  menu under lyrics and on the web page; `save look` adds the text as you have it.
- Random looks: a `random` button in the presets, the visualizer gallery and the lyrics gallery picks another at once, and
  `randomize` beside it does so by itself with every song or every few minutes. Also `backdrop visualizer random`.
- An info label at the bottom right of the screen names the preset, visualizer look and lyrics look selected: off, for
  some seconds on a change, or always (`display.info_label`, the menu's `info label`, `backdrop visualizer label`).
- Shift+I in the menu opens a details window: everything the highlighted preset or look sets, or what the monitor plays
  and shows. `v` shows or hides the settings at their default.
- `backdrop visualizer shots` takes the screenshots of the presets that have none (`--all` for every one), with music
  playing and a monitor free of windows.

### Changed

- The visualizer menus are easier to read: every button says in a sentence what it is for, a setting's choices keep that
  sentence in view, and presets have one short description each instead of dated notes.
- The "now panel" of the lyrics is the song panel, its menu two even rows with the text, cover and backing in menus of
  their own. A setting shows its `current` value, and an unset one `default`, rather than "now" and "own".

### Fixed

- No preset screenshot is taken while the system load holds covers still, which saved a flat picture.
- Stopping the audio relay while its pipe was starting again no longer leaves its silent output device behind.

## [3.121.0] - 2026-12-31

### Added

- The database is backed up: every week by the daemon (`library.backup_days`) and before every schema change, in
  `~/.local/share/backdrop/backups`, the last four of each kept (`library.backup_keep`). `backdrop doctor` checks for one
  and says how to restore it.
- `backdrop doctor` lists near duplicates: items that are the same picture or video at another size, encoding or shape
  (16:10 against 16:9, say), the larger first. New items are compared as they arrive; run `backdrop rescan` once for the
  ones already there (about a second a video). The database moves to schema 18; upgrade both machines.

### Fixed

- `backdrop mode` works when the monitor it is for is off or hidden (named with `-m` or under the pointer): the mode is
  stored and the other monitors change. Commands for a monitor turned off say so, and how to turn it on.
- `backdrop restart` checks the visualizer section before it stops the daemon, instead of leaving no wallpaper when the
  section has a mistake.
- After a duration change the item playing fades out at its new end (`display.fade_ms`) instead of cutting.
- Web pages: a link followed right after opening the address `backdrop web` printed no longer lands on a page that says
  it has no token.
- A local file purged from the trash can come back: importing it again gives the item its file once it is kept (on the
  other machine, say), and `backdrop import FILE` brings back one still skipped, rated as an import.
- After restoring the database from a backup, ratings made since reach the other machine, and the ones made after the
  backup come back from it.

## [3.120.2] - 2026-12-31

### Fixed

- A wallpaper whose mpv dies while it starts is started again within the usual limit, instead of ending up with two
  owners (plays recorded twice) or a black monitor for 10 minutes. `backdrop start --wallpaper` also tries monitors that
  were given up on, as its notification says.
- `backdrop stop`, unplugging a monitor and pausing for the load no longer wait 15 seconds for an mpv that hangs.
- A wallpaper preset of streams survives a network outage: streams that fail are tried again after a growing delay (30
  seconds to 10 minutes), and with none playing the library does until a stream's server answers.
- A stream whose server is slow to answer is no longer killed after 15 seconds as having drawn nothing.
- Deleting the reversed or smoothed copies under a running daemon no longer drops those videos from the playlist: the
  original plays in their place and the copy is made again.
- With one wallpaper spanning the monitors, each monitor's visualizer, veil and overlay colors come from its own part of the
  picture rather than from all of it.
- A visualizer preset's image duration survives a rating, a mode change and a playlist change.
- Turning `power.enabled` on in a running daemon keeps reading the battery, and `power.poll_seconds` applies at once.
- Time the machine slept no longer counts as time played in `backdrop history`, toward a video's duration, or toward the
  waits for a low load.

## [3.120.1] - 2026-12-31

### Fixed

- Importing a file no longer overrides the rating it was given on the other machine: a wallpaper skipped or rated there
  keeps that on both. The rating an import gives by itself now counts only until somebody rates the item. Imports made
  before this version stay as they are. Upgrade both machines; the database moves to schema 17.
- The rofi menu turns backdrop off and on again on one monitor (b in the monitor picker, "turn off here"), picks a
  playlist tag without an error message, and shows the playlist warnings of a rating.
- The web Search page downloads results picked by hand (only "Select all waiting" enabled the button), keeps what is
  picked while a download runs, and no longer lets a slow earlier search replace a newer one's results.
- Sorting the library by rating uses each item's latest rating, also when an older one arrives from the other machine.

## [3.120.0] - 2026-12-30

### Added

- The visualizer menu's veil picker offers the artist's pictures (artist blurred, sharp, swirl and flow) from sleeve
  0.110.0; with an older sleeve they show as needing it.
- The web History page takes the menu's keys: 1-3 keep and s skips the tile last pointed at or focused, u undoes the
  last rating.

### Fixed

- In the web Library dialog, n after rating an item out of the list opens the item after it rather than the page's
  first, and n and p go on to the next or previous page at the page's edge.
- Hang counts last a day: an item that hung once and then plays through cleanly is no longer dropped by a later
  hang, and one dropped comes back while the daemon runs once its file, or a reversed or smoothed copy, changes.
- `doctor --fix` compares real paths (a library folder behind a symlink no longer makes every file a stray), refuses
  to move strays when more than a quarter of the library would go, waits for a running import, updates the playlists
  after a move and fails when a move fails.
- `retry --hung` says the daemon is not running before it clears anything.
- `backdrop sync` fails with a message, rather than crashing the daemon's sync, when the peer exits right after its
  hello.
- The audio relay, held off after it kept failing and then started again, waits its first short delay on its next
  failure rather than the longest one.

## [3.119.0] - 2026-12-30

### Added

- The artist's pictures in the sleeve pages (sleeve 0.110.0, from musicman's artist pictures): `background: artist`
  (or `artist@0.6`) shows a wide picture of the playing artist where the cover goes, and `--now-art: artist` the
  artist's portrait in the now panel. Each shows the cover when there is no picture of the artist, and with an older
  sleeve.
- Two built-in presets use them: `lyrics-artist` (the picture blurred, lyrics in the middle, the portrait on a card)
  and `artist-stage` (the picture sharp, laid out as `lyrics-stage`).
- The style fields offer the artist as a lyrics background (`artist`, `faded artist`, `soft artist`) and a Picture
  field for the now panel.

## [3.118.0] - 2026-12-29

### Added

- A request the daemon does not answer in time says what the daemon is busy with ("busy with Bounce.js:286 for
  40 s"), and so do `backdrop status` and `backdrop doctor` while a task holds the daemon for more than 5 s.
- An item mpv stopped answering on twice stays out of the wallpaper across daemon restarts, until its file changes
  or `backdrop retry --hung` plays it again (database schema v16). `backdrop status` and `backdrop doctor` list the
  items left out.
- `backdrop audio hold server|client|auto` keeps the audio relay's role by hand across restarts: `client` shows the
  other machine's music while both play, `server` stops a relay that keeps flapping. `audio status` marks a held role.
- The web Now playing page takes the menu's keys for the card last pointed at: n and p, 1 to 3 to keep, s to skip
  and u to undo; the Library's details dialog takes 1 to 3 and s to rate, n and p to step through the page, and u.
- The web interface has a History page: what each monitor showed, newest first, with thumbnails, when and for how
  long, and buttons to rate an item or play it again.
- `backdrop doctor` finds files in the library folders that no item names, and items whose file sits in another
  folder than their status's; `backdrop doctor --fix` moves the misplaced ones where their status puts them and the
  others to a `stray` folder beside the library, from which `backdrop import` takes back what you want. Nothing is
  deleted.
- `audio_relay.rate` and `audio_relay.channels` make the relayed stream lighter for a slow link: 24000 and 1 send a
  quarter of the default 48 kHz stereo (about 1.5 Mbit/s).
- `audio.json` carries the relay pipe's and the lyrics tunnel's health (up, restarts, the last error), `backdrop audio
  status` says `(relay down)` or `(lyrics down)`, and `backdrop doctor` warns with the reason.

## [3.117.1] - 2026-12-29

### Fixed

- 3.117.0 left out 3.116.0's change (the cover backdrop asks sleeved with its token); it is in this release.

## [3.117.0] - 2026-12-29

### Changed

- Running the same search again replaces its earlier results for items not yet downloaded or rated, and removes
  pending items no search finds any more; downloaded and rated items keep every query that found them. A run cut
  short by `--max-pages` or the rate limit leaves the earlier results alone.

### Fixed

- `backdrop help <Tab>` completes command names and help topics in zsh and bash; `backdrop <Tab>` lists `help`.
- Completion after `--switch=VALUE` (`--monitor=<Tab>`) works in zsh and bash, and in bash the words after a
  switch that takes several (`--query A B`) no longer count as operands.
- A sync moves files and updates playlists after the exchange with the other machine, so a long first sync no
  longer runs past its time limit; each sync no longer checks every synced item for a misplaced file.
- Removing many items from the wallpaper playlists (after a `library.min_*` change, a sync, `copies --sync`) reads
  each playlist once instead of once per item.

## [3.116.0] - 2026-12-28

### Changed

- The cover backdrop samples from sleeved (`palette.source: cover`, the automatic preset, the audio relay's server)
  is asked for with the token sleeved's hello says, which sleeve 0.108.0 wants on its cover; a sleeve that says none
  is asked as before.

## [3.115.5] - 2026-12-13

### Fixed

- An item kept on the other machine whose download turns out to be the same as an item here now keeps that item,
  moving its file into the library, instead of leaving the keep on a row with no file and trying the download again.
- `backdrop web` takes in settings changed elsewhere (a hand edit of the config, `backdrop encodes gate`) before each
  request, so its pages, `next` and `play` agree with the daemon; its port stays as it started.
- Web thumbnails already made are served at once instead of waiting behind ones being made; one item's thumbnail is
  made once however many ask, and one nobody waits for any more is not made.
- A web page in a hidden tab closes its live connection and opens it again when shown, so six open pages no longer
  leave the browser no connection for requests.

## [3.115.4] - 2026-12-12

### Fixed

- The visualizer no longer starts or stops on an old reading of the music players when a slow `playerctl` answers
  after a newer one; the audio relay's roles likewise.
- Purging the trash no longer forgets the file of an item a sync or `backdrop undo` moved out of the trash while the
  purge ran.
- Two backdrop processes changing the config file at once (the web Config page and the menu's save preset) no longer
  lose one of the changes.
- `backdrop visualizer` refuses a switch or name its action does not take (`visualizer reload calm`) instead of
  ignoring it.
- Web pages say "disconnected" and point to the address `backdrop web` printed when a new run of it refuses the old
  token, instead of showing "reconnecting" forever; another site can no longer replace the page's kept token.
- The web server's refusal of an unknown host names the port to use, and `docs/specs/web.md` says an SSH tunnel needs
  the same port at both ends.

## [3.115.3] - 2026-12-12

### Fixed

- `next`, `keep`, `skip`, `current` and every other command that talks to the daemon start faster: they no longer load
  the daemon's code.
- ffprobe gets 60 seconds per file: a malformed file or a stalled mount no longer holds the import lock for good.
- The audio relay stops trying when `pacat` or `ssh` is not installed, instead of logging into the peer every 30 s.
- A visualizer that writes without line breaks no longer grows the daemon's memory, and a sleeved connection that
  sends something other than its protocol is dropped.
- `backdrop restart` no longer signals an unrelated process that took a killed `backdrop web`'s pid.
- The text prompt of the menu (save preset) closes with the menu when it is killed.
- `download --help` and `pending --help` give `--type`'s values and default in one parenthesis.
- `backdrop history` lines up the playing row with the others on a terminal.
- One failed progress poll no longer ends the web Search page's download progress while the download runs.

## [3.115.2] - 2026-12-12

### Fixed

- `backdrop start` and `stop` go through `backdrop.service` when it is enabled, as `restart` does: `stop` no longer
  ends the unit's daemon behind systemd's back, and `start` (and the web page's start button) no longer begins a
  daemon outside the unit that `systemctl --user stop` cannot reach. A daemon started from a systemd service without
  the unit gets a scope of its own, so stopping `backdrop-web.service` no longer ends it.
- Saving a setting (the web Config page, saving a preset, `encodes gate`) works when its section has every key
  commented out or is written inline (`display: {order: random}`); it failed with "is not a block mapping".
- Speed and bounce changed on the web Library page sync to the other machine like the CLI's.
- The web Now page's keep, skip, speed, dim and bounce act only on the item the page showed: a double click, or a
  click as the timer moves on, no longer rates or trashes the next item (the server answers 409 instead).
- Stopping `backdrop web` ends a download it started, instead of fetching the rest of the files and throwing them away.

### Security

- Without `XDG_RUNTIME_DIR`, the runtime directory under `/tmp` is checked to be this user's own (not a link, not
  another user's, mode 0700) before it is used; one another user made first is refused.

## [3.115.1] - 2026-12-12

### Fixed

- While one wallpaper spans the monitors, `mode`, `playlist`, imports and moves load the span's playlist once, with only
  items wide enough to span, where they loaded each monitor's playlist into it, sized for one monitor.
- A monitor that changes or is plugged in while span is chosen but has nothing wide enough to span gets its own
  wallpaper, where it stayed black until the next change.
- A wallpaper whose mpv cannot be reached on a restart is stopped and tried again later, where it was left half started
  and black; at start one monitor that fails no longer stops the daemon and the other monitors (the start fails only
  when none starts).
- `display.schedule`, `display.night_dim`, the automatic preset's times and the visualizer tints follow the clock again
  after a suspend, where they switched as many hours late as the machine slept.
- A wallpaper preset's stream follows the music dim and the night dim as they change.
- An import adds its items to the other monitors when one is restarting, where the whole run stopped.
- The audio relay makes its sink again after the sound server here restarts, and the visualizer reads it again.
- An item purged from the trash downloads again when it is kept on the other machine, where every try failed as a
  duplicate of itself.
- The star filter (`--min-rating`, the playlist filter, the web Library) and `stats` take an item's latest rating by
  when it was made, as its status does, so an older rating synced later no longer counts.

## [3.115.0] - 2026-12-12

### Changed

- Menus scroll a row at a time on the rofi fork from nh.61: going down past the last row shown brings the next row in
  at the bottom, where rofi used to turn a whole page (the next row jumping to the top). A menu with rows out of sight,
  those it holds back or those a window taller than the screen leaves out, shows a scrollbar whose handle is the rows
  in sight against all of them.

## [3.114.2] - 2026-12-12

### Fixed

- The visualizer menu's "save preset" saved only the look of the monitor under the pointer: changes made to another
  monitor's own preset (monitors, or customize's monitor row) could not be saved, the button saying nothing changed on
  the pointer's monitor. It now saves the first look with changes, and each monitor's menu has a "save preset" of its own.
- The lyrics "text" menu and the now panel menu failed to open on a kept rofi ("a menu binds at most 15 keys, not 16");
  their least used button (pulse, halo size) now has no key, and is reached with the arrows.

## [3.114.1] - 2026-12-12

### Security

- With sleeve 0.105.0, the lyrics pages of the audio relay's client load the server's sleeved with its token: backdrop
  gives `sleeve shell` the forwarded socket (`--socket`), where the shell asks for it. Before, the forwarded port let any
  user of the client machine send the server's sleeved commands; sleeve 0.105.0 now refuses them without the token.

## [3.114.0] - 2026-12-12

### Fixed

- `backdrop stop` and SIGTERM no longer wait for good on the screensaver, the audio relay or the reversed and smoothed copies when a task in the daemon's queue is stuck.
- A song change, its cover colors and a wallpaper sample start their color fades without making every other request to the daemon wait for them.
- Screensaver hooks (`on_enter`, `on_leave`) run in the background, in order, and each is ended after 60 s: a hook that never exits no longer holds the daemon, its stop or its start.
- `backdrop restart` during the screensaver keeps the visualizer off when it was off before the screensaver (status JSON: `screensaver.visualizer_before`).
- Leaving the screensaver gives back the preset it took even when `screensaver.preset` changed meanwhile, turns a visualizer that was off off again without switching it to that preset first, and a stop while it is being entered no longer leaves i3 in its mode.
- A rule saved from the visualizer menu, or a `visualizer reload` that changes `visualizer.auto`, picks the automatic preset again at once.
- `backdrop speed` stops a step at mpv's range (0.01 to 100) instead of failing, and names the range when a value is outside it.
- `backdrop history` no longer shows items playing for good after the daemon died: a start closes the plays left open, at the next play on that monitor or the item's last playback sample.
- `--json` with `--line` or `--header` is refused as a usage error, without a stack trace.
- Tags, keywords and queries match without regard to case in every script (`--tag Ünïcode` finds `ünïcode`).
- An error or load notification whose message starts with a dash is shown instead of failing.
- `current`, `next`, `mode`, `keep`/`skip --next` and the web page give `bounce_state` with the playing item, and `rating.at` is ISO UTC everywhere in the JSON.
- The web Search page fetches a picture asked for twice at once only once and writes it whole, and the daily purge removes the pictures of results downloaded or removed.
- An import folder with an unreadable subfolder imports the rest instead of failing, and a linked folder is followed once, never one holding the import folder (a link to `..` or `~`) or inside the library.
- A sync moves the files of items rated on the other machine that an interrupted sync left in the wrong folder.
- Undo puts the file where the status after it puts it, counting the other machine's ratings, and no longer refuses a file a sync moved; lists, history and JSON show the rating that decides the status.
- A rating from the other machine lands on the item here that holds the file (one imported from a copy, or a duplicate's original) instead of adding a row without one.
- Rating sync: a change made on a machine whose clock runs behind is no longer ordered before the change it follows, and two ratings in the same second decide the same status on both machines.

### Changed

- A relative path in the config file (`paths.*`, `library.import_dirs`) is relative to the config file's folder, so the daemon and every command agree on it.
- Rating sync drops the bulk (variants, tags, attribution) of rating entries both machines hold, so the log grows by a few hundred bytes per change.

### Added

- `backdrop import FILE` imports a single media file.
- `sync.min_free_gb` (10) and `sync.downloads_per_hour` (30): synced downloads of kept items wait while the inbox's disk is nearly full, and bring down at most 30 an hour.

## [3.113.2] - 2026-12-12

### Fixed

- The daemon no longer stops answering when the load reaches its off level while a monitor check is waiting: the load check waited on that check, which waited on it in turn.
- A GLava that stops reading its colors (versions before 1.16.5 while hidden) no longer holds every request to the daemon until it shows again: a song change or a wallpaper sample goes on, and the newest colors go out once GLava reads again.

## [3.113.1] - 2026-12-12

### Fixed

- Rating sync downloads the items kept on the other machine: a kept item's download was refused as changed, and the download step never ran (3.113.0).
- A sync keeps every rating the two machines gave before they first synced (3.113.0 left out one whose value the item already had, which could leave them with different statuses), and the next sync restores the ones it left out.
- A kept item that does not download (no variant big enough here, a dead link) waits a day instead of taking one of a sync's 10 download slots each time, and a downloaded one leaves no dead inbox entry in the playlists.
- A sync answers "a sync is running there" rather than running beside the other machine's own, confirms what it received before moving files (a long first sync no longer runs past the timeout), takes only the source fields of an item from the other machine, and numbers new changes past those it already sent after a restore from a backup.

### Changed

- A sync downloads at most 10 kept items, the longest kept first, so a first sync's hundreds come over the following syncs instead of filling the disk at once.

## [3.113.0] - 2026-12-12

### Changed

- The web interface no longer uses a cookie: the page keeps this run's token in the browser's localStorage and sends it with each request. Browsers send 127.0.0.1 cookies to every port, so any other local server the browser visited received the token. Open the address `backdrop web` prints once per run; an older page asks for it again.
- An item's status follows its latest rating by time rather than by the order the ratings were stored, so a rating made on the other machine counts when it is newer.

### Added

- Rating sync with another machine (`backdrop sync`, the `sync` config section, docs/specs/sync.md): ratings, undo, speed and bounce go both ways over SSH with `sync.peer`; files follow the status on each machine, and items kept on the other machine are downloaded here. With a peer set, the daemon syncs within 15 s of a change and every 5 minutes. The database moves to schema v15, which logs every rating, speed and bounce there was, so the first sync carries the whole history. Dim stays per machine.

## [3.112.2] - 2026-12-12

### Fixed

- The screensaver can always be left again: with the automatic preset following the music, a change of play state made the daemon wait on itself, so every request after it (leaving the screensaver, the menu, the CLI) timed out with "The daemon did not answer" and the screens stayed covered. The same wait kept a monitor's wallpaper from coming back in the screensaver.
- `backdrop restart` in the screensaver starts on the preset the screensaver took over, rather than none (state.json's `screensaver.preset_before`).

### Added

- The daemon logs which task holds its queue when one runs over 30 s, naming the code that queued it.

## [3.112.1] - 2026-12-12

### Fixed

- The visualizer menu's customize starts on the look the monitor under the pointer shows: its own preset when it has one (it changed the preset for every monitor before, which a monitor with its own preset does not show, so the changes seemed to do nothing). The monitor button still steps to every monitor.
- Save preset in the visualizer menu saves the look of the monitor under the pointer: a monitor's own preset with its changes, which that monitor then shows under the new name (only its changes dropped). It could not be saved before.
- Saving a preset under a typed name no longer replaces another preset when Enter comes before the list follows the typing: replacing a preset not typed in full asks first.

## [3.112.0] - 2026-12-12

### Fixed

- Reading the config (`doctor`, the web Config page, any command) no longer rewrites it: only the daemon writes an old absolute load value back as a load per CPU, and only into this machine's own `hosts` section when other machines share the file.
- A wallpaper preset's stream is sampled too (from mpv's picture of the window), so visualizer colors from the wallpaper and the automatic preset's image rules work over it.
- `backdrop web` under systemd prints its address without the token, which the journal would keep; `backdrop web --open` and the menu still open it with the token.
- Customizing a visualizer preset just saved from the menu (on any monitor) failed with "visualizer.preset must be one of the presets": the open menu kept the presets it read before the save. It now reads the visualizer section again after saving, and before each change, so presets saved on the web page are known too.

### Added

- The web interface's Library dialog can remove an item (after asking), and a new Search page searches Pexels, shows the results with their pictures, and downloads the ones you pick in the background, with progress.
- Completions describe every value they offer: zsh lists each switch value and operand word with its summary, tags with their item counts, saved searches with their result counts and monitors with their sizes. `backdrop help VALUE` prints a page for any such value (`backdrop help portrait`), for fzf-tab's preview.
- `backdrop span` (and `display.span`): one wallpaper over every monitor, for panoramas and side-by-side videos. Only items about as wide as the monitors together play then; until there are two monitors and something wide enough, each monitor keeps its own wallpaper. `backdrop status` shows it.

### Changed

- `backdrop encodes` help lists bounce, smooth and all as rows of their own.

## [3.111.1] - 2026-12-12

### Fixed

- The automatic preset no longer switches presets beside a reload or another switch: picks for songs and wallpapers run in the daemon's queue, one pick for the events of a new song.
- Renaming or deleting in the config the preset in force (picked in the menu or automatically, or a monitor's own) no longer turns the visualizer off: the daemon drops it and uses `visualizer.preset`.
- A song skipped to after a pause longer than `visualizer.auto.song_grace` gets the whole grace for its lyrics to load, instead of dropping at once to a look without lyrics.
- A lyrics page change (shown or hidden, the veil, lyric colors) that sleeved did not answer in time is sent again through `sleeve ctl` instead of being lost until sleeved restarts.
- A wallpaper that cannot be sampled for visualizer colors is tried once per load, not again on every lyrics, music or cover event.
- Turning the visualizer on picks the automatic preset at once, instead of the preset from before standing until the next song.
- A machine encoding for two others no longer deletes one's uploaded video while the other's job runs: leftovers are judged by when they arrived, not the source's age.

### Changed

- The load preset menu fits on the screen: its monitor and keep buttons show their icon beside the value on one line, so every button is at most two lines tall (the name, and the monitors holding it).

## [3.111.0] - 2026-12-12

### Fixed
- The menu opens again with two monitors on the rofi fork: since 3.110.0 its main menu asked a kept rofi for more keys than it binds. To make room, `b` (backdrop off on a monitor) moved into the Tab monitor picker, where it acts on the highlighted monitor, and while the wallpaper is off the `next` button turns it on in place of `w`.
- A lost or stalled X connection no longer hangs the daemon: every X request, connect and close gives up after 5 s.
- The window watcher no longer keeps a connection that closed while it was starting; it tries again.
- `backdrop stop` and SIGTERM take the wallpapers down even when a task in the daemon's queue hangs, after waiting a few seconds for it.
- Quick successive loads (a fast next, a run of files that fail) no longer leave the older item's duration, speed or notification on the newer one.
- When xwinwrap dies on its own, its mpv is ended too rather than left decoding, and the cleanup after a crash finds an mpv whose xwinwrap is gone.
- After a daemon killed with SIGKILL, a new process reusing its pid no longer makes `start` think it still runs, leaving its wallpapers up.
- Dropping a file that failed to play no longer removes another playlist entry when a `next` moved entries at the same moment.
- A request the daemon cannot apply (`backdrop next`, `stop -m`, a menu action) reports the daemon's error at once instead of waiting 15 s and saying the daemon did not answer.
- An import folder missing at start, or whose watch failed, is watched again once it is back (tried every minute, logged once), and so is the config file after its watch fails; what changed meanwhile is taken in.
- A Pexels rate limit is remembered across runs: `search` and `download` say "Pexels rate limited until HH:MM" before sending anything into a used-up quota, and `download` stops at the first rate limit rather than failing every item after it.
- A search that read no page (rate limited or failed) is not kept, so it no longer shows in the facets, completion or `--query` matching.
- An item from Pexels taken out with `backdrop remove` stays known as skipped without a file, so the next search for the same query does not offer it again and `download` does not fetch it.
- Saving several settings on the web Config page writes the file once: they all land or none does.
- When a rating cannot be saved and its file cannot be moved back either, both errors are reported with where the file is now.
- The health check no longer counts a monitor whose mpv is still starting (after a resolution change or hotplug) as failing.

### Changed
- Picking a visualizer preset while the visualizer is off turns it on, where before the pick was only noted and nothing showed; a wallpaper-only preset (`still`, `blank`) still leaves it off.

- A monitor's own visualizer preset keeps its wallpaper preset with the visualizer off (DP-0's stills stay stills); the preset for every monitor still names one only while the visualizer runs.

### Added

- `backdrop retry [MONITOR]` starts a wallpaper given up after mpv kept exiting at once; `status`, `status --json` (`given_up`) and `doctor` show when it was given up and when it is tried again.
- `display.rating_weights` (such as `{ new: 1, 1: 1, 2: 2, 3: 3 }`) has each pass of the playlist hold an item that many times by its rating, the repeats spread apart and never two in a row where another order allows; off unless set.
- `display.schedule` plays a playlist filter by time of day (`- { time: 21:00-06:00, filter: 'tag:dark' }`, the filter as `tag:`, `query:` and `keywords:` terms; or `tag`, `query` and `keywords` keys as `backdrop playlist` takes them), switching at each start and end; it goes over `backdrop playlist`'s filter while its time holds, and `status` shows it.
- A `power` section (on by default) goes easy on a laptop's battery: while it runs on battery, images only and the visualizer stopped, back on AC power; `status` and `status --json` (`power`) show it. A wireless mouse's or keyboard's battery does not count.
- The notification for what a monitor plays has Keep and Skip buttons, which rate the item on that monitor while it still plays there (`display.notify_actions`, on by default).
- `backdrop history [-m MONITOR] [-n N] [--json]` lists what the monitors played lately, newest first, with how long each stayed and its rating; the menu's history page (r in the playlist menu) plays one again, and the web Library's played sort follows the same plays. The database moves to schema v13.

## [3.110.0] - 2026-12-12

### Added

- The automatic preset picks for each monitor: rules can name `monitor: primary`, `secondary` or `any`, and `view: empty`, the desktop on a monitor whose i3 workspace has no windows (a `desktop` rule fits it too). The primary monitor's pick is the preset for every monitor, and another monitor whose pick differs shows its own, beneath a preset given to it by hand. backdrop's own menu workspace, which the wallpaper menu opens on, never counts as empty. `backdrop visualizer auto` and the menu list the monitors with their own pick.
- save auto has a monitor button (any, primary or secondary monitor) and the empty workspace view.
- A monitors menu in the visualizer menu (`m`, with more than one monitor): what each monitor shows, and for each, backdrop off or on there, a preset of its own, back to the one for all, and customize for its own preset.
- Customize has a monitor row while a monitor has its own preset: on it, every change goes to that monitor's preset alone.
- `b` in the main menu turns backdrop off on the monitor under the pointer, or on there again.

### Changed

- save auto's lyrics and words buttons are one: any, no lyrics, timed (lines or words), lines only, word times.

- Every button in the visualizer's customize menus (each engine's settings, the module settings, colors, the lyrics, words, text, lettering, backing and now panel menus, projectM's look) reads as the main customize menu does: its name with its key, then its value on a small line below. Alike settings share an icon: every color, tint and glow the paintbrush, sizes one, times one, switches one. Buttons that had no key get a letter while rofi has bindings left.
- GLava module settings left unset show `default`, with the shader's own value where it is known (`default (20)`), on the menu and the web Visualizer page, in place of `glava's`.

## [3.109.1] - 2026-12-12

### Fixed

- `stop -m` and `start -m` say "Backdrop off on DP-0" and "Backdrop on again on DP-0", naming only the other monitors still off.

## [3.109.0] - 2026-12-12

### Added

- `backdrop stop -m MONITOR` turns backdrop off on one monitor, wallpaper and visualizer, leaving it to the desktop;
  `backdrop start -m MONITOR` turns it on there again. It holds through visualizer switches, presets and the
  screensaver until the daemon stops, and `backdrop restart` keeps it. `status` says which monitors are off, and
  `status --json` gives each monitor's `off` and its own `preset`.

### Fixed

- A visualizer key under `hosts.<machine>` (such as `monitor_presets`) is no longer reported as an unknown config key.

## [3.108.0] - 2026-12-12

### Added

- A visualizer preset per monitor: `backdrop visualizer preset NAME -m MONITOR` shows that preset on one monitor while
  the others keep theirs, and `--clear -m MONITOR` gives the monitor back. The menu's load preset has a target row,
  stepped with Shift+H and Shift+L through all and each monitor, and marks which monitor has which preset.
  `visualizer.monitor_presets` sets the ones the daemon starts with; the rest last until it restarts, and
  `backdrop restart` carries them. A monitor's own preset decides its wallpaper (hidden, a wallpaper preset),
  stopping in silence and the music dim there. The screensaver shows its look on every monitor and the assignments
  come back when it ends; the automatic preset drives the monitors without one.

## [3.107.1] - 2026-12-12

### Changed

- The README lists the visualizers, the automatic preset, the audio relay, the menu and the web interface among the
  features, with their requirements; the install step runs `backdrop doctor`, since help no longer creates the config.

### Fixed

- Sampling the song's cover or the wallpaper no longer waits forever on a cover server that stops answering: its
  ffmpeg is ended after 15 seconds, so the daemon keeps taking commands, screensaver toggles and preset switches.
- A thumbnail ffmpeg stuck on a file (a stalled mount, an odd GIF) is ended after a minute, so it no longer holds one
  of the web server's two thumbnail slots for good and stalls the Library page.
- `backdrop offload ACTION --host NAME` works when `offload.worker_command` is a path (`~/.local/bin/backdrop worker`)
  or several words (`node .../src/index.js worker`); it quoted the command as one word, so the remote shell found no
  such program.
- A monitor the daemon gave up on is tried again every 10 minutes until it starts; a retry that failed to start ended
  the retries, leaving it black until a hotplug or `backdrop start --wallpaper`. A wallpaper that fails to start for
  another reason is retried the same way.
- One invalid value in the config no longer breaks the web Visualizer page or every Config page save: a section is
  reloaded whatever the rest of the file holds, failing only on its own mistakes.
- A `screensaver.preset` or `screensaver.preset_without_lyrics` that names no preset is warned about when the config
  loads; the screensaver used to run without a visualizer and without a word.
- A preset named with `/` or `..` keeps its screenshot in the thumbnails folder; the name went into the file path as
  given.

## [3.107.0] - 2026-12-12

### Changed

- Every command's help is laid out like the help of the other tools here: `backdrop COMMAND - summary` on the first
  line, then Usage, Description, Commands, Arguments, Switches, Examples and See also. Switches read
  `-m, --monitor=NAME`, with their allowed values and default last in parentheses. Help is colored on a terminal or
  with `CLICOLOR_FORCE=1` (never with `NO_COLOR`) and wraps to an fzf preview's width (`FZF_PREVIEW_COLUMNS`), else
  `COLUMNS` or the terminal's, at most 100 columns. `backdrop help COMMAND` and `COMMAND -h` print the same.
- Help no longer reads the config or opens the database: a broken config cannot break it, it prints no version line,
  and it takes about a tenth of a second instead of a quarter.
- The man page, the zsh and bash completions and the README's usage come from the same text as the help: short
  summaries for the commands, and each command's examples in the man page.

## [3.106.2] - 2026-12-11

### Fixed

- The `radials` and `screensaver-instrumental` presets show no lyrics: their veil, drawn by sleeve, put a song's lyrics
  across the left ring, as `cover-radials` did before sleeve 0.54.0.

## [3.106.1] - 2026-12-11

### Fixed

- The `lyrics-fade` preset's now-playing card has a dark rounded backing, so its title and times stay readable over a
  bright wallpaper.

## [3.106.0] - 2026-12-11

### Added

- A rule for the automatic preset can name a list of presets (`visualizer.auto.rules`, `preset: [a, b]`): each new
  song the rule fits takes the next one, the same one holding through the song.

### Changed

- In the screensaver, with timed lyrics and the cover preferred, the automatic preset now takes
  `lyrics-blurred-soft-tinted`, `lyrics-frosted` and `lyrics-record` in turn, one a song (a black and white cover still
  gets `lyrics-sharp-duotone`).

## [3.105.0] - 2026-12-11

### Changed

- With sleeve 0.102.0, a lyrics gradient alone is a background: the lyrics background's edge, corners, falloff,
  shadows, border, blur and blend can be set for it without a background color (only the background's opacity still
  needs one), in the menu and on the web page.
- With sleeve 0.102.0, a part's opacity left unset shows sleeve's own default, read from `sleeve styles --json`.
- With sleeve 0.102.0, the normal lyrics mask edge is sent as `auto`; a look saved either way shows it as normal.

## [3.104.2] - 2026-12-11

### Fixed

- A visualizer preset screenshot is no longer taken while an instance idles in silence, which left projectM's
  screenshot black with only the lyrics: between songs a relayed stream goes quiet while the sound still counts as
  playing.

## [3.104.1] - 2026-12-11

### Fixed

- A visualizer preset screenshot no longer waits forever behind notification popups: covered only by them, the daemon
  looks again 5 s later rather than 30 s, which with projectM's notification at each of its presets never came clear.
  A screenshot that waits says why in the log once (what stands in the way, or the window covering the monitor).

## [3.104.0] - 2026-12-11

### Added

- GLava's gallery presets as looks to pick: `gallery` (p) in the visualizer instance menu and a gallery field on the web
  page. A pick sets the module, its settings, autogain and sound, and the preset's own colors over the wallpaper's.

- `autogain` per visualizer instance (glava 1.31): `{ level, attack, release }` scales the sound so quiet and loud
  tracks fill the window alike. In the settings submenu and on the web page.
- `sound` per visualizer instance: `gravity_step`, `smooth_factor`, `avg_frames` and `mirror`, how GLava follows the
  sound, in place of raw `requests`. In the settings submenu and on the web page.
- The visualizer's settings submenu and web page show every module's shape options: bars' width, gap, outline,
  direction and flip; graph's direction, outline, highlight, anti-aliasing and joined channels; the ring's radius,
  line, rotation and offsets; wave's thicknesses; and vu's style, levels, widths and segments.

### Fixed

- A GLava palette mode that colors whole bars (spectrum, cycle, drift, flow, pulse) no longer binds `gradient`, which
  glava warned it never reads.

### Changed

- A change of a GLava instance's `requests`, `channel`, `autogain` or `sound` goes over its pipe instead of restarting
  it (glava 1.26), at once or at a reload in the same window; a request that makes a new window, or a raw one dropped,
  still restarts.

## [3.103.1] - 2026-12-11

### Added

- GLava module options: `flip` in radial and circle and `swap_channels` in bars (the left and right channels swapped),
  circle's `offset_x` and `offset_y` (glava 1.36), and halo's `fit` (glava 1.44).
- A test that holds every GLava module's options to `glava --list=defines`, and compiles each built-in GLava preset
  failing on a binding no shader reads; skipped without glava.

### Fixed

- circle's `bass_pulse` is written only for glava 1.36 or later, which brought it; an older glava's `visualizer check`
  failed on it.

## [3.103.0] - 2026-12-11

### Added
- Nine lyrics presets: `lyrics-oval`, `lyrics-frosted`, `lyrics-fade`, `lyrics-record`, `lyrics-depth` and `lyrics-crawl`
  (sleeve 0.100), and `lyrics-neon`, `lyrics-typed` and `lyrics-focus` (sleeve 0.101).
- The lyrics background and the now panel's backing take gradients, masks, shadows, borders and frosted glass, from the
  menu's `backing`, the web page or `sleeve.style`; the lyrics background also a blend mode (sleeve 0.101).
- A `lettering` menu for the lyrics: font, case, spacing, outline, the size and blur of the other lines, and a tilt.
- The now panel's font, and a `cover` menu for its cover's corners, shadow and turning like a record.
- An opacity for each remaining part of the lyrics page and the now panel.
- The word effects `flicker`, `jitter`, `type` and `focus` (sleeve 0.101).

### Fixed
- The error for an unknown name in `sleeve.style` names every kind it takes, not only a few.
- Lyrics pages start again whenever the sleeve they load from turns out older than the one here in what it takes.

## [3.102.1] - 2026-12-10

### Fixed
- The audio relay goes by Spotify's Soloist (its Connect receiver) when it says it plays or pauses, not by the Spotify
  app alone: a paused Soloist could count as playing, and a paused app hide a playing Soloist.

## [3.102.0] - 2026-12-10

### Added
- `backdrop visualizer projectm retry-slow` shows projectM presets again that were too slow (milkglass 0.7.0); also in
  the menu's projectM look and on the web page.
- `backdrop doctor` says when projectM presets left out by their look, such as flashing ones, show all the same because
  they are not analyzed.

### Changed
- The menu's playlist tags open in the same window as the other menus (rofi fork nh.57).
- With glava 1.49 more visualizer changes apply without a restart: long settings, and dropped ones.

### Fixed
- A cover that comes late or changes during a song gives its colors to the visualizer (sleeve 0.99).
- A look changed in silence could leave GLava invisible.
- After several quick changes, a setting GLava refused could be taken for one it had.
- The projectM message `no presets to show` stayed after the setting that caused it was changed back.

## [3.101.1] - 2026-12-10

### Fixed

- Saving an `audio_relay` setting on the machine playing the other's music no longer freezes the daemon.
- A milkglass that stops responding is really killed and started again; the check of 3.95.0 never ran.
- `backdrop restart` during a song on another device no longer makes `visualizer.preset_elsewhere`'s look the chosen one.
- The web interface can no longer change settings that run a command: `screensaver.on_enter` and `on_leave`,
  `display.smooth_rife`, and a visualizer instance's `command`, `xwinwrap` and `args`.
- A visualizer card on the web page follows changes while one of its buttons has the focus.
- A visualizer window that closes during a preset switch no longer leaves the others faded or out of place.
- Stopping the daemon while it starts leaves no wallpaper running.
- `backdrop dim` keeps to `display.night_dim` in its hours.
- A hung `xrandr`, `pactl`, `xprintidle` or `playerctl` no longer holds the daemon up, and a monitor change no longer
  runs beside a preset switch.
- Two backdrop processes started right after an upgrade no longer fail over the database's migration.

## [3.101.0] - 2026-12-10

### Added

- `visualizer.preset_elsewhere` names a preset that takes the place of a look with lyrics while a song plays on another
  device (a phone over Spotify Connect) and nothing sounds here, for a layout that gives the lyrics the room the bars
  had. The chosen look returns with sound here, or 10 s after the song stops; a preset picked by hand meanwhile stays.

## [3.100.0] - 2026-12-10

### Added

- GLava's color styles, with glava 1.48: `style` in the visualizer's colors menu, and the Palette group on the web page,
  give any module one of the 25 looks GLava installs (several colors and how they move), or one of your own from its gallery.
- The palette modes `flow` (the colors moving along the bars) and `pulse` (one color following the bass), with glava 1.48,
  and `palette.colors`, the colors a mode draws with in any module.
- The web Visualizer page sets the palette mode and its period.

### Changed

- The colors menu offers only the palette modes the installed GLava draws.

### Fixed

- A Spotify paused with its stream left open no longer keeps the audio relay's server role: a player that says it is paused
  (through `playerctl`) counts as quiet.

## [3.99.0] - 2026-12-10

### Added

- Horizontal lyrics, with sleeve 0.97.0: `sleeve.lyrics_direction: horizontal` runs the song in one row moving right to
  left, the word sung held where `lyrics_align` says. `direction` in the lyrics menu and on the web page changes it
  live, and the lyrics' `text` settings have the gap between lines and the fade at the sides.
- The `lyrics-ticker` preset: one row of lyrics across a band along the bottom, under a veil of its own worked out from
  the wallpaper there.

## [3.98.0] - 2026-12-10

### Added

- GLava 1.46's ring effects and bass settings, in the config, the visualizer menu's settings and the web page: `center`
  fills a ring's inside (an orb, ripples, a wave, a scope, mist, sparks or small bars) and `beat_ring` throws rings off
  on beats, for halo, radial and circle; radial takes halo's particles and smoke; halo's ring can follow the spectrum
  (`ring_amplify`); and `bass_swell` makes everything but the VU meters grow with the bass.
- Presets with them: `halo-nova`, `halo-circle-mist`, `halo-scope`, `radial-inferno`, `radial-embers`,
  `radial-sparks`, `circle-wave` and `bars-bass`.
- The web Visualizer page has every GLava module setting the menu has.

### Changed

- The visualizer menu's module settings leave out those that do nothing while another is off, as the smoke's speed
  without smoke.

### Fixed

- The wallpaper no longer freezes for some 45 seconds at a change of video on an NVIDIA card: mpv hung in NVIDIA's
  Vulkan driver, so it draws with OpenGL there. `--gpu-api=vulkan` in `display.mpv_args` brings Vulkan back.
- `radial`, `circle` and `halo` no longer log warnings of unread settings at each start with GLava 1.46.

## [3.97.1] - 2026-12-10

### Fixed

- A GLava preset after a lyrics one is really put over the wallpaper as soon as it opens, in about 0.8 s rather
  than 2: 3.97.0 still waited for the wallpaper's first frame.

## [3.97.0] - 2026-12-10

### Added

- The menu's buttons flash as they are picked, with Enter, the mouse or their own key (rofi fork nh.55 or later).

### Changed

- Switching to a GLava preset of the same kind in other colors takes about 1.5 s less: the new colors come at once,
  rather than blending in over `palette.transition` before the visualizer shows again.
- A visualizer that brings the wallpaper back with it, such as a GLava preset after a lyrics one, is put over the
  wallpaper as soon as its window opens, rather than once its first frame is drawn.

## [3.96.1] - 2026-12-10

### Fixed

- A change to the library that fails partway is undone on Node 22.13 to 22.15 too, where it was left half done.

## [3.96.0] - 2026-12-10

### Changed

- projectM no longer deals presets that flash (twice a second or more), where `milkglass --analyze` has found them.
  `projectm.traits: []`, or `any` in the menu's `looks ▸`, deals them again.

## [3.95.0] - 2026-12-10

### Added

- A milkglass that hangs is started again, and state.json has its frame rate.
- The menu's projectM `looks ▸` takes several looks at a time.

## [3.94.0] - 2026-12-10

### Added

- The menu's list of projectM presets shows a picture of each, on the rofi fork, once `milkglass --analyze` has been run.

## [3.93.0] - 2026-12-10

### Added

- projectM starts on the preset it showed last, and stays on it if it was locked, after a reload.
- The Visualizer web page picks which projectM presets are dealt by their look and colors, and the pointer's ripples.
- `backdrop doctor` checks milkglass's version and that its presets are analyzed, when the config needs them.

### Fixed

- Turning on `projectm.match_colors` beside a tint takes effect at once.
- The menu and the web page say when projectM has no preset that fits, and milkglass's errors are in the log.
- projectM presets with an accent in their name are named right.

## [3.92.0] - 2026-12-10

### Added

- With milkglass 0.6.0, the pointer leaves ripples on projectM (`projectm.pointer: off` for none).
- `projectm.traits` deals only projectM presets that look so (calm, colorful, not flashing), and `projectm.match_colors`
  those near the colors of the wallpaper or the song's cover, once `milkglass --analyze` has been run. Both are in the
  menu's projectM `look ▸`.

## [3.91.0] - 2026-12-09

### Added

- A desktop notification for each projectM preset milkglass shows, with its name, rating, author, kind and monitor. It
  replaces the monitor's last one. Off with `projectm.notify: false` on the instance, or `display.notify: off`.

## [3.90.1] - 2026-12-09

### Fixed

- projectMSDL no longer keeps the computer from going idle, which held off the screensaver and the monitor's sleep while
  it ran. (milkglass never did.)

## [3.90.0] - 2026-12-09

### Changed

- Nearly every switch between lyrics presets keeps sleeve's page open, with sleeve 0.94.0 or later: also between ones
  that place it differently, whose window now moves, and between a wallpaper look and a cover look.
- A preset that names its own wallpapers, or its own `fade_ms`, no longer restarts the visualizer for it.
- A sleeve page moves rather than starts again when its placement changes in the menu or the monitor's resolution does.

## [3.89.2] - 2026-12-09

### Fixed

- A sleeve page no longer warns that it draws without the GPU each time it starts, nor sends the notification that the GL
  driver is broken: only once it has gone 3 seconds without the GPU.

## [3.89.1] - 2026-12-09

### Fixed

- The daemon's once-a-minute monitor check, and the monitor and resolution completions, no longer make X probe every
  monitor again, which held the display up for a moment and grew X's log by hundreds of lines a minute.

## [3.89.0] - 2026-12-09

### Changed

- With sleeve 0.94.0 or later, about two thirds of the switches between lyrics presets keep sleeve's page open rather
  than start it again, which skips about a second of its start; before, it was about a quarter of them.

## [3.88.0] - 2026-12-09

### Added

- Benchmark figures for loading and running each look, in `docs/benchmarks/`, to compare later versions with.

### Changed

- Switching visualizer presets keeps running what both presets have, when it can take the new settings as it runs, and
  starts only the rest. Some switches between lyrics presets no longer open sleeve's page again.
- Every command starts in about half the time: 0.23 s rather than 0.48 s for the simplest.
- Switching to a lyrics preset asks sleeve its version only after an upgrade, about 0.4 s less for each switch.

### Fixed

- Stopping the daemon no longer waits 2 seconds with nothing left to stop.

## [3.87.0] - 2026-12-09

### Added

- With milkglass 0.3.0 or later, a projectM visualizer can let the wallpaper show through its dark parts
  (`projectm.transparency`), take the wallpaper's or the cover's colors (`tint`), blend longer or shorter between presets
  (`blend`) and deal only from some folders (`folders`): in the menu under `look ▸`, changing as it runs.
- With milkglass 0.4.0 or later, `projectm.scale` draws projectM smaller and stretches it, which is cheaper and softer.
- The visualizer menu's `pick preset ▸` lists projectM's presets by folder and shows the one picked.
- The web interface's Visualizer page steps through, holds, rates and skips projectM's presets.

### Changed

- With milkglass 0.3.0 or later, projectM moves and resizes without starting again, and with `only_while_playing` hides in
  silence instead of stopping, so it is back at once with the music.
- While the system is busy, projectM also draws at half size at most (milkglass 0.4.0).

## [3.86.0] - 2026-12-09

### Added

- Rate projectM's presets 1 to 3 stars, or skip one for good, in the visualizer menu, and take it back (needs milkglass
  0.2.0). `projectm.min_rating` shows only those rated that or higher.
- `backdrop visualizer projectm next|previous|lock|unlock|skip|1|2|3|unrate|undo`, for key bindings.

### Changed

- The menu's `keep preset` is now `stay on preset`, since keeping is what a rating does.

## [3.85.0] - 2026-12-09

### Added

- projectM runs in [milkglass](https://github.com/njhoffman/milkglass) when it is installed: the visualizer menu steps
  through its presets and keeps one, each new song brings another (`projectm.next_on_song: false` turns that off), and
  its frame rate and preset time change without a restart.

### Changed

- With milkglass, projectM slows to 15 frames a second under load instead of stopping.

## [3.84.0] - 2026-12-09

### Added

- halo's settings from glava 1.43, in the config and the menu's settings submenu: `rise` (outward or inward),
  `particle_shape` (dot or streak), `smoke_speed` and `smoke_scale`.
- Built-in presets `halo-spectrum` (streaks colored by their place on the spectrum) and `halo-drift` (particles
  falling inward in one drifting color, over slow smoke).

## [3.83.0] - 2026-12-09

### Added

- The visualizer menu's lyrics page has a `text` submenu (also on the web Visualizer page) for the lyric text itself:
  the lines' and the current line's weights, the fades and clear strips at the top and bottom, the scrim's blur and
  edge, the count-in after a break, the backing vocals' size and opacity, and the swell and pulse word effects' sizes.
  Each is offered from the sleeve version that takes it.

### Fixed

- `--lyrics-count-in`, `--lyrics-backing-size` and `--lyrics-backing-opacity` are accepted in `sleeve.style`, and sent
  only to a sleeve that takes them (0.70.0 and 0.72.0).

## [3.82.0] - 2026-12-09

### Added

- The `halo` visualizer module (glava 1.42): particles rising off a ring, bright with the spectrum at their angle,
  swelling on the beat, over drifting smoke. Its options (`radius`, `spread`, `particle_size`, `particle_life`,
  `sectors`, `particles`, `amplify`, `beat_swell`, `smoke`, `smoke_color`, `ring_color`, `colors` and others) are in
  the config and the menu's settings submenu, and the built-in `halo` preset shows it in the middle of the screen.

## [3.81.0] - 2026-12-09

### Added

- GLava settings from glava 1.27 to 1.40 as module options, each written only for a glava that has it: `beat_flash`
  and `drift` in every module, `bloom_color` (the glow's tint), radial and circle's `bass_pulse`, radial's
  `bar_alias`/`ring_alias`, circle's `inner`, wave's `draws` (left, right or mix), bars' `outline_color`,
  `keep_stereo` (bars, graph, vu), and vu's `layout`, `peak_needle`, `red_zone`, `peak_color`, `scale_color`,
  `led_off` and `flip`.
- The visualizer menu's instance page has a `settings` submenu (x) with those this glava has: flags toggle in place,
  the rest pick or step.
- Built-in presets `meters-stacked` (the LED meters stacked in the bottom right corner), `dials-stacked` (two VU
  dials with peak needles at the right edge), `glow-tinted` (bars with a cyan glow) and `wave-mix` (both channels).

### Changed

- The `meters` preset keeps its LED ladders side by side: glava 1.40 would stack them in its wide corner.
- A vu instance binds only the settings of the style it draws, and with LED ladders pipes no colors, so glava no
  longer warns at its start; changing its `style` restarts it.

## [3.80.0] - 2026-12-09

### Added

- `visualizer.glava.framerate` caps how many frames a second GLava draws (0, the default, keeps glava's own limit).
- `visualizer.glava.load_framerate` (default 20) is the frame rate GLava drops to while the load is above normal,
  back when it falls; 0 turns the drop off. With glava 1.39 both change in the running window, with no restart.
- With `only_while_playing` and glava 1.39, GLava keeps running in silence and pauses drawing itself, hidden until
  the sound comes back, instead of being stopped and started again. Other engines and older glava stop as before.

### Changed

- With glava 1.39, a visualizer window is placed above the wallpaper again as soon as GLava says its monitor is
  back.
- A change of `visualizer.silence_grace` no longer restarts the visualizer.

## [3.79.1] - 2026-12-09

### Fixed

- GLava instances no longer bind the glow's radius and react while the glow is off, which glava 1.38 warned about at
  each start for every module.

## [3.79.0] - 2026-12-08

### Added

- The menu's playlist (`t`) takes several tags on the rofi fork from nh.51: Shift+Return checks a tag, Enter plays the
  items that have all the checked ones, and the tags in force come checked. Checking everything drops the filter.

## [3.78.0] - 2026-12-08

### Changed

- The web interface no longer changes or resets the settings that run commands (`display.mpv_args`,
  `display.xwinwrap_args`, `menu.rofi_args`, `offload.worker_command`, `audio_relay.watch_command`): the Config page
  shows them as file only, so the web token cannot run a command.
- `visualizer.fade_ms` is at most 10000, and `visualizer.silence_grace` and `visualizer.auto.song_grace` at most 86400
  seconds: a longer fade held every control request for its length, and a longer grace overflowed its timer.

### Fixed

- A wallpaper given up on after repeated crashes is tried again ten minutes later, or with `backdrop start --wallpaper`,
  rather than staying off until the daemon restarts; `state.json` no longer names its dead socket meanwhile.
- Playlist edits (dropping an unplayable or removed file, a filter or eligibility change, swapping in a bounce copy)
  find each entry where it is at that moment, so one changed by another edit meanwhile no longer removes the wrong entry.
- A dying mpv's connection error no longer crashes the command or daemon talking to it, and titles with non-ASCII
  characters in long playlist replies are no longer garbled.
- A daemon stopped while it was connecting to X no longer keeps that connection, and with it the process, alive.
- An import whose copy fails (a full disk, the source gone) no longer leaves a `local-N.ext.partial` file in media/.
- Links in import folders are imported as the files they point to, rather than skipped without a word; broken links
  are logged.
- The daily purge (and `backdrop purge`) removes the menu banners and notification stills of items no longer in the
  library.
- Faster `--query` and `--keywords` filters and item removals on a large library (database schema v12 adds two
  indexes, applied on the first start).
- `--json` with `--line` or `--header` is refused before the command acts: `skip --json --line` no longer trashes an
  item and then fails, so a retrying script skips another.
- `--monitor` completion offers only monitors, not the overlay windows' names in the daemon's state.
- `backdrop visualizer preset` and `reload` say the daemon stopped when it exits before answering, rather than
  crashing (`preset`) or waiting out their timeout (`reload`).
- `backdrop audio status --follow` that cannot watch the runtime directory (out of inotify watches) prints why and
  exits 1, rather than ending quietly with exit 0.
- A mistyped option to `speed` or `dim` is refused (with a suggestion), rather than ignored.
- The menu killed while open (a keybinding pressed again) gives back the workspace it switched from and ends its
  rofi, with every view, not only the rofi fork's kept one.
- A thumbnail or preset screenshot removed while the web interface sends it no longer ends `backdrop web`.
- The web interface no longer opens a second connection to a wallpaper's mpv, doubling its updates, or leaks
  connections to an mpv that stops answering.
- The Library page no longer shows the results of earlier filters when a slower answer arrives last.
- `only_while_playing` and `wallpaper_dim` read the sound state again after the sound server restarts, rather than
  keeping what was true before it.
- Stopping the audio relay while its lyrics tunnel was opening no longer leaves an `ssh` running.
- A sleeve page, NowPlaying or the screensaver joining a connection to a sleeved of another protocol gets what it
  says, as the first did; a first line that is no hello no longer counts as one.
- A visualizer's output line cut across two reads (GLava's window id, sleeve's GPU line) is read whole.
- GLava's wave, circle and vu get no `fg2` color, which they do not read, so glava 1.37 has nothing to warn about.
- An upload to an offload host that fails because the file moved (a rating mid-upload) puts that item back in its
  queue, rather than dropping the host for five minutes and encoding everything here.
- A smoothing job begun on another machine whose host goes during its reversal goes back to the queue for this
  machine's load and idle gates, rather than reversing here past them.
- A smoothing job stopped for the load or a pause keeps only its finished chunks, not the frames of the chunk under
  way (lossless PNGs, gigabytes at 4K).

## [3.77.0] - 2026-12-08

### Changed

- The log is one file again, `backdrop.log`, which every hint names. Past 5 MB the daemon moves it to `backdrop.log.1`
  (keeping three), at its start and once a day, and removes the numbered `backdrop1.log` files of before. Until now
  each process rotated on its own count, so the live log went on in `backdrop1.log`.
- `backdrop restart` (and `just install`'s `restart --if-stale`) restarts a daemon that `backdrop.service` runs through
  systemd, then asks it for the wallpaper, visualizer and preset that were in force. Before, the new daemon ran outside
  the unit: `systemctl --user stop backdrop` no longer stopped it, and the unit's next start failed.
- The menu's keep, skip, speed, dim and bounce act on the item it shows. When the daemon has moved on while the menu was
  open, they change nothing, say so, and the menu shows the new item.
- The Config page shows the `offload` and `audio_relay` settings.

### Fixed

- `backdrop visualizer check` and `doctor --visualizer` no longer hang when an instance's program is not installed.
- A visualizer whose program is not installed is reported as stopped, with the reason, and brings the wallpaper back
  with `wallpaper: false`, instead of counting as running.
- Music starting or the output changing during a visualizer reload or preset switch no longer keeps the old look.
- A database write whose commit fails (a full disk, say) no longer leaves the database locked for every later write.
- Removing a preset or resetting a setting that another one in the config merges (`<<: *name`) is refused, rather than
  writing a config the next start rejects.
- Saving a preset or a Config page change keeps the config file's permissions (a 0600 file holding an API key stays
  0600) and a symlink to it, and two changes at once no longer lose one.
- An encode on another machine whose connection drops mid-job is put back in the queue, rather than never being made
  until the daemon restarts.
- One failing load, monitor check or timed task is logged instead of stopping every wallpaper and visualizer, and a
  start that fails after its wallpapers came up stops them, rather than leaving them running in a process that never
  exits.
- With `display.fade_ms`, `next` and `prev` no longer leave a stream wallpaper black.
- `backdrop mode`, `playlist`, imports and downloads no longer put library items over a wallpaper preset of streams.
- A `state.json` left by a daemon that was killed no longer makes the CLI signal another process that got its pid.
- The web interface no longer fails every request when another local app has set a cookie that is not valid
  percent-encoding.

## [3.76.1] - 2026-12-08

### Changed

- `sleeve ctl display` is given 45 s rather than 15 s, past sleeve 0.93.0's own limits, so the log shows sleeve's reason
  when sleeved does not answer.

## [3.76.0] - 2026-12-08

### Added

- `backdrop doctor` warns of sleeve 0.91.0 and 0.92.0, whose shell windows close themselves within 2 s, and of a sleeved
  that speaks another protocol than backdrop knows. On a relay client it asks the server's sleeved, the one the lyrics
  come from, rather than reporting this machine's as not running.

### Changed

- The daemon asks sleeved (0.91.0 and later) for only the lyrics that show, rather than every candidate with its lines and
  word times on each update, which also lightens the relay tunnel.
- Lyrics count as word-timed for `when.words` as sleeve counts them: when at least half the sung lines carry words.
- After sleeved restarts the pages get their looks back within a moment, rather than up to 5 s later.

### Fixed

- After a sleeve upgrade, the pages take its new options once the restarted sleeved greets, without `backdrop reload`.
- A song or artist name with a character split across two reads of sleeved's socket is no longer garbled (the cover's
  colors and art then matched no key).
- A sleeved that greets but never answers can no longer hold a page's later changes back: `sleeve ctl display` gives
  up after 15 s.

## [3.75.0] - 2026-12-08

### Changed

- With glava 1.35 a GLava instance takes any change of its colors or background live: a first configured color, a
  second one, dropping one, or a background coming or going no longer restarts it.

## [3.74.0] - 2026-12-08

### Added

- `/` filters the menu's lists on the rofi fork: the presets to load, the playlist tags and the visualizer's choices
  (module, position and the like) show an entry, and typing narrows them, the ones starting with the typed text
  first. Return picks, Escape goes back to the whole list.

### Fixed

- The prefix sort of the fork's menus (since 3.62.0) took effect nowhere: typed text had no entry to go to.

## [3.73.0] - 2026-12-08

### Changed

- The daemon follows sleeved over one connection rather than up to three (the sleeve pages, the automatic preset and
  cover colors, the screensaver), so each lyrics message, which carries every candidate's lines and word times, is
  read once.
- Saving a visualizer preset from the menu on the rofi fork nh.47 or later takes its name in the open menu: the typed
  name is a button of its own (faded while it is not a valid name) beside the presets to replace, with no separate
  text prompt.

## [3.72.0] - 2026-12-08

### Added

- Bloom for glava 1.34: every GLava module takes `bloom` (percent), `bloom_radius` and `bloom_react` (how much of
  the glow follows the music). The visualizer menu steps it, and the presets `glow-bars` and `glow-ring` use it. An
  older glava draws the same looks without the glow.

- glava 1.34's VU meters: `module: vu`, left and right meters as analog dials or LED ladders (`vu.style`), with
  their reference level, peak lamp, sizes and colors under `vu`. The visualizer menu offers it with a glava that
  has it, and the preset `meters` puts LED meters in the bottom right corner.

- Vertical visualizers: `vertical: true` under bars, graph or wave (graph and wave from glava 1.34) draws them down
  the window, for a placement along the left or right edge (`flip` for the right). The visualizer menu toggles it,
  and the preset `edge-bars` puts bars down both edges of the screen.

### Changed

- From glava 1.33 GLava's window is placed by its monitor's name, in percent of that monitor, so GLava follows a
  monitor that moves or changes size itself, without waiting for the daemon to notice.
- From glava 1.33 a GLava with no piped settings opens its command pipe with a plain `--pipe`.

## [3.71.0] - 2026-12-08

### Added

- `backdrop doctor` checks sleeve's daemon for the lyrics: whether it runs, whether it still runs an older version
  than the sleeve installed (not restarted since an upgrade), and which options the config sets that the sleeve in use
  leaves out, here or on the machine the audio relay takes the lyrics from.

## [3.70.0] - 2026-12-08

### Added

- A rule for the automatic visualizer preset can ask whether the song's lyrics come with word times from their
  source (`when.words: true` or `false`), so a word-by-word look is picked only where real word timings exist.
  The menu's `save auto` steps it too (`w`), as any by default. The built-in rules do not use it.

## [3.69.1] - 2026-12-08

### Changed

- Changes to the lyrics pages (showing and hiding them, wallpaper colors, the still cover under load, menu changes)
  go over the daemon's open connection to sleeve's daemon instead of starting a `sleeve ctl` process for each, which
  took about half a second and 110 MB every time. `sleeve ctl` is still used while that connection is down.

## [3.69.0] - 2026-12-08

### Added

- The visualizer menu's colors offer GLava's palette modes for fixed colors (`mode`: height, spectrum, level,
  cycle, hue, drift, or off) and, for the modes that turn, how long a turn takes (`period`). Needs glava 1.24.

## [3.68.1] - 2026-12-08

### Fixed

- `visualizer.sleeve.command` (sleeve run from a checkout, say) is used everywhere sleeve is: `doctor` checks that
  sleeve, `visualizer check` no longer calls it not installed, and the menu and web page offer the options it takes.
  While the audio relay shows another machine's lyrics, they offer only what that machine's sleeve takes too.
- The 1x1 sleeve windows of `visualizer check` close when the check is killed outright.
- When the lyrics move to another machine's sleeve, the pages start once, under its options, instead of a second
  time after it says its version. A sleeve restart no longer restarts the pages alongside a preset switch.
- Songs no longer wait a second for the cover's colors from sleeve when no lyrics page runs (GLava with
  `palette.source: cover`).

## [3.68.0] - 2026-12-08

### Added

- A second visualizer engine, `engine: lavfi`, for a machine where GLava cannot run. mpv draws FFmpeg's frequency
  bars from the sound playing, in a see-through window above the wallpaper like GLava's. It has one fixed color
  (`lavfi.color`), and its `bars`, `fps` and `render_scale` (how much of the window's height FFmpeg draws, 0.5 by
  default, scaled up sharply) are set under `lavfi`. The visualizer menu steps its bars and frame rate.

## [3.67.0] - 2026-12-08

### Added

- The daemon shows a notification with its version when it starts and when it stops, so a restart after an
  install says which version now runs (not with `display.notify: off`).

### Fixed

- sleeve's opacities (sleeve 0.78), the now panel's look (0.80), the song fade (0.81) and the panel's halo (0.82) go
  only to a sleeve that takes them, at start and in each live change: an older sleeve (a relay server's, say)
  refused the whole change, a hide sent with it included, or failed to start the page.
- Undoing a live sleeve change that set something the page did not start with (the menu's reset after choosing a now
  panel or a cover, say) takes the page back to its start look: sleeve is told to reset and given the whole look.
  The change was refused and the page kept the old look until restarted.
- The screensaver's choice between `preset` and `preset_without_lyrics` follows the server's sleeved while the audio
  relay follows its lyrics, and moves with the route: it asked the local sleeved, which sees no music on a relay
  client, so it showed the look for no lyrics while the pages showed them.

## [3.66.0] - 2026-12-08

### Added

- `visualizer.palette.mode` and `palette.period`, with glava 1.24 or later: GLava draws the configured colors itself as
  a gradient along each bar (`height`), by frequency (`spectrum`), by bar height (`level`), all bars moving through
  them (`cycle`), the gradient's hue turning (`hue`) or, from glava 1.31, easing between random colors (`drift`).
  A module's `colors` take up to eight colors for it. Works with `palette.source: config`.

### Changed

- `palette.source: cycle` turns the colors inside GLava with glava 1.24 or later (smoother, and nothing written every
  250 ms), unless a tint or song pulse is set.

### Fixed

- A visualizer with nothing else piped no longer fails to start on glava 1.32 (`graph` showed it in `visualizer check`
  as "OpenGL reserves names containing '__'").

## [3.65.0] - 2026-12-08

### Changed

- With glava 1.21 or later, changing a visualizer's size, gap, amplify or gradient (in the menu or the config) takes
  effect at once over its pipe, without GLava compiling its shaders again.

## [3.64.0] - 2026-12-08

### Changed

- With glava 1.22 or later the daemon follows each GLava through its status pipe: it learns the window as soon as it
  is mapped, and a visualizer that stops on a mistake in its settings says which shader file and line, in the
  notification and `backdrop status`.
- `backdrop visualizer check` fails a setting that matches nothing in the module (`--strict`), where it used to pass
  silently.

## [3.63.0] - 2026-12-08

### Fixed

- Menu, on the rofi fork's nh.50 or later: a backdrop killed or crashed with the menu open no longer leaves you on
  the empty menu workspace (`menu.workspace`): rofi brings back the workspaces the menu left once it closes.

## [3.62.0] - 2026-12-08

### Added

- Menu, on the rofi fork's nh.49 or later: typing in a menu puts the buttons that start with the typed text first,
  e.g. a tag in the playlist menu or a preset's name, the rest keeping their order.

## [3.61.2] - 2026-12-08

### Fixed

- A song whose cover sleeve loads only on a retry now gets the cover's colors once it loads: with
  `palette.source: cover` the visualizer stayed on the wallpaper's colors for the whole song.
- Lyrics windows (sleeve 0.85.1 and later) now close when the daemon is killed or crashes, instead of staying on
  screen until closed by hand: each holds a pipe from the daemon that ends with it.

## [3.61.1] - 2026-12-08

### Fixed

- A sleeve page change refused as an option the installed sleeve does not take is logged as a failure, from sleeve
  0.87.0 on, where `sleeve ctl` exits 3 for sleeved not running and 2 for a usage error; before, it could pass as
  sleeved not running. With an older sleeve, 2 still means sleeved not running.

## [3.61.0] - 2026-12-08

### Added
- Visualizer (glava 1.29.0 and later): a setting that does not compile is reported in the log with GLava's compiler errors, while GLava keeps drawing with the settings it had. Before, GLava quit and backdrop marked the instance failed. Fix the setting and the next change applies it.

## [3.60.1] - 2026-12-08

### Fixed
- Visualizer (glava 1.26.0 and later):
  - An instance given up on, such as after a define that failed to compile, starts again once you fix the setting. Before, it stayed down until a reload.
  - A setting an earlier module left set is reset when you switch back to the module it belongs to.
  - A define longer than GLava's pipe line, 127 bytes, restarts the instance. Before, GLava dropped it silently.
  - A monitor change no longer waits on a GLava that stopped reading, which held up the daemon. That instance restarts instead.
  - A moved window samples its colors and background from the monitor as it now is.
  - Changing only a piped color's default, or writing a number as a string, no longer recompiles the shader for nothing.

## [3.60.0] - 2026-12-08

### Changed
- Visualizer: with glava 1.26.0 a change to an instance's module, its options and defines, or its placement and size takes effect in the running window, with no second of blank: backdrop sends GLava `#request mod`, `#define` lines and `#reload` over its pipe, and moves or resizes the window with `#request setgeometry`. A dropped option goes back to the module's default. Every GLava instance now reads stdin for this. A change to what is piped, the audio, channel, requests or window settings still restarts it, as does any change with an older glava.

## [3.59.1] - 2026-12-08

### Changed

- The visualizer spec (`docs/specs/visualizer.md`) lists the glava fork's features from 1.18 to 1.24 that backdrop
  does not use yet, with what each would replace: settings changed without a restart (`#define` and `#reload` on the
  pipe, a reload that keeps the window), `#request setgeometry` on the pipe, piped settings that keep their defaults,
  `--status-fd` and GLava's own color palettes.

## [3.59.0] - 2026-12-05

### Added

- `visualizer.palette.tint`: colors mixed over the visualizer's palette by the hour, e.g. warm in the evening and
  cool at night (`{ time: 19:00-22:00, tint: warm }`, `cool`, or any color, with an `amount`), fading in and out
  over 30 s at the edges of their hours. Works with any palette source.
- `visualizer.palette.song_pulse`: a new song briefly brightens the visualizer's colors and fades them back over
  1.5 s (off by default; 0.3 is a gentle pulse).

### Changed

- A color fade cut short by a newer one now goes on from the colors showing, so a quick wallpaper change no
  longer makes the colors jump.

## [3.58.0] - 2026-12-05

### Changed

- With the rofi fork's nh.42 or later, the menu keeps one window for every menu: going into a submenu, back out
  and between grids of any shape (the preset screenshots, a pick list, the main grid) changes the open window,
  which resizes to fit, instead of opening a new one. Older builds keep 3.57.0's behavior.

## [3.57.0] - 2026-12-05

### Changed

- On the rofi fork the menu stays in one window while you use it: a step (Shift+H, Shift+L), a pick that redraws
  the menu, and Escape back to a menu of the same shape change it in place instead of closing and reopening rofi.
  Only a menu of another shape (another grid, banner or set of keys) opens a new window. Control+g closes the
  window outright.

## [3.56.2] - 2026-12-05

### Changed

- The screensaver's `next_on_song` follows the song sleeve shows rather than any media player: MPD now counts, a
  browser tab playing no longer changes the wallpaper, and with the audio relay the other machine's songs do.
  `playerctl` is no longer needed for it.

## [3.56.1] - 2026-12-05

### Changed

- The rofi menus for the lyrics, words, backing and now panel take their choices from the same list as the web
  Visualizer page, so the two always offer the same settings. The few visible differences: the word ease and the
  backing's blur say why they are disabled the same way on both, and the panel's halo size names the panel.

## [3.56.0] - 2026-12-05

### Added

- A halo for the now panel, with sleeve 0.82.0 or later: the now panel menu's `halo` (key a) and `halo size` (key z),
  and the same on the web Visualizer page, put a soft pill behind each line of the panel's text and its times, which
  reads over any wallpaper.

## [3.55.0] - 2026-12-05

### Added

- The web Visualizer page shows a sleeve page's lyrics, words, backing, opacity and now panel settings, in five
  groups, with the same choices as the rofi menu: the background and its opacity, edge and corners, text size and
  colors, the song fade, the sung words' style, ease, colors, glow, size and lift, the soft backings, each part's
  opacity and the now panel's styling. A setting the installed sleeve lacks shows disabled, naming the version it
  needs.

## [3.54.0] - 2026-12-05

### Added

- A smoother song change, with sleeve 0.81.0 or later: the lyrics menu's `song fade` (off, quick, normal, slow, very
  slow) has the now panel dip out and back with the new song, its colors ease and the new lyrics fade in, and sets the
  cover's crossfade behind to the same time.

## [3.53.0] - 2026-12-05

### Added

- Now panel styling, with sleeve 0.80.0 or later, in the now panel menu: text size and cover size on top of the
  panel's size, the title and artist's color and the dimmer lines' color, a glow, the text and title weights, and a
  backing behind the panel (its color, padding, corners, a fading edge and an ellipse shape), with the auto colors
  worked out over it.

## [3.52.0] - 2026-12-05

### Added

- Softer lyrics backings, with sleeve 0.79.0 or later, in the lyrics menu's new `backing` submenu: an ellipse in place
  of the rectangle, fading out over the edge; a frosted blur of the cover behind the background (costly under a moving
  cover, and nothing on an overlay over the desktop); and a halo, a soft pill behind each row of the words that works
  over any wallpaper, with its size.

## [3.51.0] - 2026-12-05

### Added

- An opacity for each part of the lyrics page, with sleeve 0.78.0 or later: the lyrics menu's `part opacity` sets the
  lyrics, the current, coming and past lines, the glows and the page's background apart, and the now panel menu's
  `opacity` (key o) the panel, its cover and its text. Each steps by 0.1 with Shift+H and Shift+L; with an older sleeve
  the entries show, disabled, naming the version they need. The config's `sleeve.style` takes the ten names.

## [3.50.0] - 2026-12-05

### Changed

- The automatic preset no longer reacts to an empty workspace: on the desktop, full screen or behind windows, it keeps
  the wallpaper video with bars. Lyrics, music, the cover or wallpaper and time rules decide only in the screensaver.
  A rule's `view` is now `screensaver` or `desktop` (`fullscreen` and `background` still read as these), and a rule
  naming no view applies only in the screensaver.

## [3.49.0] - 2026-12-05

### Added

- Time of day in the automatic preset's rules: `when: { time: 22:00-06:00 }` (or a list of ranges) fits in those
  hours, and the preset changes on the hour rather than at the next song.
- `display.night_dim: { time: 22:00-06:00, dim: 30 }` dims the wallpaper at least that much in those hours, fading in
  and out at their start and end.

## [3.48.0] - 2026-12-05

### Added

- Lyric colors from the wallpaper: `wallpaper` as the text, coming, line, sung or word color (in the lyrics and words
  menus, or `--lyrics-color: wallpaper` in the config) tints the lyrics with the wallpaper's hue on each load, light or
  dark enough to read over it and its veil.

## [3.47.0] - 2026-12-05

### Added

- A slow pan and zoom over still images, off by default: `display.image_motion` (drift, zoom-in or zoom-out) and
  `display.image_motion_zoom` (how close it gets, 0.15 by default). It runs inside mpv, and a saved change applies at
  once.

## [3.46.0] - 2026-12-05

### Added

- More veils: six more shades worked out from the wallpaper, each following how bright it is: neutral shade, rich
  tint, complement tint, adaptive (the wallpaper's hue over a dark one, neutral over a bright one), deep shade and
  gentle shade, as `background: neutral` and so on, with a strength such as `rich@0.6`.
- Every cover animation the presets use is a veil and a `cover` choice of its own: slow-swirl, sunamu, sunamu-tinted,
  soft, soft-tinted, offset, vivid, sharp-tinted, collage, collage-tinted and duotone. Fixed light shade and black
  veils too.
- The veil menu has a strength entry (Shift+H and Shift+L step it) that sets how strongly any veil shows. Switching to
  another worked-out veil or cover keeps the strength. The lyrics menu has a background opacity entry for the
  background behind the lyrics.

### Removed

- The light tint and faded cover veils: they are follows brightness and the cover at a lower strength.

## [3.45.0] - 2026-12-05

### Added

- The wallpaper fades to black and back between items, over `display.fade_ms` (600 ms; 0 for a cut): when an item
  ends, and on `next` and `prev`.

## [3.44.0] - 2026-12-05

### Added

- Preset switches fade: the visualizer fades out, the preset changes, and the new look fades in, over
  `visualizer.fade_ms` (400 ms; 0 for a cut). It needs a compositor, as opacity does. Windows that open a moment later
  fade in as they appear.

## [3.43.0] - 2026-12-05

### Added

- A words menu (`w` in the lyrics menu) for the words being sung: their style, ease, sung color and sung glow, which were
  buttons of the lyrics menu, and with sleeve 0.77.0 or later the word being sung's own color (gradients too), glow,
  size and lift, and word effects: pulse, ripple, wave, swell, spotlight, bounce, rise and trail, any of them together.
  Each pick in the effects menu turns one on or off.
- A line color for the current line alone (`i` in the lyrics menu, sleeve 0.77.0).
- `visualizer.sleeve.lyrics_word_effects` in the config: none, or the effects as a list or words.

## [3.42.0] - 2026-12-05

### Added

- A now panel menu (`n` in a sleeve visualizer's or the lyrics slot's menu) for the now-playing panel apart from the
  lyrics: its layout and position, which were buttons of their own, its size (text, cover and progress together) and
  its margin from the edge. Each steps with Shift+H and Shift+L; with the layout `lyrics`, which shows no panel, the rest
  are disabled.

### Fixed

- The lyrics slot's menu did not open since 3.40.0: it bound more keys than rofi takes, and edge and corners shared keys
  with enable and opacity. Edge is `f` now and corners has no key.
- A choice list picked with nothing in force (a layout the stylesheet decides) no longer sends an empty change, and a
  panel size the config holds as a number shows as its choice.

## [3.41.0] - 2026-12-05

### Changed

- The automatic preset holds the look between songs: while playback is stopped or sleeve is still looking for the next
  song's lyrics, a different preset waits up to `visualizer.auto.song_grace` seconds (10 by default; 0 for the old
  behavior), so it no longer drops to the look without lyrics and comes back. It switches as soon as the next song's
  lyrics are known, and at once when the view changes (full screen or behind windows).

## [3.40.0] - 2026-12-05

### Added

- The lyrics background's edge and corners in the lyrics menu: `e` fades it in from each side (hard, soft, wide, very
  wide, fade out), so it has no hard border, and `o` rounds its corners (square, rounded, round, pill). Both step with
  Shift+H and Shift+L, and are disabled while the background is none.
- Two more veil strengths behind the lyrics: a light shade and a deep veil.

## [3.39.0] - 2026-12-05

### Added

- Gradient colors for the lyrics, with sleeve 0.76.0 or later: ten gradients (sunset, twilight, ocean, aurora, ember,
  candy, citrus, frost, opal, rainbow) after the solid colors in the text, coming and sung color menus. Each shows a bar
  of its colors. With an older sleeve the menus offer the solid colors alone and say which sleeve gradients need.

### Fixed

- The minimal menu style showed a color choice's swatch as raw markup; it shows the glyph now.

## [3.38.0] - 2026-12-05

### Added

- GLava visualizers take a `background`: a color (`'#10101880'`), or `auto` / `muted` (with a strength such as `auto@0.5`) worked out from the wallpaper under the window as sleeve's veil is, again with each wallpaper and dim change. It is piped, so it fades with the colors and a change applies without a restart, and `backdrop status` shows it. Needs glava 1.17.1; an older glava keeps a transparent window.

## [3.37.0] - 2026-12-05

### Added

- More colors for the lyrics: 16 light colors for the text and the sung words, and a color for the lines still to
  come (`c`). Each choice shows a swatch of its color.

### Changed

- In the rofi menus h, j, k and l move through the buttons like the arrow keys, and Left, Right and the mouse wheel
  always move. On the rofi fork, Shift+H and Shift+L step a setting down and up in place. The keys that were on h, j, k
  and l moved: the lyrics slot is `y`, region and position `r`, the lyrics' glow `a`, word ease `i` and sung glow `x`,
  and the lyrics condition in save auto `y`.

## [3.36.0] - 2026-12-05

### Changed

- A visualizer instance on glava 1.17.0 or later that exits with status 2 (a mistake in its requests, defines, arguments or shaders) is given up on at once instead of restarted five times: started again, it would fail the same way.
- A visualizer instance that was given up on says why: `backdrop status` shows its last output line (`stopped: request 'setframerate' expects an integer, got 'sixty'`), `state.json` has it as `error`, and a desktop notification names the instance and the error (once until the next reload; none with `display.notify: off`). It used to show only in the daemon's log.
- `backdrop visualizer check` reports glava's status 2 as `GLava rejects its settings`.

### Fixed

- `backdrop visualizer check` no longer keeps piping colors to an instance that has already exited or been stopped.

## [3.35.0] - 2026-12-05

### Added

- With the rofi fork (`rofi -version` ending in `+nh.31` or later) the panel menus show the highlighted button's details
  in the info box: its full label (the grid cuts long ones short), what it does and its value, with the menu's own text
  under them. The path to the menu is a breadcrumb; a click on a crumb goes back to that menu.
- On the fork, the preset list shows each preset's description, summary and notes and its screenshot as you move
  through it, without `i`.
- On the fork, settings with an order step in place with Left and Right, the menu staying on the button: speed and dim
  in the main menu, and opacity, amplify, module, fps, preset time and the lyrics' background, size, colors and glow under
  customize.
- The lyrics slot sets how the words being sung show (`w`: fill, word, pop, underline or none, sleeve 0.67.0), how the
  fill moves through a word (`k`, 0.69.0), and their color and glow (`y`, `j`, 0.68.0). The config keys are
  `sleeve.lyrics_words`, `sleeve.lyrics_word_ease`, and `--lyrics-sung-color` and `--lyrics-sung-glow` in
  `sleeve.style`. Each goes only to a sleeve that takes it, and the menu says which sleeve an option needs.

### Fixed

- Turning on visualizer 2 (or 3, 4) under customize with visualizer 1 empty put the new visualizer in visualizer 1.

## [3.34.2] - 2026-12-05

### Changed
- axios 1.22.0. For development, playwright-core 1.65.2 and minimatch 11.0.10 (a low-severity advisory, through mocha).

## [3.34.1] - 2026-12-05

### Fixed
- A hidden GLava older than 1.16.5 no longer collects a backlog of piped colors (with `palette.source: cycle`, four a
  second) that it applied all at once on showing again: backdrop waits for the pipe and then sends only the newest.
- A test run killed outright no longer leaves its integration test mpv running.

## [3.34.0] - 2026-12-05

### Changed
- With the glava fork (njhoffman/glava) installed, backdrop uses its newer features, each only from the version that
  has it, so an older glava runs as before:
  - Colors piped to GLava (1.12.1) go out at once instead of a line every 100 ms, and fades step 25 times a second.
  - A one-speaker instance (`channel: left` or `right`, 1.13.0) shows its channel itself; no PulseAudio remap
    sources are made for it.
  - `backdrop visualizer check` (1.13.0) compiles each GLava instance offscreen with `glava --check`; no windows open.
  - GLava says its own window id (1.14.0), so backdrop no longer searches for it by title.
  - The capture latency (`latency_ms`, 1.14.0) is GLava's `setlatency` instead of `PULSE_LATENCY_MSEC`.
  - With `glava.shader_dir: auto` (1.15.0), no config directory of linked and rewritten shaders is built: GLava gets
    an empty one and the settings as `-D` overrides, and sizes follow the monitor through its own `setreference`
    (1.16.0).
## [3.33.0] - 2026-12-05

### Added
- The daemon watches X for window changes over one long-lived connection: a window marked `_BACKDROP_OVERLAY` is
  stacked as soon as it maps, and a change of its mark is followed, with no `backdrop restack` (which still works, for
  overlay programs written for an older backdrop). A visualizer or wallpaper window that something moves out of order
  is put back as it happens.

### Changed
- Placing the visualizer no longer waits half a second and looks again: GLava lowering itself after it maps comes as
  a window change. Windows already in order are left alone. If the connection is lost, backdrop makes it again and
  meanwhile places as before.
## [3.32.1] - 2026-12-04

### Fixed
- With sleeve 0.59.1 or later, the song's cover and its colors are found for a player whose name holds a colon: backdrop
  takes the track's key from sleeve instead of cutting it from the player's.

## [3.32.0] - 2026-12-04

### Added
- With `palette.source: cover` and sleeve 0.58.0 or later, the visualizer takes the cover's colors from sleeve while a
  sleeve page is open, instead of decoding the cover again; with the automatic preset on, or without sleeve's colors
  within a second, the cover is sampled as before.

### Changed
- The cover's main colors are worked out once per song instead of on every recolor.

## [3.31.1] - 2026-12-04

### Fixed
- `visualizer.sleeve.style` refuses `--swirl-tint-color`, which sleeve works out itself and refuses: a style holding it
  kept the sleeve page from starting.
- The song's cover (for the automatic preset and `palette.source: cover`) comes from sleeve's daemon instead of
  playerctl, so it is found under MPD too, and never from another player such as a browser.
- With the audio relay, sleeve pages get only the options the server's sleeve takes as well as the one here: an older
  sleeve on the server refused a change holding newer ones (the lyrics background, the lyric text styles) whole, and
  pages it started with them start again without them.

## [3.31.0] - 2026-12-04

### Added
- A background for the lyrics alone (sleeve 0.57.0): `sleeve.lyrics_background` (`none`, a color, `cover` or
  `cover@0.6`), still under load as the window's cover; and the lyric text's style names (sleeve 0.56.0), such as
  `--lyrics-scale`, `--lyrics-color` and `--lyrics-current-glow`. An older sleeve is not sent them.
- The visualizer menu's lyrics slot sets them: background (`u`), text size (`s`), text color (`t`) and glow (`h`).

## [3.30.1] - 2026-12-04

### Changed
- `docs/specs/sleeve.md` takes in sleeve 0.56.0's lyric text options (`--lyrics-scale`, `--lyrics-color`,
  `--lyrics-color-coming`, `--lyrics-weight`, `--lyrics-current-weight`, `--lyrics-current-glow`, the edge fades) and
  0.57.0's background behind the lyrics area alone (`--lyrics-background`, with `--lyrics-background-edge`,
  `--lyrics-background-radius` and the lyrics cover's own `--lyrics-art-*`, `--lyrics-flow-*`, `--lyrics-swirl-*`), for
  the visualizer menu's lyrics submenu.

## [3.30.0] - 2026-12-04

### Added
- Visualizer colors fade to the next wallpaper's or cover's instead of jumping: `palette.transition` sets how long
  (1.5 seconds unless set, 0 to jump as before).

## [3.29.0] - 2026-12-04

### Added
- Visualizer colors from the playing song's cover: `palette.source: cover` picks them from the cover as `wallpaper`
  does from the wallpaper, kept readable over the wallpaper, and takes the wallpaper's colors while there is no cover.
  The menu's colors offer `cover vivid`, `cover dominant` and `cover complement`.

### Fixed
- A `muted` or `auto@0.5` veil alone now has the wallpaper sampled for it, as `auto` had.

## [3.28.0] - 2026-12-04

### Added
- An offloaded encode says how far along it is: `backdrop offload` and `backdrop status` show a job's chunks made,
  such as `12 of 40 chunks (30%)`, and the job record carries it as `progress`.

## [3.27.2] - 2026-12-04

### Fixed
- The man page tests no longer time out on a busy machine.

## [3.27.1] - 2026-12-04

### Added
- `backdrop doctor` warns when yt-dlp is missing and a wallpaper preset lists streams, which mpv needs it for on
  YouTube and similar sites.

## [3.27.0] - 2026-12-04

### Added
- Wallpaper presets of streams: `display.wallpapers: { rain: { streams: [https://..., { url, title, speed }],
  shuffle: false, video_duration: 5m } }` plays the links (YouTube through mpv's yt-dlp hook) in place of the library
  while a look naming it is in force. Each plays once at its speed, up to the video duration.
- The screensaver's built-in presets play `3 star videos`.

### Removed
- `screensaver.sources` and `screensaver.streams`, which nothing ever read: a config setting them is told to use a
  wallpaper preset named by the screensaver's visualizer preset instead.

## [3.26.0] - 2026-12-04

### Added
- A `muted` sleeve background (and `muted@0.5`): the wallpaper veil that goes neutral and a little stronger over a
  vivid wallpaper, so loud colors do not fight the lyrics, and keeps the wallpaper's hue over a muted one. The menu's
  veil offers it as `muting`.

### Changed
- The veil choice `wallpaper tint` is now called `follows brightness`, which is what it does.

## [3.25.1] - 2026-12-04

### Fixed
- `backdrop restart` no longer loses the visualizer preset in force when switching to it is slow (sleeved just
  restarted): the new daemon starts on that preset itself instead of being asked after it started.

## [3.25.0] - 2026-12-04

### Added
- Wallpaper presets: `display.wallpapers` names what the wallpaper plays (`kind`, `stars` for the least rating, `tag`,
  `query`, `keywords`, `image_duration`, `video_duration`), with built-in `all videos`, `all images`, `3 star videos`,
  `3 star images` and `all videos 60s`. A visualizer preset names one with `wallpaper: <name>`; while it is in force the
  daemon plays that preset's media, and your own mode, playlist filter and durations come back when it is not.
- The visualizer menu's `customize` picks the look's wallpaper (`w`): disabled, my playlist, or a wallpaper preset,
  kept until reset or saved with `save preset`.
- The veil offers the album cover blurred, sharp, swirled or flowing.
- `backdrop status` shows a wallpaper preset in force and the mode and filter it sets aside.

### Changed
- The wallpaper button in `customize` picks the look's wallpaper instead of stopping the wallpaper; that stays with
  `backdrop stop --wallpaper` and `backdrop start --wallpaper`.

## [3.24.0] - 2026-12-04

### Added
- The visualizer menu's `customize` lists slots: veil (`v`), lyrics (`l`), projectM (`p`) and visualizer 1 to 4
  (`1`-`4`), each showing what it draws or `disabled`. Each slot's menu starts with `disabled`; the veil picks a
  background (wallpaper tint, light tint, cover, faded cover, dark), and GLava and projectM slots pick a named region
  (bottom bar, right half, center, beside lyrics and others) or an anchor for their position.
- Turning on an empty slot adds an instance for it (`visualizer-2`, `projectm`, `lyrics`) until the preset is reset,
  or for good with `save preset`. Disabling hides an instance and keeps its settings; the veil and the lyrics switch
  separately within one sleeve page.

### Changed
- `customize` no longer shows a single instance's settings directly; they are under its slot.

## [3.23.0] - 2026-12-04

### Added
- The visualizer menu's `save auto` (`a`) gives the preset in force to a moment as a rule for the automatic preset:
  view, timed lyrics, music playing or silent, the image followed and an image tag, each starting from what the
  automatic preset saw last and stepping through any and its values. A rule for the same moment is replaced, and the
  new one is tried first. Enabled with a preset in force and no unsaved changes.
- Automatic preset rules take `music: true|false`: whether sleeved says a song plays, so silence can have its own look.
  The menu's auto info shows it under "saw".

### Changed
- A saved change to `visualizer.auto.rules` has the automatic preset pick again at once, without restarting anything.

## [3.22.0] - 2026-12-04

### Changed

- The visualizer menu is about presets: on/off, `load preset` and `auto preset` with the preset in force (or the
  automatic pick) under the label, `reset preset`, `save preset` and `customize`. Reset and save are enabled only
  with changes. The wallpaper toggle, the image the automatic preset follows and the instances' settings moved under
  `customize`. Titles show where you are (`visualizer  ›  customize  ›  ring`).
- While the automatic preset is on, the visualizer menu says what it picked, the rule that matched and what it saw
  (full screen or behind windows, timed lyrics, the image followed and how it looked).
- `load preset` lists preset names alone; `i` shows a preset's description and screenshot in the info window.
- `save preset` lists the preset in force and the saved ones: picking one replaces it, a typed name makes a new one
  (a typed name that exists is still confirmed).

## [3.21.5] - 2026-12-04

### Fixed

- `backdrop restart` no longer reports "The daemon did not answer" after a good restart, and a request sent while
  the daemon starts (the preset `restart` restores) is applied instead of lost. The daemon took SIGUSR1 only once it
  had started, and Node met an earlier one by opening its debugger on 127.0.0.1:9229, which stayed open until the
  daemon ended. Restart a daemon from before this version to close it.

## [3.21.4] - 2026-12-04

### Fixed

- Saving a preset while `radials`, `cover-radials` or `screensaver-instrumental` is in force no longer fails with
  "the edited file would not hold the value". Settings their instances share are written out in full in the config,
  not as YAML anchors, and the check after an edit reads aliases the file already holds.

## [3.21.3] - 2026-12-04

### Fixed

- The menu no longer fails with "Cannot connect to mpv" when a preset that hides the wallpaper (or the load, or a
  toggle) stops it while the menu opens: it shows the wallpaper as off, and commands such as `next` say why it is off.

## [3.21.2] - 2026-12-04

### Fixed

- The automatic preset's cover rules now apply on the audio relay's client: the cover is sampled from the server's
  sleeve, which plays the song, instead of the player here, which has none.

## [3.21.1] - 2026-12-04

### Fixed

- The server's lyrics now reach the client when SSH shares connections (`ControlMaster auto`): the tunnel keeps a
  connection of its own instead of leaving its forwards on the shared one and reconnecting without end.

## [3.21.0] - 2026-12-04

### Fixed

- As the audio relay's client, lyrics presets no longer show an empty page: sleeve's pages follow the sleeved on the
  machine that plays, over SSH, and show its song, cover and lyrics. `audio_relay.lyrics: false` turns this off;
  `audio.json` names the host in `lyricsFrom`.

## [3.20.0] - 2026-12-04

### Added

- A sleeve visualizer drawn without the GPU no longer goes unnoticed. With sleeve 0.55.0 the shell says when Chromium
  falls back to software (a broken GL driver), and the daemon notifies once, keeps moving covers still as it does
  under load, and lets them move again when the GPU is back or the instance is gone. Before, a moving cover at 1440p
  stuttered with one core at 100% and nothing said why. `state.json` lists such instances under `visualizer.software`.
- `backdrop doctor` checks NVIDIA's driver: it fails when the libraries were upgraded under the loaded kernel module
  ("Driver/library version mismatch", both versions shown, fixed by a reboot), since nothing can start OpenGL then,
  and warns about a visualizer instance the daemon reports drawn without the GPU.

## [3.19.0] - 2026-12-04

### Added

- `backdrop encodes force bounce|smooth|all --count N` ends the force after N jobs, so forcing smoothing no longer
  has to mean the whole backlog of slowed videos under load. A job stopped by `offload pause` and queued again does
  not count. `encodes` and `backdrop status` show how many jobs a counted force has left.

## [3.18.0] - 2026-12-04

### Added

- `backdrop encodes` shows the reversing and smoothing queues: what waits, what is being made, and why the rest waits
  (an idle machine, the load level or `offload pause`), with the load each needs before it starts.
- `backdrop encodes gate bounce|smooth|all --idle-load N|none --idle-minutes N --stop-load N` changes those criteria
  (`display.<kind>_idle_load`, `_idle_minutes`, `_stop_load`) in the config file, keeping its comments; `default` puts
  a key back to its default. The daemon takes the change within 15 seconds.
- `backdrop encodes force bounce|smooth|all` starts what waits now, whatever the load, and keeps going under load until
  the queue is empty or `encodes force ... off`. It does not override `offload pause`, and a daemon restart ends it.
  `backdrop status` shows a forced queue.

### Fixed

- Setting `bounce_idle_load` or `smooth_idle_load` to null while videos waited left them waiting until the next item
  loaded; they now start at the daemon's next load check.

## [3.17.1] - 2026-12-04

### Fixed

- The daemon took over a minute to start with a large copy cache on a busy machine: it probed every reversed and
  smoothed copy (421 of them on one machine) before showing the wallpaper. Copies that passed are remembered in a
  `.checked.json` in each cache folder, so only new or changed ones are probed; the first start after the update
  probes all once.
- `backdrop start` no longer reports a failure when the daemon takes longer than its minute to come up: it says the
  daemon is still starting, and a second `start` meanwhile says so too instead of starting another.
- `audio.json` was not written when the daemon started with `audio_relay` on (`Failed to write audio.json` in the
  log), so `backdrop audio status` and polybar showed nothing until the next role change.

### Changed

- Shell completion offers each command's actions where the command checks them (`offload`, `screensaver`, `audio`,
  and every `visualizer` action), `on off default` after `offload accept` and `send`, and host names after `--host`.
- The man pages and README describe `backdrop offload`, with examples, the worker folder and the `offload` config
  section.

## [3.17.0] - 2026-12-04

### Added

- `backdrop status` lists the workers running on this machine for another machine's daemon: what each makes (the
  item's id there, reversing or smoothing, the speed and size), for which machine, and since when, even with no daemon
  running here. On the machine that sends jobs it lists each host in `offload.hosts`, whether it is used (or why
  not), and what that host's workers were doing at the last check.
- `backdrop offload` shows and switches encoding on other machines, here or with `--host NAME` on another machine
  over SSH (`--json` for scripts):
  - `accept on|off|default`: whether this machine takes jobs from other machines (default `offload.accept`).
  - `send on|off|default`: whether the daemon here sends its encodes to `offload.hosts` (default `offload.send`).
  - `pause` / `resume`: hold every bounce and smoothing encode of the daemon here, on the hosts as well; a pause
    stops the encode running and keeps across restarts.
  - `stop`: end the workers running here now; their machine puts the jobs back in its queue.
- `offload.accept` and `offload.send` config keys, the defaults for those switches.

## [3.16.2] - 2026-12-04

### Fixed

- A second `backdrop start` while the daemon was still starting (its monitors taking over a minute, as when mpv
  hangs on the GPU) began a second daemon beside the first, each with its own wallpaper, visualizer and encodes. The
  daemon now holds `daemon.lock` in the runtime dir from its first moment, and a second start says it is already
  running.

## [3.16.1] - 2026-11-28

### Fixed

- `lyrics-veil`'s ring and bars take their colors from the wallpaper again, as its veil does, without the
  visualizer section's `palette` set: with that commented out they had stayed the fixed blue.
  A raw color `defines` in the section wins over it there (that instance keeps the fixed color) rather than being an
  error, as it already did over the screensaver's turning colors.

## [3.16.0] - 2026-11-28

### Added

- `visualizer.sleeve.lyrics_area: none` leaves sleeve's lyrics out (sleeve 0.54.0 or later), for a look that shows only
  the now-playing panel or the cover.

### Fixed

- `cover-radials` no longer draws a song's lyrics across its left ring: it leaves them out, as a preset for songs
  without lyrics should. An older sleeve still shows them.
- An older sleeve is no longer handed values it refuses, which kept its page from starting: before 0.53.0 it gets
  `full`, `minimal` and `center-left` for `card`, `strip` and `center`, and before 0.54.0 no `lyrics_area: none`.

## [3.15.0] - 2026-11-28

### Added

- Strip variants of four lyrics presets: `lyrics-blurred-soft-tinted-strip`, `lyrics-blurred-vivid-strip`,
  `lyrics-sharp-tinted-strip` and `lyrics-sharp-duotone-strip` put the song and its seek bar on one line along the
  bottom and center the lyrics, instead of the panel on the left; the full presets stay, to compare. Needs sleeve 0.53.0.

### Changed

- `lyrics-now` and `cover-radials` show sleeve 0.53.0's now-playing card: a large cover with the title, artist,
  album and seek bar beneath it, so `lyrics-now` no longer looks like the other lyrics presets.
- `lyrics-blurred-swirl`, `-swirl-tinted`, `-slow`, `lyrics-cover` and `lyrics-blend` show a strip with the seek bar
  where they showed a line naming the song.

## [3.14.3] - 2026-11-28

### Fixed

- The visualizer's sleeve settings, the menu's `now` and `panel` pickers and live changes accept sleeve 0.53.0's
  now-playing layouts `card` and `strip` and its `center` position, which were refused as unknown.

## [3.14.2] - 2026-11-28

### Changed

- The sleeve spec (`docs/specs/sleeve.md`) lists sleeve 0.53.0's now-playing layouts, `card` and `strip`, and its
  `center` position, for `--now` and `--now-position`.

## [3.14.1] - 2026-11-28

### Fixed

- The automatic preset, following the wallpaper, knows what it is like as soon as it is turned on, rather than after
  the next wallpaper loads.

## [3.14.0] - 2026-11-28

### Added

- The automatic preset: `backdrop visualizer auto on|off|toggle` (or `u` in the visualizer menu; off by default) has
  the daemon pick the visualizer preset itself. It decides by whether the screen is full (the screensaver, or no
  window on any monitor) or behind windows, whether the song has timed lyrics, whether it follows the album art or
  the wallpaper (`backdrop visualizer prefer cover|wallpaper|toggle`, or `f` in the menu; the wallpaper by default),
  and what that image is like: black and white, colorful or muted, dark, bright or in between. Behind windows it never
  shows lyrics, only the wallpaper with bars; a black and white cover gets `lyrics-sharp-duotone`. A preset you keep
  in the menu's load holds until the next song or until the screen changes between full and behind windows; presets
  you only try there, or set with `backdrop visualizer preset`, are not held. Your own rules go
  under `visualizer.auto.rules`, tried before the built-in ones, and `backdrop visualizer auto` says what it picked and why.
- Presets for it: `bars` and `graph` (the wallpaper with bars or a graph along the bottom, for behind windows),
  `radials` (the wallpaper under a light veil with a ring for each speaker and bars) and `cover-radials` (the soft
  tinted cover with the now-playing card, rings and bars), both for songs without lyrics.

### Changed

- While the automatic preset is on, the screensaver leaves its looks to it.

## [3.13.3] - 2026-11-28

### Fixed

- A saved change to `offload` (`hosts`, `worker_command`, `memory_max`) reaches the running daemon
  for its next job and host check, as the Config page said it would; before, it waited for a restart.
- projectM records `visualizer.source` instead of always the default output, so a named source, a
  one-speaker `channel` and the audio relay reach it too. It restarts when the relay starts or stops.
- The Config page lists `audio_relay` settings as applying at once, which they do.

## [3.13.2] - 2026-11-28

### Changed

- Every lyrics preset's notes (the menu's `i`, the web page's cards) now hold what was learned about it: how its panel
  was placed, what the swirl costs, and for the tinted looks how the tint behaves. With sleeve 0.52.0 the tinted looks
  no longer go black on dark covers: the tint keeps the cover accent's hue at full strength. With sleeve 0.52.1 the
  text stays readable over a strongly tinted cover.

## [3.13.1] - 2026-11-28

### Changed

- The swirl presets' notes (the menu's `i`, the web page's cards) add what a second, longer look at each showed: the
  tinted swirl and soft-tinted looks are among the best on colorful covers, the sharp looks now turn evenly, and
  `lyrics-blurred-tinted` goes nearly black on dark covers.

## [3.13.0] - 2026-11-28

### Added

- Audio relay between two machines (`audio_relay`, `docs/specs/audio-relay.md`). With
  `audio_relay.enabled` and each machine naming the other as `peer`, the machine playing
  Spotify, mpd or musicman becomes the audio server. The quiet one relays that music over SSH
  into a null sink and shows it in its GLava visualizer. Both playing, or neither, keeps each
  machine on its own audio. Music stopping counts after `audio_relay.grace` seconds, so a gap
  between tracks does not swap the roles.
- `backdrop audio status [--json] [--follow]` prints the role (`client of charon: spotify
  54%`) from `audio.json` in the runtime dir, which polybar modules and key scripts can read.
  `backdrop audio watch` is what the other machine runs over SSH.
- `backdrop status --json` carries the relay's role under `audio`.

## [3.12.0] - 2026-11-28

### Added

- Tinted twins of the looks that gain from it: `lyrics-blurred-swirl-tinted` (needs sleeve 0.51.0, which tints the
  shader swirl), `lyrics-blurred-soft-tinted` and `lyrics-sharp-bright-tinted`.

### Changed

- The swirl presets are named by family: `lyrics-blurred-*` for the soft looks and `lyrics-sharp-*` for the sharp
  ones, then what sets each apart, with `-tinted` last. `lyrics-swirl` is now `lyrics-blurred-swirl`,
  `lyrics-swirl-slow` `lyrics-blurred-slow`, `lyrics-sunamu` `lyrics-blurred-sunamu`, `lyrics-blurred`
  `lyrics-blurred-tinted`, `lyrics-soft` `lyrics-blurred-soft`, `lyrics-offset` `lyrics-blurred-offset`,
  `lyrics-vivid` `lyrics-blurred-vivid`, `lyrics-sharp` `lyrics-sharp-tinted`, `lyrics-bright` `lyrics-sharp-bright`
  and `lyrics-duotone` `lyrics-sharp-duotone`. They are listed by family, so `backdrop visualizer preset --next`
  steps through each family in turn.

## [3.11.0] - 2026-11-28

### Added

- The visualizer menu's `i` and the web Visualizer page's preset cards (on hover) show how a look's moving cover is
  drawn (the renderer, the copies' size, blur, brightness, saturation and opacity, the turn and the tint) and a preset's
  notes. Presets in the config can carry their own notes as `details`, a list of lines. The swirl presets' notes are
  what a long look at each showed: how it looks, how much it moves, and how readable the lyrics are.

### Changed

- The swirl presets are renamed and trimmed after a long look at each: `lyrics-sunamu-tinted` is now `lyrics-blurred`,
  `lyrics-new-sunamu-tinted` is `lyrics-sharp`, the variations lose "sunamu" (`lyrics-soft`, `lyrics-offset`,
  `lyrics-vivid`, `lyrics-bright`, `lyrics-duotone`), and the sharp looks turn at a constant speed instead of easing
  to a near stop at the end of each turn. `lyrics-sunamu` stays as the reference.

### Removed

- `lyrics-new-sunamu` (`lyrics-sharp` is it, tinted) and `lyrics-sunamu-steady` (the pause it removed is mild on the
  blurred looks).

## [3.10.0] - 2026-11-28

### Added

- Seven variations on the swirling backgrounds to try: `lyrics-sunamu-soft` (a lighter blur, soft shapes with edges,
  between `lyrics-sunamu` and `lyrics-new-sunamu`), `lyrics-sunamu-steady` (turning at a constant speed, no pause at
  the end of each turn), `lyrics-sunamu-offset` (the second copy half a turn behind, for stronger colors),
  `lyrics-sunamu-vivid` (much richer colors, for pale covers), `lyrics-sunamu-bright` (the sharp copies brightened, busy),
  `lyrics-sunamu-duotone` (the sharp copies tinted one fixed blue on every track) and `lyrics-swirl-slow`
  (`lyrics-swirl` turning once a minute).

## [3.9.0] - 2026-11-28

### Added

- `lyrics-sunamu-tinted` and `lyrics-new-sunamu-tinted`: the two Sunamu presets with each turning copy of the cover
  tinted by its dark vibrant color, as Sunamu itself does, to compare with the untinted ones. The tint needs sleeve
  0.50.0; an older sleeve shows them untinted.

## [3.8.0] - 2026-11-28

### Added

- Two presets with Sunamu's background and layout (the now-playing card on the left, lyrics on the right):
  `lyrics-sunamu` draws it as Sunamu does, two blurred, darkened copies of the cover turning against each other,
  and `lyrics-new-sunamu` takes the blur and darkening off so the turning copies stay sharp, with the whole
  background at half strength.

## [3.7.0] - 2026-11-28

### Added

- Every lyrics preset shows what is playing, laid out for what it already shows: a line naming the song above the
  lyrics in `lyrics`, `lyrics-blend` and `lyrics-swirl`, and under the cover in `lyrics-cover`; a now-playing card
  (cover, title, artist, album, seek bar) at the foot of the lyrics in `lyrics-only`, `lyrics-side` and
  `lyrics-stage`; and a large card beside the lyrics in `lyrics-now`. The panels are sized for a large screen,
  which needs sleeve 0.49.0; an older sleeve shows them at its own, much smaller size.
- `visualizer.instances[].sleeve.style` takes `--now-scale` and `--now-margin`, sent to sleeve 0.49.0 or later.

### Changed

- The veil looks (`lyrics-veil` and the screensaver's) give their now-playing card a taller strip above the lyrics
  and draw it larger.

## [3.6.2] - 2026-11-28

### Changed

- The `swirl` cover look shows more of the cover and moves visibly: smaller turning layers (`--swirl-size: 1.2`), the
  cover drawn sharper (`--art-size: 160`, `--art-blur: 2`) and a turn every 35 s instead of a minute. Sunamu's own
  sizes left an even, still wash of a pale cover's colors. It costs the same. Every cover look now also sets
  `--swirl-period` and `--swirl-size`, so switching away from the swirl leaves nothing of it behind.

## [3.6.1] - 2026-11-27

### Changed

- `just test` runs through `~/.shell/scripts/test-progress` when it is installed: results
  stream with a live view, and each run is kept in `~/.local/state/test-progress`
  (`TEST_PROGRESS_MODE=pane` or `events just test` picks the view). Without it the recipe
  runs npm test as before.

## [3.6.0] - 2026-11-27

### Added

- Per-machine settings: under `hosts` in the config file, a hostname maps to settings that apply on that machine
  alone, laid over the rest of the file. One file kept in a dotfiles repository can then give the desktop
  `display.smooth_gpu: 0` and the laptop `offload.hosts: [desktop]`. Changes from the menu or the web Config page
  to a key a machine's section sets go there, and the Config page marks such values with the machine's name.
  Unknown keys are reported in every section, and a bad value in another machine's section is a warning.

## [3.5.2] - 2026-11-27

### Changed

- The stacking integration test prints the daemon's recent warnings when it times out, so a rare failure there
  shows what the daemon was doing.

## [3.5.1] - 2026-11-27

### Added

- `backdrop doctor` checks NVIDIA's persistence mode on a machine with an NVIDIA card, and tells how to turn it
  on and keep it on after a reboot.

### Changed

- While NVIDIA's persistence mode is off, reversed and smoothed copies are encoded with libx264 alone, since
  NVENC would spend many seconds starting for every encode.

## [3.5.0] - 2026-11-27

### Changed

- On a machine with an NVIDIA card, reversed and smoothed copies are encoded with NVENC first, falling back to
  libx264. This takes about a third of the CPU that libx264 does and keeps its pace when the machine is busy,
  though an idle machine finishes a little sooner with libx264. It needs the driver's persistence mode
  (`nvidia-smi -pm 1`); without it each encode spends many seconds starting CUDA.
- NVENC copies are encoded at `-cq 28` (was 20), which matches libx264's quality setting in size and quality;
  before, they came out about twice as large.

## [3.4.7] - 2026-11-27

### Fixed

- A wallpaper whose mpv opened a file but never drew a picture (its video output failed to start, as once after
  a monitor was swapped) no longer stays black: the daemon restarts it once, and when the restarted one draws
  nothing either, a notification says so instead of restarting it over and over.

## [3.4.6] - 2026-11-27

### Changed

- Updated `@inquirer/prompts` to 8.8.1.

## [3.4.5] - 2026-11-27

### Fixed

- Tests that stand in for a running daemon write its state file the way the daemon does, so a command waiting
  on it can no longer catch the file half written and fail now and then.

## [3.4.4] - 2026-11-27

### Fixed

- A daemon test of killing an mpv that opens no file no longer fails now and then on a busy machine.

## [3.4.3] - 2026-11-27

### Added

- An integration test on a virtual X server that checks the wallpaper is moved out of a maximized window and
  left inside a desktop window (it runs where Xvfb, xwinwrap, mpv and ffmpeg are installed).

## [3.4.2] - 2026-11-27

### Fixed

- On a single monitor, the wallpaper video could play inside a maximized window (a terminal, say)
  instead of behind everything: when the desktop has no desktop window, as under i3, xwinwrap places its
  window inside any window that covers the whole screen. The daemon now checks where the wallpaper window
  landed and moves it back behind everything.
- The systemd unit tests no longer fail on a machine where another installed user unit has a mistake
  that `systemd-analyze verify` warns about.

## [3.4.1] - 2026-11-27

### Changed

- A notification for an item without a rating shows a dimmed `none` at the end of its title, and a skipped one
  a dimmed `skip`, where a rated item shows its stars.

## [3.4.0] - 2026-11-27

### Changed

- Desktop notifications for what a monitor plays show the running time in bold at the normal size, no longer
  larger than the rest.
- The rating moves out of the notification's body to the right end of its title, through notifyd's
  `x-notifyd-title-end` hint: stars for a rated item, nothing for an unrated or skipped one (no more "unrated").
  Notification servers without that hint show no rating.

## [3.3.1] - 2026-11-22

### Fixed

- A test of stored durations no longer fails now and then on CI: its stand-in daemon wrote `state.json` the way
  the real daemon does, atomically, so a reader never sees it half written.

## [3.3.0] - 2026-11-22

### Changed

- `lyrics-cover` shows the whole cover, sharp and uncropped, beside the lyrics on the left, over the cover's colors
  as the background (your own look, or the one picked in the menu), instead of a crop of it filling the screen. It
  needs sleeve 0.48.0; an older sleeve shows only the background.

## [3.2.0] - 2026-11-22

### Added

- `visualizer.instances[].sleeve.cover`: how sleeve draws a `cover` background, by name: `blurred` (sleeve's default
  wash), `flow` (the blurred cover warping slowly), `swirl` (two copies turning, as Sunamu drew it) or `sharp` (the
  cover itself). Each sets the whole look, and `style` lays over it for fine-tuning.
- The visualizer menu (`b`, cover) and the web Visualizer page (Cover) pick it live for a sleeve instance whose
  background is the cover; save the preset to keep it.

### Changed

- `lyrics-stage`, `lyrics-cover` and `lyrics-swirl` use `cover: sharp` and `cover: swirl` instead of raw `style` maps,
  so the menu shows their look and can switch it.

## [3.1.0] - 2026-11-22

### Added

- `lyrics-cover`: the track's cover, sharp, as the whole background, lyrics on the left and nothing else.
- `lyrics-swirl`: two copies of the track's cover turning opposite ways and blending as the whole background, as
  Sunamu drew it, lyrics in the middle and a wave along the bottom.
- `visualizer.instances[].sleeve.style`: sleeve's stylesheet variables for that page (`--art-*`, `--flow-*`,
  `--swirl-*`, `--lyrics-scrim*`), over your `~/.config/sleeve/style.css`; it needs sleeve 0.46.0, and an older
  sleeve shows the page without it.

### Changed

- `lyrics-stage` shows the cover itself, sharp, instead of a blurred wash of its colors, with sleeve keeping the lyrics
  readable over it (sleeve 0.46.0).

## [3.0.2] - 2026-11-22

### Fixed

- The screensaver's lyrics no longer stay hidden on entering while a song plays in silence (on another device, or
  with nothing audible here). sleeved's greeting and the playing song arrive together, and backdrop's hide for the
  first could reach sleeve after its show for the second; changes to a sleeve page now go out one at a time, in order.

## [3.0.1] - 2026-11-21

### Changed

- CI runs on the current checkout and setup-node actions (v7), which run on Node 24; Node 20 actions are deprecated.

## [3.0.0] - 2026-11-21

### Changed

- **Breaking:** `load.image_above`, `load.off_above` and `screensaver.max_load` are now loads per CPU (the load average
  divided by the CPU count, as the bounce and smoothing gates already were), so one config means the same on any
  machine. The defaults are 1.5 and 3 (12 and 24 on 8 CPUs). A config file with an absolute value over 8 (every file
  backdrop wrote before had 12 and 24) is converted on load: the value is divided by this machine's CPU count, which
  keeps its meaning here, and written back with a note. An absolute value of 8 or less cannot be told apart and is
  read per CPU from now on; divide it by your CPU count (`nproc`). `status` shows the load per CPU and the CPU count.

### Added

- `backdrop restart` restarts the daemon and a running `backdrop web` on this version, keeping the wallpaper and
  visualizer as they were and a preset switched live; `--if-stale` only touches ones on another version.
  `just install` (which deploy runs after an update) ends with it when an X display is there, so an update takes
  effect without a manual restart.
- The daemon warns, and `doctor` says, when an offload host runs another backdrop version than this one.

## [2.94.3] - 2026-11-21

### Changed

- Internal: sleeve's page handling and the wallpaper dims moved into their own modules; nothing changes in use.

## [2.94.2] - 2026-11-21

### Fixed

- Two tests that failed now and then on slow machines (the mpv playlist error test and a connect retry timing check).

## [2.94.1] - 2026-11-21

### Changed

- The music dim (`visualizer.wallpaper_dim`) fades in and out over half a second instead of switching at once.
- Editing the visualizer preset in force in the config file takes a new screenshot of it after 30 seconds, as
  switching to it does.

## [2.94.0] - 2026-11-21

### Added

- `t` in the menu makes one of your 20 most used tags the playlist, or everything again; the status line shows which.
- The web Library page has "Play these as the playlist", which plays only items with its tag, search and words on
  every monitor, and the Now page's Playlist line has a Clear button.
- `backdrop import --retry` checks files once recorded as unsupported, too small or failed again.

### Changed

- Import checks an unsupported file again by itself after FFmpeg changes version, so an upgrade that can read it (an
  animated WebP with FFmpeg 8) imports it; files recorded before this version are checked once more. A file once too
  small is imported once `library.min_width`/`min_height` let it in. `doctor` mentions this for animated WebP.

## [2.93.0] - 2026-11-21

### Added

- `backdrop playlist --tag ocean` keeps the wallpaper to items with every tag given (also `--query` and `--keywords`,
  as in the lists) until `backdrop playlist --clear`; it lasts across daemon restarts. A filter that matches nothing
  is refused. A monitor it leaves with nothing to show, too small for the matches or in the other mode, plays
  everything instead and says so in a notification, `status` and the web page. `backdrop playlist` alone shows the
  filter and each monitor's count.
- `backdrop tags [prefix]` lists the tags with how many items carry each, most used first (`--kind`, `--all` to count
  skipped items, `--limit`, `--json`); shell completion offers tags for the prefix.
- `backdrop stats` shows the top ten tags (also in `stats --json`).
- `backdrop status`, the menu's status line and the web Now page show the playlist filter.

## [2.92.0] - 2026-11-21

### Added

- The visualizer menu's load grid shows each preset's screenshot and a short description. Press `i` on a preset to
  see it in full: its description and summary, with its screenshot as a large banner. `i` or Escape goes back to the
  pictures.
- The daemon takes a screenshot of a visualizer preset after 30 seconds of it with sound playing, on a monitor that no
  window covers (dock bars such as polybar are cropped off), and refreshes it on each later switch to that preset.
  `visualizer.screenshots: false` turns this off.
- Presets can have a `description`; every built-in one has one. A preset without one shows a summary made from its
  instances, such as `bars bottom · radial center`.
- The web Visualizer page has a gallery of presets with their screenshots and descriptions; click one to load it.

## [2.91.0] - 2026-11-21

### Added

- The visualizer menu has a top level for the whole look (on/off, wallpaper, load, reset, save) and, with several
  instances, an entry per instance opening its own menu, which can show or hide that instance alone. Escape there
  comes back to the visualizer menu.
- Load (formerly preset) tries each preset live: pick one to see it, pick it again or keep to keep it, and Escape
  goes back to the preset you started with.
- `visible` per visualizer instance: false leaves it out of the look while the others run.

### Changed

- The built-in presets with lyrics run their bars and rings only while sound plays here (`only_while_playing`), so a
  song playing on another device, such as a phone over Spotify Connect, shows its lyrics without empty bars. In
  silence the lyrics stay while sleeved says a song plays.

### Fixed

- A sleeve instance's colors in the visualizer menu showed as `[object Object]`.

## [2.90.0] - 2026-11-20

### Added

- `search-images` and `search-videos` take `--max-pages`, and `sources.pexels.max_pages` sets it for every search, to
  cap the requests a broad query spends (one a page). 0, the default, reads every page as before; a search the cap
  stops says more results remain.

### Fixed

- A reversed or smoothed copy in the cache that cannot be played (made by an older version, or damaged) is removed
  when the daemon starts and made again, instead of hanging mpv when it plays.

## [2.89.2] - 2026-11-20

### Fixed

- Bounces and smoothed videos no longer stutter at the joins between the pieces they are made in. Reversed copies
  repeated a frame now and then (a 720-frame video came out at 724), and in videos with a coarse timebase, common from
  Pexels, every piece of a reversed or smoothed copy started a frame early: a repeated and a lost frame at each join,
  and a small step back in smoothed videos. Copies made from now on are frame exact; copies made before keep their
  joins until they are made again.
- A smoothed copy that cannot be played is rejected instead of replacing anything, as reversed copies already were.

## [2.89.1] - 2026-11-20

### Fixed

- A video whose bounce copy came out broken froze the wallpaper every 90 seconds, and the rofi menu failed with
  "mpv get_property timed out": mpv stopped responding on the copy, and every restart played the same video again.
  Reversed copies of videos with a timecode track (common in Pexels downloads) are now made correctly, and a copy
  that cannot be played is rejected instead of replacing anything, also when it comes from an offload host.
- When mpv stops responding twice on the same item, the daemon drops that item from every monitor's playlist until it
  restarts, and sends a notification, instead of loading it again after each restart.

## [2.89.0] - 2026-11-15

### Added

- backdrop has an icon: a screen at dusk in front of a second layer, the backdrop behind it
  (`share/icons/backdrop.svg`, with PNGs at 48, 128 and 256 pixels from `npm run icons`). Error and load
  notifications show it, a playing video without a still shows it instead of a generic video icon, and the web
  interface uses it as its favicon and logo.

## [2.88.0] - 2026-11-15

### Added

- Reversed and smoothed copies can be made on another machine: list it in `offload.hosts` (an SSH destination
  running backdrop, such as an always-on desktop), and the daemon uploads each video there, has `backdrop worker`
  make the copy with that machine's encoders and RIFE, and fetches it back. While a host answers, encodes no longer
  wait for this machine to be idle, and its load does not stop them. When the host cannot be reached the job is
  made here as before. `backdrop status` shows where copies are made (`Bounce: on minerva`).
- A job on the other machine runs under a memory limit (`offload.memory_max`, 4G by default) and stops on its own
  when this machine goes away or stops it, so nothing is left running there.

## [2.87.0] - 2026-11-15

### Changed

- Copies are named for the video's content (its sha256) instead of its id: `<sha256>.mp4` in the bounce cache,
  `<sha256>@<speed>.mp4` and its `.reversed.mp4` and `.json` in the smooth cache. A copy now means the same video
  in any library, the groundwork for having another machine make them. The daemon renames existing copies once on
  start, keeping what still plays, so nothing is encoded again; copies that versions before this one would have
  deleted (items gone, or a forward copy older than its file) go instead.
- On a machine where NVIDIA's driver is loaded, reversed and smoothed copies are encoded with libx264 straight
  away. VAAPI there goes through nvidia-vaapi-driver, which cannot encode, so every job used to fail with it first.
  Other machines still try VAAPI, then libx264.
- `backdrop copies` no longer reports copies as stale. A replaced file (`download --upgrade`) has new content, so
  its old copies belong to no item and are listed as no longer wanted, named by the start of their sha256.

## [2.86.1] - 2026-11-14

### Fixed

- Reversed copies for bounce and smoothed copies no longer encode at the same time: they share one slot, a reversal
  (minutes of work, for what plays now or next) going first. With both idle gates set alike, the two used to start on
  the same reading, and their combined load could close one gate again moments later.

## [2.86.0] - 2026-11-14

### Changed

- `visualizer.glava.shader_dir` defaults to `auto`: the first of `~/.local/etc/xdg/glava` (a GLava built into
  `~/.local`, as the shell repo's glava recipe does now that Ubuntu no longer packages it),
  `/usr/local/etc/xdg/glava` and `/etc/xdg/glava` that has the module's `.glsl`. An explicit path still means
  that path only. The error names every directory looked in. Set `shader_dir: auto` in a config that names
  `/etc/xdg/glava` to pick up a source build.

## [2.85.1] - 2026-11-14

### Fixed

- On a machine with NVIDIA's driver loaded, mpv deadlocked probing VAAPI through nvidia-vaapi-driver
  (minerva: GTX 960, driver 580, nvidia-vaapi-driver 0.0.8): it answered no IPC at all, so
  `backdrop mode video` failed with "mpv set_property timed out after 5000ms" and nothing played. mpv now
  tries NVIDIA's own decoder first there (`--hwdec=nvdec,auto-safe`, when `/proc/driver/nvidia/version`
  exists), and VAAPI first elsewhere as before (`vaapi,auto-safe`, which keeps 2.50.7's fix for CUDA's
  stall on a machine without the card). A `--hwdec` in `display.mpv_args` still wins.

## [2.85.0] - 2026-11-14

### Added

- Reversed copies for bounce can wait for an idle machine, as smoothing does: `display.bounce_idle_load`,
  `bounce_idle_minutes` and `bounce_stop_load`. With `bounce_idle_load` set, no copy is made (not even for the video
  playing now) until the 5-minute load per CPU has stayed under it for `bounce_idle_minutes`, and a running one stops,
  keeping its finished chunks, when the 1-minute load goes over `bounce_stop_load`. `status` shows a Bounce line while
  videos wait, and `state.json` has a `bounce` section. Off (null) by default.

## [2.84.1] - 2026-11-14

### Fixed

- projectM follows `visualizer.latency_ms` too: its capture asked for about 11 ms and pulled the audio graph down
  to a 512-frame quantum.

## [2.84.0] - 2026-11-14

### Added

- `visualizer.latency_ms` (default 30): the capture latency GLava asks the sound server for; `null` or 0 leaves
  GLava's own.

### Fixed

- Music playback no longer stutters while GLava runs on PipeWire: its capture asked for 128-frame fragments, pulling
  the whole audio graph down to a 5 ms quantum, with xruns on every stream.

## [2.83.0] - 2026-11-14

### Added

- `just install`: dependencies from the lock file (`npm ci`), then `~/.local/bin/backdrop` (or
  `$XDG_BIN_HOME`) linked to `src/index.js`; it refuses to replace a file that is not a link.
  `just install-check` exits 1 when the link or `node_modules` is missing. `~/.shell`'s
  `deploy --with repos` runs them on each host.

## [2.82.0] - 2026-11-14

### Changed
- The visualizer's `reference_height` now also scales the wave module's thickness and amplitude, the graph module's
  height scale and gradient, and the circle module's amplitude, so they look the same on monitors of any height.
  A size the config leaves unset scales too, from the installed GLava shader's own default (radial's gradient, for
  one), where before it stayed in pixels. Sizes given as raw `defines` are still left as written.
- Dependencies updated to their latest minor releases (commander, axios, winston, fs-extra, @inquirer/prompts, x11).

### Fixed
- A rating from the menu whose playlist update fails now shows the warning as a notification, where the menu
  dropped it before. That includes a rating saved just before the action failed.
- Two processes waiting on the same stale lock (for example `next` from the menu and from a terminal at the same
  moment, after a crash) could both take it over. Now only one does.

## [2.81.1] - 2026-11-13

### Fixed
- The test suite no longer hangs after the browser test's Chrome gets stuck while starting or closing, which can
  happen on a heavily loaded machine. The test fails with the step that stalled, and ends only the Chrome
  processes it started itself.

## [2.81.0] - 2026-11-13

### Added
- Smoothing waits for an idle machine, whether or not the `load` section is on. A job starts only after the
  5-minute load average has stayed under `display.smooth_idle_load` (0.25 per CPU) for `display.smooth_idle_minutes`
  (10). A job stops, keeping its finished work, when the 1-minute average goes over `display.smooth_stop_load`
  (0.75 per CPU). `status` says when smoothing is waiting, and `status --json` gives the readings. Set
  `smooth_idle_load: null` to smooth at any load, as before.

## [2.80.1] - 2026-11-13

### Fixed
- `backdrop start` on a heavily loaded machine reported "Daemon did not start" while the daemon was still coming up.
  It now waits up to a minute while the daemon's process runs. It fails at once when that process exits or is
  killed, saying which, and on a timeout it says the daemon is still running, with its pid.

## [2.80.0] - 2026-11-13

### Added
- A reversed copy for bounce that is stopped part way (the load rising, a daemon restart, a rating moving the file)
  keeps its finished chunks and carries on from them next time, as smoothing does, instead of starting over.
  Kept work for items that no longer bounce is deleted.

### Fixed
- A download whose server stops sending data now fails after 30 seconds instead of hanging, and one that sends more
  than its announced size fails instead of filling the disk.
- After a daemon crash during a load hold, `status` no longer reports the wallpaper held to images: the hold counts
  only while the daemon that set it runs.
- The menu's mode button offered to switch to the mode already chosen while the load held the other one. It now
  goes by your choice, and its caption shows the hold ("mode, held: images").
- `npm audit` no longer flags the test runner's `glob` and `minimatch` (development dependencies only).

## [2.79.0] - 2026-11-13

### Added
- `display.smooth_gpu`: the device RIFE runs on. It defaults to -1, the CPU, which is about five times slower but
  cannot hang the GPU the desktop draws on (on Intel integrated graphics, a RIFE hang froze the whole machine). A
  GPU device number opts in, and RIFE then works one frame at a time.
- On a GPU the daemon watches the kernel log while RIFE runs. On the first fence timeout or GPU hang that names
  RIFE, or a chunk running far past its expected time, it stops the job, notifies you and carries on from the
  finished chunks on the CPU until the daemon restarts. Without a readable kernel log (`journalctl -k`, the `adm`
  group) it stays on the CPU. `status` and `status --json` (`smoothing`) show the fallback.
- `doctor` warns when RIFE is set to run on the only GPU, when the kernel log cannot be read, and when the daemon
  has moved smoothing to the CPU.
- A RIFE chunk that runs past its time limit is stopped, also on the CPU, where its video is given up until the
  daemon restarts.

### Fixed
- Turning `display.smooth` off deleted every smoothed copy. It now stops making copies and plays the originals,
  keeping the copies made (within `display.smooth_cache_gb`) for when it is turned on again.

## [2.78.0] - 2026-11-10

### Added
- Man pages: `man backdrop` for every command and its options, and `man backdrop-config` for every config key with
  its type, default and meaning. Both are generated from the CLI and the config schema, so they stay in step with
  them; `npm run man` writes them again and installing the package (`npm link`, a global install) puts them where
  `man` finds them.

### Fixed
- The README said unrated downloads live in `~/.cache/backdrop/inbox`; since 2.67.0 they are in
  `~/.local/share/backdrop/inbox`.

## [2.77.0] - 2026-11-10

### Added
- The screensaver hides the mouse pointer while it runs (`screensaver.hide_pointer`, on by default). If the daemon
  dies, the pointer comes back by itself.
- The screensaver says how to leave: "Screensaver on: Escape to leave" on entering, and again when a key or the mouse
  is used while it runs, at most every 20 seconds (`screensaver.hint`, on by default; needs `xprintidle`).

## [2.76.0] - 2026-11-10

### Added
- `backdrop status` shows whether the screensaver is on, what started it (a key or idle time) and since when.
- `backdrop doctor` checks what the screensaver relies on: the i3 `screensaver` mode (without it Escape cannot end
  it), the tools `on_enter` and `on_leave` run, `xprintidle` with `screensaver.idle` on, and `projectMSDL` when a
  screensaver look uses projectM.

### Changed
- Turning the screensaver off shows a short "Screensaver off" notification, so a desktop that looks unchanged no
  longer invites a second press that turns it back on (`display.notify: off` keeps it quiet).

## [2.75.2] - 2026-11-10

### Fixed
- Rating a video while its reversed (bounce) or smoothed copy is being made no longer logs it as an encoder failure
  and retries with the next encoder on a file that is gone; the job starts again from the file's new place, and
  smoothing keeps the chunks it had finished.

## [2.75.1] - 2026-11-10

### Fixed
- Rings that follow one speaker (`channel: left`/`right`) move to the new output when the default output changes
  (headphones, Bluetooth, HDMI) instead of lying flat on the old one.
- Remap sources a killed daemon left loaded (`backdrop_left`, `backdrop_right`) are removed on the next start.
- `backdrop doctor` asks for `pactl` when a visualizer instance, including the screensaver's look without lyrics,
  follows one speaker.

## [2.75.0] - 2026-11-10

### Changed
- The daemon notices monitor changes from i3's output events instead of asking xrandr every 5 seconds. Each of those
  questions made X re-read every monitor's EDID, a short stall for the whole desktop, about 17,000 times a day per
  monitor (and a 172 MB `Xorg.0.log` over three days). Now the layout is read when i3 reports a change, which also
  picks it up at once rather than within 5 seconds, plus once a minute as a fallback. Without i3, or while it
  restarts, the 5-second check stays.
- Every monitor query, the shell completions' included, asks for the current layout (`xrandr --current`), which
  halves the EDID reads of each.

## [2.74.0] - 2026-11-10

### Added
- When a wallpaper's mpv exits, the log now says why: the last lines xwinwrap and mpv printed (X errors, mpv's
  warnings and errors) are kept and logged with the exit. A restart that works is logged too.
- A wallpaper that starts with media to show but opens no file within 15 seconds is restarted, instead of staying
  black. After a monitor change on 2026-11-10 the restarted wallpaper never showed a picture.
- A desktop notification when backdrop gives up on a monitor's wallpaper after repeated failures.

## [2.73.0] - 2026-11-10

### Added
- A sleeve `background` of `auto@0.5` is the wallpaper veil at that fraction of its strength (any factor up to 1).

### Changed
- The screensaver's look for songs without lyrics darkens the wallpaper half as much as the lyrics look, since there
  is no text to read over it.

## [2.72.0] - 2026-11-10

### Added
- The screensaver has a second look for songs without lyrics, `screensaver-instrumental`: the same veil and
  now-playing panel as the lyrics look, under bars across the whole width and two rings above them, the left one
  following the left speaker and the right one the right.
  It follows sleeve and switches between the two looks as lyrics come and go (`screensaver.preset_without_lyrics`;
  null keeps one look). The colors keep turning across a switch.
- The `lyrics-veil` look and the screensaver's lyrics look show a small now-playing panel above the lyrics:
  the cover, title, artist and album, and a seek bar, in a strip of their own so the lyrics stay clear.
- Visualizer instances take `channel: left` or `right` to follow one speaker, through a one-channel PulseAudio
  remap source backdrop makes and removes itself.

### Fixed
- The import watcher's tests no longer fail on a loaded machine.

## [2.71.0] - 2026-11-09

### Added
- `visualizer.palette.source: cycle` turns an instance's configured colors around the color wheel once every
  `palette.cycle` (5 minutes unless set); instances that cycle keep the same hue and start at their colors.
- The `screensaver` preset starts its ring and bars blue and turns them through the hues together, once every
  90 seconds.
  Its bars bring their own blue rather than taking the section's `bars.colors`.
- The menu's speed panel has 1.25, 1.5 and 2 again, in two rows of six: the slow speeds and 1, then the fast
  ones, -0.1, +0.1 and bounce.

### Changed
- The screensaver's preset (`screensaver.preset`) shows only in the screensaver: while it is off,
  `backdrop visualizer preset` refuses it, `--next` and the menu skip it, the web page leaves it out, and
  `visualizer preset` lists it as "screensaver only". The plain desktop keeps its own visualizer look.
- `+0.1` in the menu's speed panel goes up to 2 (it stopped at 1).
- The ring in the `screensaver` and `lyrics-veil` visualizer presets is less amplified (amplify 450, was 600),
  so its bars no longer come close to the edges of its window on loud songs.

### Fixed
- The audio watcher's timing test and the smoothing stale-copy test no longer fail on a loaded machine.

## [2.70.0] - 2026-11-09

### Added
- `screensaver.next_on_song` (default true): while the screensaver runs, a media player starting another song
  (followed through `playerctl`) changes the wallpaper on every monitor. It applies at once when changed.

### Changed
- `display.video_duration` defaults to 120 seconds (was 600), so videos change every 2 minutes.

### Fixed
- The palette test that runs a real ffmpeg no longer times out on a loaded machine.

## [2.69.2] - 2026-11-09

### Fixed

- `backdrop copies --sync` says there was nothing to remake when every copy already plays, instead of saying the daemon is deleting copies.

## [2.69.1] - 2026-11-09

### Fixed

- `doctor` no longer counts a smoothed copy smaller than the running daemon's monitors as done, and says how many wait for a larger copy, matching what plays and `backdrop copies`.

## [2.69.0] - 2026-11-09

### Added

- `library.min_duration` (5 s by default, 0 for any length): searches no longer save videos shorter than this, and `download` skips them (counted as "shorter than library.min_duration"), checking the downloaded file's own length too. Local imports are not checked.
- `backdrop copies` checks every reversed and smoothed copy against its video and the monitors, listing those no longer wanted, older than their video, smaller than the monitors need or with no size recorded; `--sync` has the daemon delete them and make the wanted ones again, and `--json` prints them.

### Changed

- A smoothed copy never plays below the original's resolution: each copy's size is recorded beside it, and a copy plays on a monitor only when it covers it; elsewhere the original plays (blended) while the daemon makes a larger copy. A larger monitor appearing queues larger copies. Copies made before this version are measured once when the daemon starts.
- `download --upgrade` has the daemon make the upgraded video's reversed and smoothed copies again at the new resolution, first in line, and the daemon deletes copies older than their video instead of keeping them in the caches.

### Fixed

- The stacking integration tests no longer time out on a busy machine: a window that a stand-in's late lowering had pushed off the bottom is lowered again.

## [2.68.0] - 2026-11-09

### Added

- `display.smooth_cache_gb` (10 by default, 0 for no limit) keeps smoothed copies in `~/.cache/backdrop/smooth` within a size, like `bounce_cache_gb`: over it, the copies of the lowest-rated videos go first, the newest of them first, a video's forward and reversed copies together. While the cache is full the background backlog stops, so no copy is made only to be deleted again; the videos playing now and next still get theirs. `doctor` shows the cache's size against the limit. A saved change applies without a restart.

## [2.67.0] - 2026-11-09

### Changed

- The inbox of unrated downloads moves from `~/.cache/backdrop/inbox` to `~/.local/share/backdrop/inbox`, so a cache cleaner can no longer delete them. The first backdrop command run while no daemon is running (`start` included) moves the files there and updates their paths and the paths `undo` returns kept items to; files it cannot move stay behind with a warning.

## [2.66.0] - 2026-11-09

### Added

- `display.smooth_below` (20 by default): only slowed videos that show fewer frames a second than this get a smoothed copy, and frame blending until it is ready, so a mild slowdown such as 0.75 of a 30 fps video (22.5) plays as it is instead of costing a RIFE job. Copies already made stay.

## [2.65.0] - 2026-11-08

### Changed

- Smoothing makes 30 fps copies by default (`display.smooth_fps: 30`, was 60): enough for a slowed video not to stutter, in about half the GPU time. A video that already shows 30 frames a second when slowed (59.94 fps at 0.5) gets no copy. Copies already made at 60 fps are kept; set `smooth_fps: 60` to go on making them.

## [2.64.3] - 2026-11-08

### Fixed

- Two flaky tests: the web command's tests wait for its output instead of a fixed 20 ms, and the browser test's error for a stuck step lists what each Chrome process is doing, since the stall that remains shows only in full runs.

## [2.64.2] - 2026-11-08

### Fixed

- The first smoothed copy after the daemon starts is made at the size that covers the monitors, like the rest, instead of the video's own size (up to four times the pixels and the RIFE time for a 4K video on a 1080p screen).

## [2.64.1] - 2026-11-08

### Fixed

- The browser test of the web pages no longer times out when the desktop's D-Bus is slow to answer: its Chrome is kept off the session and system buses, and a stuck step fails within 15 s, naming itself.

## [2.64.0] - 2026-11-08

### Changed

- Smoothing keeps each finished two-second chunk, so a job stopped by the load or a daemon restart carries on where it stopped instead of starting over; the backlog takes such items first. Kept chunks of items no longer slowed, at another speed, skipped or gone are deleted.

## [2.63.0] - 2026-11-08

### Added

- Notifications show a still of the wallpaper: a 16:9 picture, 320x180, made once per item in the thumbnail cache, sent as a `file://` image the way deadd shows it (a plain path showed a placeholder). Without a still they show the icon as before.

### Changed

- Notifications set the running time apart, large and bold, dim the frame rate, rating and monitor beside it, and show the tags spaced apart in colors instead of a comma list.

## [2.62.0] - 2026-11-08

### Added

- While a bouncing video's reversed copy is still being made, it says so: `backdrop bounce on` ("reversing in the background"), `current`, `status`, the menu's bounce button ("reversing") and the web pages. JSON items carry `bounce_state` (`off`, `ready` or `reversing`).

### Fixed

- A video rated while it was being reversed for bounce, or smoothed, is done again from where its file moved, instead of being given up on until the daemon restarts (it then never bounced).

## [2.61.0] - 2026-11-08

### Added

- Smooth slowed videos: with `display.smooth: true` and rife-ncnn-vulkan installed (`display.smooth_rife`), the daemon makes copies of videos slowed below speed 1 with the frames in between made by RIFE, so they show `display.smooth_fps` (60) frames a second instead of stuttering. Copies are made one at a time in the background, the videos playing and next first, sized to the largest monitor, and a bouncing video gets a reversed copy of its smoothed one. Until a copy is ready, mpv blends frames (`display.smooth_blend`). A speed change makes a new copy. `doctor` checks RIFE and shows how many slowed videos are done.
- `o` in the menu opens the web interface's Now playing page in the browser: the running `backdrop web`'s, or one started for it. The menu shows whether it runs.

### Fixed

- The bounce button in the menu's speed panel has an icon, two arrows going opposite ways; it had none since 2.52.0.

## [2.60.0] - 2026-11-07

### Added

- The Library page sorts by rating, last played and playback cost too, and reads only the items of the page shown.
- Saved visualizer presets can be deleted: Delete on the Visualizer page, and `x` in the menu's preset list. Built-in presets and the one in use are kept.
- Each visualizer instance on the Visualizer page has an Advanced box that takes any setting as YAML (placement size and margin, contrast, shapes, sleeve's veil...), checked like the other controls, with its current settings shown beside it.
- The Config page edits `screensaver.streams` as YAML.

### Changed

- The durations' Reset on the Now playing page goes back to the config's durations and keeps the filters next set.

### Fixed

- A projectM visualizer instance no longer gets GLava's module, amplify and color controls in the menu and on the Visualizer page; it gets its frame rate and how long each preset shows.

## [2.59.0] - 2026-11-07

### Added

- The web interface's Status page (`/status`): the daemon, its monitors, load and screensaver; the library by kind and status, ratings, resolutions, storage, sources and searches, recent activity and the API quota; playback cost; and `doctor`'s checks, run from the page.
- `backdrop web --open` opens the page in the browser, the running server's when there is one.
- `backdrop systemd --web` prints a user unit that runs `backdrop web` as a service.
- `backdrop stats --json`, and `status` (and `status --json`) show the running web interface's address, without its token, and the screensaver's state.

## [2.58.0] - 2026-11-07

### Added

- The web interface's Config page (`/config`): every setting but the visualizer's, grouped by section, each with a control for its kind, its help, its default, whether the file sets it, and when a change takes effect (at once, from the next command, or after a daemon or `backdrop web` restart). Changes are saved together and checked with the rest of the config first, so nothing is written when one is wrong; they are written in place, keeping the file's comments and your own forms such as `5m`. Reset removes a setting from the file so its default applies. The Pexels API key can be replaced but is never shown.

## [2.57.0] - 2026-11-07

### Added

- A video that is playing when its reversed copy is ready switches to the bounce where it would loop anyway, rather than at its next play, when the video duration leaves room for a whole bounce.
- `backdrop doctor` shows how many videos were reversed today and yesterday, next to the bounce cache's size.

### Changed

- The bounce cache keeps the copies of higher-rated videos, then the oldest copies, deleting the newest first. Deleting the least recently played removed every copy just before its video came round again, so nearly every play needed an encode; now a steady set of copies is used every pass.

### Fixed

- A hung mpv is restarted about 35 seconds after the first failed health check again, rather than 45: the check waits 5 seconds for mpv instead of the 15 a loading file gets.
- A video could be reversed twice when it was asked for again while its first encode ran.

## [2.56.0] - 2026-11-07

### Added

- The web interface's Visualizer page (`/visualizer`): turn the visualizer on or off, pick a preset, and change each instance's module (or sleeve's now-playing view, panel and lyrics alignment), amplify, opacity, position and colors, from the wallpaper or fixed with color pickers and swatches. Changes apply at once and last until the daemon restarts, as the menu's do; Reset drops them and "Save as preset" writes the look into the config, keeping its comments.

### Changed

- The rofi menu's visualizer changes, presets and saving go through the same code as the web page, with the same checks.

## [2.55.0] - 2026-11-07

### Added

- The web interface's Library page (`/library`): the downloaded items with thumbnails, 48 a page, filtered by kind, status, rating, tag, saved search and words and sorted newest, oldest or largest, with the filters in the address so a view can be bookmarked. Choosing an item opens its details, where it can be rated or skipped, given its own speed, dim and bounce (applied at once if it is playing), and played on a monitor. "Play next matching" plays the next item matching the filters and keeps them for later nexts, as `next --tag` does.

## [2.54.0] - 2026-11-07

### Added

- `backdrop web`: a web interface on 127.0.0.1 (port `web.port`, 7737 by default, or a free one when it is taken) until Ctrl-C. Open the address it prints. Its Now playing page shows each monitor's item with its thumbnail and updates live, and has next, prev, keep 1-3, skip, undo, speed, dim and bounce, the mode, the wallpaper and visualizer switches, the durations, and a start button while the daemon is stopped. Each run has its own token, which only the printed address carries; other programs and web sites cannot use it.

## [2.53.2] - 2026-11-07

### Changed

- The rating and display logic moved into services that the CLI, the rofi menu and the planned web interface share; commands work and print as before.

## [2.53.1] - 2026-11-07

### Added

- `docs/specs/web.md`: the design of the planned web interface (`backdrop web`), with the decisions it rests on and the order of work.

## [2.53.0] - 2026-11-07

### Added

- `display.bounce_cache_gb` (10 by default, 0 for no limit) keeps the reversed copies for bouncing videos within a size: the least recently played copies are deleted first, and are made again ahead of their next play. `backdrop doctor` shows how much of it the copies use.

### Changed

- Reversed copies of items that were removed, skipped or no longer bounce are deleted, and their playlist entries go back to playing the file.

## [2.52.0] - 2026-11-07

### Added

- Bouncing videos: with `display.video_loop: bounce`, or `backdrop bounce on` for one video (also `off`, `toggle` and `reset`, and an entry in the menu's speed panel), a video plays to its end, backwards to its start and forwards again. The daemon makes a reversed copy in `~/.cache/backdrop/bounce` in the background the first time a video plays, and for the next one in the playlist, so the bounce starts from the video's next play. It uses VAAPI where the GPU has it, else libx264, runs one at a time at the lowest priority and waits while the load is high. The video duration counts a bounce as twice the video; purging an item deletes its copy.
- `--json` output has a `bounce` field, and `--line` output shows `bounce` or `no bounce` among the adjustments.

## [2.51.0] - 2026-11-05

### Changed

- `background: auto` now sets its strength from the brightest part of what is under the lyrics rather than the whole picture's average, from 35% to 85%, so lyrics stay readable over a bright patch and dark wallpapers keep more of their light.

## [2.50.8] - 2026-11-05

### Changed

- `docs/specs/config.md` lists the screensaver settings, and says `screensaver.sources` and `streams` are not read yet.

## [2.50.7] - 2026-11-05

### Fixed

- The daemon failed to start, or stalled about 6 s on every video, on a machine with NVIDIA's CUDA libraries but no NVIDIA card. mpv now tries VAAPI before the other hardware decoders, and the daemon waits up to 15 s for mpv's answers.
- Picking another monitor with Tab in the menu now clears that monitor too, with `menu.workspace`, and gives the first its windows back.

### Removed

- backdrop no longer resizes sleeve's window after it maps. Update to sleeve 0.39.2 or later, or a thin line of unveiled wallpaper shows at the right and bottom.

## [2.50.6] - 2026-11-05

### Changed

- The sleeve contract records that sleeve 0.39.2 sizes a monitor-sized window exactly, so backdrop's resize since 2.50.1 is only needed for older versions of sleeve.

## [2.50.5] - 2026-11-05

### Changed

- The sleeve contract now records that backdrop resizes a `--managed` window once it is found (sleeve must take that) and that `background: auto` reaches sleeve as plain `#rrggbbaa` colors.

## [2.50.3] - 2026-11-05

### Fixed

- On Node versions where `node:sqlite` is still experimental, `backdrop` no longer prints an ExperimentalWarning on every command.

## [2.50.2] - 2026-11-05

### Fixed

- A `visualizer check` killed midway (Ctrl-C, `timeout`) now stops the visualizers it started and removes its temporary directory.

## [2.50.1] - 2026-11-05

### Fixed

- A thin bright line along the right and bottom edges with a sleeve veil: sleeve's window came out a pixel short of the monitor, leaving that much wallpaper unveiled. backdrop now sizes it exactly.

## [2.50.0] - 2026-11-05

### Added

- `backdrop screensaver` (`toggle`, `on`, `off`, `status`): an empty workspace on every output with the bars hidden, showing only the wallpaper and the visualizer preset `screensaver.preset`, until asked to stop. With i3's `screensaver` binding mode, Escape ends it and menus for rating still open.
- The `screensaver` preset (veiled wallpaper, lyrics, a ring, bars) and `screensaver-projectm`.
- An idle trigger for it, off by default: `screensaver.idle`, `idle_minutes` and `max_load`.
- A `projectm` visualizer engine (`projectMSDL`), which stops at the load section's `image` level.
- `visualizer.reference_height` (default 1440): GLava sizes in pixels now follow the window's height, so a look keeps its proportions on any monitor. `null` keeps exact pixels, as do raw `defines`.

## [2.49.0] - 2026-11-05

### Changed

- `backdrop dim`, an item's stored dim and `visualizer.wallpaper_dim` now darken like a black veil, through mpv's contrast: colors keep their hue and shadows keep their detail, where brightness shifted the one and crushed the other. The same number looks lighter than before, so a stored dim may want raising.
- The `lyrics-veil` preset's veil now follows the wallpaper (see `auto` below) rather than always being 60% navy.

### Added

- sleeve `background: auto`: a see-through background worked out from the wallpaper on each load, in the wallpaper's own hue, kept very dark (navy when it has next to no color), stronger over a bright picture than a dark one.

## [2.48.1] - 2026-11-05

### Changed

- The `lyrics-veil` preset's ring is bigger, reacts more strongly to the music and sits toward the top, with bars below it.

### Fixed

- Gradients set in the config no longer fade to nothing: since 2.48.0 GLava could lose the far color at start, leaving bars and rings dim, brightest at the base and transparent at the tips.

## [2.48.0] - 2026-11-04

### Added
- A preset (or the visualizer section) can set `wallpaper: false` to stop mpv while it is active, so it decodes nothing behind a look that hides it. `lyrics-stage` and `lyrics-now` do. mpv comes back when the look ends, or if an instance cannot run.

### Changed
- Changing a visualizer's set colors, such as a swatch in the menu, no longer restarts GLava: they are piped like the wallpaper's. A module with no colors set keeps its own until the first pick.
- At the `load` section's `image` level, a sleeve `cover` background gives way to a dark color until the load falls, since load averages do not count the GPU time a moving cover takes.

### Fixed
- `status` and `state.json` now always list overlay windows bottom to top as documented. They followed the order the windows happened to map in, so they could read reversed although the windows themselves were stacked correctly.

## [2.47.0] - 2026-11-04

### Added
- Six more built-in presets with sleeve's lyrics: `lyrics-only`, `lyrics-side` (left third, bars beside them), `lyrics-veil` (the wallpaper under a see-through layer, a ring beside the lyrics),
  `lyrics-blend` (the track's cover blended over the wallpaper), and `lyrics-stage` and `lyrics-now` (an opaque cover as the whole background). They need sleeve 0.36 or later.

### Changed
- Saving a change to the visualizer look in use now drops the menu's changes, which would otherwise hide the edit, so a preset can be built by editing it while it plays. Other saves leave them.

## [2.46.3] - 2026-11-04

### Fixed
- Rapid `next` presses no longer pile up notifications under deadd-notification-center, which answers a replace with a new notification: the previous one is now closed.
- GLava's visualizers appear as soon as their windows do, rather than staying under the wallpaper until a slower instance, such as sleeve's, has its window.
- Live changes to a sleeve instance, and hiding for silence, survive `sleeved` restarting: backdrop stays connected to it and sends them again when it returns.

## [2.46.2] - 2026-11-04

### Fixed
- A visualizer away from the screen edge, such as the `party` preset's ring, no longer shows a dark box around its window. The compositor was drawing a shadow around the whole window, because a
  `shadow-exclude` on GLava's title stopped matching when backdrop set its own titles. Visualizer windows now opt out of compositor shadows themselves (`_COMPTON_SHADOW`).

## [2.46.1] - 2026-11-04

### Fixed
- `backdrop start --wallpaper` with the daemon stopped failed with "Daemon did not start": the daemon it spawned did not accept `--wallpaper`.

## [2.46.0] - 2026-11-04

### Added
- sleeve as the wallpaper layer (needs sleeve 0.36 or later): `visualizer.sleeve` takes `lyrics_area`, `now_area` and `background`, so a sleeve instance can cover a monitor with the lyrics only in
  its left third and the rest left for GLava, either as the wallpaper itself or as a see-through layer between mpv and GLava with the lyrics staying solid. They change with no restart, a
  window filling its monitor maps at the bottom of the stack (`map_below` overrides it) rather than covering everything until placed, an older sleeve is reported by name, and wallpaper colors
  are sampled under the lyrics area instead of the whole window.

## [2.45.0] - 2026-11-04

### Changed
- Rating an item 1, 2 or 3 in `backdrop menu` no longer moves on to the next item: it stays playing, with the rating highlighted. Only skip moves on. `backdrop keep N --next`
  still does when asked to.

## [2.44.0] - 2026-11-04

### Added
- sleeve's synced lyrics as a visualizer engine, chosen per instance with `engine: sleeve`, so lyrics and bars can run together (needs sleeve 0.33 or later and its shell
  installed). `visualizer.sleeve` sets `now`, `now_position`, `lyrics_align`, `no_sandbox` and `command`, and the visualizer menu changes the look with no restart. With
  `only_while_playing` it hides during silence rather than stopping, and `palette.source: wallpaper` sends it the colors behind it. There is a built-in `lyrics` preset, and
  `doctor` reports a missing or old sleeve and a `sleeve-shell.service` that would draw the lyrics twice.

## [2.43.0] - 2026-11-04

### Added
- A `load` config section lightens the display while the system is busy (off by default). Over `load.image_above`
  videos become images; over `load.off_above` the wallpaper and visualizer stop, and the daemon keeps running. Load has to stay
  over a threshold for `sustain` before anything changes, and under it (times `resume_ratio`) for `resume_after` before each
  step back. Changes to the section apply without a restart. The screensaver will follow the same levels once it exists.
- `status` shows the load and what it is holding back, and `status --json` gives `chosen_mode` and `daemon.load`.
  `backdrop mode` during a hold records your choice, which applies when the load falls. A wallpaper or visualizer you turned off
  stays off afterwards.

## [2.42.0] - 2026-11-02

### Added
- `status` shows the GPU memory each monitor's mpv holds (`gpu 1.2 GB`), and `status --json` gives it as
  `gpu_memory_bytes`, read from the DRM driver at each 30 s health check.

### Fixed
- Very large images no longer pin gigabytes of GPU memory. mpv sized its buffers to the source image and kept
  the largest it had needed, so one 7499x14998 photo held about 5.7 GB until mpv restarted (on Intel graphics
  that is system memory, which pushed the system into swap). Images that would lose more than half their pixels
  on the monitor are now scaled down on the CPU before they are shown; videos and GIFs are unchanged.
- `state.json` could be written half over itself when several monitors' health checks finished at once, so
  `status` and other commands briefly saw no running daemon. Writes are now queued.

## [2.41.0] - 2026-11-02

### Added
- Overlays: windows other programs mark with a `_BACKDROP_OVERLAY` property (`below` or `above`) are stacked on
  their monitor directly above the wallpaper, under the visualizer, or over it. sleeve's lyrics overlay is the
  first such program. See Overlays in `docs/specs/visualizer.md`.
- `backdrop restack` (also `--json`) asks the daemon to look for overlays on every monitor and stack everything
  again; overlay programs run it when their window maps or changes position.
- `status` and `status --json` list each monitor's overlays, and `state.json` gives the wallpaper's colors
  behind each one (the average shown after the dim, and the main colors), updated on loads and dim changes.

## [2.40.3] - 2026-11-01

### Added
- An integration test changes the resolution of a nested X server under a running daemon and checks that the
  wallpaper restarts at the new size, using the real `xrandr` (skipped without Xvfb, Xephyr, xwinwrap, mpv or ffmpeg).

## [2.40.2] - 2026-11-01

### Fixed
- `backdrop speed` on a playing video, or a speed change from mpv's own keys, now counts `display.video_duration`
  again from where the video is, so a slowed video no longer plays far longer than the limit (or a sped-up one
  far shorter) until the next item.

## [2.40.1] - 2026-11-01

### Fixed
- Two `next` or `menu` commands given at the same moment (for example `next --video-duration 3m` and
  `next --image-duration 90` from keybindings) no longer lose one of the stored durations or filters. A command
  waits up to 5 seconds for another one saving its filters, then reports it.

## [2.40.0] - 2026-10-31

### Changed
- `next`, `skip`, `go-next` and `keep --next` without filters always play the next item of the shuffled playlist,
  whatever `display.order` or `--random` say. The playlist is already in random order, so this is just as random,
  never repeats an item within a pass, and the panel menu's preview of the new item is ready when it redraws
  instead of waiting for ffmpeg. `display.order` and `--random`/`--no-random` now decide only how `next` with
  filters picks a match.

### Fixed
- A random `next` with filters no longer picks a matching item already shown in this pass while others are left.

## [2.39.0] - 2026-10-31

### Changed
- Changing `display.allow_upscale`, `library.min_width` or `library.min_height` in the config file no longer restarts
  what plays: items no longer eligible leave the playlist, newly eligible ones join it, and the item on screen keeps
  playing unless it is one that left.

## [2.38.2] - 2026-10-31

### Fixed
- Two commands that change the running daemon at the same moment (for example `next --video-duration` and
  `stop --wallpaper` from keybindings, or a keybinding during a visualizer menu change) no longer lose one of the
  requests while both report success. Each command now waits for its own request. A CLI older than this keeps
  working with a newer daemon, and the reverse.

## [2.38.1] - 2026-10-31

### Fixed
- `config.example.yaml` lists `library.watch_imports` (2.34.0) and `visualizer.wallpaper_dim` (2.38.0).

## [2.38.0] - 2026-10-31

### Added
- `visualizer.wallpaper_dim` (0-100, default 0: off) dims the wallpaper while the visualizer is on and music plays,
  so the bars stand out without changing their colors. Each item shows the stronger of its own dim and this one, and
  gets its own back `silence_grace` seconds after the music stops or when the visualizer turns off. It works with
  or without `only_while_playing` and needs `pactl`. A saved change applies without restarting the visualizer.
  `backdrop dim` still stores the item's dim, and says when the music dim shows instead.

### Fixed
- Visualizer colors taken from the wallpaper keep their contrast after `backdrop dim` changes the playing item's
  dim. Before, they were checked against the dim the item had when it loaded until the next item.

## [2.37.0] - 2026-10-31

### Changed
- Changing the visualizer's opacity, or how colors are picked from the wallpaper (`palette.pick`, `min_contrast`),
  no longer restarts GLava, so the visualizer stays on screen instead of going blank for about a second. This applies
  to the visualizer menu and to a saved change to the config file. Other changes (module, amplify, position, fixed
  colors) still restart it, since GLava reads them when it starts.

## [2.36.0] - 2026-10-31

### Added
- The visualizer menu has a wallpaper button (`w`) that turns the wallpaper off and on, like
  `backdrop stop/start --wallpaper`, so music can play over a bare desktop without leaving the menu. It cannot turn
  the wallpaper off while the visualizer is off, since that would stop the daemon.

## [2.35.1] - 2026-10-31

### Changed
- Docs: README no longer lists the screensaver as a feature (it is planned), README and GETTING_STARTED list `pactl`
  for `only_while_playing` and point to `backdrop doctor` for checking every tool, and the design spec links the
  visualizer and JSON specs.

## [2.35.0] - 2026-10-31

### Added
- Shell completion for `--query` and `--tag`. `--query` offers your saved search queries, newest first; `--tag` offers
  the library's tags, most used first. Values with spaces are quoted. The scripts read the database with the `sqlite3`
  CLI when it is installed, and otherwise ask backdrop itself, which is slower. Regenerate an installed script
  (`backdrop completion zsh` or `bash`) to get this.

## [2.34.1] - 2026-10-31

### Fixed
- Animated WebP files in import folders are reported as "animated WebP, which this FFmpeg cannot decode" instead of
  "no picture stream", and `backdrop doctor` lists them with a hint to convert each to GIF. FFmpeg 7 and mpv cannot
  play them. With an FFmpeg that can, they are imported and play as animations, like GIFs.

## [2.34.0] - 2026-10-31

### Added
- The daemon imports new files as they appear in `library.import_dirs`, including in new subfolders, and adds them to
  the playlists. Before, it imported only when it started. A file still being copied in is imported once it stops
  changing. `library.watch_imports: false` turns this off, and a saved change to either setting applies without a
  restart. Folders on a network share see only changes made on this machine; other machines' changes still wait for
  the next start or `backdrop import`.

## [2.33.2] - 2026-10-31

### Fixed
- Only one import runs at a time. `backdrop import` waits (and says so) while the daemon is importing, and the daemon
  skips its startup import while `backdrop import` runs, which covers the same folders. Before, both could hash and
  copy the same files, and the slower one used up a `local-<n>` number. A lock left by a crashed import is taken over.

## [2.33.1] - 2026-10-31

### Changed
- `backdrop rescan` and imports probe four files at once (the daemon's imports two, to leave CPU for playback), about
  1.7 times faster on large libraries. Files are still added and reported in path order, so `local-<n>` numbers
  follow the file names as before.

## [2.33.0] - 2026-10-31

### Changed
- Interactive prompts (`list-* --interactive`, the `search-*` keywords prompt) use `@inquirer/prompts` in place of
  inquirer 8. Ctrl-C at a prompt now ends cleanly: the list stops as if you chose Exit (its summary and any
  `--playlist` export still follow), and the search ends without searching.

### Fixed
- Piping output into a command that stops reading early, such as `backdrop stats | head -2`, no longer crashes with
  an `EPIPE` stack trace: the command finishes its work, discards the rest of its output and exits normally.
- Development: CLI and mpv integration tests allow more time on a busy machine (a per-run timeout budget and longer
  polling), where they failed under heavy load.

### Removed
- Development: `ConfigManager.save()`, which had no callers and would have rewritten the config file without its
  comments. `setInFile()` remains the one way backdrop writes an existing config.

## [2.32.4] - 2026-10-31

### Changed
- Development: `npm run test:brief` runs the suite with Mocha's dot reporter (about 20 lines instead of 840), and
  the mpv integration test no longer prints rating output into the test log.

## [2.32.3] - 2026-10-31

### Changed
- Development: the daemon's control requests, config changes, wallpaper colors and health checks moved into their
  own modules under `src/display/daemon/`; behavior is unchanged.

## [2.32.2] - 2026-10-31

### Fixed
- Pexels images are downloaded whole: the fixed-shape crops Pexels offers (800x1200 portrait, 1200x627 landscape,
  280x200) are no longer picked, which happened at small monitor sizes and cut most of the picture away. Items
  saved by earlier searches are covered too.

### Changed
- Development: an opt-in test against the live Pexels API (`BACKDROP_LIVE_TESTS=1` with `PEXELS_API`).

## [2.32.1] - 2026-10-31

### Fixed
- `backdrop menu` and `backdrop menu visualizer` open while the wallpaper is off (`stop --wallpaper`) instead of
  closing with "The wallpaper is off". The buttons that need the wallpaper are faded, `w` turns it back on, and
  the visualizer menu works without its preview.

## [2.32.0] - 2026-10-31

### Added
- `backdrop doctor` checks the tools backdrop needs, the X display and a compositor, every config value, the
  daemon (running, a version behind the CLI, or processes left after a crash) and the library (database
  integrity, items whose files are missing), and names the command that fixes each problem. It changes
  nothing, runs even with an invalid config, and exits 1 on a failure; `--visualizer` adds `visualizer check`,
  `--json` prints the results.

## [2.31.0] - 2026-10-31

### Added
- Saving the config file now applies most settings to the running daemon, not just the visualizer section:
  `display.order`, `notify`, `image_duration` and `video_duration` (also on what plays now), `allow_upscale` and
  `library.min_width`/`min_height` (the playlists reload), `display.monitors`, `library.import_dirs` (the new
  folders are imported), `trash_days` and `default_import_rating`. A change to `display.mpv_args`,
  `xwinwrap_args` or `paths` shows a notification that the daemon needs a restart.

### Changed
- A saved config with any value that does not check out keeps every running setting, with a notification
  naming the problem; before, only the visualizer section was checked.

## [2.30.0] - 2026-10-31

### Changed
- Every config value is checked when the config loads: a mistake such as `image_duration: 5 minutes` or
  `notify: loud` now stops every command at once with each problem listed by key, instead of failing later
  inside mpv or one command. A problem in the visualizer section is a warning; the rest still runs.

### Added
- `display.image_duration` and `display.video_duration` take the same times as `--image-duration`: `90`, `90s`,
  `5m` or `1h`.

## [2.29.1] - 2026-10-31

### Changed
- Development: the visualizer's placement above the wallpaper is tested with a real daemon, xwinwrap and mpv on a
  virtual X server: after a start, after mpv dies, and after the wallpaper is switched off and on.

## [2.29.0] - 2026-10-31

### Added
- `backdrop visualizer check` starts every visualizer of the section and of each preset for two seconds and lists
  which ones exit, with GLava's output, before a bad define reaches the screen; `backdrop visualizer reload --check`
  reloads only when all of them run.
- The daemon notices when no compositor runs (the area around the visualizer then shows black): it logs it,
  `status` shows it, and `visualizer check` reports it. It checks again on every placement, so a compositor
  started after the daemon is picked up.

## [2.28.0] - 2026-10-31

### Added
- A visualizer menu: `backdrop menu visualizer`, or `z` in `backdrop menu`. It turns the visualizer on and off,
  switches presets, and changes the module, opacity, amplify, position and colors (fixed, a color swatch, or from
  the wallpaper by vivid, dominant or complement) live, until the daemon restarts; `reset` drops the changes.
  With several visualizers it asks which one to change. `save` writes the current look into your config as a
  preset, leaving the rest of the file and its comments untouched.

## [2.27.1] - 2026-10-31

### Changed
- Development: the rofi menus are tested with real rofi on a virtual X server (Xvfb, skipped without it): theme
  and markup errors, key bindings and exit codes, and the main, step and monitor menus.

## [2.27.0] - 2026-10-31

### Added
- Visualizer colors from the wallpaper: with `visualizer.palette.source: wallpaper`, each visualizer takes its
  colors from the part of the wallpaper under it on every load and changes them without a restart. `pick` chooses
  `vivid` (the default), `dominant` or `complement`, and `min_contrast` (default 3) keeps the bars visible against
  the image they cover. It works per instance and in presets; `status` shows the current colors.

## [2.26.4] - 2026-10-31

### Fixed
- Wallpapers and visualizers no longer outlive a daemon that died without stopping (kill -9, out of memory):
  the next `backdrop start` ends them before starting, so they no longer stack, and `backdrop stop` ends them
  too. An uncaught error in the daemon now stops them before it exits.

## [2.26.3] - 2026-10-31

### Changed
- Development: the test suite points every XDG location at a temporary directory for the run, so no test can
  write into your config, library, cache or a running daemon's runtime directory.

## [2.26.2] - 2026-10-31

### Fixed
- A config section or list with every entry commented out (e.g. `library:` alone) no longer stops every command
  with "Cannot read properties of null": an empty section keeps its defaults and an empty list is empty.

## [2.26.1] - 2026-10-31

### Changed
- commander 15: a command given more arguments than it takes now fails with "too many arguments" instead of
  ignoring the extra ones.
- Development: mocha 12, chai 6 and sinon 22, which drop a high-severity advisory in the test runner.

## [2.26.0] - 2026-10-31

### Added
- Unknown config keys are reported with the closest known key, e.g. `Unknown config key "visualization"; closest:
  "visualizer"`: on stderr by every command, under `Config` in `status` and as `config_warnings` in `status --json`,
  in the daemon log, and as a desktop notification when a saved change adds one while the daemon runs. A typo
  used to be ignored without a word.

## [2.25.1] - 2026-10-31

### Fixed
- Security updates: axios 1.21.0 (with form-data and follow-redirects), yaml 2.9.1 and inquirer 8.2.7 fix the
  advisories `npm audit` reported for the CLI's own dependencies. The minimum versions in `package.json` now
  exclude the vulnerable releases.

## [2.25.0] - 2026-10-30

### Added
- Several visualizers at once: `visualizer.instances` lists them, each with a name and its own module,
  placement, monitors, opacity and options; the rest of the section is their default. They stack above the
  wallpaper in list order.
- Visualizer presets: named looks under `visualizer.presets` that can change any setting, including the
  instances, and four built-in ones (`subtle`, `ring`, `wave`, `party`). `visualizer.preset` picks one at start;
  `backdrop visualizer preset` lists them, and `preset <name>`, `--next` and `--clear` switch the running daemon.
- `visualizer.only_while_playing`: the visualizer stops after `silence_grace` seconds (default 10) without
  sound from its audio output and starts again when sound returns.
- `status` and `--json` list every visualizer instance per monitor (`visualizers`), with the active preset.

### Changed
- Visualizer windows are titled `backdrop-visualizer-<monitor>-<instance>` (the single visualizer is `main`).
- Unknown keys in the visualizer section or an instance are reported instead of ignored.

## [2.24.0] - 2026-10-30

### Added
- `next` and `menu` take `--image-duration` and `--video-duration` (seconds, or `90s`, `5m`, `1h`; `0` loops
  videos forever). Like the filters, they stay in effect until `next --clear` or a daemon restart, and the
  daemon applies them at once to what is playing. `status` and the menu panel show them.
- Typed visualizer options for the `graph`, `radial`, `circle` and `wave` modules (colors, sizes, amplify,
  rotation and more), in sections of their own like `bars`.
- `pending` lists each query's pending items as aligned columns: pending, images, videos and how many of the
  query's items are already downloaded, with a total row.

### Changed
- An unknown option in a visualizer module section (`bars.colour`) is reported instead of ignored.

## [2.23.0] - 2026-10-30

### Added
- The daemon watches its config file: a saved change to the `visualizer` section restarts the visualizer
  with it, no `backdrop visualizer reload` needed. A save with a mistake (invalid YAML, or a bad visualizer
  value) keeps the running visualizer and shows a desktop notification naming the problem.

## [2.22.0] - 2026-10-30

### Added
- `visualizer.opacity` (0 to 1, default 0.8): how much of the wallpaper shows through the visualizer.

### Fixed
- The visualizer sat under the wallpaper, so it showed only as a faint ghost through it (and clearly only
  with the wallpaper off). Backdrop now stacks each visualizer window directly above its monitor's
  wallpaper, and still below every other window, whenever either one starts.

## [2.21.0] - 2026-10-30

### Added
- `backdrop start` and `stop` take `--wallpaper` and `--visualizer` to switch one part on or off in the
  running daemon, e.g. `backdrop stop --wallpaper` shows the visualizer alone on a black screen. With the
  daemon stopped, `start --visualizer` (or `--wallpaper`) starts only that part. The switches last until the
  daemon restarts, and the daemon stops when neither part is left on. `backdrop status` (and `--json`) shows
  which parts are on.

### Changed
- While the wallpaper is off, commands that need it (`next`, `keep`, `menu` and the like) say so, and `mode`
  only records the mode for when it comes back.

## [2.20.0] - 2026-10-30

### Added
- Music visualizer: with `visualizer.enabled`, the daemon runs GLava above the wallpaper on each monitor
  (`visualizer.monitors`), below every window, with clicks passing through. It needs `glava` and a compositor.
  Placement is relative to each monitor (`placement` with an anchor, size and margin, or a `rect`), and the
  module, bars options (width, gap, amplify, colors, gradient, direction, flip), raw `defines` and `requests`
  come from the config. Backdrop gives GLava its own config folder, so `~/.config/glava` is left alone.
- `backdrop visualizer reload` applies the visualizer section to the running daemon without touching the
  wallpaper, and reports mistakes in it. `backdrop status` (and `--json`) shows each monitor's visualizer.
- An instance that exits is restarted, up to five times a minute, then given up on until the next reload,
  with its last output in the log.

## [2.19.0] - 2026-10-30

### Added
- Filters stick: `--query`, `--tag`, `--keywords` and `--random`/`--no-random` given to `next` or `menu` apply
  to every later `next` and to the advance after `keep --next`, `skip` and `go-next`, until `next --clear` or
  the daemon restarts. New filters replace the old ones as a set. `backdrop status` shows them, and the menu
  shows the current ones under "random" on every redraw.
- `menu.workspace` (on by default): with i3, the menu switches its monitor to an empty `backdrop` workspace
  while open, so the wallpaper is in full view, and returns to the previous workspace when it closes. Give a
  name to use another workspace, or `false` to stay put.

### Changed
- Menu keys: speed is `v`, skip is `s` (was `0`). The main menu reads `n 1 2 3 v` / `p s u m d`.
- Menu speed steps are 0.4, 0.5, 0.65, 0.75, 0.85 and 1, plus -0.1 and +0.1; +0.1 stops at 1. The `speed`
  command itself is unchanged.
- A single click on a menu button runs it (rofi needed a double click).
- The menu shows the resolution and duration in bold.

## [2.18.0] - 2026-10-28

### Changed
- `backdrop menu` is a fixed grid of two rows, next, keep 1-3 and speed over prev, skip, undo, mode and
  dim, each with a key (`n 1 2 3 s` and `p 0 u m d`). It stays open after each action until `q`, or Escape
  on the main menu; Escape in the speed or dim submenu returns to the main menu. `--stay` is no longer
  needed and is ignored.
- Buttons that do not apply to the item stay in place, faded; a changed speed or dim is highlighted and
  shown on its button, like the current rating. "next (random)" and "go-next" are gone from the menu.
- The monitor picker moved from a button to the Tab key.

### Added
- `backdrop menu --random/--no-random --query --tag --keywords`: next, and the advance after keep and skip,
  follow them; the panel shows them right-aligned in the box with the item's details.
- The daemon makes the menu's preview of each item as it loads, and of the next playlist entry, at the
  lowest CPU priority, so opening the menu rarely waits about 0.4s for ffmpeg.

## [2.17.0] - 2026-10-28

### Added
- `--query`, `--tag` and `--keywords` on `pending` and `download` (including `--upgrade`) fetch only media
  that one of your saved searches found or that carries every given tag; the summary shows what is left
  under the filter and overall.
- `--query` on `list-images` and `list-videos`. Queries match a saved search exactly apart from case, any of
  several may match, and a query no search used is an error that names the closest saved ones.
- `next --query/--tag/--keywords` jumps to a matching item in the monitor's playlist, in playlist order or
  randomly with `--random`; the playlist itself is unchanged. With matches only in the other mode it says
  which `backdrop mode` to switch to.

## [2.16.0] - 2026-10-28

### Added
- `--json` on `status`, `current`, `list-images`, `list-videos` and the commands that switch what plays
  (`next`, `prev`, `skip`, `go-next`, `keep`, `mode`) prints one JSON document on stdout for scripts and
  status bars; every other message goes to stderr. The format is documented in `docs/specs/json.md`.
- `backdrop systemd` prints a systemd user unit for the daemon, with your PATH written in so node and the
  external tools are found; it restarts the daemon on failure. GETTING_STARTED.md shows how to start it from i3.

## [2.15.0] - 2026-10-28

### Added
- A `panel` style for `backdrop menu`, now the default: a preview banner of the item (a video frame or the
  image, cached under `~/.cache/backdrop/thumbnails`), its file name, resolution, duration, frame rate,
  rating and tags, and a grid of icon buttons with the current rating highlighted. `menu.style: minimal` or
  `--style minimal` keeps the list.
- Icons on every menu entry in both styles.

### Changed
- In the menu, keep 1, keep 2 and keep 3 all play the next item after rating; "keep 3 and next" is gone.

## [2.14.0] - 2026-10-28

### Added
- `backdrop menu` opens a rofi menu for the item playing under the pointer (or `--monitor`): keep 1-3, keep 3
  and next, skip, undo, next (in order or random), prev, go-next, speed and dim steps, the mode switch and
  the target monitor. The menu shows the item's details, offers only what applies to it, and closes after
  one action; `--stay` keeps it open until Escape. Speed and dim stay in their submenu for repeated steps.
  Errors appear as critical desktop notifications. `menu.rofi_args` passes extra options such as a theme.

## [2.13.0] - 2026-10-28

### Added
- `backdrop completion bash` prints a bash completion script with the same commands, options and values as
  the zsh one, including monitor names from the running daemon; it does not need the bash-completion package.
- `--header` on `current`, `list-images` and `list-videos` prints column names above the `--line` output
  (and implies `--line`), for `fzf --header-lines=1`.
- `undo --discard` drops the latest rating from undo history without touching the item, for a rating whose
  file can no longer be restored; the error for such a rating suggests it.

### Fixed
- Undo no longer gets stuck on an item whose file was purged from trash: purged items' ratings are skipped
  (existing ones are marked on upgrade), so undo reaches the rating before them.
- `download --upgrade` that changes a file's extension no longer breaks undo of that item's ratings.
- The daemon reshuffles the playlist exactly when playback wraps, even after skips, imports or random picks
  moved entries since the previous item started.

### Changed
- The database schema is v9 (ratings undo should skip); it upgrades automatically.

## [2.12.0] - 2026-10-28

### Added
- `backdrop rescan` probes library videos and GIFs that have no frame rate yet; `--all` re-checks the kind,
  size, duration and frame rate of every downloaded file, reports what changed, and lists files missing from
  disk without removing them.
- The daemon measures how much CPU each monitor's mpv uses (every 30 seconds) and which decoder it uses.
  `status` shows each monitor's recent average and decoder, `current` the playing item's average, and `stats`
  a "Playback cost" section by kind, size and hardware or software decoding, with the most expensive items.
- A warning in the log when mpv decodes a video above 1080p in software.

### Fixed
- The daemon no longer refuses to start when a monitor named in `display.monitors` is unplugged: it starts
  on the connected ones, or waits with none, and adds the rest when they appear. Search and download size
  for the connected monitors and warn about the missing ones.
- A command run while the daemon rewrote its state file could report the daemon as not running.

### Changed
- The database schema is v8 (playback cost per item); it upgrades automatically.

## [2.11.0] - 2026-10-28

### Added
- Desktop notifications through `notify-send` when a command changes what plays (`next`, `prev`, `skip`,
  `go-next`, `keep --next`, `mode`): id, kind and resolution, then duration and frame rate for videos, the
  rating, the monitor and tags. `display.notify: all` has the daemon notify on every change, including
  automatic advances; `off` disables them.
- `display.video_duration` (default 600 seconds) moves on to the next video after about that long. Short
  videos loop as many whole times as fit, so they never stop mid-clip; longer ones stop at the limit. `0`
  keeps looping each video forever, as before.
- Tags: words from a local file's name, the source page and its description are stored for every item
  (existing items are tagged on upgrade), shown under each item, matched by `--keywords`, and filtered with
  `list-images --tag` / `list-videos --tag` (every given tag must match).
- Video frame rates, probed on import and download, shown next to the duration and as a new `--line` column
  after the running time. Videos already in the library get theirs the first time they play.
- `--no-random` on `next`, `skip`, `go-next` and `keep --next` plays the next item of the shuffled playlist.

### Changed
- `display.order` defaults to `random`, so navigation commands pick a random item; set it to `shuffle` to
  keep the previous behavior. Automatic advances still follow the shuffled playlist.
- `keep` prints the rated item with its new rating (one line before the new item with `--next`), and `undo`
  prints the restored item with the rating it has again.
- `--line` output has a frame rate column after the running time; scripts that pick tab-separated fields by
  position (e.g. `fzf --with-nth`) need the later fields shifted by one.
- The database schema is v7 (frame rate column and a tag table); it upgrades automatically.

## [2.10.0] - 2026-10-28

### Changed
- `backdrop stats` is split into aligned sections: the library per kind (new, kept, skipped, pending, playing
  time, with a kept/new/skipped bar), the current rating distribution and orientation, resolutions by short
  side, sources with average rating, top searches, the last 7 days of activity, storage used by media, inbox
  and trash, items eligible on each monitor when the daemon runs, and the API quota. Bars appear only on a
  terminal; piped output stays plain and aligned. Library "new" no longer counts pending items that were never
  downloaded.

## [2.9.0] - 2026-10-28

### Added
- `next`, `prev`, `skip`, `go-next` and `mode` print the item the target monitor now plays, with its rating,
  speed, dim and monitor.
- `keep --next` rates the current item and then plays the next one.
- `--random` on `next`, `skip`, `go-next` and `keep --next` plays a random item; `prev` still returns to the
  item before it. `display.order: random` makes that the default.
- `--line` on `current`, `next`, `prev`, `skip`, `go-next`, `keep`, `mode`, `list-images` and `list-videos`
  prints one line per item: aligned and styled on a terminal, tab-separated when piped for fzf or tables.
- `backdrop` with no arguments shows the status.

### Fixed
- The playlist no longer repeats the same order on every pass: the daemon reshuffles it when playback wraps
  to the first entry.

## [2.8.0] - 2026-10-27

### Added
- `backdrop completion zsh` prints a zsh completion script built from the CLI's own commands and options.
  It completes `--monitor` from the running daemon (or `xrandr`), `--resolution` from active monitors,
  sources, modes, types, statuses, ratings, import directories and M3U playlist files.

## [2.7.0] - 2026-10-27

### Added
- `backdrop pending` lists media saved by searches and not yet downloaded, with kind, resolution, running
  time, the variant it would download, and the queries that found it, plus a count per query. It works
  offline; without X, pass `--resolution`.
- Downloads, lists, `current`, `status` and `stats` show resolution, video running time (`0:18`),
  orientation, file size, star ratings and the search queries behind each item.
- `BACKDROP_SYMBOLS=nerd|unicode|ascii|auto` overrides `output.symbols`, and every symbol set now has
  media icons (Nerd Font glyphs with `nerd`).

### Changed
- On a terminal, paths under your home directory are shown with `~`; piped output keeps full paths.
- Output of `list-*`, `current` and `status` puts each item on a heading line with its path, queries and
  credit indented below. `current` still prints the bare path first.
- The database upgrades to schema v6 in place.

### Fixed
- A download whose content matches an item you already have is no longer retried on every `backdrop download`.
  It is recorded as a duplicate, and the queries that found it are added to the original.

## [2.6.0] - 2026-10-27

### Added
- `backdrop dim <0-100|+N|-N|reset>` darkens the playing image or video and remembers it for that item,
  like `speed`. The database upgrades to schema v5 in place.
- The daemon follows monitors being attached, removed or reconfigured, within about 5 seconds and without
  a restart.
- `backdrop download --upgrade` replaces downloads that are smaller than your current monitors with a
  larger variant, keeping ratings, speed and dim. A failed upgrade leaves the original file in place.
- `backdrop status` shows how many items each monitor can play and explains a blank monitor.

### Changed
- The first-run "Created default config file" notice goes to stderr, so it no longer mixes with command output.

## [2.5.0] - 2026-10-27

### Added
- Progress bars for `backdrop import` and `backdrop download`, with a color gradient, rate, time remaining
  and the current file (bytes received for downloads). They draw on stderr only in a terminal. Colors come
  from `output.progress_gradient`.
- Interactive runs print a dim `backdrop vX.Y.Z` line first; the daemon logs its version at startup.
- The daemon's startup import logs the file count and progress every 30 seconds.
- `output.symbols` chooses status symbols: `auto` (Unicode on a UTF-8 terminal, else ASCII), `nerd`,
  `unicode` or `ascii`.

### Changed
- Consistent colors and status symbols across all commands. Piped output, M3U exports and scripts get
  the same plain text as before; `NO_COLOR` and `FORCE_COLOR` are honored.

### Removed
- Unused `chalk`, `pexels` and `progress` dependencies and the legacy progress bar.

## [2.4.2] - 2026-10-27

### Changed
- Roadmap (`TODO.md`) adds monitor hotplug, upgrading downloads for larger monitors, clearer status for
  blank monitors, and a CLI experience section: output styling, progress bars, version display, a release
  binary and a rofi control menu.

## [2.4.1] - 2026-10-27

### Changed
- `GETTING_STARTED.md` lists prerequisites with a quick check instead of one machine's setup, and
  describes trash purging, missing-file handling and mpv restarts as they now work.

### Removed
- `docs/specs/changelog.md`; `CHANGELOG.md` is the only changelog.

## [2.4.0] - 2026-10-27

### Added
- `backdrop purge [--dry-run]` deletes trash files skipped more than `library.trash_days` ago; the daemon
  also purges at start and every 24 hours. `trash_days: 0` disables purging. Purged items keep their
  history, so later searches do not offer them again; undoing a purged skip explains why it cannot be restored.
- The daemon checks every mpv over IPC every 30 seconds and restarts one that stops responding.

### Fixed
- Files that fail to load (moved or deleted outside backdrop) are dropped from the running playlist instead
  of being retried on every pass.

## [2.3.0] - 2026-10-27

### Added
- Restored `keep`, `skip`, `undo` and `go-next` through mpv sockets with monitor targeting. Ratings include
  reversible file movements; undo works across CLI invocations. Skips remove all monitor playlist references.
- Source adapter contract for search, metadata, resolution variants and quotas, with Pexels first.
  Restored `search-images`, `search-videos` and `download`, choosing the smallest fitting variant and storing
  measured dimensions and content hashes. Downloads update running playlists and clean up failed files.
- Restored `list-images`, `list-videos` and offline `stats`; lists support current-rating and keyword filters,
  interactive rating and M3U export. API credentials are required only for authenticated source requests.
- `backdrop remove <id>` and `backdrop remove --current [--monitor <name>]` permanently delete an item
  and its library file, removing every occurrence from running monitor playlists first. Original import
  files and their scan records are preserved, so unchanged originals are not imported again.

### Changed
- Database schema v4 adds rating path history and upgrades existing databases in place.
- Playlist appends avoid duplicates when re-rating or restoring an item.
- Agent guidance moved to `AGENTS.md`, which `CLAUDE.md` imports, and now states the release workflow.

### Removed
- Legacy shell-hook implementation; display control uses mpv IPC exclusively.

## [2.2.0] - 2026-10-21

### Added
- `backdrop import [dirs...]` copies local wallpapers into the library as `local-1.jpg`, `local-2.mp4`, ...,
  already approved with a 2/3 rating (`library.default_import_rating`). With no folders it uses
  `library.import_dirs`, which the daemon also scans in the background on every start, adding new items to
  the running playlists without interrupting playback.
- Imports skip duplicates by content, files below 1024x768 (`library.min_width` / `min_height`, either
  orientation), hidden folders and non-media files. Unchanged files are not re-read on later scans, and items
  you delete from the library are not imported again.
- Rotated phone videos get their real width and height.

## [2.1.0] - 2026-10-21

### Added
- Display daemon: `backdrop daemon` (foreground) and `backdrop start|stop|status` run one mpv wallpaper per
  monitor via xwinwrap, controlled over mpv IPC sockets, and restart mpv if it exits.
- `backdrop mode` toggles between video and image wallpapers (or `mode video|image`); the mode and the item
  last shown in each mode are remembered, so startup and toggling resume where you left off.
- `backdrop next`, `prev` and `current` act on the monitor under the mouse pointer, or `--monitor <name>`.
- `backdrop speed <0.8|+0.1|-0.1|reset>` changes the playing video's speed and remembers it for future plays.
- Only media at least as large as the monitor is shown, unless `display.allow_upscale` is set.
- `display.xwinwrap_args` and `display.mpv_args` config options. mpv runs without your mpv.conf.

### Changed
- Errors from commands print as one-line messages; full details go to the log file.
- Unknown commands now fail with an error instead of exiting silently.

## [2.0.0] - 2026-10-21

### Added
- `TODO.md` roadmap for the backdrop redesign and known bugs.
- Config sections for sources, local library, display and screensaver settings; see `config.example.yaml`.
- Paths, config values and import folders accept `~`, `$VAR` and `${VAR}`.

### Changed
- Renamed to **backdrop**: package, `backdrop` command and GitHub repo (`njhoffman/backdrop`).
- Config moved to `~/.config/backdrop/config.yaml` and data to XDG locations under `backdrop/`
  (database, log, `media/`, `trash/`, cache `inbox/`, runtime dir for mpv sockets).
- The Pexels API key is now `sources.pexels.api_key` (`PEXELS_API` still works and is never saved to the file).
- New database schema for media from any source, with rating history, playback speed and trash expiry.
  Existing pexels-cli databases are not migrated.
- Requires Node.js 22.13 or later; the `sqlite3` dependency is gone in favor of the built-in `node:sqlite`.

### Removed
- All pexels-cli commands (search, download, list, stats, keep/skip/undo, go-next, import) and the
  `hooks` config, until they are ported to the new layer.
- `SETUP_GUIDE.md` and the unused vectorcode config.

## [1.1.1]

### Changed
- Database tables `videos` and `images` renamed to `pexel_videos` and `pexel_images`.

## [1.1.0]

### Added
- `import` command to copy local media into `videos_local` / `images_local`, with dimensions read via ffprobe or ImageMagick.
- `--rated=landscape|portrait|any` filter for `list-images` and `list-videos`.
- `--portrait` filter for `search-images` and `search-videos`.
- Ratings record the monitor orientation they were made on.

### Changed
- Ratings are stored only in the `ratings` table, no longer duplicated on media rows.

### Fixed
- ES module parse warning (package declared as `"type": "module"`).

## [1.0.0]

### Added
- Search Pexels images and videos with paginated results and rate-limit tracking.
- Download with progress bars into new/kept/skip directories.
- `keep` (1-3 stars), `skip`, and `undo` ratings; `go-next` hook for wallpaper managers.
- `list-images` / `list-videos` with M3U playlist output, `stats`, YAML config, and logging.
