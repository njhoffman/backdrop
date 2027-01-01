<img src="share/icons/backdrop.svg" alt="" width="96" height="96" align="right">

# backdrop

Wallpaper and screensaver manager for X11. Collects images and videos from free sources (Pexels, with
more API-based sources planned) and your own folders, lets you rate them while they play, and displays
them through mpv with one IPC socket per monitor.

> **Status:** the display daemon, local import, Pexels search/download, rating, lists and stats work.
> More sources and screensaver playlists are planned. See [TODO.md](TODO.md) for the roadmap and
> [docs/specs/main.md](docs/specs/main.md) for the design.

## Features and roadmap

- Search and download from sources with a public API, picking the smallest file that still fills your monitor
- Never upscale: media smaller than the target monitor is not shown
- Rate the item on screen (keep 1-3 or skip); skipped files go to a trash that empties itself
- Per-video playback speed and per-item dimming, remembered for future plays
- Monitors attached, removed or resized while running are picked up automatically
- Automatic import of local wallpapers as approved items (`local-1.jpg`, `local-2.mp4`, ...)
- Synced lyrics as a visualizer instance through [sleeve](docs/specs/sleeve.md), alone or above GLava's bars (`engine: sleeve`, or the `lyrics` preset)
- Optional lighter display under system load: videos become images, then the wallpaper and visualizer stop until it falls (`load` in the config)
- Reversed and smoothed copies made on another machine over SSH (`offload.hosts`), seen and switched with
  `backdrop offload` on either machine
- A screensaver mode (`backdrop screensaver`) with its own visualizer preset, by key or after a period of inactivity
- Planned: screensaver playlists, from rated videos or stream links such as YouTube
- Music visualizers above the wallpaper on each monitor: GLava's bars and rings, synced lyrics and the song's cover
  through sleeve, and projectM (milkglass), placed and styled from the config, several at once, with built-in presets
- An automatic preset that follows the music, its lyrics and the cover or wallpaper (`backdrop visualizer auto`)
- A background of its own behind any preset: the wallpaper, the song's cover or the artist in several looks, or projectM
  (`backdrop visualizer background`)
- Random presets, GLava presets, lyric styles and backgrounds, each at once, per song or every few minutes (`backdrop
  visualizer random`), and a label naming what is shown (`backdrop visualizer label change`)
