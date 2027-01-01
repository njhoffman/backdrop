# Audio relay

Two machines that each run backdrop, such as charon (the laptop) and minerva (the desktop), share whichever one's
music is playing. The machine that plays is the **server**; the quiet one is its **client**. The client:

- relays the server's music into a null sink of its own and shows it in its visualizer;
- shows in polybar that it is a client, with the server's volume;
- sends its audio keys (play/pause, next, previous, volume, mute) to the server.

The relay is off by default. Each machine names the other as its peer, typically under `hosts` in a shared config:

```yaml
audio_relay:
  enabled: true
hosts:
  charon:
    audio_relay: { peer: minerva }
  minerva:
    audio_relay: { peer: charon }
```

| Setting | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Run the relay with the daemon |
| `peer` | `null` | The other machine, an SSH destination with passwordless (key) login |
| `players` | `[spotify, mpd, musicman]` | Players whose streams count as music |
| `grace` | `10` | Seconds of silence before a machine stops counting as playing |
| `watch_command` | `backdrop audio watch` | What the peer runs to report what it plays, in a login shell there |
| `rate` | `48000` | Samples per second of the relayed stream (48000, 44100, 32000, 24000 or 16000) |
| `channels` | `2` | Channels of the relayed stream (2 or 1): 48 kHz stereo is about 1.5 Mbit/s, 24 kHz mono a quarter |
| `offset_ms` | `0` | Moves the relayed music against the server's speakers, in ms (below): a change applies at once |
| `lyrics` | `true` | As the client, sleeve shows the song the peer plays, from its sleeved over SSH |

A saved change to the section restarts the relay, one to `offset_ms` alone excepted. The daemon does not need a restart.

## Roles

Only streams of the players in `players` count. A player is matched by its stream's `application.name`,
`application.process.binary`, `node.name` or `application.id`, case-insensitively. Notifications, video calls and
the relay's own stream never count. A stream counts while it is uncorked on a sink other than the relay's, unless its
player says it is paused: Spotify can leave its stream uncorked then. The word is MPRIS's, through `playerctl -a status`
(`pausedPlayers`): a player with an instance `Paused` and none `Playing`. `Stopped`, no MPRIS or no `playerctl` leave it to
the stream.

| Here | Peer | Role here |
|---|---|---|
| plays | quiet | server |
| quiet | plays | client |
| plays | plays | local: each machine shows its own music |
| quiet | quiet | local |
| any | unreachable | local |

Music starting counts at once. Music stopping counts only after `grace` seconds, so a gap between tracks does not
hand the music back and forth. Each machine decides its own role from the same two snapshots, so the two agree once
both snapshots have arrived.

