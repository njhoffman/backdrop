// The words of backdrop's help that the command tree in src/index.js cannot give: each command's line-1 summary (also
// its entry in the top-level Commands list, its completion description and its man page line), a longer description,
// usage forms and sub-action words where the operands alone do not show them, examples and see also. --help
// (src/utils/help.js), the man page (src/utils/manpage.js), README's usage and the completions all read this.
// help-format v1: a summary is one sentence of at most 70 characters with no final period.

export const PROGRAM_HELP = {
  summary: 'Wallpapers and a screensaver on mpv, fed from free sources',
  description: `Collects images and videos from API-based sources (Pexels first) and local folders into a library, and
shows them as the X11 wallpaper through one mpv per monitor. A daemon owns those processes, follows monitor hotplug
and the load, and runs GLava, sleeve or projectM visualizers above the wallpaper. Items are rated as they play: keep
moves one into the library, skip moves it to the trash, undo puts it back.

Run without a command, backdrop shows the status.`,
  usage: ['backdrop [COMMAND] [switches]'],
  examples: [
    ['backdrop start', 'Start the daemon: one mpv wallpaper per monitor, in the background'],
    ['backdrop playlist --tag look:quiet look:cool', 'Play only what is dark and plain, in cool colors'],
    ['backdrop keep 3 --next', 'Rate the item under the pointer 3, then play the next one'],
    ['backdrop menu', 'The rofi menu for the item under the pointer'],
    ['backdrop doctor', 'Check tools, X, the config, the daemon and the library']
  ]
};

const MONITOR_NOTE = 'The target is the monitor under the pointer unless --monitor names one.';

