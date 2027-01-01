# JSON output

`--json` prints one JSON document on stdout for scripts, status bars and custom menus. Every other line a
command prints (status messages, warnings, the playlist export notice) goes to stderr, so
`backdrop current --json | jq` always parses. `--json` cannot be combined with `--line` or `--header`, nor
with `--interactive` on the lists.

New fields may be added; existing fields keep their names and types. Internal columns (download variants,
content hashes, duplicate links) are not part of the format.

## Item

A library item, as printed by every command below.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | number | library id, used by `remove` |
| `kind` | `"video"`, `"gif"` or `"image"` | |
| `source` | string | `local`, `pexels`, ... |
| `path` | string or null | the library file; null before download or after a purge |
| `file` | string or null | the original file name for local imports, else the library file's name |
| `width`, `height` | number | pixels, rotation applied |
| `orientation` | `"landscape"`, `"portrait"`, `"square"` or null | from the size |
| `duration` | number or null | seconds; null for images |
| `fps` | number or null | null for images and videos not probed or played yet |
| `speed` | number | playback speed, 1 by default |
| `dim` | number | 0 (none) to 100 (black) |
| `bounce` | boolean or null | the item's own `backdrop bounce` setting; null follows `display.video_loop` (always null for images) |
| `bounce_state` | string | `off`, `ready` (the reversed half plays) or `reversing` (its copy is still being made); given where the config is known (the CLI's `--json`, the web interface) |
| `status` | `"new"`, `"kept"` or `"skipped"` | |
| `rating` | object or null | `{ value, orientation, at }`: 0 (skip) to 3, the orientation of the monitor it was given on, and the time as ISO UTC (`2026-12-12T10:00:00Z`) |
| `tags` | string[] | derived from the file name, page and description, then what it looks like (`look:dark`) |
| `measured` | object or null | `{ brightness, contrast, dark, color, detail, symmetry, motion, jerk, flashes, colors, shares }`, null until measured: brightness is 0 to 1, `dark` the share that is, `motion`, `jerk` and `flashes` (a second) are null for images, `colors` up to four main ones as `#rrggbb`, `shares` how much of the picture each color cell covers (`src/library/colors.js`), null for one measured before 3.152.0 |
| `queries` | string[] | searches that found the item |
| `playback` | object or null | `{ cpu_percent, seconds, decoder }`: mpv's average CPU (percent of one core) over the seconds sampled, and the last decoder (`vaapi` and the like, or `software`); fields are null until sampled |
| `author`, `page_url` | string or null | attribution |

## Commands

| Command | Document |
| --- | --- |
| `history` | `[{ monitor, started_at, seconds, media }]`, newest first: `started_at` an ISO time, `seconds` how long the item stayed (null while it plays), `media` an item |
| `current` | `{ monitor: { name, width, height }, item }`; `item` is null when nothing from the library plays |
| `next`, `prev`, `skip`, `go-next`, `keep --next` | the same, for the item the monitor now plays |
| `keep` (without `--next`) | `{ item }`: the rated item with its new rating |
| `playlist` | `{ filter, monitors, playlists }`: `filter` is the playlist filter `{ name, query, tag, keywords, where, stars }` (lists, the name of a saved one and the least rating, only those set) or null; `playlists` the saved and built-in ones as `{ name, kind, stars, tag, query, keywords, where, saved, active, count }` (alone with `--save` and `--remove`); `monitors` maps each monitor's name to `{ count, fallback }`, the items its playlist holds and whether the filter matched nothing it can show, so it plays every eligible item; `{}` while the daemon is stopped |
| `tags` | `{ tags: [{ tag, count }], more }`, most used first; `more` is true when `--limit` left some out |
| `mode` | `{ mode, monitor, item }`; `monitor` and `item` are null when the daemon is not running; `held` is added with the mode shown while the system load holds your choice back |
| `span` | `{ chosen, spanning, wide, mode, monitors, running }`: whether span is chosen, its area `{ x, y, width, height, monitors, minWidth, socket }` while one wallpaper spans the monitors (else null; `minWidth` the least width an item needs, `socket` the span's mpv socket), how many items in `mode` are wide enough, and the monitors' names; `status`'s `daemon.span` is that area too |
| `restack` | `{ monitors: [{ name, overlays }] }`, with `overlays` as in `status` |
| `list-images`, `list-videos` | an array of items, `[]` when nothing matches |
| `status` | `{ mode, chosen_mode, mode_reason, playlist, schedule, daemon: { running, pid, wallpaper, wallpaper_hidden, wallpaper_hidden_on, visualizer, compositor, load, power }, screensaver, smoothing, offload, web, config_warnings, monitors: [{ name, width, height, off, given_up, preset, eligible, playlist_fallback, cpu_percent, decoder, gpu_memory_bytes, visualizer, visualizers, overlays, playing }] }`, where `playing` is an item or null, `off` true while `backdrop stop -m` has backdrop off there, `given_up` `{ at, retry_at }` (ISO times) while its wallpaper is given up after mpv kept exiting (`backdrop retry` tries it now) or null, `preset` the visualizer preset the monitor was given alone (`visualizer preset NAME -m`) or null, `overlays` lists `{ window, name, position, geometry, colors }` bottom to top (see Overlays in `visualizer.md`), `cpu_percent`/`decoder` are the daemon's recent samples, `gpu_memory_bytes` the GPU memory the monitor's mpv held at the last health check (30 s; null until sampled or without a DRM driver that reports it), `visualizers` lists `{ instance, engine, module, pid, running, geometry }` per instance in stacking order (plus `colors`, `{ fg, fg2 }` as `#rrggbbaa`, with `palette.source: wallpaper`), and `visualizer` is the first of them or null; `config_warnings` lists the config file's unknown keys as messages; `playlist` is the playlist filter (as in `playlist`) or null, `schedule` the `display.schedule` rule in force as `{ filter, time }` (it applies over `playlist`) or null, `eligible` the items a monitor's playlist holds, and `playlist_fallback` true when the filter matched nothing that monitor can show, so it plays every eligible item; `mode` is the mode in force and `chosen_mode` the one `backdrop mode` set, which differ for `mode_reason`: `load` or `battery` while that holds images, `preset` while the preset in force names a kind, else null; `load` is `{ level, value, cpus, window, limit, resume_below }` (value, limit and resume_below per CPU, `cpus` what the load is divided by) with level `normal`, `image` or `off`, or null with the `load` section off; `power` is `{ on_battery, since, images, visualizer_off }` (`images` and `visualizer_off` what the battery holds now), or null with the `power` section off; `wallpaper_hidden` is true while the active preset has `wallpaper: false`, so mpv is stopped whatever `wallpaper` says, and `wallpaper_hidden_on` lists the monitors whose look hides it (a monitor's own preset may, `backdrop visualizer preset NAME -m MONITOR`); `screensaver` is the daemon's screensaver state (`{ active, ... }`, with `preset_before` and `visualizer_before`, the preset it took over and whether the visualizer was on, which it gives back, while active) or null while it is stopped; `smoothing` is `{ enabled, gpu, device, fallback, encoding, waiting, gate, forced, force_left }` (`gpu` the device `display.smooth_gpu` asks for, `device` the one RIFE uses, -1 the CPU; `fallback` is `{ reason, at }` once the daemon moved a GPU job to the CPU, else null; `encoding` the item being smoothed; `waiting` the videos queued; `gate` is `{ open, low_since, load: { one, five }, cpus, idle_load, idle_minutes, stop_load }`, the load averages per CPU; `forced` true while `backdrop encodes force` holds the gate and the load level off until the queue is empty, and `force_left` the jobs a `--count` force has left, else null) or null while the daemon is stopped; `offload` is what `offload status --json` prints (below), or null when it could not be read; `web` is the running `backdrop web` as `{ pid, port }` (never its token) or null |
| `offload` | `{ machine, accept: { on, set }, send: { on, set }, paused, workers: [job], offload_hosts, daemon: { running, pid }, host, checked_at, hosts: [{ name, available, accepting, smooth, version, jobs, reason }], queues: { smoothing, bounce } }` for every action (with `stopped: [job]` for `stop`): `set` is true for a switch set by hand over `offload.accept`/`offload.send`; `paused` holds every encode of this machine's daemon; `workers` are the jobs the workers here run for other machines, each `{ pid, start, client, client_ip, id, kind, key, media, size, target, state, since, started_at }` (`id` the client's media id, null from older clients; `state` `waiting` or `encoding`, since `since`; times in ms); `host` is the host this daemon's jobs go to (`{ host, smooth, version, stale }`) or null; `hosts` what each host asked at `checked_at` answered (`accepting` null when it did not answer as a worker, `jobs` its workers' jobs then, `reason` why it is not used); `queues` gives `{ encoding, waiting, host }` per queue, or is null with no daemon running. With `--host` the document comes from that machine |
| `sync` | `{ peer, peer_name, received, sent, moved, downloaded }` (entries applied here, entries sent, files moved to follow a status, kept items downloaded), or `{ busy: true, peer }` while another sync runs here |
| `sync status` | `{ peer, host, seen, entries, waiting, last }`: `host` this database's id, `seen` the highest seq held per host, `entries` the changes logged, `waiting` those held for an item not here yet, `last` the last sync's result with `ok`, `at` and `last_ok` (ISO), `error` when it failed, and `kept` (`{ missing, failed, held }`: the kept items with no file here, those tried again within a day, and `{ reason, free_gb, min_free_gb }` while the disk holds them back), or null |
| `encodes` | `{ daemon: { running, pid }, paused, load, bounce: { video_loop, criteria, queue }, smooth: { enabled, criteria, queue } }` for every action: `criteria` is `{ idle_load, idle_minutes, stop_load }` as they apply now (`idle_load` null: no wait for an idle machine); `queue` is `{ waiting, encoding, forced, force_left, host, gate }` from the running daemon (`gate` as in `status`), or null with none running; `load` is the daemon's load level as in `status`, or null; `paused` is `offload pause` |
| `stats` | `{ library: { kinds: [{ kind, total, new, kept, skipped, pending, duration }], total }, ratings: { byRating: [skipped, 1, 2, 3], rated, orientations, changes, last }, resolutions: [{ bucket, count }], sources, queries, tags: [{ tag, count }] (the ten most common of the new and kept items), recent: { days, added, ratings, searches, searches_all_time, duplicates }, storage: { dirs: [{ name, path, files, bytes }], bytes, trashDays }, monitors, playback: { groups, expensive, software }, quota }`, where `monitors` is null while the daemon is stopped, else `[{ name, width, height, eligible: { video, image } }]`, and `quota` the last Pexels rate limit seen (`{ source, remaining, limit, reset }`) or null |
| `doctor` | `{ ok, failed, warned, checks: [{ group, name, status, detail, hint }] }`, where `group` is tools, display, screensaver, config, daemon, library or visualizer, `status` is ok, warn or fail, and `hint` (on some) names the fix |
| `copies` | `{ copies: [{ id, sha256, copy, file, bytes, size, need, problem }], monitors: [{ name, width, height }], synced }`: `copy` is `reversed`, `smoothed` or `smoothed reversed`; `id` is null when no item has the content any more; `size` and `need` (`{ width, height }`) only for smoothed copies where known; `problem` is null for a copy that plays, else `unwanted`, `small` or `unsized`; `synced` is true when `--sync` had the daemon remake them |
| `audio` | `{ running, enabled, role, server, peer, reachable, player, volume, muted }`, on one line: `role` is `server`, `client` or `local`, `server` the machine the music plays on, `volume` in percent. With a daemon running also `pid`, `host`, `hold` (the role held by hand, or `auto`), `sink`, `since`, `lyricsFrom`, `relay` (`{ up, restarts, lastError, since, lagMs, targetMs, speakersMs, droppedMs }`, docs/specs/audio-relay.md) and `lyricsTunnel` (`{ up, lastError }`), or null, and what each machine plays, `local` and `remote`. With `--follow`, another line on each change |

Examples:

```bash
backdrop current --json | jq -r '.item.file // "nothing"'
backdrop list-videos --rated --json | jq -r '.[] | select(.playback.decoder == "software") | .path'
backdrop status --json | jq '.monitors[] | {name, cpu_percent}'
```
