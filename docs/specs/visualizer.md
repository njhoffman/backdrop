# Music visualizer

Backdrop runs a music visualizer above the wallpaper on each monitor it names, below every window, with clicks
passing through. Decided 2026-10-30.

## Engine

GLava is the engine, behind an adapter (`src/visualizer/index.js`), because it is the only candidate that does
all of this on X11 by itself:

- per-pixel transparency over a moving wallpaper (`setopacity "native"`, which needs a compositor);
- an unmanaged window that stacks itself low (`setxwintype "!-"`), so it sits between the wallpaper and windows;
- click-through (`setclickthrough true`) and an exact geometry (`setgeometry`).

`setopacity "xroot"` is ruled out: it copies the root window's pixmap, and backdrop never sets one, so the
visualizer would hide the wallpaper instead of showing it.

Alternatives considered: Cavalier and cava (more styles, but a GTK app and a terminal program: no desktop layer
or click-through without wrapping), XAVA (a cava fork whose desktop-layer mode is documented for Wayland), and
mpv's own lavfi visualizers in an `xwinwrap -argb` window (reuses the daemon's machinery, few styles, alpha only
through a colorkey). The last is the fallback if GLava stops working.

That fallback is now an engine of its own, `engine: lavfi` (`LavfiVisualizer.js`, since backdrop 3.68.0), for a
machine where GLava cannot run. It draws FFmpeg's `showfreqs` bars and nothing else:

- The bars come from mpv playing `av://pulse:<source>` (the section's `source`, `@DEFAULT_MONITOR@` for `auto`, a
  one-speaker remap source or the audio relay's) in an `xwinwrap -ov -argb -ni` window, with
  `--vo=gpu --gpu-context=x11egl --background=none` for a 32-bit visual.
- The filter graph is not an argument: xwinwrap mangles quotes, so it is written to `<monitor>.conf` under the
  instance's runtime directory and loaded with `--include`.
- FFmpeg draws on the CPU. So `showfreqs` draws one column for each bar, a second column cleared by
  `drawgrid ... replace=1` for the gap, and `render_scale` of the window's height (default 0.5). mpv scales that
  up with `--scale=nearest --keepaspect=no`. At 48 bars and 135 rows the filter costs about 5% of a core; a
  per-pixel `geq` for the gaps cost 24%.
- Latency: `--profile=low-latency --cache=no --untimed --demuxer-lavf-o=fragment_size=1024`, measured at 25 to
  40 ms from capture to screen. The profile's `demuxer-lavf-probe-info=nostreams` finds no format while
  everything is silent, which is how a visualizer starts, so it is set back to `auto`.
- Neither window has a title or a pid to find. The adapter's `windowOf` asks mpv's IPC socket for `window-id`, and
  the manager stacks that window's top-level window, xwinwrap's.
- Settings under `lavfi`: `bars` (default 48), `fps` (60), `render_scale`, `color` (one, default `#33aacc`),
  `command` (mpv), `xwinwrap` and `args`. FFmpeg takes its colors at the start, so `palette.source` must be
  `config`, with no tint or song pulse. The menu steps its bars and fps; it offers no module, amplify or colors.

GLava is frozen: its last release is 1.6.3 (2019) and its last commit 2021-06. The forks found on 2026-10-30
(glava-ridged, a few personal GitHub forks) are single-maintainer or abandoned. Hence the adapter: the rest of
backdrop knows only `prepare()` and `command(monitor, geometry)`.

Since 2026-12 the user keeps a fork, njhoffman/glava, which both machines run. The manager reads `glava --version`
on each configure (`readGlavaVersion`) and the adapter uses each of the fork's features from the version that has
it (`GLAVA_FEATURES` in `GlavaVisualizer.js`, since backdrop 3.34.0), keeping its own way for an older glava or
upstream's 1.6.3:

| glava | Feature | In place of |
|---|---|---|
| 1.12.1 | lines written to `--pipe` together all apply | one line per 100 ms (`PIPE_GAP_MS`) and sending the colors again once the window is up; fades step every 40 ms with every value in one write |
| 1.13.0 | `setchannel left\|right` | a PulseAudio remap source per one-speaker channel (`channels.js`) |
| 1.13.0 | `--check` | `visualizer check` running each instance for two seconds |
| 1.14.0 | `--print-window` | searching for the window by title with xdotool (still the fallback when nothing is printed in time) |
| 1.14.0 | `setlatency MS` | `PULSE_LATENCY_MSEC` in GLava's environment |
| 1.15.0 | `--config-dir` (an empty directory) with `-D NAME=VALUE` | a config root linking the installed shaders with a rewritten module file, under `XDG_CONFIG_HOME` (and `PULSE_COOKIE` pointed back) |
| 1.16.0 | `setreference HEIGHT`, sizes given as `PX(v)` | sizes written as GLSL over `screen.y` (`scaledDefines`) |
| 1.17.0 | exit status 2 for a configuration error | five restarts in a minute before giving up (`exitIsConfigError`) |
| 1.17.1 | `--pipe=background`, shown behind the module | a transparent window: `background` is not sent (`pipesBackground`) |
| 1.26.0 | pipe commands: `#request setgeometry` live, `#request mod`/`setreference` and `#define NAME VALUE` kept for `#reload`, which keeps the window, GL context and audio (`softReloads`, `reloadLines`) | a restart, about a second blank, for a change of module, module options, defines or placement |

With 1.26.0 (and shader_dir auto, so the defines are `-D` values) every GLava instance reads stdin, with a bare `--pipe`
when it pipes no colors. A saved or menu change that differs only in an instance's module, defines (its options, the
scaled sizes) or layout is taken live: `takeLive` sends the adapter's `reloadLines` (the module, setreference, each
changed define and a dropped one's installed default, then `#reload`), and `sync` moves a window whose geometry changed
with `#request setgeometry` instead of restarting it. Still a restart: what is piped (which colors, a background),
the audio, channel, requests, opacity mode and window settings, and a dropped define the module's settings file lacks.
A define that fails to compile ends GLava with status 2 on the reload, as it would at a start; the next change that
would reload it starts it again. From glava 1.29.0 (`reloadUndo`) GLava undoes such a reload instead and keeps running
its last settings: the adapter starts it with `--status-fd=3` on a fourth pipe, a `reload` event confirms the oldest
reload sent, and `reload_failed` takes the adapter back to the last confirmed defines and module (so the next change
sends the failing setting again) and is logged as an error with the compiler's messages (the `error` events before it). GLava keeps every define it was given for the life of the process, so the adapter
diffs against what it holds (`held`: its `-D` values and every define sent since), not the settings before, and a
define an earlier module left set is reset on coming back. A line longer than GLava's pipe reads (127 bytes; 4095 from 1.49.0, `longLines`) means a
restart instead. A move never waits on the pipe: an instance whose pipe is full (not reading) restarts.

From glava 1.49.0 each reload is sent as `#reload ID` (`reloadIds`) and its `reload` event names it, so the settings
taken are the ones that reload brought; several asked for at once are one reload, whose event has the last ID, and an
older glava's event confirms every one sent. A define sent since the start and then dropped goes with `#undef`
(`pipeUndef`), with no restart. A soft reload keeps the idle state (`idleKept`); an older glava forgets it, so the
manager shows the instance again on its `reload` event until an `idle on` follows.

From glava 1.22.0 (`statusFd`, 3.64.0) every GLava instance runs with `--status-fd=3` (`followsStatus`): the `ready`
event gives the window id in place of `--print-window` (the xdotool search by title stays the fallback when none comes
in time), and the `error` events, kept as `file:line: message` (`statusError`), name what failed when GLava exits for a
configuration error, in `state.json`, the log and the notification. `visualizer check` runs `--check --strict`, so a
`-D` that matches no `#define` of the module fails the check.