export const COMMAND_HELP = {
  daemon: {
    summary: 'Run the display daemon in the foreground',
    description: `What backdrop start runs in the background, and what a systemd unit runs (backdrop systemd). It
keeps one xwinwrap and mpv per monitor and the visualizer, and logs its version at startup.`,
    examples: [
      ['backdrop daemon', 'Run the wallpaper and the visualizer until Ctrl-C'],
      ['backdrop daemon --no-visualizer', 'Run only the wallpaper, whatever visualizer.enabled says']
    ],
    seeAlso: ['backdrop start', 'backdrop systemd']
  },
  start: {
    summary: 'Start the daemon in the background, or turn one part of it on',
    description: `Without switches, starts the daemon when none runs. With --wallpaper or --visualizer, turns that
part on in the running daemon, or starts the daemon with only that part. With -m, turns backdrop on again on a
monitor stop -m turned it off on.`,
    examples: [
      ['backdrop start', 'One mpv wallpaper per monitor, and the visualizer, in the background'],
      ['backdrop start --visualizer', 'Turn the visualizer on again after stop --visualizer'],
      ['backdrop start -m DP-0', 'Wallpaper and visualizer on DP-0 again after stop -m DP-0']
    ],
    seeAlso: ['backdrop stop', 'backdrop restart', 'backdrop status']
  },
  stop: {
    summary: 'Stop the daemon, or turn one part of it off',
    description: `With --wallpaper or --visualizer, the daemon keeps running with the other part. With -m, backdrop is
off on that monitor alone, wallpaper and visualizer, through the screensaver too, until start -m or a stop of the
daemon (restart keeps it). A daemon still starting is stopped once its start is done.`,
    examples: [
      ['backdrop stop', 'Stop the daemon and every process it started'],
      ['backdrop stop --wallpaper', 'Keep the visualizer over the bare desktop'],
      ['backdrop stop -m DP-0', 'Leave DP-0 to the desktop, the other monitors as they are']
    ],
    seeAlso: ['backdrop start', 'backdrop restart']
  },
  restart: {
    summary: 'Restart the daemon and backdrop web on this version',
    description: `Keeps what was on: the parts running, the presets in force, the monitors turned off and a running web
interface.`,
    examples: [
      ['backdrop restart', 'Restart after an upgrade or a config change that needs it'],
      ['backdrop restart --if-stale', 'Only when they run another version (just install runs this)']
    ],
    seeAlso: ['backdrop start', 'backdrop stop']
  },
  status: {
    summary: 'Show the mode and what each monitor is playing',
    description: `Also the daemon's parts, the screensaver, the visualizer preset and its instances, mpv's recent CPU
use and decoder per monitor, encodes, offload and the web address.`,
    examples: [
      ['backdrop', 'The same as backdrop status'],
      ['backdrop status --json', 'The same as JSON for scripts']
    ],
    seeAlso: ['backdrop current', 'backdrop doctor']
  },
  history: {
    summary: 'Show what the monitors played lately, newest first',
    description: `Each item a monitor showed, with when it began, how long it stayed and its rating. The menu's history page
(r in the menu's playlist page) and the web Library's played sort play one again.`,
    examples: [
      ['backdrop history', 'The last 20 plays on every monitor'],
      ['backdrop history -m DP-1 -n 50', 'The last 50 on DP-1']
    ],
    seeAlso: ['backdrop current', 'backdrop stats']
  },
  span: {
    summary: 'One wallpaper over every monitor, for panoramas',
    description: `Plays one wallpaper over the monitors' bounding box instead of one on each: only items about as wide for
their height as the monitors together (at least 85% of it) and at least as wide as the widest monitor, so a panorama or a
side-by-side video fills them. It waits, a wallpaper on each monitor meanwhile, until there are two monitors and
something wide enough in the mode shown. While it spans, per-monitor wallpaper presets and backdrop stop -m wait; the
visualizers stay on their monitors. Remembered until reset, which follows display.span again.`,
    usage: ['backdrop span [on | off | toggle | reset] [switches]'],
    arguments: [
      ['on | off', 'Span the monitors, or a wallpaper on each'],
      ['toggle', 'The other of the two'],
      ['reset', 'Follow display.span again']
    ],
    examples: [
      ['backdrop span', 'Whether it spans, and how many items are wide enough'],
      ['backdrop span on', 'One wallpaper over every monitor'],
      ['backdrop span reset', 'Back to display.span']
    ],
    seeAlso: ['backdrop mode', 'backdrop status']
  },
  retry: {
    summary: 'Try a wallpaper given up after failing again and again now',
    description: `A monitor whose mpv keeps exiting is given up and tried again by itself after a while; status shows when.
This tries it now. An item mpv stopped answering on twice is left out of every playlist, across restarts, until
its file changes; --hung plays such items again.`,
    arguments: [
      ['MONITOR', 'The monitor to try (default: every one given up)']
    ],
    examples: [
      ['backdrop retry', 'Start every given-up wallpaper again now'],
      ['backdrop retry DP-1', 'Only DP-1'],
      ['backdrop retry --hung', 'Play the items dropped for hanging mpv again']
    ],
    seeAlso: ['backdrop status', 'backdrop doctor']
  },
  restack: {
    summary: 'Stack overlay windows and the visualizer above the wallpaper',
    description: `Finds windows marked _BACKDROP_OVERLAY and stacks them and the visualizer above the wallpaper again.
Overlay programs run this; the daemon does it by itself as windows map.`,
    examples: [['backdrop restack', 'Put the overlays and the visualizer back above the wallpaper']],
    seeAlso: ['backdrop visualizer']
  },
  current: {
    summary: 'Show the item playing on a monitor',
    description: MONITOR_NOTE,
    examples: [
      ['backdrop current', 'The item under the pointer, with its tags, queries and path'],
      ['backdrop current --line', 'One aligned line; tab-separated when piped'],
      ['backdrop current -m HDMI-0 --json', 'The item on HDMI-0 as JSON']
    ],
    seeAlso: ['backdrop status', 'backdrop next']
  },
  next: {
    summary: 'Play the next item and show it',
    description: `${MONITOR_NOTE} Filters, order and durations given stay in effect for later next, keep --next, skip
and go-next until --clear or a daemon restart.`,
    examples: [
      ['backdrop next', 'The next item on the monitor under the pointer'],
      ['backdrop next --tag clouds', 'Jump to an item tagged clouds; later nexts keep the filter'],
      ['backdrop next --where "brightness<0.3" "motion<0.005"', 'Jump to something dark and slow'],
      ['backdrop next --video-duration 2m', 'Play videos about 2 minutes each, until --clear'],
      ['backdrop next --clear', 'Drop the filters, order and durations earlier nexts left']
    ],
    seeAlso: ['backdrop prev', 'backdrop playlist', 'backdrop go-next']
  },
  prev: {
    summary: 'Play the previous item and show it',
    description: MONITOR_NOTE,
    examples: [['backdrop prev', 'Back to the item before, on the monitor under the pointer']],
    seeAlso: ['backdrop next']
  },
  speed: {
    summary: 'Set the playing video\'s speed and remember it',
    description: `${MONITOR_NOTE} The speed is kept for that video wherever it plays.`,
    arguments: [
      ['VALUE', 'A speed from 0.01 to 100 (0.8), a step (+0.1, -0.1), or reset']
    ],
    examples: [
      ['backdrop speed 0.8', 'Play the video at 0.8 from now on'],
      ['backdrop speed reset', 'Back to normal speed']
    ],
    seeAlso: ['backdrop dim', 'backdrop bounce']
  },
  dim: {
    summary: 'Darken the playing item and remember it',
    description: `${MONITOR_NOTE} The amount is kept for that item on this machine.`,
    arguments: [
      ['VALUE', 'An amount from 0 to 100 (30), a step (+10, -10), or reset']
    ],
    examples: [
      ['backdrop dim 30', 'Darken the item under the pointer by 30'],
      ['backdrop dim -10', 'A little lighter']
    ],
    seeAlso: ['backdrop speed']
  },
  web: {
    summary: 'Serve the web interface on 127.0.0.1 until Ctrl-C',
    description: `Prints its address. The pages show the library, the visualizer, the config and the status, and call
the same services as the CLI and the menu (docs/specs/web.md).`,
    examples: [
      ['backdrop web --open', 'Serve it and open it in the browser'],
      ['backdrop web -p 8080', 'Serve it on port 8080']
    ],
    seeAlso: ['backdrop systemd']
  },
  bounce: {
    summary: 'Play the video backwards at its end and forwards again',
    description: `${MONITOR_NOTE} Remembered for that video. The daemon makes the reversed copy the first time it plays.`,
    usage: ['backdrop bounce on | off | toggle | reset [switches]'],
    arguments: [
      ['on | off', 'Bounce this video, or loop it plainly'],
      ['toggle', 'The other of the two'],
      ['reset', 'Follow display.video_loop again']
    ],
    examples: [
      ['backdrop bounce on', 'Bounce the video under the pointer'],
      ['backdrop bounce reset', 'Back to display.video_loop']
    ],
    seeAlso: ['backdrop copies', 'backdrop encodes', 'backdrop speed']
  },
  copies: {
    summary: 'Check the reversed and smoothed copies of videos',
    description: `Compares the copies made for bounce and smoothing with their videos and the monitors. --sync has the
daemon delete stale, unwanted and too-small copies and make the wanted ones again.`,
    examples: [
      ['backdrop copies', 'List the copies and what is wrong with any'],
      ['backdrop copies --sync', 'Have the daemon make them right']
    ],
    seeAlso: ['backdrop encodes', 'backdrop bounce']
  },
  import: {
    summary: 'Copy local media into the library',
    description: `Imports from the folders and files given, or from library.import_dirs. The daemon also imports on every
start and, with library.watch_imports, when a folder changes. Files already imported and unchanged are skipped. A
folder that cannot be read is skipped; a linked folder is followed once, never one holding the import folder.
The file of an item purged from the trash comes back when the item is kept again. An item you skipped stays skipped,
also when you name its file.`,
    examples: [
      ['backdrop import', 'Import library.import_dirs'],
      ['backdrop import ~/Pictures/walls', 'Import one folder'],
      ['backdrop import ~/Downloads/clip.mp4', 'Import one file'],
      ['backdrop import --retry', 'Check files once unsupported, too small or failed again']
    ],
    seeAlso: ['backdrop rescan', 'backdrop remove']
  },
  remove: {
    summary: 'Delete a library item and its file for good',
    description: 'The original of an imported file is kept; only the library\'s copy goes. An item from a source stays known as skipped, with no file, so a later search does not offer it again.',
    examples: [
      ['backdrop remove --current', 'Delete the item playing under the pointer'],
      ['backdrop remove 42', 'Delete item 42 (backdrop current shows the id)']
    ],
    seeAlso: ['backdrop skip', 'backdrop purge']
  },
  purge: {
    summary: 'Delete trash files skipped more than library.trash_days ago',
    description: 'The daemon also purges once a day.',
    examples: [
      ['backdrop purge --dry-run', 'List what would go'],
      ['backdrop purge', 'Delete them']
    ],
    seeAlso: ['backdrop skip', 'backdrop remove']
  },
  menu: {
    summary: 'Open a rofi menu for the item under the pointer',
    description: `Rate, navigate, adjust and switch the item, with keys: n 1 2 3 v / p s u m d, and q to close. t makes
one of the most used tags the playlist. The filter switches set the filter as next does. menu visualizer, or z in
the menu, opens the visualizer menu: load and save presets, each instance's look, show and hide.`,
    usage: ['backdrop menu [main | visualizer] [switches]'],
    arguments: [
      ['main', 'The item menu (the default)'],
      ['visualizer', 'Only the visualizer menu']
    ],
    examples: [
      ['backdrop menu', 'The menu for the item under the pointer'],
      ['backdrop menu --tag look:night', 'Set the filter as next does, then open it'],
      ['backdrop menu visualizer', 'The visualizer menu']
    ],
    seeAlso: ['backdrop next', 'backdrop keep', 'backdrop visualizer']
  },
  rescan: {
    summary: 'Probe library files again',
    description: `Fills in missing video frame rates, or with --all checks every file's kind, size, duration and frame rate again.
Then fingerprints items that have none, by which backdrop doctor lists the ones that look the same, and measures how
light, colorful, detailed and moving they are, which gives them their looks, tags such as look:dark (backdrop tags look:).`,
    examples: [
      ['backdrop rescan', 'Fill in what is missing: frame rates, fingerprints, looks'],
      ['backdrop rescan --all', 'Check every file again']
    ],
    seeAlso: ['backdrop import']
  },
  mode: {
    summary: 'Switch between video and image wallpapers',
    description: MONITOR_NOTE,
    usage: ['backdrop mode [video | image | toggle] [switches]'],
    arguments: [
      ['video | image', 'Play that kind'],
      ['toggle', 'The other kind (the default)']
    ],
    examples: [
      ['backdrop mode', 'Toggle between videos and images'],
      ['backdrop mode image -m HDMI-0', 'Images on HDMI-0']
    ],
    seeAlso: ['backdrop status']
  },
  tags: {
    summary: 'List the tags of downloaded items, most used first',
    description: 'With how many items carry each: by default the new and kept ones that can play.',
    examples: [
      ['backdrop tags', 'The 50 most used tags'],
      ['backdrop tags cl', 'Tags starting with cl'],
      ['backdrop tags look:', 'The named looks: dark, quiet, symmetric and your own (library.looks)'],
      ['backdrop tags --kind video --limit 0', 'Every tag of the videos']
    ],
    seeAlso: ['backdrop playlist', 'backdrop next']
  },
  playlist: {
    summary: 'Play only the items matching a filter, or a saved playlist',
    description: `Until --clear; a monitor the filter leaves empty plays everything. Without switches, shows the filter and the
saved playlists, which are filters too: what is downloaded later and matches joins them.
CONDITION compares a measure of the item, or how much of the picture a color covers, with a number (0.3 or 30%):
NAME<N, <=, >, >=, or NAME=N..N for a range. The measures: brightness, contrast, dark, color, detail, symmetry, and for
videos motion, jerk and flashes. The colors, which combine (dark blue) and add up (dark blue + dark green): red, orange, yellow,
lime, green, teal, blue, violet, pink, brown, warm, cool, black, gray, white, dark, jewel, muted, earth, pastel and
neon; without a number, at least 20%.`,
    usage: ['backdrop playlist [NAME]', 'backdrop playlist [filters] [--save=NAME [--replace]]', 'backdrop playlist --clear | --remove=NAME'],
    arguments: [['NAME', 'A saved playlist (display.wallpapers in the config)']],
    examples: [
      ['backdrop playlist --tag look:quiet look:cool', 'Play what is dark and plain, in cool colors'],
      ['backdrop playlist --where "dark blue + dark green>30%" --save "deep forest"', 'Save a playlist of pictures with much dark blue and green'],
      ['backdrop playlist "deep forest"', 'Play it'],
      ['backdrop playlist', 'Show the filter and the saved playlists'],
      ['backdrop playlist --clear', 'Play everything eligible again']
    ],
    seeAlso: ['backdrop tags', 'backdrop next']
  },
  keep: {
    summary: 'Keep the current item with a rating from 1 to 3',
    description: `${MONITOR_NOTE} A new item moves from the inbox into the library.`,
    arguments: [['RATING', '1, 2 or 3 (default: 1)']],
    examples: [
      ['backdrop keep 3', 'Rate the item under the pointer 3'],
      ['backdrop keep 2 --next', 'Rate it 2, then play the next item']
    ],
    seeAlso: ['backdrop skip', 'backdrop undo', 'backdrop go-next']
  },
  skip: {
    summary: 'Move the current item to the trash and play the next',
    description: `${MONITOR_NOTE} Every monitor playing the item moves on. backdrop undo brings it back.`,
    examples: [
      ['backdrop skip', 'Trash the item under the pointer'],
      ['backdrop skip --line', 'Show the new item as one line']
    ],
    seeAlso: ['backdrop keep', 'backdrop undo', 'backdrop purge']
  },
  undo: {
    summary: 'Undo the latest rating and put its file back',
    description: 'Works across invocations: the ratings and file moves are kept in the database.',
    examples: [
      ['backdrop undo', 'Undo the last keep or skip'],
      ['backdrop undo --discard', 'Drop a rating that can no longer be restored']
    ],
    seeAlso: ['backdrop keep', 'backdrop skip']
  },
  'go-next': {
    summary: 'Play the next item once the current one has a rating',
    description: `${MONITOR_NOTE} Refuses while the item is unrated, so nothing new goes by unjudged.`,
    examples: [['backdrop go-next', 'Move on after rating the item under the pointer']],
    seeAlso: ['backdrop next', 'backdrop keep']
  },
  'search-images': {
    summary: 'Search a source for images and save them for download',
    description: 'Needs the source\'s API key (PEXELS_API for Pexels). backdrop download fetches what was saved.',
    arguments: [['QUERY', 'Search keywords; quote several words']],
    examples: [
      ['backdrop search-images \'stormy sky\'', 'Save images Pexels finds for stormy sky'],
      ['backdrop search-images clouds --color blue', 'Only blue ones']
    ],
    seeAlso: ['backdrop search-videos', 'backdrop pending', 'backdrop download']
  },
  'search-videos': {
    summary: 'Search a source for videos and save them for download',
    description: 'Needs the source\'s API key (PEXELS_API for Pexels). backdrop download fetches what was saved.',
    arguments: [['QUERY', 'Search keywords; quote several words']],
    examples: [
      ['backdrop search-videos \'ocean waves\'', 'Save videos Pexels finds for ocean waves'],
      ['backdrop search-videos stormy --max-pages 2', 'Read two pages at most']
    ],
    seeAlso: ['backdrop search-images', 'backdrop pending', 'backdrop download']
  },
  download: {
    summary: 'Download saved media into the review inbox',
    description: 'Picks the variant that fits the monitors; never smaller unless display.allow_upscale is set.',
    examples: [
      ['backdrop download --total 10 --type videos', 'Download ten videos'],
      ['backdrop download --query stormy --tag clouds', 'Only media the stormy search found, tagged clouds'],
      ['backdrop download --upgrade', 'Fetch downloads smaller than the monitors again, larger']
    ],
    seeAlso: ['backdrop pending', 'backdrop search-videos']
  },
  pending: {
    summary: 'List media saved by searches and not yet downloaded',
    description: 'With their queries and the size each would download at.',
    examples: [
      ['backdrop pending', 'Everything waiting'],
      ['backdrop pending --type videos --number 20', 'The first 20 videos']
    ],
    seeAlso: ['backdrop download']
  },
  'list-images': {
    summary: 'List downloaded images and their ratings',
    examples: [
      ['backdrop list-images --rated landscape', 'Kept landscape images'],
      ['backdrop list-images --tag look:symmetric', 'Images with the same left and right sides'],
      ['backdrop list-images --interactive', 'Browse and rate them'],
      ['backdrop list-images --line | fzf --delimiter \'\\t\'', 'One line per item, for fzf']
    ],
    seeAlso: ['backdrop list-videos', 'backdrop tags']
  },
  'list-videos': {
    summary: 'List downloaded videos and their ratings',
    examples: [
      ['backdrop list-videos --tag clouds', 'Videos tagged clouds'],
      ['backdrop list-videos --tag look:calm --where "blue>30%"', 'Videos that hardly move, more than 30% of the picture blue'],
      ['backdrop list-videos --playlist ~/walls.m3u', 'Write the matching files as an M3U playlist'],
      ['backdrop list-videos --header | fzf --header-lines=1', 'With column names, for fzf']
    ],
    seeAlso: ['backdrop list-images', 'backdrop tags']
  },
  stats: {
    summary: 'Show library totals and the last API quota seen',
    description: 'Library, ratings, resolutions, sources, searches, storage and quota. Works offline.',
    examples: [
      ['backdrop stats', 'The totals'],
      ['backdrop stats --json', 'As JSON']
    ],
    seeAlso: ['backdrop status']
  },
  completion: {
    summary: 'Print a shell completion script',
    description: 'Completes commands, switches, monitors, presets, tags and saved queries. Print it again after an upgrade.',
    usage: ['backdrop completion zsh | bash'],
    arguments: [['zsh | bash', 'The shell to complete for']],
    examples: [
      ['backdrop completion zsh > "${fpath[1]}/_backdrop"', 'Install it for zsh, then restart zsh'],
      ['source <(backdrop completion bash)', 'Load it in bash']
    ],
    seeAlso: ['backdrop systemd']
  },
  visualizer: {
    summary: 'Switch, reload and check the visualizer presets',
    description: `Live changes to the running daemon's visualizer. A preset switched to stays until the daemon restarts or
--clear; with -m it shows on that monitor alone, the others keeping theirs, and the screensaver shows its own
everywhere until it ends. auto picks the preset from the music and the wallpaper (docs/specs/visualizer.md); random
picks another of the presets (with -m, for that monitor alone, until a preset is picked there), of GLava's presets or of the lyric text's styles, one
of them at a time; random from says which presets. shots shows each preset without a
screenshot in turn and takes it, so it needs music playing and a monitor with no windows on it, about 35 seconds each.`,
    usage: [
      'backdrop visualizer reload [--check]',
      'backdrop visualizer preset [NAME | --next | --previous | --clear] [-m MONITOR]',
      'backdrop visualizer check',
      'backdrop visualizer auto [on | off | toggle]',
      'backdrop visualizer prefer [cover | wallpaper | toggle]',
      'backdrop visualizer random [WHAT] [now | off | song | MINUTES]',
      'backdrop visualizer random presets [now | off | song | MINUTES] [-m MONITOR]',
      'backdrop visualizer random from [shown | lyrics | visualizer | all]',
      'backdrop visualizer rate VALUE [PRESET | glava:NAME | style:NAME] [-m MONITOR]',
      'backdrop visualizer label [off | change | always]',
      'backdrop visualizer veil [off | light | medium | strong]',
      'backdrop visualizer shots [NAME | --all] [--settle=SECONDS] [-m MONITOR]',
      'backdrop visualizer projectm [ACTION]',
      'backdrop visualizer import FILE [AS] [--replace]',
      'backdrop visualizer try [FILE | --clear]'
    ],
    commands: [
      ['reload', 'Apply the config\'s visualizer section to the running daemon'],
      ['preset', 'List the presets, or switch to one'],
      ['check', 'Start every instance and preset briefly and report which fail'],
      ['auto', 'Whether the daemon picks the preset itself, or show it'],
      ['prefer', 'Whether the automatic preset follows the cover or the wallpaper'],
      ['random', 'Another look at once, with every song or every few minutes'],
      ['rate', 'Rate a preset: random picks follow it, and 0 is passed by'],
      ['label', 'Name the looks selected at the bottom right of the screen'],
      ['veil', 'How far bright backgrounds are darkened: off to strong'],
      ['shots', 'Take the presets\' screenshots for the menu and the web page'],
      ['projectm', 'Step through and rate the projectM presets'],
      ['import', 'Add a preset file of GLava\'s gallery to the config'],
      ['try', 'Show a preset file of GLava\'s gallery on the desktop, unsaved']
    ],
    arguments: [
      ['NAME', 'A preset (backdrop visualizer preset lists them)'],
      ['WHAT', 'With random: presets, glava, styles or from (default: what each is set to)'],
      ['presets', 'With random: the whole backdrop presets'],
      ['glava', 'With random: GLava\'s own presets, for each GLava visualizer shown'],
      ['styles', 'With random: the styles of the lyric text'],
      ['from', 'With random: which presets: the group shown, lyrics, visualizer (only) or all'],
      ['VALUE', 'With rate: 0 (never picked) to 3, or none'],
      ['PRESET', 'With rate: the preset (default: the one shown)'],
      ['glava:NAME', 'With rate: one of GLava\'s presets, a rating glava-gallery shows too'],
      ['style:NAME', 'With rate: styles of the lyric text: a set (neon) or colors,lettering,words (gold,bold,sweep)'],
      ['MINUTES', 'With random: every so many minutes, 1 to 1440'],
      ['ACTION', 'With projectm: next, previous, lock, unlock, skip, 1, 2, 3, unrate, undo or retry-slow'],
      ['FILE', 'With import and try: a .preset file, as GLava\'s gallery saves them'],
      ['AS', 'With import: the preset\'s name here (default: the file\'s)']
    ],
    examples: [
      ['backdrop visualizer preset', 'List the presets, the active one starred'],
      ['backdrop visualizer preset lyrics-veil', 'Switch to lyrics-veil'],
      ['backdrop visualizer preset lyrics-stage -m HDMI-0', 'Show lyrics-stage on HDMI-0 alone'],
      ['backdrop visualizer auto on', 'Let the daemon pick the preset'],
      ['backdrop visualizer random styles song', 'Other lyric styles with every song']
    ],
    seeAlso: ['backdrop menu visualizer', 'backdrop screensaver']
  },
  screensaver: {
    summary: 'Only the wallpaper and visualizers, on an empty workspace',
    description: 'Stays until asked to stop, or Escape. Without an action, toggles.',
    commands: [
      ['toggle', 'On when off, off when on (the default)'],
      ['on | off', 'Start or stop it'],
      ['status', 'Whether it is on']
    ],
    usage: ['backdrop screensaver [toggle | on | off | status]'],
    examples: [
      ['backdrop screensaver', 'Toggle it'],
      ['backdrop screensaver status', 'Whether it is on']
    ],
    seeAlso: ['backdrop visualizer']
  },
  audio: {
    summary: 'Show which machine plays the music (audio_relay)',
    description: `With audio_relay.peer, the machine playing alone serves the music and its lyrics to the other. hold
keeps a role whatever plays, across restarts, until hold auto. watch is what the other machine runs here over SSH.`,
    usage: ['backdrop audio [status] [--follow] [--json]', 'backdrop audio hold server | client | auto', 'backdrop audio watch'],
    commands: [
      ['status', 'The roles and the relay (the default)'],
      ['hold', 'Keep a role by hand, or let the music decide again'],
      ['watch', 'Report this machine\'s players as JSON lines, for the peer']
    ],
    arguments: [
      ['server', 'Never relay the other machine\'s music'],
      ['client', 'Relay the other machine\'s music, whatever plays here'],
      ['auto', 'The machine playing alone serves (the default)']
    ],
    examples: [
      ['backdrop audio', 'Which machine plays, and the relay'],
      ['backdrop audio --follow', 'Print it again on each change'],
      ['backdrop audio hold client', 'Show the other machine\'s music while both play'],
      ['backdrop audio hold server', 'Stop relaying the other machine\'s music'],
      ['backdrop audio hold auto', 'Let the music decide again']
    ],
    seeAlso: ['backdrop status']
  },
  offload: {
    summary: 'Show and switch encodes run on other machines',
    description: `With offload.hosts, reversed and smoothed copies are made by backdrop worker on another machine over
SSH. --host does any of these on that machine instead.`,
    usage: [
      'backdrop offload [status] [--host NAME] [--json]',
      'backdrop offload accept | send [on | off | default] [--host NAME]',
      'backdrop offload pause | resume | stop [--host NAME]'
    ],
    commands: [
      ['status', 'The workers running here and the switches (the default)'],
      ['accept', 'Whether this machine takes jobs from others'],
      ['send', 'Whether this machine sends its jobs to offload.hosts'],
      ['pause | resume', 'Hold every encode of this machine\'s daemon, or let them go'],
      ['stop', 'End the workers running here']
    ],
    arguments: [['on | off | default', 'With accept and send; default goes back to offload.accept or offload.send']],
    examples: [
      ['backdrop offload', 'The workers here and the hosts this machine sends to'],
      ['backdrop offload accept off', 'Take no more jobs from other machines'],
      ['backdrop offload stop --host minerva', 'End the workers on minerva']
    ],
    seeAlso: ['backdrop encodes', 'backdrop copies']
  },
  sync: {
    summary: 'Sync ratings, undo, speed and bounce with another machine',
    description: `Exchanges the changes each machine has not seen with sync.peer over SSH (it runs backdrop sync there).
Ratings merge, an item's status following its latest rating wherever it was made; an undo takes its rating back on both;
the latest speed or bounce wins. Files follow the status on each machine, and items kept there that have no file here
are downloaded. Dim stays per machine. With sync.peer, the daemon syncs within 15 s of a change made here, and every
sync.interval_minutes.`,
    usage: ['backdrop sync [now | status] [switches]'],
    commands: [
      ['now', 'Sync now (the default)'],
      ['status', 'The peer, this machine\'s changes and the last sync']
    ],
    // The action's words are the Commands
    arguments: [],
    examples: [
      ['backdrop sync', 'Sync with sync.peer now'],
      ['backdrop sync --peer charon', 'Sync with charon, whatever sync.peer says'],
      ['backdrop sync status', 'When it last synced, and what came and went']
    ],
    seeAlso: ['backdrop keep', 'backdrop undo', 'backdrop speed']
  },
  encodes: {
    summary: 'Show, gate or force the background encodes',
    description: `The reversing for bounce and the smoothing wait for the load to stay low. gate sets the load they wait
for (written to the config); force starts what waits now, whatever the load, until the queue is empty.`,
    usage: [
      'backdrop encodes [status] [--json]',
      'backdrop encodes gate [KIND] [switches]',
      'backdrop encodes force [KIND] [on | off] [--count=JOBS]'
    ],
    commands: [
      ['status', 'What waits and when each starts (the default)'],
      ['gate', 'The load the encodes wait for'],
      ['force', 'Start what waits now, or stop forcing with off']
    ],
    arguments: [
      ['bounce | smooth', 'With gate and force: only that queue (reversed copies, or smoothed ones)'],
      ['all', 'With gate and force: both queues'],
      ['on | off', 'With force: force (the default), or back to the load gates']
    ],
    examples: [
      ['backdrop encodes', 'What waits and when it starts'],
      ['backdrop encodes force smooth', 'Smooth everything waiting now'],
      ['backdrop encodes gate bounce --idle-load 0.3', 'Reverse when the load per CPU stays under 0.3']
    ],
    seeAlso: ['backdrop copies', 'backdrop offload']
  },
  doctor: {
    summary: 'Check tools, X, the config, the daemon and the library',
    description: `Names the fix for each problem. Runs with a broken config, to report it. Only --fix changes anything:
it moves library files where their status puts them, and files no item names to a stray folder beside the library,
waiting for an import to end first. So many unnamed files that the library's paths look changed are left alone.`,
    examples: [
      ['backdrop doctor', 'Run the checks'],
      ['backdrop doctor --visualizer', 'Also start every visualizer and preset briefly'],
      ['backdrop doctor --fix', 'Put misplaced and stray library files right']
    ],
    seeAlso: ['backdrop status']
  },
  systemd: {
    summary: 'Print a systemd user unit for the daemon',
    examples: [
      ['backdrop systemd > ~/.config/systemd/user/backdrop.service', 'Install the daemon\'s unit'],
      ['backdrop systemd --web > ~/.config/systemd/user/backdrop-web.service', 'The web interface\'s unit']
    ],
    seeAlso: ['backdrop daemon', 'backdrop web']
  }
};