`backdrop audio hold server|client|auto` keeps a role by hand, in the database setting `audio.hold`, across restarts:
`server` never relays the other machine's music (a flapping relay stopped), `client` relays it while the peer can be
reached, whatever plays here (the visualizer on the other machine's music while both play), and `auto` goes back to
the table. The hold is this machine's alone: the peer still decides its own role from the table.

## Parts

- `src/audio/streams.js` reads a snapshot with `pactl -f json`: `{ active, player, sink, volume, muted }`. The sink
  is the one the player plays on, or else the default output.
- `src/audio/MusicWatcher.js` follows `pactl subscribe` and `playerctl --follow status` and reports each change of snapshot, applying the grace
  before reporting silence.
- `backdrop audio watch` runs a MusicWatcher and prints one JSON line per change, `{ v: 1, host, ...snapshot }`,
  until its stdin closes.
- `src/audio/PeerLink.js` runs that command on the peer over SSH (`bash -lc`, so PATH has node there). It keeps
  stdin open, so the watch on the peer ends with the session. When the session ends, it reports the peer unreachable
  and connects again after 5 s, a delay that doubles up to 60 s.
- `src/audio/RelayPipe.js` runs on the client: `ssh server parec -d <sink>.monitor | pacat -d backdrop_relay`, at
  s16le, 48 kHz, stereo, with a 20 ms latency on both ends. Without `--latency-msec`, parec hands over 2-second
  fragments. Between the two is `src/audio/RelayGate.js` (Lag, below). The null sink `backdrop_relay` has no speakers, so nothing plays twice. A pipe that ends starts again
  after 2 s, doubling up to 30 s.
- `src/audio/SleevedTunnel.js` runs on the client while it relays, with `lyrics` on: one `ssh -N` forwards a free
  local port to the server's sleeved WebSocket (`127.0.0.1:6620`) and `<runtime>/peer-sleeved.sock` to its Unix socket
  (asked for with `printf "$XDG_RUNTIME_DIR"` there first). It reports `{ url, socket }` once the socket appears, and
  connects again after 2 s, doubling up to 30 s, on the same local port.
- `src/display/daemon/AudioRelay.js` decides the role and starts or stops the pipe. It gives the visualizer
  `backdrop_relay.monitor` in place of `source: auto` (`VisualizerManager.setRelaySource`) and writes `audio.json`.

## Lag

pacat plays what it is given at normal speed. When the network stalls it plays silence, then all that came late, so each
stall would put the music further behind for good: 39 ms became 791 ms within half a minute in a test with one stall of a
second, and a real relay stood at 390 ms within a minute of starting (2027-01-01). `RelayGate` passes the music on
instead of a plain pipe. It knows what is queued from the bytes it passed on and the time `pacat -v` says it has played
(20 reports a second, within 5 ms of clicks timed through the sink), and every second:

- drops what puts the music more than 20 ms past the target, a skip in the bars and in nothing that is heard;
- adds silence when it is that much too early.

The target is the delay of the server's speakers, which the client asks for over SSH as the pipe starts and every 5
minutes (`pw-dump <sink>`, the node's `Latency`: 141 ms for a Bluetooth speaker), plus `offset_ms`. The monitor the relay
records is ahead of the speakers by that much, so at the target the bars move with the sound. Below what the way takes
(40 to 60 ms) the music plays as soon as it can. `backdrop audio status` prints the lag on a second line.

To check it from outside, record the server's `<sink>.monitor` and `backdrop_relay.monitor` at once with the time each
began, and correlate the two; the clocks have to agree (NTP).

## Visualizer

As a client, GLava and projectM instances restart on `backdrop_relay.monitor` (projectM through `PULSE_SOURCE`). A
source the section names explicitly is kept. sleeve reads no audio, but its sleeved here sees no player while the music
plays on the server, so its pages would be empty. Once the tunnel is up the sleeve pages restart loading from the
server's sleeved (`sleeve shell --url`, and from sleeve 0.105.0 `--socket` with the forwarded socket, where the shell
asks the server's sleeved for the token its WebSocket wants), `sleeve ctl display` goes to its socket (`--socket`), and backdrop's sleeved
watchers (the pages' and the automatic preset's) follow it. The page names carry this machine's name
(`minerva-HDMI-0-lyrics`), so they cannot meet the server's own pages there. When the relay ends the pages come back to
the sleeved here. Lyrics timing relies on the two clocks agreeing (sleeved stamps playback in epoch milliseconds), as
NTP keeps them. The automatic preset samples the cover from the server's sleeved through the tunnel
(`<url>art/current?key=<track key>&token=<token>`, the lyrics message's key without its `player:` prefix and the token the
server's sleeved said in its hello over the forwarded socket, `serverArtUrl`), since the
player here has none. `only_while_playing` and `wallpaper_dim` keep working: the relay sink plays exactly while the server does,
because the pipe stops once the server falls quiet.

## audio.json

The daemon writes `audio.json` to the runtime dir (`$XDG_RUNTIME_DIR/backdrop/audio.json`) on every change of role,
of the server's volume, or of the relay pipe or lyrics tunnel going up or down, and removes it when it stops:

```json
{ "pid": 4242, "host": "minerva", "peer": "charon", "enabled": true, "role": "client", "hold": "auto", "server": "charon",
  "reachable": true, "player": "spotify", "sink": "bluez_output.AC_BF_71_3A_B8_92.1", "volume": 54, "muted": false,
  "since": 1795850000000, "lyricsFrom": "charon",
  "relay": { "up": true, "restarts": 1, "lastError": { "at": "2026-12-29T10:00:02.000Z", "message": "ssh ended (255)" }, "since": "2026-12-29T10:00:04.000Z",
    "lagMs": 138, "targetMs": 141, "speakersMs": 141, "droppedMs": 260 },
  "lyricsTunnel": { "up": true, "lastError": null },
  "local": { "active": false }, "remote": { "active": true } }
```

`server` is the host whose speakers play (null while local). `hold` is the role held by `audio hold`, or `auto`.
`player`, `sink`, `volume` and `muted` describe the server. `lyricsFrom` is the host whose sleeved the sleeve pages
follow, or null. `relay` is the pipe's health while this machine relays (else null): whether it runs, how often it
ended and started again since the relay began, the last reason it ended, and since when it runs, with the lag (below): `lagMs` (null until known), `targetMs`, `speakersMs` (null when the server
cannot say) and `droppedMs`, the music dropped since the pipe started; `lyricsTunnel` the
tunnel's while it is open. The line `backdrop audio status` prints says `(relay down)` or `(lyrics down)` then, and
`backdrop doctor` warns with the reason. `backdrop audio status` prints the file as a line (`client of charon: spotify 54%`), or as JSON with `--json`.
With `--follow` it prints again on each change, which suits a polybar `tail` module. With no daemon running, or a
file whose daemon is gone, the role is local.

## Desktop integration

These live outside this repository and read `audio.json`:

- polybar (`~/.config/polybar`): the `audio-role` module beside the volume module shows the role and the other
  machine, and on a client the server's volume.
- i3 (`~/.config/i3/bin/i3_volume.sh`, `i3_music.sh`): on a client, each key runs the same script on the server over
  SSH, with that machine's `DISPLAY` and session bus.

## Limits

- Bluetooth speakers play 150 to 200 ms behind the monitor the server's own visualizer reads, so its bars lead the
  sound there. A client's do not (Lag).
- What the speakers add that PipeWire is not told, and what GLava's smoothing and the monitor take, are not measured:
  `offset_ms` is for those.
- A paused Spotify can leave its stream uncorked for a while, so a machine can count as playing for some seconds
  after a pause.
- The roles cover two machines; a third peer is not supported.