From glava 1.21.0 (`pipedDefaults`, 3.65.0) with soft reloads, a module's numeric settings go through their bindings
(`pipesSettings`): `settingBindings` reads each `#define` whose default is one binding with a number (`PX(@bar_width:5)`,
`@gain:2`; colors are piped as colors), backdrop's value goes in as the binding's default (`-D BAR_WIDTH=PX(@bar_width:9)`)
with `--pipe=bar_width:float`, and a later change of only such settings is `bar_width = 12` on the pipe, with no
`#reload`. A value goes in only in its binding's form: `PX(n)` (the sizes backdrop scales) for a `PX` binding, a bare
number otherwise, since a bare number in `PX()` would start scaling with the window; any other value is a define as
before, which leaves the binding out. Only bindings GLava was started with are piped; after a module change, its new
settings go by reload until the next start. With nothing bound at all, the pipe is opened for commands with
`--pipe=backdrop:float` (`COMMANDS_BINDING`), a binding no module has: a bare `--pipe` makes glava 1.32 fail to compile on NVIDIA
(`names containing '__'`, its default binding's name). glava 1.33.0 fixes that, so from 1.33.0 (`barePipe`) the
bare `--pipe` opens it.

From glava 1.34.0 (`bloom`) every module takes a glow: the module options `bloom` (percent, 0 off; the `BLOOM`
#define, which glava tests with `#if`, so a change reloads), `bloom_radius` (`BLOOM_RADIUS`, a size in pixels scaled
like the module's others and piped) and `bloom_react` (`BLOOM_REACT`, the percent that follows the music's level,
piped while the glow is on: at `BLOOM 0` glava compiles the stage out and 1.37 warns of a binding no stage reads, so
`pipedBindings` leaves them unbound and a glow turned on reloads with them as defines). The adapter leaves them out
for an older glava. The menu steps `bloom` (g) when `glava --version` has it,
and the built-in `glow-bars` and `glow-ring` presets use it. It costs one more pass a frame, on the GPU.

glava 1.34.0 also has the `vu` module (`vu` in `GLAVA_FEATURES`, `MODULE_FEATURES` in `settings.js`): left and
right VU meters, with module options `style` (`needle`, analog dials, or `leds`, ladders colored along the palette,
so `palette.mode` applies), `reference` (dBFS that reads 0 VU, -18), `peak_lamp`, `color` (the needle's, piped as fg),
`face`, `gap`, `scale_width`, `needle_width`, `segments`, `segment_gap` (the sizes scaled) and `floor`. It has no
amplify. The menu offers it only with a glava that has it, and `visualizer check` skips the built-in vu presets
before 1.34: `meters` (LED ladders side by side in the bottom right corner), `meters-stacked` (the same corner, the
ladders stacked) and `dials-stacked` (glava's vu-stacked: two dials at the right edge with peak needles). `meters`
pins `layout: side`, since glava 1.40's `LAYOUT AUTO` stacks LED ladders in a window wider than tall.

glava 1.42.0 has the `halo` module (`halo` in `GLAVA_FEATURES` and `MODULE_FEATURES`): particles rising off a ring,
each as bright as the spectrum at its angle, swelling on the beat, over smoke drifting outward. Its options: `radius`,
`bass_pulse`, `line`, `spread` (how far a particle rises), `particle_size` (the sizes scaled), `particle_life`
(seconds), `sectors` and `particles` (whole numbers: places on the ring, and particles at each), `amplify` (how bright
the spectrum makes them, 10 by default: it is in the settings submenu, not the instance menu's amplify, whose steps of
25 suit the others), `beat_swell` (0 to 1), `smoke` (percent, 0 off; a `#if`, so a change reloads), `smoke_color`,
`ring_color`, `colors` (its `PALETTE`, the first two bound as fg and fg2, which backdrop leaves to the bindings as for
radial), `rotate`, `flip` and `offset_x`/`offset_y`. Its glow is on by default (`BLOOM 40`), so the menu shows bloom
40% unless set. The built-in `halo` preset puts it in the middle of the screen. From 1.43.0 (`haloMotion`) it also has
`rise` (`outward` or `inward`) and `particle_shape` (`dot` or `streak`), both `#if`-tested so a change reloads, and
`smoke_speed` (1 the usual pace, 0 still) and `smoke_scale` (the puffs' size in pixels, scaled), both live; glava's
gallery looks with them are the built-in `halo-spectrum` and `halo-drift` (on 1.42, drawn without these settings).
1.46.0 (`ringEffects`) brings the settings in the table below and the built-in `halo-nova`, `halo-circle-mist`,
`halo-scope`, `radial-inferno`, `radial-embers`, `radial-sparks`, `circle-wave` and `bars-bass`, glava's gallery looks. glava 1.42 also stopped `BLOOM`
darkening translucent pixels with `setopacity none` or `xroot`; backdrop never compensated for that, so nothing
changes here.

glava 1.58.0 has the `waterfall` module (`waterfall` in `GLAVA_FEATURES` and `MODULE_FEATURES`): the spectrum's history,
each moment a row colored by how loud each frequency was. Its options are `colors` (its `PALETTE`, the first two bound
as fg and fg2, as halo's), `scroll` (pixels a second, scaled), `flip` (the newest sound at the bottom, the history
rising), `vertical` (sideways: a spectrogram, low notes at the bottom), `direction` (`low_first` or `high_first`),
`draws` (`left`, `right` or `mix`), `gain`, `floor` (percent: levels up to it stay clear), `fade` (percent: how far the
oldest sound has faded) and the frequency limits. A change that reloads starts its history again. The built-in
`waterfall`, `spectrogram`, `embers` (bars with their history rising behind them) and `studio` (a spectrogram beside two
dials) use it; `visualizer check` skips them with an older glava.

The other built-in looks of 3.124.0 use what glava had gained since 1.46: `aurora` and `halo-corner` the palette mode
`flow`, `bars-pulse` `pulse`, `bars-channels` and `halo-channels` `channels`, `bassline` the frequency limits,
`oscilloscope` `brighten`, `halo-comets`, `radial-sun` and `duet` (one circle per speaker) the rings' effects, and
`dunes` slow smoothing. With an older glava they show without what it lacks.

#### Later module settings

Each is a module option, written as its #define only for a glava that has it (`DEFINE_FEATURES` in
`GlavaVisualizer.js`; an older glava's `--check --strict` would fail on a define no module reads), and offered in the
instance menu's `settings` (x) submenu and as fields on the web page (`MODULE_SETTINGS` in
`src/visualizer/moduleSettings.js`), filtered the same way and without those that count for nothing while another is
off (`SHOWN_WHEN`: the particles' size without particles):

| glava | Option | Define | Modules |
|---|---|---|---|
| any | `outline_color` (a color), `keep_stereo` (two halves with setmirror's mono) | `BAR_OUTLINE`, `DISABLE_MONO` | bars |
| any | `bar_alias`, `ring_alias` (higher is sharper) | `BAR_ALIAS_FACTOR`, `C_ALIAS_FACTOR` | radial |
| 1.27.0 | `beat_flash` (0 to 1, how far colors flash toward white on a beat) | `BEAT_FLASH` | every module |
| 1.27.0 (circle: 1.36.0) | `bass_pulse` (pixels at full bass, scaled) | `BASS_PULSE` | radial, circle |
| 1.31.0 | `drift` (`random` or `palette`: what `palette.mode: drift` drifts between) | `DRIFT_STOPS` | every module |
| 1.34.0 | `red_zone`, `peak_color`, `scale_color` (colors), `led_off` (0 to 1), `flip` | `RED_ZONE`, `PEAK_COLOR`, `SCALE_COLOR`, `LED_OFF`, `FLIP` | vu |
| 1.36.0 | `bloom_color` (a color tinting the glow by its alpha, or `none`) | `BLOOM_COLOR` | every module |
| 1.36.0 | `keep_stereo` | `DISABLE_MONO` | graph, vu |
| 1.36.0 | `layout` (`auto`, `side`, `stack`), `peak_needle` | `LAYOUT`, `PEAK_NEEDLE` | vu |
| 1.36.0 | `draws` (`left`, `right`, `mix`: the channel the line follows) | `CHANNEL` | wave |
| 1.39.0 | `inner` (the ring's inside, a color; piped as bg) | `INNER` | circle |
| 1.46.0 | `bass_swell` (0.5: half as far again at full bass) | `BASS_SWELL` | bars, graph, wave, radial, circle, halo |
| 1.54.0 | `brighten` (how much each pixel from the middle brightens the line, 0.02; 0 keeps one color) | `BRIGHTEN` | wave |
| 1.57.0 | `low_hz`, `high_hz` (the lowest and highest frequency shown, 0 for no limit) | `SAMPLE_LOW_HZ`, `SAMPLE_HIGH_HZ` | bars, graph, radial, circle, halo, waterfall (`SPECTRUM_MODULES`) |

The frequency limits are defines of glava's `smooth_parameters.glsl`, not of a module's own file, so
`glava --list=defines -m MODULE` lacks them (`RANGE_DEFINES`), and a change reloads.

#### How GLava follows the sound

Two instance options set glava's requests (`typedRequests` in `GlavaVisualizer.js`, after the instance's own
`requests`): `autogain` (`{ level, attack, release }`, glava 1.31.0, `autogain` in `GLAVA_FEATURES`: the sound scaled
so its peak follows the level, 0 off and 0.6 when only attack or release is given; from 1.35.0 it leaves vu's meters
alone) and `sound` (`{ gravity_step, smooth_factor, avg_frames, mirror }`: `setgravitystep`, how fast the bars fall;
`setsmoothfactor`, how much neighbours blur; `setavgframes`; `setmirror`, both channels as one, which `keep_stereo`
needs). Both are in the settings submenu (x) and the web page's `sound` group for every module, autogain's attack and
release only while it is on (`SOUND_SETTINGS` in `moduleSettings.js`).

From glava 1.26.0 (`softReloads`) a change of an instance's `requests`, `channel`, `autogain` or `sound` goes over
the pipe (`requestLines`): `setbg`, `setidle`, `setidlehide`, `setchannel`, `setframerate`, the autogain requests and
a few others at once (`LIVE_REQUESTS`, glava's own list), the smoothing ones and `setmirror` at the next `#reload`
in the same window (`RELOAD_REQUESTS`; `setmirror` starts glava's audio capture again there). Any other request
changed, or a raw request dropped, restarts the instance, since the pipe cannot take a request back; an `autogain` or
`sound` setting dropped goes back to glava's own value (`TYPED_DEFAULTS`).

The settings submenu also has each module's shape options the instance menu leaves out: bars' `width`, `gap`,
`outline`, `direction`, `flip` and `swap_channels`; graph's `direction`, `outline`, `highlight`, `anti_alias`,
`join_channels` and `flip`; the ring's `radius`, `line`, `rotate` and `offset_x`/`offset_y` in radial, circle and halo,
with radial's `bars` and `width`, circle's `fill` and `smooth`, and halo's `sectors`, `particles` and `fit`; wave's
`min_thickness` and `max_thickness`; and vu's `style`, `reference`, `peak_lamp`, `gap`, `scale_width`, `needle_width`,
`segments`, `segment_gap` and `floor`. Settings whose values are below zero (the offsets, vu's levels) are a pick from a
list, since a step menu reads a leading minus as a step down.

Options added from glava's own list: `flip` in radial and circle and `swap_channels` in bars (`INVERT`: the
left and right channels swapped, as graph's and halo's `flip`; bars' own `flip` is `FLIP`, the way they grow), circle's
`offset_x`/`offset_y` (glava 1.36.0, as radial's) and halo's `fit` (1.44.0, on by default: the ring and the particles'
rise drawn smaller to fit a small window). `test/visualizer/glavaDefines.integration.test.js` holds every module's
options (`moduleOptionDefines`) to `glava --list=defines -m MODULE` (1.18.0), with the few left out on purpose, and
compiles each built-in GLava preset with `--check`, failing on a binding no stage reads (1.38.0); it is skipped without glava.
| 1.46.0 | `center` (`none`, `orb`, `ripples`, `wave`, `scope`, `mist`, `sparks`, `minibars`), `center_color`, `center_opacity`, `center_amplify`, `beat_ring` (percent) | `CENTER`, `CENTER_*`, `BEAT_RING` | halo, radial, circle |
| 1.46.0 | `ring_amplify` (pixels, scaled) | `RING_AMPLIFY` | halo |
| 1.46.0 | halo's `particles` (0 to 4, 0 off), `sectors`, `particle_size`, `particle_life`, `particle_shape`, `spread`, `beat_swell`, `smoke`, `smoke_color`, `smoke_speed`, `smoke_scale`, and `particle_lift`, `particle_gain`, `particle_color` | the same in capitals (`MODULE_DEFINE_FEATURES`) | radial |
| 1.46.0 | `spread`, `particle_size` (the beat ring's reach and the center sparks' size) | `SPREAD`, `PARTICLE_SIZE` | circle |

GLava compiles out what is off, so the bindings of a ring's effects are opened only for those on (`ringUnread`).

radial's `BAR_OUTLINE` and `BAR_OUTLINE_WIDTH` are left out: glava 1.40 marks them deprecated. vu binds only the
settings of the style it draws (`VU_STYLE_DEFINES`): its shader compiles the other style out, and glava 1.37 warns of
a binding no stage reads; with `style: leds` it pipes no colors, since the ladders take theirs from the palette. A
change of `style` therefore restarts the instance. The built-in `glow-tinted` (glava's bars-bloom-tinted) and
`wave-mix` presets use `bloom_color` and `draws`.

`vertical` (`MIRROR_YX`) draws bars, graph and wave down the window's height, for a placement along a monitor's
left or right edge: bars and graph on the window's left side, or its right with `flip` (bars' `FLIP`, graph's
`INVERT`); wave centered. Bars have had it in every glava; graph and wave from 1.34.0 (`mirrorYX`), the adapter
leaving it out before. The menu toggles it (v), and the built-in `edge-bars` preset puts bars down both edges.

From glava 1.33.0 (`setmonitor`) the adapter's `placeRequests` puts the window on its monitor by name
(`setmonitor "DP-2"`) with `setgeometry` in percent of that monitor, worked out from the same pixel box
(`resolveGeometry`), at four decimals so GLava rounds back to the same pixels. GLava then places it again itself when
the monitors change, before the daemon's xrandr poll: its `placed` status event becomes the entry's geometry, so the
poll finds nothing to move, and a `monitor` event (the monitor is gone) is logged as a warning until the daemon stops
or moves the instance. A live move sends both requests. Before 1.33, and for `visualizer check`'s 1x1 window, the box
goes in pixels on the root window.

From glava 1.35.0 (`colorBindings`) every module's palette reads `@fg` (bars, graph, radial and, from 1.42, halo and from 1.58 waterfall `@fg2` too), each
keeping its default until its first value, so the adapter binds `fg`, `fg2` and `background` for every instance
(`bindsColors`; `fg2` only where a stage reads it, not for circle, wave and vu, since glava 1.37 warns at each start
and reload of a binding no stage reads, `pipedColorNames`) and leaves backdrop's own color define (`pipeDefine`) out: the module's own `COLOR`
draws them, a gradient of the two along the bar as backdrop's define did. The manager sends colors to every such instance, the module's own (`defaultPipe`) when none
are configured, one color as both `fg` and `fg2` (`fg` alone where `fg2` is not bound), and no background as `#00000000`; `startSettings` leaves their pipe
and background out, so a first color, a second, dropping one, or a background comes and goes without a restart. Not
while GLava draws the palette (`palettePlan`) or a raw #define sets the color.

From glava 1.24.0 (`palettes`, 3.66.0) GLava can draw the palette itself (`palettePlan`): with `palette.mode` (`height`,
`spectrum`, `level`, `cycle`, `hue`, `drift` from 1.31, `flow` and `pulse` from 1.48, or `channels` from 1.56: the left channel in the palette's first half, the right in its second) and `palette.period` (seconds, 30) on an instance with
`palette.source: config`, and for `palette.source: cycle` as `HUE` over `palette.cycle`, the adapter leaves out the piped
colors' define, so the module's own `@fg:palette_color(...)` stays, binds no `fg`/`fg2`, and sets `COLOR_MODE`,
`PALETTE_PERIOD` and `PALETTE` (`palette.colors`, one to eight, else the module's configured colors, `paletteColors`, when it has any); the
manager writes no colors to it (`drawsPalette`) and runs no cycle timer. A tint or a song pulse needs the colors piped,
so with either the colors are piped as before, and a mode beside the wallpaper or cover source does nothing, since
presets lay their own sources over the section's palette. An older glava pipes the first two colors as before.

GLava 1.48.0's color styles (`paletteStyles.js`) are files of a title and a few defines (`COLOR_MODE`, `PALETTE` and for
some `PALETTE_PERIOD`, `DRIFT_STOPS`, `BEAT_FLASH` or `BLOOM`), in `~/.local/share/glava/styles/*.style` and, never written, the user's
own in `~/.config/glava/gallery/styles`. The colors menu's `style` (`s`) and the web page's `palette` group turn one into live
changes: `palette.mode`, `palette.colors` and `palette.period`, and the module's `bloom`, `beat_flash` and `drift`, those a
style sets and the next does not going back to the module's default. `palette.colors` works in every module, those with
one color too; a swatch or fixed colors picked over it clear it. Nothing notes which style is in force: it is the one the
look matches (`styleOf`). All 25 passed `glava --check` on the seven modules of then (2026-12-10). The menu and page offer the modes
and styles the installed GLava draws.

#### GLava's gallery

glava's gallery presets (1.25.0; 108 in 1.58.0, in `~/.local/share/glava/presets/*.preset`, and from 1.48.0 the user's
own in `~/.config/glava/gallery/presets`, which win by name and are only ever read) are looks to pick
(`galleryPresets.js`): the instance menu's `gallery` (`p`, `/` to filter) and the web page's `gallery` group. A file
is `# title:` and `# shows:` lines, then `-m`, `-D` and `-r` lines. backdrop reads each `-D` back into the module's
typed option (`moduleDefineOptions`: `PX(20)` is 20, `(-PI / 2)` is -90 degrees, `CENTER=RIPPLES` is `ripples`),
`COLOR_MODE`, `PALETTE` and `PALETTE_PERIOD` into `palette.*` (a palette without a mode is glava's `height`), and
`setautogain*`, `setgravitystep`, `setsmoothfactor`, `setavgframes` and `setmirror` into `autogain` and `sound`. The
gallery window's own requests (`setgeometry`, `setdecorated`, `setbg`, `setreference`) and a value no option takes
(bars-glsl's `COLOR` written in GLSL) are left out; a file with `--pipe` lines (bars-piped, bars-piped-size) needs a
writer for its bindings and is not offered. None is offered before glava 1.36.0, nor one of a module or palette mode
the installed glava lacks.

Which look an instance shows (`presetOf`) is told from its module, options and palette, but not from where or how large it is
drawn: `rect`, `placement` and the options in `ARRANGEMENT` (offsets, radius, amplify, fit, rotate, flip, vertical, layout) may
differ. Of several that fit, the closest counts, by those options, palette, autogain and sound. Another look picked keeps what
was moved or resized (`presetChanges`).

A pick is one live change (`presetChanges`): the module, its options, every other option of the module the look had
set as `null` (a `null` in the live changes takes the setting away, `dropCleared` in `settings.js`, so the gallery look
is not mixed with the one before), the preset's `autogain` and `sound` or none, and its palette when it has one. A
preset with colors of its own sets them whatever the colors came from (`palette.source: config`), as a color style
does; one without keeps the look's. The look shows the preset it matches (`presetOf`). All 74 passed `glava --check`
with no unread binding (2026-12-11), once a palette mode that reads neither a bar's height nor its level
(`FLAT_MODES`: spectrum, cycle, drift, flow, pulse) stopped binding `gradient`.

#### What backdrop does not use

Checked against glava 1.58.0 (2026-12-31), whose modules are the eight backdrop has (`MODULES`). Where a row has work
to do, TODO.md section 9 has the item:

| glava | Feature | In backdrop |
|---|---|---|
| any | modules of the user's own, in `~/.config/glava` | refused: `module` takes `MODULES`, and the empty `--config-dir` hides them |
| 1.38.0 | for a binding no shader stage reads, a warning and the status event `pipe`, state `unused` | passed over; backdrop opens only the bindings it expects to be read |
| 1.48.0 | `--status-fd` sends `{"event":"key","key":"H","shift":1,"ctrl":0,"alt":0}` for each key pressed in a focused window | passed over, as every event it does not know: backdrop's windows take no focus |
| 1.58.0 | the uniforms `cursor` and `last`, for shaders of the user's own | no shader of the user's own runs here (the first row); glava's `waterfall` uses `last` |

### Background

A GLava instance's `background` (default `transparent`) is the window behind its module: a color (`#rrggbb` or
`#rrggbbaa`), or `auto` / `muted`, optionally with a strength (`auto@0.5`), a veil worked out from the
wallpaper under the window (`veilFor`, the whole window as its area; the default veil
until the wallpaper is sampled). It goes over GLava's pipe as `background = #rrggbbaa` beside the colors
(`--pipe=background:vec4`), in the same write, so it fades with them over `palette.transition` and a change in the
config takes effect without a restart; only turning it on or off restarts the instance, for the `--pipe` argument.
It is not one of `pipe`'s colors, which the wallpaper's palette fills, and `palette.source: cycle` does not turn its
hue. `auto` and `muted` are worked out again with each load and dim change on the monitor, as the colors are.
The window's `opacity` applies over it as over the bars. GLava 1.17.0 took `--pipe=background` but its modules drew
over it; an older glava gets none and stays transparent.

### Bad arguments

Since 1.16.6 GLava refuses what it used to pass over: a stray operand (`glava radial` instead of `-m radial`), and
since 1.17.0 a request number that is not one (`setframerate sixty` was 0, unlimited; `setbufsize 12abc` was 12) or
out of range. A mistake in the section's `requests`, `defines` or `glava.args` therefore stops the instance instead
of running it with something else, and that is meant: backdrop does not check GLava's requests itself (GLava is the
authority on them), and it does not drop or fix them either.

What it does is say so. GLava 1.17.0 exits with status 2 for an error in what it was told to do (an option, a
request or its value, a module, entry or include file, a shader that does not compile, `--check` included) and 1
for a failure that may pass (no display yet, no audio server, GLX). An instance on such a GLava that exits 2 is
given up on at once rather than restarted; one that exits 1, and any instance on an older GLava (which exits 1 for
everything), is restarted, and after five exits in a minute tried again only after 10 minutes, or at once with
`backdrop retry`. Either way a given-up instance
(`giveUp`):

- logs the reason and its last output lines;
- keeps its last output line, which is GLava's error, as `error` in its `state.json` entry, which `backdrop status`
  shows (`stopped: request 'setframerate' expects an integer, got 'sixty'; backdrop visualizer reload`);
- sends a desktop notification naming the instance and the error, unless `display.notify` is `off`: once per
  instance and error until the next reload, so a monitor change or a second monitor does not repeat it, and a
  reload that fixed nothing does.

`backdrop visualizer check` reports a status 2 as `GLava rejects its settings (exit 2)` above the output lines, and
`visualizer reload --check` refuses to reload with it.

Whatever the version, a write that finds GLava's pipe full (a GLava before 1.16.5 stops reading it while hidden, paused
or minimized) waits for it to drain; colors sent meanwhile only replace the ones waiting, so the newest go out once,
without a fade, instead of a backlog applied at once (`pipeWrite`).

The last two only with `glava.shader_dir: auto`, over the installed shaders; a shader directory of the user's own
keeps the config root and backdrop's scaling, since its shaders may predate `PX`. `USE_ALPHA` is left out of `-D` for
bars: the fork's bars premultiply alpha themselves and do not define it, and `-D` warns about a name nothing defines.

## Configuration

GLava reads `$XDG_CONFIG_HOME/glava`. Each instance runs with `XDG_CONFIG_HOME` set to `<runtime>/visualizer`,
which `prepare()` fills with links to every file of the installed shaders (`visualizer.glava.shader_dir`; `auto`,
the default, takes the first of `~/.local/etc/xdg/glava`, `/usr/local/etc/xdg/glava` and `/etc/xdg/glava` that
has the module's `.glsl`, as `glava -C` does), except the module's settings file (`bars.glsl`), which is a copy with backdrop's `#define`
values. `~/.config/glava` is neither read nor changed. `PULSE_COOKIE` points back at the user's own cookie,
since PulseAudio keeps it under `XDG_CONFIG_HOME`.

Per-instance settings are requests on the command line (`-r`): geometry, a title of
`backdrop-visualizer-<monitor>`, the audio source, and the transparency and stacking requests above. User
`requests` follow backdrop's, so they win.

Typed options exist only for the bars module; `defines` covers the rest, applied over the typed values.
`settings.js` checks the section and names the key of any bad value.

## Stacking

xwinwrap and GLava are both unmanaged and lower themselves to the bottom of the stack when they map, so the
one mapped last ends up lowest. GLava, started after the wallpaper, lands under it: with picom drawing the
wallpaper at 95% opacity, the bars showed only as a faint ghost (2.20.0 and 2.21.0, which relied on start
order after misreading `xwininfo -children`: it lists the root's children top to bottom).

Since 2.22.0 backdrop places each instance itself (`VisualizerManager.place`), over its own X connection
(`src/display/x11.js`, the `x11` npm package):

- find the instance's window by its title (`xdotool search --name`);
- set `_NET_WM_WINDOW_OPACITY` from `visualizer.opacity`;
- find the wallpaper's top-level window: mpv's `window-id`, up through `QueryTree` to the child of the root
  (xwinwrap's window);
- `ConfigureWindow` with that window as sibling and stack mode Above: the instance sits directly above its
  wallpaper and below everything else. GLava lowers itself once its window maps, which can come after the
  window is found; the X watcher below sees that and places again.

Placement runs after every instance start and after every wallpaper start, and whenever the daemon's X watcher
(`src/display/X11Watcher.js`, since 3.33.0) reports a change: one long-lived connection with SubstructureNotify on
the root and PropertyChange on each top-level window, its direct children and every window created later. A
window the last placements stacked (the wallpaper, an instance, an overlay) that maps, unmaps, goes away or moves
in the stack, an `_BACKDROP_OVERLAY` mark set, changed or removed, or a marked window mapping places every monitor
again after 100 ms, as `backdrop restack` does. While watching, windows already in order are left alone (restacking
them would be reported as a change too); more than 20 such placements in 10 s means something keeps moving them
back, and the watcher is not followed for 30 s. Without the connection (it is made again after 1 s, growing to
30 s) placement falls back to stacking every time and checking again after 500ms. Without a running wallpaper the
instance stays at the bottom, over the bare root window. Rejected: `xdotool windowlower` (missing from
xdotool 3.20160805), raising GLava (it would cover every window), python-xlib (a Python dependency).

Wallpaper changes (next, playlist advances, mode switches, speed and dim) reuse the running mpv, so they never
touch the visualizer.

sleeve's lyrics are a second engine, chosen per instance with `engine: sleeve` (the section's `engine` is the default): what it promises is in
[sleeve.md](sleeve.md). Such an instance starts `sleeve shell --managed`, takes its options from `visualizer.sleeve` (`now`, `now_position`,
`lyrics_align`, `lyrics_direction` (`vertical`, or `horizontal` for the song in one row, from sleeve 0.97.0; `lyrics-ticker` is a preset of it), `lyrics_words` and `lyrics_word_ease` (from sleeve 0.67.0 and 0.69.0, left out for an older one), `lyrics_area` (or `none`, from sleeve 0.54.0: no lyrics at all), `now_area`, `background`, `lyrics_background` (from sleeve 0.57.0: `none`, a color, `cover` or `cover@0.6` behind the lyrics area alone, over the window; still under load as the window's cover), `cover` (`blurred`, `flow`, `swirl`, `sharp` and the rest `SLEEVE_COVERS` has: a whole cover look as sleeve's stylesheet variables, `SLEEVE_COVERS` in `settings.js`, which the menu (`b`, only where the background is the cover) and the web page pick live), `style` (sleeve's stylesheet variables, from sleeve 0.46.0, laid over the cover's; the lyric text's `--lyrics-scale`, `--lyrics-color` and the like from 0.56.0, and the lyrics background's `--lyrics-background-*` and `--lyrics-art-*` from 0.57.0, the sung words' `--lyrics-sung-color` and `--lyrics-sung-glow` from 0.68.0, each sent only to a sleeve that takes it, `SleeveVisualizer.styleNames`), `map_below`, `no_sandbox`, `command`; only those set are passed, and `--map-below` is on by itself for a window filling its monitor), and ignores GLava's settings. A change to the look (all but the last three) goes over `sleeve ctl
display` with no restart, unless an option set at its start was removed, which only a restart can clear. On each start it resets what sleeved remembers of the
page, and for silence it hides and shows rather than stopping. Status 2 means no use retrying, so the instance is given up on at once. With `palette.source:
wallpaper` it gets one `{ background, main }` JSON line per change, as an overlay's colors in `state.json`. With the wallpaper off, a monitor with a sleeve instance is
stacked from the bottom, since sleeve does not lower itself as GLava does. The built-in presets with lyrics are `lyrics` (above bars), `lyrics-only`, `lyrics-side` (left third, bars beside them), `lyrics-ticker` (the song in one row along the bottom, sleeve 0.97.0), `lyrics-veil` (a now-playing card (cover, title, artist, album, seek bar) in a strip above the lyrics, a ring beside them with bars below it), `lyrics-blend` (the cover blended over the wallpaper), and `lyrics-stage` (the cover sharp, lyrics on the left, a ring and bars beside them), `lyrics-cover` (lyrics on the left, the whole cover sharp beside them over the cover look picked, sleeve 0.48.0's `--art-fit: contain`), `lyrics-artist` (a wide picture of the artist, blurred, as the background, lyrics in the middle, the artist's portrait on a card; sleeve 0.110.0, the cover before or without one) and `artist-stage` (the same picture sharp, laid out as `lyrics-stage`), `lyrics-blurred-swirl` (two copies of the cover turning and blending, as Sunamu drew its background, lyrics in the middle, a wave along the bottom) `lyrics-now` (an opaque cover as the whole background), `lyrics-blurred-sunamu` (Sunamu's own background, its `ui/sunamu/Background.css`, through sleeve's CSS port `sleeve-art-swirl-css`, with Sunamu's layout: the now-playing card on the left, lyrics on the right; the reference the others vary), `lyrics-blurred-tinted` (it tinted as Sunamu tints it, each turning copy multiplied by the cover's dark vibrant, sleeve 0.50.0's `--swirl-tint: cover`), `lyrics-sharp-tinted` (the copies sharp and unfiltered at half opacity, as a custom Sunamu theme draws them, with that tint), and variations each changing one thing: `lyrics-blurred-soft` (blur 50px, between the two), `lyrics-blurred-offset` (the second copy half a turn behind), `lyrics-blurred-vivid` (saturation 2.5), `lyrics-sharp-bright` (the sharp copies brightened), `lyrics-sharp-duotone` (the sharp copies tinted one fixed blue) and `lyrics-blurred-slow` (`lyrics-blurred-swirl` turning once a minute), with tinted twins `lyrics-blurred-swirl-tinted` (sleeve 0.51.0 tints the shader swirl), `lyrics-blurred-soft-tinted` and `lyrics-sharp-bright-tinted`. Their names give the family first (`lyrics-blurred-*`, soft copies, or `lyrics-sharp-*`), then what sets the look apart, and `-tinted` last. The sharp looks turn at a constant speed, since eased sharp copies read as a stall at each turn's end, the first three through `cover` (`sharp`, `sharp`, `swirl`). Each shows the now-playing panel where its layout has
room for it (`nowPanel` in `presets.js`): a line naming the song (`minimal`) above the lyrics in `lyrics`; a strip with
the seek bar (`strip`, sleeve 0.53.0) above them in `lyrics-blend`, along the bottom in `lyrics-blurred-swirl` and its
variants, and under the cover in `lyrics-cover`; a panel (`full`) at the foot of the lyrics in `lyrics-only`, `lyrics-side`
and `lyrics-stage`, and beside them in the swirl looks; and a large `card` (cover, then the text and seek bar) in
`lyrics-now` and `cover-radials`. Nine take up sleeve 0.100.0's containers and lettering and 0.101.0's word effects:
`lyrics-oval`, `lyrics-frosted`, `lyrics-fade`, `lyrics-record`, `lyrics-depth`, `lyrics-crawl`, `lyrics-neon`,
`lyrics-typed` and `lyrics-focus`; an older sleeve shows their layouts plain. Eleven show the artist (2027-01-01), nine of them as one part of the
screen with the wallpaper round it: the wide picture behind the lyrics alone, fading out (`artist-fade` to the right, `artist-oval` all round, `artist-horizon`
downward), whole in a frame beside them (`artist-photo`: `background: artist@0`, the window's own unseen, with `--art-fit: contain`) or faint over the
wallpaper (`artist-ghost`); the portrait large (`artist-portrait`), small (`artist-medallion`), inside a ring (`artist-ring`, `portraitRing`: portrait and ring
are both placed in pixels from the top, so they meet on any monitor) or between two (`artist-radials`, no lyrics). `artist-pane` (the cover blurred behind a
pane of the artist) and `artist-swirl` hide the wallpaper. Pictures come from musicman on the machine whose sleeved serves the page; the cover stands in for an
artist with none. Seven take up sleeve 0.116.0's soft focus, one page each told apart by its cover: `lyrics-focus-pull` (the turning cover comes into
focus and melts again), `lyrics-focus-trade` (the two copies do so in turn), `lyrics-sharp-over-soft` and `lyrics-bokeh` (one
copy held sharp, one soft), `lyrics-focus-rim` (sharp at the edges, soft under the lyrics), `lyrics-focus-sweep` (a band of
focus crossing) and `lyrics-develop` (each song's cover sharpens once from its colors). The covers `sharp-in-haze`,
`sharp-in-shadow` and `focus-lens` are for the background menu alone. The shader blurs the sharp cover as it draws, from its smaller
mipmap levels, at most 0.36 ms of a GTX 960 a frame at 1440p and 30 frames a second (2026-12-31); `SOFT_FOCUS_SINCE` keeps the
new variables from an older sleeve, which draws the sharp cover moving. The automatic preset takes `lyrics-frosted` and `lyrics-record` in turn with `lyrics-blurred-soft-tinted` (2026-12-11, after their blur measured no cost on minerva) and picks none of the others. The four `-strip` presets (`lyrics-blurred-soft-tinted-strip`, `-vivid-strip`,
`lyrics-sharp-tinted-strip`, `-duotone-strip`) are their full presets with the strip across the whole bottom and the
lyrics centered (`STRIP_LAYOUT`), kept beside them to compare. All are sized for a large screen with `--now-scale` (sleeve
0.49.0; an older sleeve draws the panel at its own size). The looks that hide the wallpaper set `wallpaper: false`, which any preset or the section can: mpv stops while that look is active and starts again when it ends or when an instance cannot run, and turning the wallpaper on or off by hand still counts for when it does. At the load section's `image` level a sleeve `cover` background gives way to a dark color, back when the load falls; in silence (`only_while_playing`) it stays, since on an opaque window it is the wallpaper. The veils a page once worked out from the wallpaper (`auto`, `muted` and the other `VEIL_KINDS`, with a
strength as `auto@0.5`) are read as `transparent` since 3.160.0: `display.veil` darkens a bright background itself (main.md, "Veil"), under every window and not
only sleeve's. They go on as a GLava window's `background`, where the kinds differ in tint and reach (`veilBackground` in `palette.js`): `auto` is the picture's hue
at very low lightness, its strength aiming at a luma of 0.35 for the brightest tenth; `muted` goes neutral over a vivid picture; `neutral` has no hue; `rich` is
more colorful; `complement` the opposite hue; `adaptive` the hue over a dark picture, neutral over a bright one; `deep` and `gentle` darken more and less.
A playing video is looked at again every 10 s (`daemon/VeilFrames.js`): the keyframe near where it is, read from the file once for each 10 s of it, and both veils
follow when its brightness moved by 0.04 or more. That waits while the load is over 1 a CPU or above the load section's normal level.
A strength (`withStrength`, `strengthOf`) is a kind's or the cover's factor and a
color's alpha; the background menu's `strength` and the lyrics menu's `background opacity` step it. From sleeve 0.78.0 the lyrics menu's `part opacity` sets the lyrics, the current, coming and past lines, the glows and the page's background each apart, and the now panel menu's `opacity` the panel, its cover and its text (`PART_OPACITIES` in `slots.js`; disabled, naming the version, on an older sleeve). From sleeve 0.79.0 its `backing` submenu (`backingMenu`) softens the lyrics' backing: the shape (rectangle or ellipse), a blur of the cover behind the background (disabled without a background), and a halo behind each row of the words with its size (disabled with the halo off). From sleeve 0.80.0 the now panel menu styles the panel (`NOW_*` in `slots.js`): text and cover size (t, c), color and dim color (r, d), glow (w), weight and title weight (e, i), from sleeve 0.82.0 a halo and its size (a, z), and a backing (b, `nowBackingMenu`: its color, then padding, corners, edge and shape, which wait for a color). The lyrics, words, backing and now panel menus build these entries from `styleFields` (`src/visualizer/styleFields.js`, which the web Visualizer page draws too) through `MenuCommand.fieldEntry`, laying each menu's key, icon, caption and wording over a field's value, choices, changes and disabled reason, so a new sleeve option is added to the fields once. From sleeve 0.81.0 the lyrics menu's `song fade` (`SONG_FADES`: off, quick, normal, slow, very slow) sets `--song-fade` and the cover's `--art-fade` together. GLava's sizes in pixels (`SCALED_DEFINES` in `settings.js`: bars' width, gap, amplify and gradient; graph's vertical scale and gradient; radial's radius, line, width, amplify and gradient; circle's radius, line and amplify; wave's thicknesses and amplify) are meant for a monitor `reference_height` tall (default 1440; `null` turns this off). Each GLava runs with `PULSE_LATENCY_MSEC` set to `latency_ms` (default 30, over one in the daemon's environment; `null` or 0 leaves GLava's own request): libpulse lays it over GLava's 128-frame capture fragment, which otherwise pulls the whole PipeWire graph down to a 256-frame quantum (about 5 ms) and stutters playback; anything above about 22 ms keeps the default 1024. One config serves every monitor, so each is written as GLSL over `screen.y`, the window's own height, and that window's height on a reference monitor; one the config leaves unset is scaled from the installed shader's default (`shaderDefines` in `GlavaVisualizer.js`), and a raw `define` stays as written. An instance with `engine: projectm` runs `projectMSDL` (settings under `projectm`: `fps` default 30, `preset_duration`, `preset_path`, `args`, `command`). SDL's `SDL_X11_FORCE_OVERRIDE_REDIRECT` keeps i3 from tiling it, `PULSE_SOURCE=@DEFAULT_MONITOR@` has it record what plays rather than a microphone, `PULSE_LATENCY_MSEC` from `latency_ms` keeps its 480-frame capture from pulling the graph down to a 512 quantum, it opens centered whatever `--left` and `--top` say so the manager moves it, and its title follows the projectM preset so it is found by pid. It stops at the load section's `image` level, and `visualizer check` only looks for the program, since its window is a real one. The areas and background let it be the wallpaper layer, alone or between mpv and GLava; see [sleeve.md](sleeve.md), which has examples.

### Overlays

Other programs can have backdrop stack their windows too (since 2.41.0); sleeve's lyrics overlay is the first.
The contract:

- The program marks its window with a `_BACKDROP_OVERLAY` property of type STRING: `below` (directly above the
  wallpaper, under the visualizer instances) or `above` (over the instances; also any other value). The mark may
  sit on the top-level window or on its direct child, where a window manager's frame holds it; the top-level is
  what gets stacked.
- Since 3.33.0 the daemon's X watcher finds the window when it maps with the mark and follows a change of
  mark by itself. An overlay program for an older backdrop runs `backdrop restack` when the window maps, when it
  changes the mark, and when backdrop's daemon pid (in `state.json`) changes; that still works, and is no longer
  needed. sleeve's overlay (0.93.0) reads `version` in `state.json` for this: from 3.33.0 it runs no
  `backdrop restack`, and it still does for an older backdrop or a state file without a version, so `version` stays
  in `state.json` as part of this contract. A request looks at every monitor; a monitor that had overlays at its last look, or that has instances,
  is looked at again on every later placement too, so a wallpaper restart keeps them in order.
- An overlay belongs to the monitor holding its center. Bottom to top: the wallpaper, `below` overlays, the
  instances in the section's order (a page with a veil under the visualizers, below), `above` overlays; overlays keep their own order within each group.
- backdrop sets no opacity on overlays; the program owns its window's look.
- `state.json` and `status --json` list each monitor's overlays as `{ window, name, position, geometry,
  colors }`. `colors` is `{ background, main }`: the average the wallpaper shows under the window after the
  current dim, and the wallpaper's main colors there with their shares, as `#rrggbb`; null until the item is
  sampled. The state is written again when an item loads, when the dim changes (mpv's `contrast`) and when the overlays
  change, so the program can watch the file and pick readable colors.

Without backdrop running, the program stacks its own window. A plain, focusable window is the window
manager's and backdrop never touches it.

## Instances and presets

The section describes a list of instances (`instances`), each a full visualizer (module, placement, opacity,
module options); keys at the top of the section are defaults the instances inherit, merged as objects. A
section without `instances` is one instance named `main`, so single-visualizer configs need no list. Each
instance gets its own GLava config root (`<runtime>/visualizer/<name>`) and window title
(`backdrop-visualizer-<monitor>-<name>`). Placement stacks a monitor's instances in list order: the first
directly above the wallpaper, each next one above the one before. A sleeve page that draws a background (one other than
`transparent`) is the exception (`layerOrder`): it goes under the visualizers wherever the list has it, and moves when its background is turned
on or off live. projectM's window is opaque, so a page with lyrics stays over it, and a background alone goes under it, out of sight.

A preset is a mapping laid over the section, objects merged and lists replaced, so it can change anything
except `enabled`, `preset` and `presets`, including the instance list. Built-in presets live in
`src/visualizer/presets.js`; the section's `presets` override them by name. `visualizer.preset` picks the one
used at start; `backdrop visualizer preset <name>` switches the running daemon through a `{ preset }` control
request until it restarts, and the switch survives config reloads. Every preset is checked when the section is,
so a mistake in one shows before it is used.

A preset can carry a `description`, a line of text the menu and the web page show (`presetInfo` in `settings.js`), and
`details`, a list of lines of notes the menu's `i` and the web page's card (on hover) show after it; both are taken out
before the preset is laid over the section (`presetsOf`), so they are no settings. For a look with a moving cover the
same places show how it is drawn, worked out from the style its sleeve instance is sent (`animationInfo`: the renderer,
the copies' size, blur, brightness, saturation and opacity, the turn and the tint), so it cannot fall out of date. The
swirl presets' details are what an 80 s look at each on 1440p showed (2026-11-28). Every built-in preset
has one. A preset without one shows a summary made from its instances over the section (`presetSummary`: what each
draws and where, `bars bottom · radial center`, a repeat counted, `no wallpaper` for a look that hides it). Saving
the look over the preset in force keeps its description; under another name the new preset has none.

### A preset per monitor

A monitor can show a preset of its own (2026-12-12, `backdrop visualizer preset NAME -m MONITOR`, the menu's load
preset with that monitor as its target, or `visualizer.monitor_presets` for the ones the daemon starts with). The
settings are composed in `visualizerSettings` (`composeMonitors`): the look for every monitor runs its instances with
`monitors.except` naming the monitors given their own, and each of those presets' instances run on their monitor alone,
named `NAME@MONITOR` and carrying `monitor`; the menu's live changes to one are kept under that name, and a whole-look
change under `@look@MONITOR` (`liveTarget`). The section's own settings (audio, source, fades, GLava's) stay the look's
for every monitor; what a look decides for a whole monitor follows the monitor's own (`lookOn`, `monitorLooks`): the
wallpaper hidden (`hidesWallpaperOn`, which the daemon starts and stops each monitor's mpv by), a wallpaper preset
(the daemon's `monitorWallpaperPresets`, stored with the look for every monitor in the `wallpaper_preset` setting, so
the playlist, mode and durations follow it there), `only_while_playing` and `silence_grace` (each instance by the look it
belongs to, `silencedFor`, and an adapter's settings, `settingsFor`) and `wallpaper_dim` (`musicDimOn`).

An assignment lasts until the daemon exits; `backdrop restart` carries the ones that differ from
`visualizer.monitor_presets` (`--monitor-presets`, hidden, or `monitor_preset` requests to a daemon its unit
restarted). The screensaver shows its look on every monitor: entering it holds the assignments
(`holdMonitorPresets`), which come back when it ends, and a change meanwhile waits for then. The automatic preset
switches the look for every monitor, so it drives the monitors without one of their own, and since 3.110.0 gives a
monitor whose pick differs its own beneath these (see "A pick per monitor"). Screenshots are taken only on
a monitor showing the preset in force (`PresetShots.monitorsShowing`). state.json's `visualizer.monitorPresets` has the
assignments, and each monitor's `preset` and `wallpaper_preset` what it shows.

In the menu's load preset (`presetMenu`), with more than one monitor, the first row is the target (`monitor: all`),
stepped with Shift+H and Shift+L or Enter through all and each monitor. For a monitor, a pick tries that preset there
and `as all` gives it the look for every monitor again; rows name the monitors that have them. A switch of target keeps
what was tried, and Escape goes back to what the target had when it was taken.

Since 3.110.0 the visualizer menu has `monitors` (`m`, with more than one monitor; `monitorsMenu`): a button per
monitor with what it shows (`off`, its own preset, the automatic preset's marked `(auto)`, or `as all`), each opening
its own menu (`oneMonitorMenu`): `backdrop` (`b`) turns backdrop off or on there (`monitor_off`, as `backdrop stop|start
-m`), `own preset` (`p`) opens load preset targeting it, `as all` (`a`) clears the preset given by hand, and `customize`
(`c`) opens customize for its own preset. Customize has the same target as a first row while a monitor has a preset of
its own (`m`, stepped like load's): on a monitor, every submenu reads that preset's look with its changes
(`lookOptions`, `monitorLive`) and sends changes as `NAME@MONITOR` and `@look@MONITOR` (`targetName`), which
`VisualizerService.change` checks with the monitors' presets the daemon has. The target ends with customize. In the
monitor picker (Tab in the main menu), `b` turns backdrop off on the highlighted monitor, or on there again;
the status line says so beside Tab.

### Screenshots

With `screenshots: true` (the default; a shared key, so no preset sets it), the daemon keeps a picture of each preset
for the menu and the web page (`PresetShots.js`, owned by the manager). It looks every 5 s; once the same preset has
been in force for 30 s with no menu changes over it, the system load not stopping it, sound playing (watched for this
alone when nothing else watches it; with `audio: fifo`, which cannot be watched, sound counts as playing) and an
instance running with its window found, it grabs a monitor with ffmpeg's `x11grab` at the lowest CPU priority, scaled
to 960 px wide, as `visualizer-<preset>.jpg` in the thumbnail folder. A grab records whatever is drawn, so only a
monitor that nothing but backdrop's own windows covers is taken (`X11.uncoveredArea`): the wallpaper, the instances
and the overlays are its own, and every other viewable window above the lowest of them that overlaps the monitor
blocks it, except a dock (`_NET_WM_WINDOW_TYPE_DOCK`, found on the window or inside a window manager's frame) along
the top or bottom edge, whose strip is cropped off. With i3 that is an empty workspace; an open rofi menu or a
notification blocks it too. While every monitor is covered it looks again every 30 s. Each preset switch, and each edit to the preset in force
in the config file (its `fileLook` changes), takes one picture, replacing the last, so pictures follow the wallpapers in use; a pause in the sound takes none again. Saving
over a preset or deleting it removes its picture. No preset (`none`) has none.

Colors set in the config are piped to GLava like the wallpaper's, so changing a swatch needs no restart; a module with no colors set keeps its shader's own, and a raw `#define` for them stays in the shader.

To build a preset live, add one to `visualizer.presets`, pick it (`backdrop visualizer preset scratch`, or `p` in the menu), and edit it: each save applies at once, a mistake
keeps the running look and raises a notification naming the key. Opacity and sleeve's look change in place, and anything else restarts the instances that use it. A save that changes the look in use drops the menu's
changes, so the file wins; other saves leave them, including a preset saved from the menu under a new name. A preset can name any instances, and its place in the list is its stacking order.

`backdrop visualizer import FILE [NAME]` writes a preset file of GLava's gallery into the config file as
`visualizer.presets.NAME` (the gallery's web page exports with it): its settings as backdrop's options, any other define
as it is (`defines`), and placed as its module usually is. `--replace` writes over a preset of that name.

`backdrop visualizer try FILE` shows such a file on the desktop without writing it anywhere (the page's Try on the desktop): over each
GLava visualizer that shows, monitors with a preset of their own too, as an unsaved change (`visualizer_set`, as a pick in the menu's
GLava gallery makes it). A define backdrop has no option for is left out, and named. `try --clear` drops the unsaved changes, all of
them, as the menu's Reset does.

`backdrop visualizer shots` takes them without waiting for each preset to be used (`ShotsService`): those without one,
every one (`--all`) or the one named. It shows each in turn, waits `--settle` seconds (30) for the music to fill it, and
asks the daemon for the picture (`{ shot: { preset, monitor } }`, `PresetShots.take`, whose result is `visualizer.shot` in
`state.json`), trying for 20 seconds more while something is in the way. It needs music, the visualizer on, no unsaved
changes and a monitor with nothing over it. The automatic and random presets are off meanwhile, and they and the preset
before come back at the end, on Ctrl-C too. Covers held still for the load are no picture of a preset, so none is taken
then, here or by the daemon itself. The info label steps aside for each picture.

## Styles of the lyric text

The look of the text is picked apart from the preset: a style of each of three kinds, `colors`, `lettering` and `words`, as the
installed sleeve lists them (`src/visualizer/styles.js`; needs sleeve 0.118.0; the contract is under Styles in `docs/specs/sleeve.md`). A style
never touches where things are, the background or a shader. The picks lie over the sleeve page of whichever preset shows, on every
monitor, under the live changes (`applyLive`'s `styles`), and stay when the preset changes and over a restart (`daemon/Styles.js`, setting `visualizer_styles`,
with the changes as worked out when picked). Picking one sets every setting of its kind, null for those it leaves out, and drops the live changes of that
kind. The menu has them under lyrics, `styles`, with a few styles under one name (`STYLE_SETS`), and the web page as Styles. Both mark colors that are
hard to read on the preset's background, and random styles pass those over. The automatic screenshots wait while styles are picked, and `visualizer shots` takes them off meanwhile.

`saved looks` under them has your own looks (`src/visualizer/lyricLooks.js`): `save look` writes the text as it is now, with what is behind
the words, to `visualizer.lyric_looks.<name>` (the text's settings as an instance's `sleeve` has them, and a `description`). One lies over the preset and the styles as a live change, until the
daemon restarts without handing it over; `as preset` takes it off.

## Backgrounds

What is behind everything is picked apart from the preset too: `backdrop visualizer background NAME`, `background` in the visualizer menu (`b`) or the
web page. The names (`src/visualizer/backgroundNames.js`) are `wallpaper`, `cover-LOOK` for each cover look of sleeve's (`SLEEVE_COVERS`), `artist-LOOK` for
four of them with a picture of the artist, and `projectm`. One lies behind whichever preset shows, on every monitor and in the screensaver, and stays when the
preset changes and over a restart (`daemon/Backgrounds.js`, setting `visualizer_background`), until `--clear` or `as preset`. It is the `background` of the same layer as the styles of
the text (`stylesIn`), under the live changes; picking one drops the live changes of the background. Customize's background slot is a live change of one look.

`withBackground` (`src/visualizer/backgrounds.js`) changes the look as written:

- a picture is drawn by the look's own sleeve page when that is full screen, opaque and at the very back, else by a page named `background` added
  behind everything; projectM is always an instance of its own, the preset's when it has one at the back;
- the preset's full-screen pages become see-through otherwise, and its projectM at the back is hidden;
- the wallpaper is hidden behind all but `wallpaper`, which brings it back under a preset that hides it;
- the preset's own settings of the picture (`--art-*`, `--swirl-*`, `--flow-*`) go, but for `--art-fit`, the whole picture beside the lyrics, which is a part
  of the arrangement. What is behind the lyrics alone (`lyrics_background`) is too, and stays;
- a look without visualizers (`visible: false`) is left as it is.

Names that cannot show on this machine are refused, and never picked at random: pictures without sleeve (the artist from 0.110.0, the focus looks from
0.116.0), projectM without milkglass or projectMSDL. The veil goes by what shows, so a bright background is darkened whatever preset it is behind.
A saved preset has the background it showed with. Screenshots of presets wait while one is picked, and `visualizer shots` takes it off meanwhile.

## Random looks

One of four things changes by itself (`backdrop visualizer random WHAT VALUE`, `randomize` in the visualizer menu, the keys below): the
backdrop presets (`presets`), GLava's own presets (`glava`), the styles of the lyric text (`styles`) or the backgrounds (`backgrounds`), with every song or every so many
minutes (`daemon/Randomizer.js`), kept in the database (`visualizer_random`). Turning one on turns off what changed before; the others stay as picked, to be
changed by hand. Random presets for every monitor and a monitor's own are one thing. Of several kept on from before 3.154.0 the first of that list goes on. `now`, and the `random` buttons, pick one at once, whatever
changes by itself. They are of the presets listed below. Random presets for every
monitor wait while each monitor has a preset of its own (`shared`), since nobody would see them. Before 3.145.0 GLava's
and the styles were `gallery` and `lyrics`, which still work. It is never the one in force, nor a preset
that shows no visualizer. Random presets wait while the screensaver, which has looks of its own, is on, and turn the
automatic preset off, as turning that on turns them off. A monitor with a preset of its own keeps it, unless it has random presets of its own:
`random presets VALUE -m MONITOR`, or `randomize` in the menu's load preset with that monitor as the target, changes that
monitor's own preset (`monitors` in the setting and in state.json's `random`) and leaves the others and the automatic
preset as they are. Turned off, the monitor keeps the preset it has. Picking a preset for that monitor by hand (load preset, `preset NAME -m MONITOR`) turns its
random presets off (`picked` in the `monitor_preset` request); Escape in the menu, which takes the try back, turns them on again. Load preset opens on the monitor under the pointer
when every monitor has a preset of its own, since one for every monitor would show nowhere.

Random GLava presets change each GLava instance shown (`Randomizer.glavaTargets`): those of the preset for every monitor while one shows it, and
those of each monitor with a preset of its own, as changes for that monitor alone (`NAME@MONITOR`).

The built-in presets that are listed (`LISTED_PRESETS` in `presets.js`, 35 since 3.161.0) are arrangements: where the lyrics, the song, a picture and the
visualizers are. What can be changed on any of them makes no preset of its own: the visualizer (GLava's gallery has all its looks), colors, lettering and
words (the styles), and the background with its cover looks. The 70 built-in ones that were such changes still give their look by name, in a config, an
automatic rule, `preset NAME` or a monitor's own preset, and are in the lists only while they show. The config's presets are always listed. `listedPresets`
(`layouts.js`) is what the menu, the web page, `backdrop visualizer preset`, `--next`, the keys, random presets, `shots` and the completions go through. It sorts by layout
(`LAYOUTS`), worked out from the page's areas: visualizer, picture and visualizer, panel left or right, left column, song below (with or without a visualizer), song
above, card above, lyrics alone. The command and the web page have a heading for each.

In the menu's grids the buttons that are no look to pick (the monitor, the group, random, randomize, keep, none) are
amber: rofi's urgent state, which the panel themes color (`tool` and `tool-alt`) and backdrop uses for nothing else.

## Fonts

The font fields of a sleeve page (`--lyrics-font`, `--now-font`) offer the generic fonts and the families listed in `src/visualizer/fonts.js`
that this machine has (`fc-list`), each with a generic one to fall back on; installing another of that list makes it appear. Any other family can be set in
the config, without quotes (`style: { --lyrics-font: 'Fira Sans, sans-serif' }`), and is then named by its family.

## Ratings and keys

A preset can be rated 0 to 3 (`presetRatings.js`, the setting `preset_ratings`): `backdrop visualizer rate VALUE [PRESET]`, 0 to 3 on a
preset in the menu's grid, or the keys below. Random presets take one rated 3 five times as often as one rated 1, one not rated twice as often, and
never one rated 0; `--next`, `--previous` and the keys pass that by. Picked by name it always shows.

Your ratings of the other looks are apart from it (`lookRatings.js`), and weigh their random picks likewise:

| What | Kept in | Also rated with |
| --- | --- | --- |
| GLava presets | `~/.config/glava/gallery/ratings.tsv`, glava-gallery's file, as the preset in its own colors (`glavaRatings.js`) | `visualizer rate VALUE glava:NAME`, 0 to 3 in the menu's gallery, glava-gallery |
| styles of the lyric text, each combination of the three kinds | the setting `style_ratings`, as `colors,lettering,words` with `-` for the preset's own | `visualizer rate VALUE style:NAME`, a set's name or such a combination |
| backgrounds | the setting `background_ratings` | `visualizer rate VALUE background:NAME`, 0 to 3 in the menu's list |
| projectM presets | milkglass's `ratings` | `visualizer projectm`, the menu, the web page, milkglass-gallery |
| wallpapers | `ratings` in the database | `keep`, `skip` |

Random styles are half the time one of the combinations rated 1 to 3, where there are some. The rating a projectM preset's own file
gives is the community's: the `I` panel shows it under that name beside yours, and nothing of yours changes it.

With `display.keys` (the default), keys work on an empty workspace (`daemon/VisualizerKeys.js`), for the monitor whose workspace has the focus: `?` opens
a panel of the keys there are, `J` and `K` choose what the keys change (`daemon/KeyTargets.js`), `H` and `L` show the one before and the next of it, `0` to `3` rate it and with Shift the
projectM preset (0 skips it for good). `R` and `M` have
what the keys change, and nothing else, change by itself with every song or every minute, and `O` stops that. ProjectM and the wallpaper change at their own pace, so those two do nothing there. `F1` turns the info label off and on again (always, or as it was last), kept in the config file. The panel says what is random and how often. Letters take Shift, so that none is hit by chance. A monitor with a
preset of its own changes alone. What a key did is on the info label, or in a notification without one.

What the keys change is one of these there: the preset (with lyrics or without, as one list), the GLava preset (one for each GLava visualizer shown), the projectM
preset, the styles (through the sets, the combinations rated and the preset's own), the background and the wallpaper, whose 0 moves it to the trash as `backdrop skip` does
(`backdrop undo` brings it back). The panel lists them with what shows, your rating and the one chosen marked. By default they change what is random, so that
a rating is for what just came up. A choice made with `J` and `K` holds (the setting `keys_target`) until something else is made random. With nothing random, or where
the one meant does not show, it is the preset shown. The wallpaper's keys work with the visualizer off too.

`S` saves all that shows on the monitor as a new preset (`daemon/SavedLooks.js`), to refine later: `saved-010127` for January 1 2027, then `saved-010127-2` and on.
It has the preset there with every change since, the GLava looks and the styles of the lyric text as they are, and the projectM preset (`projectm.start`).
Its description says when and from which preset, and its details which wallpaper showed. Nothing on the screen changes, and a look saved already is
not saved twice.

The panel (`daemon/KeysPanel.js`) is drawn and shown as the info label is, in the middle of the monitor, and lists only what would do something there. It stays
open while keys are pressed: the key's letter or number is lit in a box while its action runs and 0.3 s more, red when nothing came of it. Escape, Ctrl-[, `q` or
`?` closes it, and so does a window that takes the focus, since the keys then go there.

`I` shows what is known of the backdrop there. Without a projectM preset that is the wallpaper: its rating, file, looks, main colors
and a bar for each measure (`src/library/measure.js`), on the same scale. With one it is what milkglass has found about the projectM preset showing, at the bottom right of the monitor right above the info label (`daemon/PresetPanel.js`): your rating and the one in
its file, its traits, its main colors, a bar for each measure (full where milkglass-gallery's is) and how long it takes. It follows the preset and its
rating, and stays until `I` is pressed again, whatever takes the focus; on another monitor, `I` brings it there. A preset that `milkglass --analyze` has not seen says so.

Nothing is grabbed for them (`src/display/FocusKeys.js`): with no window to focus, i3 gives the focus to a window of its own, which `_NET_SUPPORTING_WM_CHECK`
names, and backdrop selects that window's key presses. So i3's bindings and modes, rofi and a lock screen take their keys first, and what is
typed into a window is never seen. Under a window manager that does not do this the keys do nothing.

## Info label

`display.info_label` names the looks selected at the bottom right of each monitor, a line each: the preset, GLava's gallery
look, the saved lyrics look, the styles picked and the background, as the customize menu names it, with its strength below full (`selectedLooks.js`), how far the veil darkens the wallpaper now, the preset's rating, and what changes by itself there (`random`: `lyrics presets every song`, `GLava presets ...`;
with a shuffle icon there and after each name above that changes so, drawn by `shuffleIcon` since not every font has one;
every song, or every so many minutes with the time to the next one when `info_label_stats` is on). `daemon/InfoLabel.js` compares them after every write of the state;
`labelWindow.js` has ffmpeg draw the text and shows it in a window of backdrop's own, which takes no clicks and carries
the `_BACKDROP_OVERLAY` mark (Overlays above), so it is stacked over the visualizers and under every other window.
A `*` after the preset says it has changes saved in no preset (a gallery look picked at random aside). `wallpaper` is the number and rating of the wallpaper
showing (`display.info_label_wallpaper`), which changes by itself and so never brings the label up with `change`. `limited` says what is held back and why: a high load, the
battery or sleeve drawing without the GPU allow images only or hold covers still.
With `display.info_label_stats` the label also says, every 3 s while it shows (`src/display/usage.js`): on its last line the
whole machine's CPU and GPU use and how full the card's own memory is (amdgpu's own figures, `nvidia-smi`; on i915, which has no
memory of its own, only the share of the time the card was awake) (`cpu`, `gpu`, `mem`);
and above it, a line each with the numbers ending in one column, the frames a second each
window there drew (`countFrames`: X's DAMAGE extension over one second, so the same for mpv, GLava, sleeve and milkglass;
what stands still is left out). Each piece of text is drawn by itself and kept, so ffmpeg runs only for a text not seen lately.
`F1` on an empty workspace turns it on and off (Ratings and keys), and `backdrop visualizer label` sets it.

## Automatic preset

`backdrop visualizer auto on|off|toggle` (off by default; the menu has the same toggle) has the daemon pick the preset
itself (`daemon/AutoPreset.js`, rules in `src/visualizer/autoRules.js`), deciding in this order, as asked on
2026-11-28 and changed on 2026-12-05: whether the screensaver is on (`view: screensaver`) or not (`view: desktop`,
whatever windows cover the monitors); whether the song has timed lyrics (sleeved, as the screensaver follows them); the image preferred, the cover
or the wallpaper (`backdrop visualizer prefer cover|wallpaper|toggle`, the wallpaper by default); and what that image
is like. On the desktop it always keeps the wallpaper video with bars (`bars`), full screen or behind windows; until
2026-12-05 an empty workspace counted as full screen and took the screensaver's looks. Only in the screensaver do the
other conditions decide. With lyrics: the cover's look for the image (a black and white cover gets `lyrics-sharp-duotone`,
others `lyrics-blurred-soft-tinted`, `lyrics-frosted` and `lyrics-record` in turn, one a song), or `lyrics-veil` over the wallpaper. Without lyrics: `cover-radials` or
`radials`, a ring for each speaker and bars.

An image is tagged by brightness (`dark` below 0.25 mean luma, `bright` above 0.6, else `mid`) and color, from chroma
(the brightest channel less the darkest) rather than HSL saturation, which rates a pale cream as colorful: `grayscale`
when under 2% of its pixels have chroma over 0.12 (a black and white photo with one red band is 7%, and so not black
and white), `colorful` when over 35% have chroma over 0.3, else `muted`. The cover is sampled from sleeved's
`/art/current?key=` (`sampleCover` in `palette.js`) when sleeved names a new song: the one here (port 6620), which finds it
for any player (the MPRIS art URL, a picture in the file, a cover in the folder, so MPD too), or the server's while the
audio relay's client follows its lyrics (`docs/specs/audio-relay.md`); the wallpaper from
the daemon's sample of each load. A rule's `preset` may be a list, taken in turn: each new song the rule fits takes the next (`AutoPreset.turnOf`, by `ruleKey`), the same one holding through the song's pauses and gaps, and a song another rule picks for leaving the turn where it was. Rules are first match wins: `visualizer.auto.rules` in the config, checked like the
rest of the section, then the built-in ones. The daemon switches only when the pick changes, and a preset kept in the
menu's load (`keep`, sent as a `hold` control request; presets only tried there, or set by `backdrop visualizer
preset`, are not recorded) holds until the next song or the screensaver coming on or going off. While on, the screensaver leaves its looks to it. `state.json`'s `auto` says what it picked and why, and `waiting` whether a pick waits for the song.

Between songs the moment is unsettled: playback stopped or paused, or a new song whose timed lyrics sleeved is still
looking for (lyrics not known count as none, so the pick would drop to a look without lyrics and come back). A
different pick then waits up to `visualizer.auto.song_grace` seconds (10), counted from the song stopping or changing,
with the preset showing kept: the song settling (its lyrics found or not, playback going) decides at once, and the grace
running out decides with what is known then, by a timer that goes through the daemon's queue. A change of view, the
first pick and turning auto off do not wait; a preset picked by hand holds through the grace too.

### A pick per monitor

Since 3.110.0 (asked on 2026-12-12) the rules are checked for each monitor, with its own moment: its view, whether it
is the primary (xrandr's primary, else the first; the others are secondary) and its own wallpaper's sample. The
primary monitor's pick is the preset for every monitor, and a monitor whose pick differs takes its own as its own
preset (`VisualizerManager.setAutoPresets`, `autoMonitorPresets`, composed as `monitor_presets` are), beneath one
given to that monitor by hand (`backdrop visualizer preset -m`, `visualizer.monitor_presets` or the menu), which wins
there. The screensaver holds back the hand's for its own look on every monitor, but not these, since its look is the
automatic preset's then. Turning auto off clears them. `state.json`'s `auto.monitors` and `visualizer.autoMonitorPresets`
name them, and `backdrop visualizer auto` and the menu's message list them.

The view `empty` is the desktop on a monitor whose i3 workspace has no windows: a rule for `desktop` fits it too
(the built-in `bars` rule among them), and one for `empty` only it. Only while a rule names `view: empty` does the
daemon follow i3 (`src/display/WorkspaceWatcher.js`: `i3-msg -t subscribe -m` for workspace, window and output
events, then `get_workspaces` and `get_tree` once they settle, counting floating windows too). A workspace of
backdrop's own, the menu's (`menu.workspace`, which the wallpaper menu shows by default) or the screensaver's, each also
as `NAME-OUTPUT`, never counts as empty: that output keeps what it showed before, so opening the menu changes no pick.
Without i3 every monitor counts as covered.

A rule's `when` takes `view` (`screensaver`, `desktop` or `empty`; the older `fullscreen` and `background` read as these, and a
rule naming no view is for the screensaver only, so only a rule saying `view: desktop` changes the desktop's look),
`monitor` (`primary`, `secondary`, or `any`, the same as leaving it out; 3.110.0),
`lyrics` and `music` (true or false), `words` (true or false, since 3.70.0: whether the lyrics shown carry their
source's word times, NetEase's from sleeve 0.88.0, `hasWordTimes`, which follows sleeve's rule from 0.91.0 (3.76.0): at
least half the sung lines carry words; sleeve's page estimates them otherwise, and those never count; `words: true` implies timed lyrics), `prefer` (`cover`,
`wallpaper`), `image` (a tag or a list of tags, all of which must apply) and `time` (a range of the day such as
`22:00-06:00`, wrapping past midnight, or a list of them, any of which may hold; 2026-12-05); a condition left out fits
anything. With a time rule `AutoPreset.scheduleClock` keeps a timer for the next start or end of any rule's range
(`untilNextBoundary`), a second past it, so a pick changes on the hour it names rather than at the next song.
`music` is whether sleeved says a song plays (its `playback` messages; a pause, a stop, no word yet or sleeved gone
count as silent), so a rule can keep a look for silence apart from one for music. A saved change to the rules alone
restarts nothing: the daemon takes the section in and the automatic preset picks again at once (`ConfigChanges.apply`).

```yaml
visualizer:
  auto:
    rules:
      - when: { view: screensaver, music: false }
        preset: cover-only
        reason: nothing playing
      - when: { lyrics: true, image: [grayscale, dark] }
        preset: lyrics-sharp-duotone
      - when: { view: empty, monitor: secondary }
        preset: lyrics-veil
```

## Wallpaper presets

A look can name what the wallpaper plays (2026-12-04): `wallpaper` in the section or a preset takes true, false (the
look needs none) or the name of a wallpaper preset from `display.wallpapers`, over the built-in ones (`all videos`,
`all images`, `3 star videos`, `3 star images`, `all videos 60s`, `src/display/wallpapers.js`). The look for every
monitor names it only while the visualizer is on; a monitor's own preset (`monitor_presets`) names it whatever the
visualizer does (2026-12-12), so a monitor kept on stills stays on them with the visualizer off. A mode the user picks
meanwhile (`backdrop mode`, the menu) goes before the preset's kind (`mode_over` in the database, by the preset's name and
the daemon's pid), until a look without that wallpaper preset is shown:

```yaml
display:
  wallpapers:
    stormy 3 star videos: { kind: video, stars: 3, tag: storm }
    calm images: { kind: image, keywords: [lake, fog], image_duration: 10m }
visualizer:
  presets:
    lyrics-storm: { wallpaper: stormy 3 star videos, instances: [...] }
```

Each key is optional: `kind` (video or image) sets the mode, `stars` (0-3) plays items whose latest rating is at least
that, `tag`, `query` and `keywords` filter as `backdrop playlist` does, and `image_duration`/`video_duration` set the
times. While a look naming one is in force and the visualizer is on, the manager reports its name (`noteWallpaper`)
and the daemon (`daemon/WallpaperPresets.js`) lays it over the user's own choices: stored with the daemon's pid like
the load's hold (`Playlist.getWallpaperPreset`), so `getMode`/`displayMode` take its kind (after the load's hold, and
only on a monitor with something of that kind), the playlist its filter (`activePlaylistFilter`; none plays every
eligible item, whatever `backdrop playlist` set) and the durations its times, ahead of what `next` and the menu set.
Every monitor's playlist loads again on a change. A look without one, the visualizer off, or the daemon stopping
puts the user's own mode, filter and durations back; `backdrop mode` and `backdrop playlist` keep changing those.
`backdrop status` shows the preset and what it sets aside.

A wallpaper preset can list streams instead (`{ streams: [link or { url, title, speed }], shuffle, video_duration }`,
2026-12-04): links mpv plays, through its yt-dlp hook for YouTube and similar sites, shuffled unless `shuffle: false`.
They take no library filter or `kind` (they are video). While it is in force and a monitor shows video, the daemon
loads them in place of the library (`loadStreams`); each plays once at its speed, cut at the video duration counted
from where it starts (`streamLimits`, `end` from mpv's `time-pos`, since a live stream does not start at zero), and
state.json names it in the monitor's `stream`. A stream is no library item: nothing is rated, dimmed, bounced or
smoothed, imports do not join it and an eligibility change leaves it. The load's image hold plays the library's
images meanwhile. A stream that fails to load is tried again after 30 s, doubling to 10 minutes until it opens; with none
playing the library stands in (`streams_away` in state.json) until a stream's host takes a connection
(`daemon/StreamRetry.js`). The screensaver's own presets name `3 star videos` (what `screensaver.sources: [rated_videos]` once
planned); `screensaver.sources` and `screensaver.streams` are gone, and a config still setting them is told what
replaced them. A saved change to `display.wallpapers` resolves the name
again. The menu's wallpaper pick is a live change of the whole look (`@look`, which instance names cannot be, taking
only `wallpaper`), saved with `save preset` like the rest.

## projectM

`engine: projectm` draws MilkDrop presets. `ProjectmVisualizer.prepare` asks `milkglass --version`: with
[milkglass](https://github.com/njhoffman/milkglass) installed it runs that, unless `projectm.command` names another
program or `projectm.args` is set without a command (those are projectMSDL's). milkglass places its own window, reads
commands on stdin and writes events to fd 3, as GLava does (`followStatus`). So with it:

- The menu's projectM slot steps through the presets (`f`, `b`) and stays on one (`g`), through a `projectm` control
  request (`{ instance, command: next | previous | lock | unlock }`). state.json's `projectm` has the one showing.
- From milkglass 0.2.0 it also skips the preset for good (`x`), rates it (`1` to `3`, again to take it back) and undoes
  the last of these (`u`): `command: rate` with `rating` (0 skips, null takes back) and `file`, or `undo`. The file is
  named because each monitor's milkglass shows another preset and gets the same line. milkglass keeps the ratings;
  undo is the daemon's memory of them, so it ends with the daemon. `projectm.min_rating` (1 to 3) shows only presets
  rated that or higher.
- From milkglass 0.3.0 (`looks`) `projectm` also takes `transparency` (0 to 1, the wallpaper through the dark parts; needs
  a compositor), `tint` (0 to 1, toward the wallpaper's colors, or with `palette.source: cover` the song's cover's),
  `blend` (seconds between presets) and `folders` (folder names; only their presets are dealt). All of them, its place and
  its frame rate change without a restart. With `only_while_playing` it hides itself after `silence_grace` seconds of
  silence (`--idle`, an `idle` event) instead of being stopped. The menu has these under `look ▸`, and `pick preset ▸`
  lists the folders and then one's presets, showing a pick on the menu's monitor (`command: preset` with `file` and
  `monitor`). The web page has next, previous, staying, the ratings and the numbers.
- From milkglass 0.4.0 (`scales`) `projectm.scale` (0.1 to 1) draws at that share of the window and stretches it, cheaper and
  softer. Under load it draws at 0.5 at most (`LOAD_SCALE`), beside 15 frames a second.
- From milkglass 0.6.0 (`deals`) the pointer leaves ripples on it, unless `projectm.pointer: off`, and once `milkglass
  --analyze` has been over the presets, `projectm.traits` deals only those that look so (`[calm, -flashing]`: calm, and
  not flashing; `PROJECTM_TRAITS`; `[-flashing]` unless set, `[]` for every preset) and `projectm.match_colors` those with a color near the wallpaper's, or with
  `palette.source: cover` the song's cover's. All live, and in the menu's `look ▸`.
- From milkglass 0.16.0 (`plays`) `projectm.playlist` deals only the presets of a playlist made in `milkglass-gallery` (a file in
  `~/.local/share/milkglass/playlists`, read by `projectmPlaylists`): by their ratings, measures, traits and colors, and some by hand. The other
  settings hold as well, so with the default `traits` none that flash. milkglass follows the playlist's file itself. Live, and in the menu's `look ▸`,
  `playlist ▸`, where a pick also goes on to the next preset; `''` in a preset or from the menu is none.
- From milkglass 0.18.0 (no gate) the `preset` event has `name`, a short display name no other preset has (`Geiss: Solar Flare Reptile`), kept in
  `~/.local/share/milkglass/names`. The notification, the panel (`I`), state.json's `preset` and the menu (`presetNames`) show it in place of the
  file's name; `file` stays what is sent.
- Every 30 s the daemon asks each milkglass for its `stats`; one that leaves two unanswered is killed and started again.
  milkglass answers while it idles, is paused or has nothing to show. Before 0.9.0 each `stats` with nothing to show
  also repeated the `no presets to show` error.
- From milkglass 0.9.0 (no gate; it sends and takes nothing new) a presets folder that went away is looked for every 10 s:
  after `gave up` or `no presets to show` a `preset` event follows by itself once there is one, and `lock on` holds
  meanwhile. Before, only `next` or a restart brought presets back. A preset whose file name is not UTF-8 is left out of
  `ready`'s count, with one `error` event (`N presets left out, ...`), which is no `problem`. Its events are always
  valid JSON. A skip holds for every copy of a preset not rated itself, and `rate none` takes back that file's rating
  only.
- From milkglass 0.11.0 (no gate; backdrop sends nothing new) every milkglass takes in, within about a second, what another
  one was told: ratings, skips, presets too slow and `retry-slow`. So a rating also reaches the other projectM instances,
  and milkglasses backdrop did not start. A `rating` event for the preset showing can then come without a command, and
  after a skip elsewhere a `preset` event, unless it is locked. Before, each knew only what it was told itself until it
  was started again.
- From 0.11.0 a word that is no trait is refused: in `--traits` milkglass ends with exit code 2, and on stdin `traits` gives an
  `error` event (`there is no trait "..."`), which is no `problem`, and changes nothing. `PROJECTM_TRAITS` has to name
  only traits milkglass has, so one added there needs a version gate. Before, such a word left no preset to show.
- Each preset shown sends a desktop notification (title, rating, author, folder and monitor; `notifyPreset`), in place of
  that monitor's last, unless `projectm.notify: false` or `display.notify: off`, or while the screensaver is on. A
  milkglass that has analyzed its presets adds `traits`, `colors` and `image` (a picture's path) to its `preset` event.
- Each monitor's milkglass shows its own presets, on purpose: matching them would take one leading the other.
- A `problem` (`no presets to show`) ends with the next `preset` event, or when backdrop changes what is dealt (`REDEALS`:
  traits, folders, ratings, `retry-slow`): milkglass says it again if it still has none.
- From milkglass 0.7.0 (`retries`) `retry-slow` deals the presets that were too slow again: in `look ▸`, on the web page
  and as `visualizer projectm retry-slow`.
- `backdrop visualizer projectm next|previous|lock|unlock|skip|1|2|3|unrate|undo|retry-slow` does all this from a key binding, for
  the monitor under the pointer.
- Each new song brings another preset, unless `projectm.next_on_song: false`. The daemon follows sleeved for it
  (`wantsSongs`).
- `fps` and `preset_duration` change as it runs, and under load it drops to 15 frames a second rather than stopping.

`projectm.start` is the path of a preset milkglass starts with and stays on until another is asked for or it is unlocked, as the looks `S` saves have
it; with it `next_on_song: false` keeps a new song from bringing another. One whose file is gone is passed by.

Presets come from `preset_path`, else `~/.projectM/presets`, with textures from `~/.projectM/textures`. projectMSDL
takes only start options: each change restarts it, and under load it stops.

## Audio-only display

Every built-in preset with a sleeve instance sets `only_while_playing` (`presets.js`; none with `audio: fifo`, which
cannot be watched), so a song playing on another device, such as a phone over Spotify Connect, shows its lyrics with
no empty bars beside them. In silence sleeve's pages stay shown while sleeved says a song plays (its `playback`
messages, followed by the manager's `SleevedWatcher`) and hide when it says none does or goes away; GLava and
projectM stop as before.

`preset_elsewhere` names a preset for that: while sleeved says a song plays and the output here is silent past
`silence_grace`, it takes the place of a chosen look with a sleeve page (the automatic preset's and the screensaver's
too), for a layout that gives the lyrics the room the bars had. A look without lyrics stays, so the desktop's bars are
left alone. The chosen look returns at once when sound plays here, or 10 s after the song stops, so it holds between songs. It
is laid over the choice (`VisualizerManager.elsewhere`, `followElsewhere`), which can change under it; a preset picked
by hand meanwhile wins until that song is over.

```yaml
visualizer:
  preset_elsewhere: lyrics-only
```

With `only_while_playing`, `AudioWatcher` (`src/visualizer/audio.js`) runs `pactl subscribe` and, on sink,
source or server events, reads the state of the output the visualizer listens to (`pactl get-default-sink` for
`auto`, else the named sink or source). RUNNING starts the instances at once; anything else stops them after
`silence_grace` seconds, so pauses between tracks do not. A silenced visualizer still counts as on, so the
daemon does not stop for it when the wallpaper is off. When the state cannot be read, sound is assumed. Only
`audio: pulseaudio` can be watched.

From glava 1.39 (`idleEvents`) a GLava instance is not stopped in silence (`VisualizerManager.idlesItself`): it starts
with `setidle <silence_grace>` (at least 1, since 0 never pauses) and `setidlehide true`, so GLava pauses drawing once
its input has been silent that long, and its `idle` status events (`on`, `off`) set the window's opacity to 0 and back
(`opacityOf`), hiding a configured background color too, as a stopped one was. Sound resumes it within 50 ms, with no
start. A change of `only_while_playing` or `silence_grace` reaches it on the pipe (`idleLines`; turned off, glava's
own `setidle 3` and `setidlehide false`), and `silence_grace` restarts no instance. Only a GLava taking pipe commands
(`softReloads`, `shader_dir: auto`) idles; one with a shader directory of its own, an older glava, and the other
engines stop as before.

## Frame rate

`glava.framerate` (0, the default: glava's own limit, its `rc.glsl`, the monitor's refresh with vsync) starts every
GLava instance with `setframerate N`. `glava.load_framerate` (default 20; 0 turns it off) is the rate GLava drops to
while the load section's level is above normal (`setLightened`), the lower of the two when both are set
(`glavaFramerate`). From glava 1.39 (`liveFramerate`) a running GLava takes either change on its pipe
(`#request setframerate N`, `applyFramerates`); before, a new `glava.framerate` restarts it and the load leaves its rate
alone. Each entry records the rate it was given, so only a change is sent.

## Monitor coming back

glava 1.33's `setmonitor` makes GLava move its window back itself when the monitor it follows returns. From 1.39 it
says so with a `monitor` event of state `present`, on which the manager places that monitor's windows again (above the
wallpaper, with their opacity, `placeMonitor`); a `missing` event is a warning, as before.

`wallpaper_dim` (0-100, default 0: off) dims the wallpaper while the visualizer is on and the same watcher reports
sound, so the bars stand out without changing their colors. It is a floor: each monitor shows the stronger of its
item's own dim and `wallpaper_dim` (`Daemon.shownDim`), and goes back to the item's dim, read again from the
database, `silence_grace` seconds after the sound stops or when the visualizer turns off. The manager reports the
change (`musicDim`, also in `state.json`'s visualizer summary) and the daemon fades each mpv's `contrast` to it over
half a second in ten steps (`fadeContrast`; mpv has no fade for it), a load setting the new item's contrast at once;
`backdrop dim` stores the item's dim and shows the stronger of the two the same way. A dim is set as mpv's `contrast`, which scales every channel like a black veil over the picture (`--contrast=-25` shows `64,128,200` as `48,96,150`; `--brightness=-25` would show `0,64,136`), checked with mpv 0.40 on software GL. It needs no
`only_while_playing`: the watcher runs for either, and only `only_while_playing` stops the instances. The daemon
observes mpv's `contrast`, so colors from the wallpaper are checked for contrast against what shows after any
change to it.

## Colors from the wallpaper

A sleeve page's lyric colors can come from the wallpaper too (2026-12-05): `wallpaper` as the value of `--lyrics-color`,
`--lyrics-color-coming`, `--lyrics-current-color`, `--lyrics-sung-color` or `--lyrics-word-color` (the lyrics and words
menus offer it beside `auto`). `palette.lyricColors` takes the hue of the most colorful main color under the lyrics area
(the overlay sample, after the dim and the veil), and gives each role its saturation and
lightness (`LYRIC_ROLES`: the text pale, the lines to come paler, the current line, the sung words and the word being
sung deeper), light over a dark background and dark over a light one, each kept at 4.5:1 against it; a gray wallpaper
gives none, and sleeve's own colors stay. The word never reaches sleeve: the start options leave those names out
(`styleOf` in `SleeveVisualizer.js`, given the names this sleeve takes by `styleNames()`), `SleevePages.relyric` works the colors out on each sample and sends them with
`sleeve ctl display`, and `shownLook` (what a page sleeved forgot is reminded of) carries them.

With `palette.source: wallpaper`, a visualizer takes its foreground colors from the wallpaper under it and
changes them on every load, without a restart:

```yaml
visualizer:
  palette:
    source: wallpaper   # or config: the module's colors as set (the default)
    pick: vivid         # vivid (most colorful main color), dominant (largest) or complement (vivid, hue turned 180)
    min_contrast: 3     # contrast ratio (1-21) against the strip under the visualizer
    transition: 1.5     # seconds the colors fade to the next wallpaper's or cover's; 0 jumps (at most 30)
    tint:               # colors mixed over the palette by the hour, the first range that holds winning
      - { time: '19:00-22:00', tint: warm }               # warm (#ff8c3a), cool (#5a82ff) or a color
      - { time: '22:00-06:00', tint: cool, amount: 0.3 }  # how far it mixes in, 0 to 1 (0.25)
    song_pulse: 0.3     # a new song brightens the colors by this toward white, fading back over 1.5 s; 0 (the default) off
```

`palette` is an instance setting, so instances and presets can set their own. On each load the daemon decodes
one small sample of what the monitor shows (`sampleMedia` in `src/visualizer/palette.js`: the region mpv's
`--panscan=1.0` leaves visible, 96 pixels wide, at the lowest CPU priority; videos a second in). For each
instance it takes the strip under the window, finds its main colors by k-means, picks by the rule and makes
each pick lighter or darker, keeping its hue, until it has `min_contrast` against the strip's average as shown
(after the item's dim), so the bars never vanish into the image they cover. A dark way out that ends near black
loses to a lighter one. A gradient (`bars.colors` with two colors, and graph and radial) takes the first two
picks; one color takes the first. The configured colors' alpha is kept.

The colors reach GLava over stdin: each instance runs with `--pipe=fg:vec4` (and `fg2` for a gradient), the
module's color `#define` reads `@fg:` (`mix(@fg:A , @fg2:B , ...)`; GLava reads a default up to whitespace, hence
the spaces), and `VisualizerManager` writes `fg = #rrggbbaa` lines. Two GLava behaviors shape this, checked with
GLava 1.6.3: a piped value that never arrives stays unset, so the manager writes the colors as soon as an instance
starts (the wallpaper's when sampled, else the configured ones), and it takes one line per read, dropping the rest
of what arrived together, so lines go out 100 ms apart. Lines written before GLava begins reading pile up all the same, leaving a gradient's far color
unset and the bars fading to nothing, so the manager writes the colors again once the window is up. A raw `defines` entry for the piped
color is rejected. `status` shows each instance's current colors.

A recolor (a new wallpaper or cover, a dim change) fades from the colors showing to the new ones over
`palette.transition` (2026-12-04, `fadeColors`): each step writes every value once, a line gap apart, so a fade gets
about 10 steps a second, 5 for a gradient (25 a second with every value together on a GLava that batches lines), and
its last step is the new colors exactly. A newer recolor cuts a fade short and fades on from the step it reached
(`entry.shown`; until 3.59.0 from the colors the cut fade was heading for).

`palette.tint` and `palette.song_pulse` (3.59.0) work on the piped colors of GLava instances, whatever the source,
so they make an instance pipe its configured colors too. The tint of the hours (`tintFor`, the time ranges of
`autoRules.js`) mixes into each color, keeping its alpha; `scheduleTint` sets a timer for the next start or end of
any instance's tint and fades every monitor's colors over 30 s then. A song pulse starts at the colors brightened
by `song_pulse` and fades back to them over 1.5 s (`pulse`), when sleeved names a song after another (the daemon's
`songPulse`, on NowPlaying's `cover`, after the cover's own recolor, so the pulse fades back to the new cover's
colors); NowPlaying runs for it as `pulse` while a wanted instance has one (`wantsSongs`). Colors that `cycle` do not
pulse, their steps would cut it short. sleeve picks its own lyric colors and is not tinted. The fade's step stays
40 ms, decided 2026-12-05: shorter only if a fade shows steps on the desktop. Only GLava's piped colors fade: an instance's first colors, the
resend once its window is up and `cycle`'s steps are written at once, and sleeve picks its own text colors.

## One speaker

An instance with `channel: left` or `channel: right` (default `both`) follows that speaker alone. GLava's modules
read both channels (radial draws one on each half of its circle), so the manager makes a PulseAudio remap source
for it before it starts (`src/visualizer/channels.js`): `backdrop_left` or `backdrop_right`, mono, taken from that
channel of the section's `source` (the default output's monitor for `auto`), which the sound server gives GLava's
stereo read on both sides. A stereo remap that copies one channel to both sides leaves the other silent through
PipeWire's pulse server, hence mono. The sources are made with `pactl load-module module-remap-source` once an
instance needs one, reused when still loaded (after a crash), and unloaded when no instance needs them and when the
daemon stops; a start that needs none unloads any a killed daemon left, saying nothing without pactl. With `source:
auto` the audio watcher (`audio.js`) runs while such an instance exists and follows the default output: when it
changes (headphones, Bluetooth, HDMI), the one-speaker instances stop, their sources are made again from the new
output's monitor and the instances start again. Without pactl or a sound server the instance reads the section's
`source`, both speakers, with one warning. `audio: fifo` has no channels to pick. `backdrop doctor` asks for pactl
when an instance of the section, its preset or the screensaver's presets follows one speaker.

The `screensaver-instrumental` preset uses it: the `screensaver` preset's now-playing panel with an empty
lyrics area, under bars across the whole width and a ring over each half of the monitor below the panel's strip, the
left ring following the left speaker and the right ring the right one, turning colors like the `screensaver` preset.

## Colors from the song's cover

With `palette.source: cover` (2026-12-04), an instance takes its colors from the now-playing song's cover as
`wallpaper` takes them from the wallpaper: `palette.pick` from the cover's main colors (`coverPaletteColors` in
`palette.js`), lightened or darkened to `min_contrast` against what the wallpaper shows under the instance once that is
sampled, and over the same pipe, with no restart. Without a cover (no song, a player that names no art, a failed
sample) it takes the wallpaper's colors. The cover comes from `daemon/NowPlaying.js`, the one follow of sleeved the
automatic preset and the colors share: it runs while either needs it (the manager tells the daemon whether a
wanted instance has `source: cover`, `onCoverColors`), keeps each new song's cover as its main colors once (from here, or the server's
sleeved through the audio relay), and the daemon recolors every monitor when one arrives. A sleeve of 0.58.0 or later
sends those colors itself while a sleeve page is open (docs/specs/sleeve.md, The cover's colors): with the automatic
preset off they are taken as they come, saving the cover's decode and the k-means here; the wait for them is at most
a second (`COVER_WAIT_MS`), and the cover is sampled here when they do not come. The menu's colors offer
`cover vivid`, `cover dominant` and `cover complement` beside the wallpaper's.

## Turning colors

With `palette.source: cycle`, an instance's configured colors (`bars.colors`, `radial.colors` and the like) turn
around the color wheel once every `palette.cycle` (a time such as `90s` or `5m`; 5 minutes unless set), keeping
their saturation, lightness and alpha, so black and grays stay as they are (`turnHue` in `palette.js`). The
manager sends the turned colors over the same pipe as the wallpaper's every 250 ms, 1 degree a step at 90
seconds, with no restart. Every cycling instance turns from when the first of them started, so instances with
the same colors and cycle show the same hue. The turn keeps going across a reload or preset switch (the
screensaver's two looks), and starts again at the configured colors when the screensaver starts and when the
daemon starts. A raw `#define` of the color wins over it: that instance keeps the define and
does not cycle, so a preset that cycles never makes a section's define an error. The `screensaver` preset turns
its bars (`#000000` to `#33aacc`) and ring (`#33aacc` to `#a0e0ff`) this way together, once every 90 seconds, a
few times a song. It is the screensaver's own look (`screensaver.preset`): while the screensaver is off, no preset switch
picks it (`backdrop visualizer preset`, `--next`, the menu and the web page refuse or leave it out, and the daemon
refuses the request), so the plain desktop shows only what the section or its own preset sets.

## Menu

`backdrop menu visualizer`, or `z` in the main menu, is about presets (`MenuCommand.visualizerMenu`): on/off;
`load preset` and `auto preset`, each with the preset in force (or the automatic pick, `off` while off) on a small line
under the label; `reset preset` and `save preset`, both only with live changes; `save auto`, only with a preset in
force and no live changes; and `customize`. While the automatic
preset is on, the message says what it picked, the rule that matched (its `reason`, or a rule from the config) and what
it saw (`autoLines`: screensaver, desktop or empty workspace, timed lyrics or not, the image followed and how it was
tagged), the monitors with their own pick (`apart`),
and a preset held from load. Titles carry the path (`visualizer  ›  customize  ›  ring`, `crumbs`) on a plain rofi; on
the fork the path is a breadcrumb (below). `customize` (`customizeMenu`) holds the look's wallpaper (`w`, `wallpaperMenu`: disabled, my playlist, or a wallpaper
preset, below; `stopped` while the daemon's wallpaper is stopped), the image the automatic preset follows (`f`, the
cover or the wallpaper), and the slots (`src/visualizer/slots.js`, 2026-12-04): background (`v`), lyrics (`y`), projectM
(`p`) and visualizer 1 to 4 (`1`-`4`), each with what it shows, or `disabled`, on a small line. Slots are a view over
the instances of the look in force, which keep their names: the first sleeve instance holds the background (its `background`)
and the lyrics (its lyrics area and now-playing panel), the first projectM instance projectM, and GLava instances fill
visualizer 1 to 4: one named for a slot (`visualizer-2`, as enabling that slot names it) in that slot, the others in
order in the rest. An instance no slot holds (a second sleeve or projectM, a fifth GLava) keeps an entry of
its own opening `instanceMenu` as before. A slot's menu (`slotMenu`) starts with `disabled`; the background's lists sleeve
backgrounds (`VEILS`: the wallpaper, fixed light, dark and black shades,
then the cover drawn each of the ways `SLEEVE_COVERS` has, the presets' Sunamu variations among them), after a `strength`
entry while one shows (kept when another cover is picked), the others an enable switch and,
when on, the instance's settings, with a region (`REGIONS` in `regions.js`, a rect each, six a row in the menu: the screen, its halves and center; bars and
strips; thirds; quarters and the places beside lyrics, each with a small map of the screen as its details) or an anchor for position. Disabled hides the
instance (`visible: false`), keeping its settings; the background and the lyrics are switched within sleeve first (see-through
background, `lyrics_area: none`) and hide the page only when both are off, and lyrics turned back on take the preset's
own area and panel. A sleeve instance's `n` opens the song panel menu (`songPanelMenu`), the panel's settings apart from
the lyrics', two rows of four: `m` its layout (`now`), `p` its position (`now_position`), `s` its size (`--now-scale`, its
text, cover and progress together, `NOW_SIZES` in `slots.js`) and `g` its margin from the page's edge (`--now-margin`,
`NOW_MARGINS`), then menus for its text (`t`), cover (`c`), backing (`b`) and opacity (`o`). All but the layout are
disabled for the layout `lyrics`, which shows no panel. Every setting says what it is for (`FIELD_HELP` in
`fieldHelp.js`, a module setting's own words), and its choices keep that above them (`settingMessage`). The
walk test checks every customize menu binds no key twice and at most 16. The lyrics slot also sets what lies behind the lyrics (`u`: none, a light shade, a dark or deep veil, a
light veil, the cover, faded or soft; `f` how far its edge fades in from each side, `--lyrics-background-edge`, and
how round its corners are, `--lyrics-background-radius`, without a key since the menu has rofi's 16, both disabled with
no background) and their text (`s` size, `t` color of the current line, `c` of the lines to come, `a` the current line's glow; a palette of
16 light colors each, `LYRIC_PALETTE` in `slots.js`, shown as swatches; from sleeve 0.76.0 also ten gradients,
`LYRIC_GRADIENTS`: 2 to 4 stops after an optional angle, drawn as a bar along their stops (`colorSwatch`), and offered
only from that version since an older sleeve shows auto for one), from sleeve 0.56.0 and 0.57.0
(`LYRICS_BACKGROUNDS` and the like in `slots.js`), `i` the current line's own color (`--lyrics-current-color`, sleeve
0.77.0), and `w` the words menu (`wordsMenu`, `crumbs` customize, lyrics, words; Shift+H and Shift+L on its button step
the style) for the words being sung: `w` their style (`lyrics_words`, sleeve 0.67.0: fill, word, pop, underline, none;
its pick list is named `word style`, apart from the menu's own name), `e` how the fill moves through a word
(`lyrics_word_ease`, 0.69.0: linear, ease-out, ease-in-out, steps; disabled for `none`), `c` their color and `g` their
glow (`--lyrics-sung-color` and `--lyrics-sung-glow` in `style`, 0.68.0), and from sleeve 0.77.0 the one word being
sung's `o` color, `u` glow, `s` size and `f` lift (`--lyrics-word-color`, `-glow`, `-scale`, `-lift`;
`LYRICS_WORD_GLOWS` and the like) and `x` its effects (`lyrics_word_effects`, a page option like the style: none, or any
of pulse, ripple, wave, swell, spotlight, bounce, rise and trail, `--lyrics-word-effects` and `ctl display
--word-effects`), a menu where each pick turns one on or off (`wordEffectsMenu`). The menu reads `sleeve --version` once when the lyrics slot opens and
leaves an option the installed sleeve lacks in place, disabled, its details naming the sleeve it needs; the adapter
sends each only to a sleeve that takes it (`SleeveVisualizer.words`, `sungStyled`, `wordEase`, `wordLooks`). Turning on an empty slot adds an instance named for it (`visualizer-2`, `projectm`, `lyrics`,
`slotInstance`) through a live change naming its engine: `applyLive` appends a live entry for a name the look lacks
only when it names its engine, so a change kept from a preset switched away from adds nothing. A live value of `null`
unsets a key (a rect given up for an anchor). `save preset` keeps added instances, without the nulls and without added
ones disabled again; `reset preset` drops them. Each instance's own menu (`instanceMenu`), where Escape comes back, has:
show or hide that instance alone (its `visible`, false stopping it while the others run), and its module, opacity,
amplify, position (anchor) and colors (palette source and pick, or a fixed swatch for the module's color option),
or sleeve's and projectM's own settings, as `{ visualizer_set: { instance, changes } }`. Load switches to each preset
picked at once and keeps the list open to try the next; picking the one in force again, or keep, keeps it, and
Escape goes back to the preset in force on opening. Its buttons carry the names alone. On the rofi fork (below) each
carries its description and what it is made of as its details and its screenshot as the banner while
highlighted (`share/rofi/no-shot.png` for one without, the same shape, so the window keeps its size), and there is no
`i`. A plain rofi reports no change of focus, so `i` describes the preset under the cursor: the views return `{ key, index }` for a bound key, and the menu
draws again with that entry selected (`-selected-row`), its name, description and summary as the message and its
screenshot as a 728x410 banner, until Escape or `i` on it again; a pick meanwhile keeps describing what is tried. A sleeve instance's status shows the colors last sent to it:
the background under it and the picture's main colors. The manager keeps these changes by instance (`live`, in `state.json`'s visualizer
summary) and lays them over the section after the active preset (`applyLive` in `settings.js`) until the daemon
restarts; the menu checks each change against the section first, and the manager refuses one that does not
check out, leaving the visualizer as it was. `backdrop restart` carries them over (`--visualizer-live`, or requests to the unit's daemon), less any the config no longer takes (`keepLive`). GLava reads its settings when it starts, so a change restarts the
instance (about a second blank), except opacity, which is set on the running window, and the wallpaper color pick
(`palette.pick`, `min_contrast`), which picks again and sends the colors over the pipe (`startSettings` in
`VisualizerManager.js` holds what needs a restart). `reset preset` sends `visualizer_reset`. `save preset` offers the
preset in force and the saved ones (picking one replaces it; a typed name that exists is confirmed first) and writes
the active preset with the changes (`lookAsPreset`) to `visualizer.presets.<name>` by splicing only that entry's
lines into the file (`spliceYaml` in `ConfigManager.js`), so the file's comments and layout stay; it then sends
`{ reload_config, visualizer_reset, preset }` so the daemon switches to the saved preset in one reload. An
existing name, the built-in ones included, is replaced only after a confirmation.

### Details

Shift+I in any menu (rofi fork) opens a details window (`src/commands/details.js`, `MenuCommand.detailsMenu`): on a preset or a
look of a gallery, every setting it has; anywhere else, what the menu's monitor plays and the look there. A row per setting,
in columns, with what differs from the default in color and the default beside it: the whole look's settings first, then each
visualizer's in parts (placement, palette, module settings, sound, and what no menu setting covers as it is written), the hidden
ones last. It opens with only what differs from its default, `v` adds the rest
and takes it away again, Enter on a heading opens that part alone, `/` filters, and the
info box says what the highlighted setting is for. The default is the value the setting has on a visualizer
of the same kind with nothing set.

### On the rofi fork

With the rofi fork (njhoffman/rofi, `rofi -version` ending in `+nh.N`, N at least `FORK_SINCE`, 31), read when the menu
opens, the panel style draws through `forkView` and `share/rofi/backdrop-fork.rasi` (`menu.style: panel`; the minimal
style is unchanged). Every button carries details (`\0details`), which the info box shows while it is highlighted or
under the pointer: its full label in bold (the grid cuts long ones short), what it does and its value (`entry.about`,
else `now <value>` from its caption or small line, that Enter opens its choices, that Shift+H and Shift+L step it), then the
menu's own message, dimmed. Each menu pads them to the same lines (at least 4, at most 8, cutting a longer one), so the
window does not move as the highlight does. The title row is the path to the menu as rofi breadcrumbs (`-breadcrumb`),
with the status on a smaller line under it. `MenuCommand.show` keeps the path as a stack of the menus open by id
(`menu.id`, else the prompt; `menu.crumb` names it): a menu drawn again cuts what was above it. A click on a crumb (the
theme's `action: kb-custom-17`, exit 26, `-format 'i v'` giving its index) closes the menu, and every menu drawn after
it returns at once as on Escape, until the crumb's menu, which draws again; its own crumb redraws it.

In every view h j k l move through the menu like the arrows (rofi's row keys, `NAV_ARGS`), so no button or menu takes
them as its key (`runRofi` refuses one). On the fork, buttons with a setting that has an order step it in place with
Shift+H and Shift+L (`-kb-custom-18 H`, `-kb-custom-19 L`: exits 27 and 28 with the highlight's index). The rows carry
no `\0step`, which would give Left, Right and the wheel to the row instead of moving through the grid (the keys pass
over disabled buttons). The settings that step: the main menu's speed (by 0.1) and dim (by 10), each value in the speed
and dim menus, a slot's opacity, amplify, module, fps and preset time, the lyrics' background, text size, colors, glow,
word style, ease and sung color and glow (`stepChoice` through the choices), and each value of an instance's step menus. `show` runs the entry's
`step(delta)` and draws the menu again on the same button: the highlight in each menu (by id) starts on the button last
picked or stepped. Disabled buttons are rofi's own state (`\0disabled`), highlighted but inert. A menu with a picture
shows it in a box (`box-banner`, its background); one whose buttons have their own (the presets) uses rofi's preview
widget, the highlighted button's picture (`\0preview`), 225px high; one with neither has no banner. There a button without
a picture shows the menu's (in load preset the screenshot of the preset in force), else `share/rofi/no-picture.png`, and
`hide-empty: false` keeps the banner's room, so the window never changes size as the highlight moves.

`save auto` (`saveAutoMenu`) makes a rule giving the preset in force to a moment: one button per condition (view,
monitor, lyrics, music, the image followed, an image tag), each starting from what the automatic preset saw last (`state.json`
`auto.moment`; `any` for what it did not know, `any monitor` for the monitor) and stepping through `any` and its values. Lyrics is one button since 3.110.0 for the rule's `lyrics` and `words`: any, no lyrics
(`lyrics: false`), timed, lines or words (`lyrics: true`), lines only (`words: false` too) and word times (`words:
true`); it starts from timed or none, as most rules need not tell lines from words. `save rule` is refused
until one condition is chosen. The message says the moment in words (`describeWhen`) and whether a rule for the same
moment exists and is replaced. `VisualizerService.saveAutoRule` writes the rules to `visualizer.auto.rules` with the
new one first (the first that fits wins), dropping a rule with the same conditions in any order (`sameWhen`), and
sends `reload_config`.

## Opacity

`visualizer.opacity` (0 to 1, default 0.8) is the whole window's opacity, which compositors such as picom
apply. The alpha of the bar colors (`'#33aacc80'`) blends the bars themselves on top of that.

A preset switch (`setPreset`: the menu's load, `backdrop visualizer preset`, the automatic preset, the screensaver)
fades through that opacity (on the monitors whose look changes) over `visualizer.fade_ms` (400; 0 cuts): the windows showing step down to unseen over half of
it (`fade`, `fadeStep` apart through one X connection), the preset changes, and the new look's windows step up over the
other half. A window that appears within five seconds of the switch (a starting GLava or sleeve page) is placed unseen
and fades in by itself; `opacityOf` gives an instance's opacity times its fade level, which every placing uses, so a
restack during a fade keeps it. A later switch stops an earlier one's steps (`fadeRun`). Without a compositor opacity
does nothing, and a switch cuts as before.

## Checks

`backdrop visualizer check` (`src/visualizer/check.js`) starts every instance of the section and of each preset,
built-in ones included, as a 1x1 window at the top left for two seconds, all at once (with glava 1.13's `--check`, a
GLava instance compiles offscreen and its exit status is the result, with no window and no wait), each target checked
against a section holding only its own preset so one bad preset fails alone. Instances still running then are
stopped; ones that exited are reported with their exit code and last output lines (a bad define shows as GLava's
shader compilation error). It exits 1 on any failure; `visualizer reload --check` runs it first and does not
reload on a failure. With `audio: fifo` and no writer, GLava waits to open the fifo, which counts as running.

Without a compositor the transparency around the bars shows black. `VisualizerManager.place()` asks whether
anything owns the `_NET_WM_CM_S<screen>` selection on every placement (a compositor often starts after the
daemon under i3), logs when that changes, and keeps the answer as `compositor` in `state.json`'s visualizer
summary; `status` shows a line when it is false, `status --json` has `daemon.compositor`, and the check reports it.

## Lifecycle

`VisualizerManager` owns one process per monitor (detached, killed as a process group like xwinwrap). An
instance that exits is restarted after a second, at most five times a minute, then again after 10
minutes (`retryLater`), with `backdrop retry` or on a reload; its last 20 lines of output go to the log, since GLava exits with code 1 and no message on a shader
error. A bad visualizer section leaves the visualizer off and the wallpaper running.

`backdrop start/stop --wallpaper/--visualizer` switch either part on a running daemon: the CLI writes
a request file `control-<id>.json` (`{ pid, wallpaper, visualizer }`, ids sorting by time) and sends SIGUSR1, and
waits for its id in `state.json`'s `handled` list; the daemon applies every pending request in name order on each
signal, so requests sent at once are all applied. CLIs and daemons before 2.38.2 use a single `control.json` and
the `control` counter instead, which both sides still understand. Turning the wallpaper on restarts every visualizer instance, by the stacking rule above. With
neither part on, the daemon stops. The switches last until the daemon exits.

The daemon watches the config file's directory (editors often save by renaming a new file over the old
one) and, 300ms after the last change to the file, re-reads the visualizer section. If it differs from the
running one, the visualizer restarts with it (or takes it live, as for a menu change, when only opacity or the
color pick changed); a file that no longer parses or a value that does not check
out keeps the running visualizer and its settings and sends a critical desktop notification. Other
sections are not applied live yet (see TODO.md).

`backdrop visualizer reload` checks the section, sends the daemon SIGHUP and waits for the reload to show in
`state.json` (`visualizer.generation`). The daemon re-reads only the visualizer section and restarts only the
visualizer. Daemons before 2.20.0 have no SIGHUP handler and would exit, so the CLI refuses to signal a daemon
whose state has no `version`.