// One-line summaries of the fixed values the completions offer, by "<command>:<switch or argument>" first, then by
// switch alone (the same keys as the completions' value specs): each is the value's description in the completion
// list and part of its page, `backdrop help VALUE` (src/utils/helpTopics.js). A sub-action word or operand listed in
// its command's Commands or Arguments table needs no entry here: that row is its summary.
export const VALUE_HELP = {
  'span:value': { on: 'Span the monitors', off: 'A wallpaper on each monitor', toggle: 'The other of the two', reset: 'Follow display.span again' },
  '--source': { pexels: 'Pexels, the free photo and video source' },
  'list-images:--source': { pexels: 'Items from Pexels searches', local: 'Items imported from local folders' },
  'list-videos:--source': { pexels: 'Items from Pexels searches', local: 'Items imported from local folders' },
  '--type': { images: 'Only images', videos: 'Only videos', both: 'Images and videos' },
  '--orientation': { landscape: 'Wider than tall', portrait: 'Taller than wide', square: 'About as wide as tall' },
  '--min-size': { large: 'At least 24 megapixels', medium: 'At least 12 megapixels', small: 'At least 4 megapixels' },
  '--status': { new: 'Not rated yet', kept: 'Kept with a rating of 1 to 3', skipped: 'Skipped into the trash' },
  '--rated': { landscape: 'Kept items wider than tall', portrait: 'Kept items taller than wide', any: 'Kept items of any shape' },
  '--min-rating': { 1: 'Rated 1 or more', 2: 'Rated 2 or more', 3: 'Rated 3, the highest' },
  'playlist:--kind': { video: 'Videos and GIFs', image: 'Images' },
  'tags:--kind': { video: 'Tags of videos and GIFs', image: 'Tags of images' },
  'keep:rating': { 1: 'Keep it, rated 1 (the default)', 2: 'Keep it, rated 2', 3: 'Keep it, rated 3, the highest' },
  'speed:value': {
    reset: 'Back to the normal speed', 0.5: 'Half speed', 0.8: 'Four fifths of the normal speed', 1: 'The normal speed',
    '+0.1': 'A tenth faster', '-0.1': 'A tenth slower'
  },
  'dim:value': { reset: 'No dimming', 0: 'Not dimmed', 20: 'Dimmed by a fifth', 40: 'Dimmed by two fifths', '+10': 'Ten darker', '-10': 'Ten brighter' },
  'menu:--style': { panel: 'Buttons and a preview of the item', minimal: 'A plain list' },
  // Words that share a row of their command's table (on | off), each on its own
  'mode:mode': { video: 'Play videos and GIFs', image: 'Play images' },
  'bounce:value': { on: 'Bounce this video', off: 'Loop this video plainly' },
  'completion:shell': { zsh: 'The script for zsh', bash: 'The script for bash' },
  'screensaver:action': { on: 'Start the screensaver', off: 'Stop the screensaver' },
  'offload:action': { pause: 'Hold every encode of this machine\'s daemon', resume: 'Let held encodes go again' },
  'offload:value': { on: 'With accept or send: switch it on', off: 'With accept or send: switch it off', default: 'With accept or send: back to offload.accept or offload.send' },
  'encodes:kind': { bounce: 'With gate and force: only the reversed copies', smooth: 'With gate and force: only the smoothed copies' },
  'visualizer:name:auto': { on: 'The daemon picks the preset itself', off: 'The preset stays as you set it', toggle: 'The other of on and off' },
  'visualizer:name:prefer': {
    cover: 'The automatic preset follows the song\'s cover', wallpaper: 'The automatic preset follows the wallpaper', toggle: 'The other of cover and wallpaper'
  },
  'visualizer:name:random': {
    presets: 'Another of the whole backdrop presets', glava: 'Another of GLava\'s own presets, for each GLava visualizer shown',
    styles: 'Other styles of the lyric text: colors, lettering and words', from: 'Which presets the random ones are of'
  },
  'visualizer:name:veil': {
    off: 'Backgrounds show as they are', light: 'Only very bright backgrounds are darkened',
    medium: 'Bright backgrounds are darkened, dark ones left as they are', strong: 'All but dark backgrounds are darkened'
  },
  'visualizer:name:label': { off: 'No info label', change: 'The info label for some seconds when a look changes', always: 'The info label stays' },
  'visualizer:name:projectm': {
    next: 'The next projectM preset', previous: 'The projectM preset before', lock: 'Hold the projectM preset shown', unlock: 'Let projectM change presets again',
    skip: 'Never show this projectM preset again', 1: 'Rate the projectM preset 1', 2: 'Rate the projectM preset 2', 3: 'Rate the projectM preset 3, the highest',
    unrate: 'Take the projectM preset\'s rating away', undo: 'Undo the last projectM rating or skip', 'retry-slow': 'Show the projectM presets that were too slow again'
  },
  'visualizer:name:rate': { 0: 'Never pick this preset at random', 1: 'Rate the preset 1', 2: 'Rate the preset 2', 3: 'Rate the preset 3, the highest', none: 'Take the preset\'s rating away' },
  'visualizer:value:random from': {
    shown: 'Random presets of the group of the one shown', lyrics: 'Random presets with lyrics', visualizer: 'Random presets with a visualizer only', all: 'Random presets of any kind'
  },
  'visualizer:value:random': {
    now: 'Another look at once', song: 'Another look with every song', off: 'No other look by itself',
    10: 'Another look every 10 minutes', 30: 'Another look every 30 minutes', 60: 'Another look every hour'
  },
  'encodes:value': { on: 'With force: force the queue (the default)', off: 'With force: back to the load gates' }
};