- Music relayed from the other machine over SSH, so its visualizers and lyrics follow what plays there (`audio_relay`)
- A rofi menu (`backdrop menu`) and a web interface (`backdrop web`) for rating, playing, the visualizer and the config
- Overlays from other programs (such as sleeve's lyrics) stacked above or below the visualizer, with the
  wallpaper's colors behind them reported for readable text

## Requirements

- Node.js 22.22.2, 24.15 or 26, or later in each (uses the built-in `node:sqlite`)
- X11 with `xwinwrap`, `mpv`, `xrandr` and `xdotool`; `ffprobe` for media dimensions; `yt-dlp` for stream links
- A Pexels API key for Pexels search
- For the visualizer: `glava` and a compositor such as picom; `sleeve` for lyrics and covers, `milkglass` (or
  projectMSDL) for projectM; `pactl` for `only_while_playing`, and `playerctl` for `audio_relay`
- For the menu: `rofi`

`backdrop doctor` checks all of these and names the feature each optional tool is for.

## Install

```bash
git clone git@github.com:njhoffman/backdrop.git
cd backdrop
npm install
npm link
backdrop doctor   # creates ~/.config/backdrop/config.yaml on first run, then checks the setup
man backdrop      # every command; man backdrop-config for every config key
```

`npm link` puts the man pages where `man` looks. With the binary linked by hand instead (say
`~/.local/bin/backdrop` to `src/index.js`), link them too:

```bash
mkdir -p ~/.local/share/man/man1 ~/.local/share/man/man5
ln -s "$PWD/share/man/man1/backdrop.1" ~/.local/share/man/man1/
ln -s "$PWD/share/man/man5/backdrop-config.5" ~/.local/share/man/man5/
```

## Usage

<!-- usage: written by npm run man from src/utils/helpText.js -->
```bash
backdrop daemon                               # Run the wallpaper and the visualizer until Ctrl-C
backdrop daemon --no-visualizer               # Run only the wallpaper, whatever visualizer.enabled says
backdrop start                                # One mpv wallpaper per monitor, and the visualizer, in the background
backdrop start --visualizer                   # Turn the visualizer on again after stop --visualizer
backdrop start -m DP-0                        # Wallpaper and visualizer on DP-0 again after stop -m DP-0
backdrop stop                                 # Stop the daemon and every process it started
backdrop stop --wallpaper                     # Keep the visualizer over the bare desktop
backdrop stop -m DP-0                         # Leave DP-0 to the desktop, the other monitors as they are
backdrop restart                              # Restart after an upgrade or a config change that needs it
backdrop restart --if-stale                   # Only when they run another version (just install runs this)
backdrop                                      # The same as backdrop status
backdrop status --json                        # The same as JSON for scripts
backdrop retry                                # Start every given-up wallpaper again now
backdrop retry DP-1                           # Only DP-1
backdrop retry --hung                         # Play the items dropped for hanging mpv again
backdrop span                                 # Whether it spans, and how many items are wide enough
backdrop span on                              # One wallpaper over every monitor
backdrop span reset                           # Back to display.span
backdrop restack                              # Put the overlays and the visualizer back above the wallpaper
backdrop current                              # The item under the pointer, with its tags, queries and path
backdrop current --line                       # One aligned line; tab-separated when piped
backdrop current -m HDMI-0 --json             # The item on HDMI-0 as JSON
backdrop history                              # The last 20 plays on every monitor
backdrop history -m DP-1 -n 50                # The last 50 on DP-1
backdrop next                                 # The next item on the monitor under the pointer
backdrop next --tag clouds                    # Jump to an item tagged clouds; later nexts keep the filter
backdrop next --where "brightness<0.3" "motion<0.005"  # Jump to something dark and slow
backdrop next --video-duration 2m             # Play videos about 2 minutes each, until --clear
backdrop next --clear                         # Drop the filters, order and durations earlier nexts left
backdrop prev                                 # Back to the item before, on the monitor under the pointer
backdrop speed 0.8                            # Play the video at 0.8 from now on
backdrop speed reset                          # Back to normal speed
backdrop dim 30                               # Darken the item under the pointer by 30
backdrop dim -10                              # A little lighter
backdrop web --open                           # Serve it and open it in the browser
backdrop web -p 8080                          # Serve it on port 8080
backdrop bounce on                            # Bounce the video under the pointer
backdrop bounce reset                         # Back to display.video_loop
backdrop copies                               # List the copies and what is wrong with any
backdrop copies --sync                        # Have the daemon make them right
backdrop import                               # Import library.import_dirs
backdrop import ~/Pictures/walls              # Import one folder
backdrop import ~/Downloads/clip.mp4          # Import one file
backdrop import --retry                       # Check files once unsupported, too small or failed again
backdrop remove --current                     # Delete the item playing under the pointer
backdrop remove 42                            # Delete item 42 (backdrop current shows the id)
backdrop purge --dry-run                      # List what would go
backdrop purge                                # Delete them
backdrop menu                                 # The menu for the item under the pointer
backdrop menu --tag look:night                # Set the filter as next does, then open it
backdrop menu visualizer                      # The visualizer menu
backdrop rescan                               # Fill in what is missing: frame rates, fingerprints, looks
backdrop rescan --all                         # Check every file again
backdrop mode                                 # Toggle between videos and images
backdrop mode image -m HDMI-0                 # Images on HDMI-0
backdrop tags                                 # The 50 most used tags
backdrop tags cl                              # Tags starting with cl
backdrop tags look:                           # The named looks: dark, quiet, symmetric and your own (library.looks)
backdrop tags --kind video --limit 0          # Every tag of the videos
backdrop playlist --tag look:quiet look:cool  # Play what is dark and plain, in cool colors
backdrop playlist --where "dark blue + dark green>30%" --save "deep forest"  # Save a playlist of pictures with much dark blue and green
backdrop playlist "deep forest"               # Play it
backdrop playlist                             # Show the filter and the saved playlists
backdrop playlist --clear                     # Play everything eligible again
backdrop keep 3                               # Rate the item under the pointer 3
backdrop keep 2 --next                        # Rate it 2, then play the next item
backdrop skip                                 # Trash the item under the pointer
backdrop skip --line                          # Show the new item as one line
backdrop undo                                 # Undo the last keep or skip
backdrop undo --discard                       # Drop a rating that can no longer be restored
backdrop go-next                              # Move on after rating the item under the pointer
backdrop search-images 'stormy sky'           # Save images Pexels finds for stormy sky
backdrop search-images clouds --color blue    # Only blue ones
backdrop search-videos 'ocean waves'          # Save videos Pexels finds for ocean waves
backdrop search-videos stormy --max-pages 2   # Read two pages at most
backdrop download --total 10 --type videos    # Download ten videos
backdrop download --query stormy --tag clouds # Only media the stormy search found, tagged clouds
backdrop download --upgrade                   # Fetch downloads smaller than the monitors again, larger
backdrop pending                              # Everything waiting
backdrop pending --type videos --number 20    # The first 20 videos
backdrop list-images --rated landscape        # Kept landscape images
backdrop list-images --tag look:symmetric     # Images with the same left and right sides
backdrop list-images --interactive            # Browse and rate them
backdrop list-images --line | fzf --delimiter '\t'  # One line per item, for fzf
backdrop list-videos --tag clouds             # Videos tagged clouds
backdrop list-videos --tag look:calm --where "blue>30%"  # Videos that hardly move, more than 30% of the picture blue
backdrop list-videos --playlist ~/walls.m3u   # Write the matching files as an M3U playlist
backdrop list-videos --header | fzf --header-lines=1  # With column names, for fzf
backdrop stats                                # The totals
backdrop stats --json                         # As JSON
backdrop completion zsh > "${fpath[1]}/_backdrop"  # Install it for zsh, then restart zsh
source <(backdrop completion bash)            # Load it in bash
backdrop sync                                 # Sync with sync.peer now
backdrop sync --peer charon                   # Sync with charon, whatever sync.peer says
backdrop sync status                          # When it last synced, and what came and went
backdrop visualizer preset                    # List the presets, the active one starred
backdrop visualizer preset lyrics-veil        # Switch to lyrics-veil
backdrop visualizer preset lyrics-stage -m HDMI-0  # Show lyrics-stage on HDMI-0 alone
backdrop visualizer background cover-swirl    # The song's cover, turning, behind every preset
backdrop visualizer random styles song        # Other lyric styles with every song
backdrop screensaver                          # Toggle it
backdrop screensaver status                   # Whether it is on
backdrop audio                                # Which machine plays, and the relay
backdrop audio --follow                       # Print it again on each change
backdrop audio hold client                    # Show the other machine's music while both play
backdrop audio hold server                    # Stop relaying the other machine's music
backdrop audio hold auto                      # Let the music decide again
backdrop offload                              # The workers here and the hosts this machine sends to
backdrop offload accept off                   # Take no more jobs from other machines
backdrop offload stop --host minerva          # End the workers on minerva
backdrop encodes                              # What waits and when it starts
backdrop encodes force smooth                 # Smooth everything waiting now
backdrop encodes gate bounce --idle-load 0.3  # Reverse when the load per CPU stays under 0.3
backdrop doctor                               # Run the checks
backdrop doctor --visualizer                  # Also start every visualizer and preset briefly
backdrop doctor --fix                         # Put misplaced and stray library files right
backdrop systemd > ~/.config/systemd/user/backdrop.service  # Install the daemon's unit
backdrop systemd --web > ~/.config/systemd/user/backdrop-web.service  # The web interface's unit
```
<!-- usage end -->

Shell completion for zsh and bash (commands, options, monitor names from the running daemon, preset names, and fixed values
such as modes and types):

```bash
backdrop completion zsh > "${fpath[1]}/_backdrop"  # then restart zsh; or in ~/.zshrc after compinit:
source <(backdrop completion zsh)
backdrop completion bash > ~/.local/share/bash-completion/completions/backdrop  # or in ~/.bashrc:
source <(backdrop completion bash)
```

To run the daemon as a systemd user service instead of from i3, see
[GETTING_STARTED.md](GETTING_STARTED.md#start-automatically-with-i3) and `backdrop systemd`.

`--json` on `status`, `current`, the lists and the commands that switch what plays prints one JSON document
on stdout, with every other message on stderr; the fields are in [docs/specs/json.md](docs/specs/json.md).

Regenerate it after upgrading so new commands and options are included.

`remove --current` accepts `--monitor <name>`. Removal drops the file from all running monitor playlists,
deletes its library copy and database record, and preserves its import record so an unchanged original
is not imported again. It works by ID when the daemon is stopped, too.

Commands that switch what plays (`next`, `prev`, `skip`, `go-next`, `keep --next`, `mode`) print the item the
target monitor now plays and send a desktop notification through `notify-send` (duration and frame rate for
videos, rating, monitor, tags); `display.notify: all` has the daemon notify on every change, including automatic
advances, and `off` disables it. `keep` and `undo` print the rated item with its new rating. Undo skips items whose file was purged from
trash; when the latest rating cannot be restored for another reason (a file moved or deleted by hand), the
error suggests `undo --discard`, which drops it from undo history and leaves the item as it is. `--line` (also on
`current`, `list-images` and `list-videos`) prints one line per item instead: id, kind, resolution, running time,
frame rate, orientation, rating, source, speed/dim and path. On a terminal the columns are styled and aligned;
piped, they are tab-separated and plain, keeping colors only with `FORCE_COLOR` (for `fzf --ansi`).

`next`, `skip`, `go-next` and `keep --next` play the next item of the shuffled playlist, which is reshuffled on
every pass, so the order is random without repeats; automatic advances follow it too. Images change every
`display.image_duration` seconds; videos loop for about `display.video_duration` (2 minutes): short ones loop
as many whole times as fit, longer ones stop at the limit, and 0 loops each video forever.
Slowed videos (`backdrop speed 0.5`) show fewer frames a second and can stutter. With `display.smooth: true` and
[rife-ncnn-vulkan](https://github.com/nihui/rife-ncnn-vulkan) installed (`display.smooth_rife`, its `rife-v4.6`
model folder beside it), the daemon makes 30 fps copies (`display.smooth_fps`) of those that show fewer than 20 frames a second (`display.smooth_below`) in the background on the GPU; until a copy is ready,
mpv blends frames. Each copy takes a while (about one frame a second on integrated graphics), so the first ones
appear after minutes; `doctor` shows how many are done. The copies are kept within `display.smooth_cache_gb`
(10 by default), deleting those of the lowest-rated videos first; while the cache is full, only the videos playing
and next get new copies. A copy never plays below the original's resolution: one made for a smaller monitor plays
only where it covers the screen, and the daemon makes a larger one when a larger monitor appears.

`download --upgrade` has the daemon make an upgraded video's reversed and smoothed copies again at the new size,
first in line. `backdrop copies` checks every copy against its video and the monitors (no longer wanted, which
includes the copies of a replaced file, too small, or with no size recorded yet) and `backdrop copies --sync` has the daemon delete those
and make the wanted ones again; the daemon does the same on start.

With `display.video_loop: bounce` (or `backdrop bounce on` for one video, also in the menu's speed panel) a video
plays backwards to its start at its end and then forwards again. The daemon makes a reversed copy in
`~/.cache/backdrop/bounce` in the background, with VAAPI where the GPU has it, the first time the video plays (and
for the next one in the playlist); a video that is playing when its copy is ready switches to the bounce where it
would loop anyway. A copy takes about as much disk as the video again, so the cache is kept within
`display.bounce_cache_gb` (10 by default): copies of the lowest-rated videos go first, the newest of them first, so
a steady set stays from one pass of the playlist to the next. `doctor` shows its size and the encodes per day.

The daemon samples each mpv's CPU use every 30 seconds. `status` shows each monitor's recent average and
decoder (`vaapi` or another hardware API, or `software`), `current` the playing item's average, and `stats` a
"Playback cost" section by kind, size and decoder with the most expensive items. CPU is a percentage of one
core, as in `top`. Videos above 1080p that mpv decodes in software are logged as a warning, since they can
take several cores.

If a monitor named in `display.monitors` is not connected, the daemon starts on the others (or on none)
and picks it up when it appears; downloads are sized for the connected ones.

Media is tagged with words from its file name (local imports), its source page and description. Tags show
under each item and filter lists with `--tag`; `--keywords` matches them too. `backdrop tags` lists them with how
many items carry each, and `backdrop playlist --tag ocean` keeps the wallpaper to matching items until `--clear`;
a monitor the filter leaves nothing for (too small, or the wrong mode) plays everything and says so.

Every item is measured as it comes in, and `--where` filters by that: by a measure (`brightness`, `contrast`, `dark`, `color`,
`detail`, `symmetry`, and for videos `motion`, `jerk` and `flashes`) or by how much of the picture a color covers:

```bash
backdrop playlist --where "dark blue + dark green>30%" "motion<0.005" --save "deep forest"
backdrop playlist "deep forest"     # play it; later downloads that match join it
backdrop next --where "pastel" "brightness>0.5"
```

Common combinations have a name, a look, which is a tag: `dark`, `bright`, `soft`, `stark`, `quiet` (easy behind windows), `plain`, `busy`, `symmetric`, `gray`,
`colorful`, `warm`, `cool`, `night`, `earthy`, `muted`, `jewel`, and for videos `calm`, `smooth`, `lively`, `jerky` and `flashing`. Make your own in the config,
or on the web Library page from the conditions set there:

```yaml
library:
  looks:
    deep-forest: [dark green + jewel green>25%, motion<0.005]
```

```bash
backdrop playlist --tag look:quiet look:cool
backdrop next --tag look:deep-forest
backdrop tags look:                 # every look with how many items have it
```

Colors combine a tone (`dark`, `jewel`, `muted`, `earth`, `pastel`, `neon`) with a hue (`red`, `orange`, `yellow`, `lime`, `green`,
`teal`, `blue`, `violet`, `pink`, `brown`, `warm`, `cool`) and add up with `+`; `black`, `gray` and `white` stand alone. The web Library page has sliders
and color buttons for the same, saves playlists, and shows each item's numbers.

`--query`, `--tag` and `--keywords` work the same on `pending`, `download` (and `--upgrade`), the lists and
`next` (`--where` on the lists and `next`, since only downloaded items are measured). `--query` takes one or more saved search queries, each quoted, and matches them exactly apart from
case; an item any of them found qualifies. `--tag` and `--keywords` require every word. A query no search
used is an error that names the closest saved queries. `next` with filters moves one matching entry of the
current playlist up to play next (any still ahead in this pass by default, or the next in playlist order with
`--no-random` or `display.order: shuffle`) and then plays the playlist as
usual; it says so when only the other mode has matches. The filters, and `--random`/`--no-random`, given to
`next` or `menu` stay in effect for every later `next` and for the advance after `keep --next`, `skip` and
`go-next`, until `next --clear` or the daemon restarts; new filters replace the old ones as a set.
`backdrop status` shows them. The daemon's own advance through the playlist ignores them.
`--image-duration` and `--video-duration` on `next` or `menu` override `display.image_duration` and
`display.video_duration` the same way, and the daemon applies them at once to what is playing.

`keep`, `skip` and `go-next` accept `--monitor <name>`. Rating an imported item changes its current rating
and preserves undo history. Keep moves new downloads from the inbox into the library; this refreshes
affected playlists and restarts the moved file. Re-rating a file already in the library keeps it playing.

Search and download choose the smallest variant that fits all configured monitors, then probe and hash
downloads before adding them to playback. A download identical to one you already have is recorded as a
duplicate, never fetched again, and its search queries are added to the original. After attaching a larger monitor, `download --upgrade` replaces
kept or new downloads that are now too small, keeping their ratings, speed and dim. For use without X, pass `--resolution 1920x1080`. Lists are plain
text by default; `--rated [orientation]`, `--no-local`, `--query`, `--keywords`, `--tag`, `--source` and `--number` filter them.
Searches save no video shorter than `library.min_duration` (5 s by default, 0 for any length) and downloads skip
them, checking the downloaded file's length too; imports are not checked.
See [the source contract and Pexels behavior](docs/specs/sources.md) for adapter details.

i3 example:

```
exec --no-startup-id backdrop daemon
bindsym $mod+w exec --no-startup-id backdrop mode
bindsym $mod+bracketright exec --no-startup-id backdrop next
bindsym $mod+bracketleft exec --no-startup-id backdrop prev
bindsym $mod+minus exec --no-startup-id backdrop speed -0.1
bindsym $mod+equal exec --no-startup-id backdrop speed +0.1
bindsym $mod+b exec --no-startup-id backdrop menu  # rofi: rate, navigate, speed, dim, mode; Tab picks the monitor (b there turns it off)
```

## Configuration

`~/.config/backdrop/config.yaml`; see [config.example.yaml](config.example.yaml) and
[docs/specs/config.md](docs/specs/config.md), or `man backdrop-config`. Data lives under `~/.local/share/backdrop`
(unreviewed downloads in its `inbox`), copies and thumbnails under `~/.cache/backdrop`, and mpv sockets under
`$XDG_RUNTIME_DIR/backdrop`.

## Development

```bash
npm test
npm run man   # after adding a command, option or config key: the tests check share/man is current
```

## License

MIT