// Pages of values that appear in several places with different meanings: the page's line-1 summary, and examples
// where the ones made from each use would not be whole commands
export const TOPIC_HELP = {
  0: { summary: 'Rating 0: a preset never picked at random, or no dim' },
  1: { summary: 'Rating 1 for keep, the lists and projectM presets, or the normal speed' },
  2: { summary: 'Rating 2 for keep, the lists and projectM presets' },
  3: { summary: 'Rating 3, the highest, for keep, the lists and projectM presets' },
  reset: { summary: 'Back to the default: the speed, dim or bounce of a video, or span' },
  on: { summary: 'Switch on: bounce, span, screensaver, automatic preset, offloading' },
  off: { summary: 'Switch off: bounce, span, screensaver, random looks, label, veil' },
  toggle: { summary: 'The other state: mode, bounce, span, screensaver or automatic preset' },
  video: { summary: 'Videos and GIFs: the mode, or the tags of that kind' },
  image: { summary: 'Images: the mode, or the tags of that kind' },
  pexels: { summary: 'Pexels, the free photo and video source' },
  landscape: { summary: 'Items wider than tall' },
  portrait: { summary: 'Items taller than wide' },
  status: { summary: 'Show the state: of the screensaver, audio relay, offloading or encodes' },
  light: { examples: [['backdrop visualizer veil light', 'Darken only very bright backgrounds']] },
  medium: { summary: 'The middle size or veil: 12 megapixels, or bright backgrounds darkened', examples: [
    ['backdrop visualizer veil medium', 'Darken bright backgrounds, and leave dark ones as they are'], ['backdrop search forest --min-size medium', 'Results of at least 12 megapixels']
  ] },
  strong: { examples: [['backdrop visualizer veil strong', 'Darken all but dark backgrounds']] },
  auto: { summary: 'Let backdrop decide: the visualizer preset, or the audio role' },
  lyrics: { summary: 'Random presets with lyrics', examples: [['backdrop visualizer random from lyrics', 'Random presets are ones with lyrics']] },
  visualizer: { summary: 'Random presets with a visualizer only', examples: [['backdrop visualizer random from visualizer', 'Random presets are ones with a visualizer only']] },
  shown: { examples: [['backdrop visualizer random from shown', 'Random presets stay in the group of the one shown']] },
  song: { summary: 'Another look by itself with every song', examples: [['backdrop visualizer random presets song', 'Another preset with every song']] },
  now: { summary: 'At once: another look, or a sync with the other machine', examples: [
    ['backdrop visualizer random styles now', 'Other styles of the lyric text, at once'], ['backdrop sync now', 'Sync the ratings at once']
  ] },
  10: { summary: 'Another look by itself every 10 minutes', examples: [['backdrop visualizer random presets 10', 'Another preset every 10 minutes']] },
  30: { summary: 'Another look by itself every 30 minutes', examples: [['backdrop visualizer random presets 30', 'Another preset every 30 minutes']] },
  60: { summary: 'Another look by itself every hour', examples: [['backdrop visualizer random presets 60', 'Another preset every hour']] },
  default: { examples: [['backdrop offload send default', 'Send jobs as offload.send says again']] },
  all: { summary: 'Everything: every copy waiting, or random presets of any kind', examples: [
    ['backdrop encodes force all', 'Start every reversed and smoothed copy waiting, now'], ['backdrop visualizer random from all', 'Random presets are of all there are']
  ] }
};
