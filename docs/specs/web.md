# Web interface

Status: **agreed design** (2026-11-07); every step of "Order of work" is built (2.53.2 to 2.59.0). D1 A, a `backdrop web` process; D2 A, `node:http`; D3 A,
vanilla JS with no build; D4, server-sent events; D5 A, a token with Host and Origin checks; D6, services first;
and the first version's scope under "Decisions on scope". The roadmap items are in `TODO.md`, "10. Web interface".

A local HTML interface for what the CLI and the rofi menu do now: what each monitor plays, the library, the
visualizer's presets and the config. It is a second front end on the same parts the CLI uses, not a second way of
controlling the daemon: everything it changes goes through `DisplayControl`, control requests, the database and
`ConfigManager.setInFile`, so the CLI, the menu and the page always agree.

## Goals

- Do from a browser what `next`/`prev`/`mode`, `keep`/`skip`/`undo`, `speed`/`dim`/`bounce`, the durations,
  `start`/`stop --wallpaper` and `visualizer` do, for any monitor, without the pointer deciding which one.
- Browse the library with thumbnails and the list commands' filters, rate and adjust items that are not playing,
  and queue one to play next.
- Edit visualizer looks live and save them as presets, with room for the settings the rofi menu has none for.
- Edit the config with the same checks as the CLI, applied by the daemon's config watch.
- Show what `status`, `stats` and `doctor` print.

## Not goals

- Reaching it from another machine. It listens on loopback only; remote use is an SSH tunnel's job, on the same
  port at both ends (`ssh -L 7737:127.0.0.1:7737 HOST` for `web.port` 7737): the server takes only its own port in
  the Host header, so a tunnel from another local port is refused with 403.
- Several users, accounts or roles.
- Replacing the rofi menu, which stays the quick way from a key binding.

## Architecture

### D1. Which process serves it

**Decided: A.**

| Option | For | Against |
|---|---|---|
| **A. `backdrop web`, a process of its own** (recommended) | Same position as the CLI: reads `state.json`, connects to the mpv sockets, writes control requests. A crash or a bug in it cannot take the wallpaper down. Runs only when wanted. | A second long-lived process with its own database handle (fine: WAL and `busy_timeout = 5000` are already set for the CLI running beside the daemon). |
| B. Inside the daemon, behind `web.enabled` | One process; direct access to the daemon's state, no control requests needed. | Ties the HTTP surface to the process that owns the wallpaper; a slow request handler blocks mpv events and health checks on the same event loop; every web change needs a daemon restart. |

With A, `backdrop web` runs while the daemon is stopped too: the library, presets and config pages work, and the
monitor controls show the daemon as stopped with a start button, as `status` does.

### D2. HTTP server

**Decided: A.**

| Option | For | Against |
|---|---|---|
| **A. `node:http` with a small router of its own** (recommended) | No dependency; the API is a few dozen routes; matches the project's habit of small injected parts. | Body parsing, routing and errors written by hand (about 150 lines). |
| B. fastify | Schema validation, good errors, plugins for static files and SSE. | A dependency tree for a localhost tool with one user. |
| C. express | Familiar. | Old patterns, middleware ordering surprises, slower than both. |

### D3. Front end

**Decided: A.**

| Option | For | Against |
|---|---|---|
| **A. Plain HTML pages with vanilla JS modules, no build step** (recommended) | The project has no bundler; files are served as they are; nothing to install for the UI. Native `<dialog>`, `fetch`, `EventSource` and CSS grid cover what the pages need. | More code per interaction than a framework; components by convention. |
| B. Server-rendered HTML plus htmx (vendored, one file) | Less JS; the server sends HTML fragments. | Two kinds of response per route (HTML and JSON for `--json` parity); live updates still need some JS. |
| C. A small SPA (Preact or Svelte) with a build | Components, state management. | A build step and its toolchain in a repo that has none; `npm link` users would need built assets. |

Either way the page reads the JSON formats in `docs/specs/json.md` (`mediaJson`, `playingJson`), so the API and
`--json` stay one format.

### D4. Live updates

**Decided: server-sent events.**

The page shows what plays and changes when anything else changes it (a timer advance, `backdrop next`, the menu).

- **Server-sent events** (recommended): `GET /api/events` keeps one stream per page. The web process watches
  `state.json` (`fs.watch` on the runtime dir, as the daemon watches the config) and observes `path`, `speed` and
  `contrast` on each monitor's mpv socket, sending an `event: state` with the whole snapshot (`/api/state`) on each
  change; there is no separate per-monitor event. The browser reconnects by itself.
- Polling every few seconds: simplest, but it lags and keeps the mpv sockets busy.
- WebSockets: two-way, which nothing here needs; the page's changes go through ordinary requests.

### D5. Who may use it

**Decided: A.**

Any local program and any web page in the browser can reach a localhost port, so loopback alone is not enough: a
site could post to `http://127.0.0.1:<port>/api/...` from the browser (CSRF), or reach it through DNS rebinding.

| Option | For | Against |
|---|---|---|
| **A. A random token per run, plus Host and Origin checks** (recommended) | `backdrop web` prints `http://127.0.0.1:<port>/?token=...`; the page keeps it in `localStorage` (only this origin, this port, can read it) once the server took it, in `sessionStorage` for that tab until then, and drops it from the URL. The pages and their scripts and styles hold no secret and load without it; every other request needs it in an `X-Backdrop-Token` header, or, for a GET that cannot send headers (the event stream, pictures), as `?token=`. No cookie (3.113.0): browsers send `127.0.0.1` cookies to every port. Requests whose `Host` is not `127.0.0.1:<port>`/`localhost:<port>`, or whose `Origin` is another site, are refused (rebinding). | The URL has to be opened from the terminal (or `backdrop web --open`); a token that leaks gives full control until the process stops. |
| B. A Unix socket only, with a small proxy | File permissions decide access. | Browsers cannot open a Unix socket; needs a proxy, which brings back the same question. |
| C. No authentication | Nothing to do. | Any web page you visit could skip, rate or delete your media. |

The token is kept in `$XDG_RUNTIME_DIR/backdrop/web.json` (mode 0600) with the port, so `backdrop web --open` and
`backdrop status` can find a running server. `backdrop restart` (and so `just install`) hands the token and port to the server it starts
through `web-handoff.json` (0600, read once, good for a minute), so pages already open stay connected; stopping and starting `backdrop web` by hand makes a new token.

"Full control" stops short of running commands. The Config page shows the keys that run commands or pass arguments to
them (`display.mpv_args`, whose `--script=` loads code into mpv, `display.xwinwrap_args`, `menu.rofi_args`,
`offload.worker_command`, `audio_relay.watch_command`, `screensaver.on_enter` and `on_leave`, `display.smooth_rife`;
`readOnly` in `src/config/schema.js`) but never changes or resets them (403), and a live change to a visualizer instance
is refused its `command`, `xwinwrap` and `args` (`COMMAND_SETTINGS` in `src/visualizer/settings.js`), so a leaked token cannot become a shell. There is no cookie: cookies are scoped by host, not port, so one would reach
every other local server the browser visits, which could fetch the page with it and read the token out of it (before
3.113.0 the token went into the page and the cookie held it). A form or script on another site cannot send the
header without a CORS preflight, which this server never answers. Under systemd the printed address leaves the token
out, so it stays out of the journal.

### D6. Moving command logic into services

**Decided: services first, as a change of its own.** Done in 2.53.2: `src/services/RatingService.js` and
`DisplayService.js`, with the menu on them.

The commands print as they work: `RatingCommand.keep` rates, moves the file, syncs the playlists and prints the
item. The web server needs the same steps returning data. Before any route is written, the logic moves into
`src/services/` (rating: rate, skip, undo, advance; display: the playing item, mode, durations, parts on and off),
and the commands become thin layers that call a service and print its result. The menu calls the services too, so
it no longer prints to a stdout nobody reads.

- Recommended: do it as the first change, on its own, with the existing tests unchanged, so the refactor is checked
  before anything new depends on it.
- Alternative: have the server call the commands with output captured (`setJsonOutput`). Quicker, but the web
  server would parse its own JSON output, and errors would arrive as printed text.

## API

JSON in and out; errors are `{ error }` with a 4xx or 5xx status (a service's error is a 400 with its message).
`:monitor` is an output name such as `DP-3`. Routes marked *built* exist (`src/web/server.js`); the rest are still a
sketch for the later steps. Every built changing route sends a snapshot to the pages afterwards.

| Route | Does |
|---|---|
| `GET /api/state` *built* | `{ status, durations, settings, version }`: `status --json` (`DisplayService.status`), the durations in force (`{ image, video }`, each `{ seconds, set }`, set when next or the menu gave it), `settings.video_loop` for items that follow it |
| `GET /api/events` *built* | Server-sent events (D4): an `event: state` with the same snapshot on connect and on each change, one made at a time and never an older one after a newer |
| `POST /api/monitors/:monitor/next` `prev` *built* | `playingJson` of what the monitor plays now; next takes `{ query, tag, keywords, where }` (lists of strings) and `random`, kept for later nexts as `next --tag` keeps them |
| `POST /api/monitors/:monitor/keep` *built* | `{ rating: 1-3, next?, item? }` on the playing item: `{ item, warnings, playing? }`; with `item` (the id the page showed) a 409 when another plays there now |
| `POST /api/monitors/:monitor/skip` *built* | Skips the playing item (`{ item? }` as for keep): `{ item, warnings, playing }` |
| `POST /api/monitors/:monitor/speed` `dim` `bounce` *built* | `{ value, item? }`, value as the commands take it (`0.8`, `+10`, `on`, `reset`), item as for keep |
| `POST /api/undo` *built* | Undoes the last rating: `{ action: none \| undone, item, warnings }` |
| `POST /api/mode` *built* | `{ mode: video \| image \| toggle, monitor? }`: `{ mode, held }` |
| `POST /api/playlist` *built* | `{ tag?, query?, keywords?, where? }` (lists of strings), `min_rating?` and `kind?` (which switches the mode), `{ name }` for a saved one, or `{ clear: true }`, as `backdrop playlist`: `{ filter, monitors: { name: { count, fallback } } }`; the Library page's "Play these as the playlist" sends its filters, and the Now page's Playlist line has Clear |
| `GET /api/playlists` *built* | `{ playlists }`: the saved ones and the built-in ones (`PlaylistService.list`), each with its filters, `saved`, `active` and `count` |
| `POST /api/playlists/:name` `DELETE` *built* | Saves the filters in the body (as `POST /api/playlist`) under the name, 409 over one there is without `{ replace: true }`; or deletes it, 409 for a built-in one or one a visualizer preset shows. Both answer `{ playlists }` |
| `POST /api/daemon` *built* | `{ running: true \| false }`: starts or stops the daemon |
| `POST /api/parts` *built* | `{ wallpaper?, visualizer? }`, each true or false, as `start`/`stop --wallpaper`/`--visualizer`; a part turned on starts a stopped daemon |
| `POST /api/durations` *built* | `{ image?, video? }` as times (`90`, `5m`); `{ reset: true }` drops the durations only, `{ clear: true }` next's filters too (as `next --clear`) |
| `GET /api/media` *built* | A page of downloaded items (`LibraryService.list`): `kind` (all, video, image), `status` (shown: new and kept, new, kept, skipped, all), `min_rating`, `query`, `tag` and `where` (each repeated; `where` a condition, `src/library/where.js`), `keywords` (space-separated), `sort` (newest, oldest, largest), `page`, `per_page` (48, at most 100); answers `{ total, page, pages, per_page, items }` with `mediaJson` items |
| `POST /api/looks/NAME` *built* | `{ where, replace }`: keeps conditions as a named look (`library.looks`); 409 for one there is without `replace`. `{ name, looks }` |
| `DELETE /api/looks/NAME` *built* | Drops one of the user's; 409 for a built-in one or one a playlist or the schedule filters by. `{ looks }` |
| `GET /api/media/facets` *built* | The 60 most common tags with their counts and the saved searches' queries, `looks` (`{ name, tag, about, where, own, count }`, the named looks, the user's first), `measures` (`{ name, about, spread }`, the value at every twentieth of the library, which the sliders step through) and `colors` (`{ name, group, about, swatch }`), for the filters |
| `GET /api/history` *built* | `LibraryService.history`: `{ plays: [{ id, monitor, started_at, seconds, item }] }` newest first, as `backdrop history` lists them (`seconds` null while it plays); `?monitor=NAME` for one monitor, `?limit=N` (1-500, default 60) |
| `GET /api/media/:id` *built* | `mediaJson` with `analysis` (null until measured): `{ bars: [{ name, about, value, fill }], looks, shares: [{ name, share, swatch }] }`, which the details dialog draws; 404 for an unknown id |
| `DELETE /api/media/:id` *built* | Deletes the item's file and takes it out of every playlist, as `backdrop remove` (`LibraryService.remove`); a source's item stays skipped so a search does not bring it back; the Library dialog's Remove asks first |
| `POST /api/search` *built* | `{ kind: image \| video, query, orientation?, max_pages? (1-5, default 1) }`: searches the source and saves it, as `backdrop search-videos` (`SearchService.search`, the command run quietly); answers `{ summary, results }`, each result `{ id, kind, width, height, duration, author, page_url, status, downloaded, preview }` |
| `GET /api/search/:id` *built* | A saved search's results again, as `POST /api/search` gives them |
| `POST /api/downloads` *built* | `{ ids }`: downloads those waiting results in the background, as `backdrop download` does (its checks of size, length and duplicates); one download at a time, 409 while one runs |
| `GET /api/downloads` *built* | `{ job: { running, total, done, current: { id, received, size }, summary, error } \| null }`: the last download's progress, then its summary (with `errors`, each `{ id, error }`) |
| `GET /previews/:id.jpg` *built* | A result's picture from the source (Pexels' medium photo, or a video's still; `media.preview_url`, schema v14), fetched once by the server (https, from `images.pexels.com` only, at most 4 MiB) and kept under `paths.thumbnails/previews`, so the page's content security policy stays `img-src 'self'` |
| `POST /api/media/:id/rating` *built* | `{ rating: 0-3 }` (0 skips) on any item, playing or not: `{ item, warnings }` |
| `PATCH /api/media/:id` *built* | `{ speed?, dim?, bounce? }` as the commands take them; applied at once on a monitor playing the item, stored either way: `{ item }` |
| `POST /api/media/:id/play` *built* | `{ monitor }`: plays the item there now when that monitor's playlist has it (its mode and size decide), as `next` with it as the only match |
| `GET /thumbs/:id.jpg` *built* | The cached thumbnail, made on demand (`thumbnailFor`, two at a time, at the lowest priority) |
| `GET /api/visualizer` *built* | `VisualizerService.describe`: `{ running, enabled, error, wallpaper, preset, presets: [{ name, layout (its group's title), source, description, summary, screenshot }], none: { summary }, changed, instances: [{ name, look, changed, sent, fields }], choices, sleeveVersion }`; a sleeve instance's `fields` (`src/visualizer/styleFields.js`; a GLava one's gallery look, palette, module and sound settings, `galleryPresets.js`, `paletteStyles.js` and `moduleSettings.js`; null for others) are its lyrics, text, lettering, words, backing, opacity and now panel settings, `[{ group, id, label, current, choices: [{ name, changes }], needs, disabled }]`, each choice carrying the live changes it sends (null for a value no choice names), `disabled` saying why (the sleeve version it needs, read with `sleeve --version` at most once a minute, or a setting it waits on), the config's preset while the daemon is stopped; `screenshot` is when the preset's picture was taken (ms) or null |
| `GET /visualizer-shots/:name.jpg` *built* | A preset's screenshot (`PresetShots.js`), 404 until one is taken; the page adds `?v=<screenshot>` so a new one is fetched |
| `POST /api/visualizer/enabled` *built* | `{ on }`: turns the visualizer on or off |
| `POST /api/visualizer/live` *built* | `{ instance, changes }`: one instance's change as visualizer settings (`{ opacity: 0.6 }`, `{ placement: { anchor: 'top' } }`), checked against the section, kept until the daemon restarts (a `visualizer_set` control request); `DELETE` drops every change; or `{ instance, yaml }`, the Advanced box's YAML text for the instance |
| `DELETE /api/visualizer/live` *built* | Drops the live changes, back to the preset's look |
| `POST /api/visualizer/styles` *built* | `{ colors, lettering, words }`, each a style's name or null for the preset's own; those left out stay. For every preset until changed |
| `POST /api/visualizer/background` *built* | `{ name }`: what is behind every preset until changed, null for each preset's own. `GET /api/visualizer` has `background: { picked, names: [{ name, about }] }` |
| `POST /api/visualizer/preset` *built* | `{ name }`, null for none |
| `POST /api/visualizer/presets/:name` *built* | Saves the look with its changes as `visualizer.presets.<name>` (`setInFile`, which keeps comments) and switches to it; an existing name is a 409 unless `{ replace: true }` |
| `DELETE /api/visualizer/presets/:name` *built* | Removes a preset of the config file (`removeInFile`); a built-in one cannot be removed |
| `GET /api/config` *built* | `ConfigService.describe`: `{ path, host, errors, warnings, fields: [{ key, kind, choices, min, max, nullable, help, readOnly, value, default, inFile, host, applies }] }` (host: this machine's name where its `hosts` section sets the value) for every setting but the visualizer section, from the checks' info (`configFields` in `src/config/schema.js`); `applies` is live, command, daemon or web; a secret gives only `set` and `fromEnvironment` |
| `PATCH /api/config` *built* | `{ changes: { 'display.order': 'shuffle' } }`: checked with the whole config (rules between settings included), then written in place with `setInFile`, the values as given (`5m` stays `5m`); all or nothing |
| `DELETE /api/config/:key` *built* | Removes the key from the file (`removeInFile`), so its default applies; a `readOnly` key (one that runs commands, D5) is refused with 403, as it is by `PATCH` |
| `GET /api/stats` *built* | `StatsService.collect` without its raw rows: what `stats --json` prints (format in `json.md`) |
| `GET /api/doctor` *built* | `DoctorCommand.check`: `{ ok, failed, warned, checks }` as `doctor --json`; the page asks on request, since every library file is looked for |

## Pages

1. **Now playing**: a card per monitor with the thumbnail, title, rating, speed, dim and bounce, and next, prev,
   keep 1-3, skip and undo; above them the mode, the durations and the wallpaper and visualizer switches. The menu's
   keys work on the card last pointed at or focused (n, p, 1-3, s, u) through its buttons, so they carry the item
   shown and wait while the card is busy; keys typed into a field are the field's.
2. **Library**: a thumbnail grid with filters, paged (thumbnails of items never played are made as they scroll
   into view); a drawer with the item's details, rating, adjustments and "play next on ...", taking the menu's keys:
   1-3, s, u, and n and p, which step past an item a rating took out of the list and on across pages.
   **History**: what the monitors showed, newest first, each with its thumbnail, when and for how long, its rating,
   rating buttons and "play again on" the monitor it played on; it loads again as the monitors move on. 1-3 and s
   rate the tile last pointed at or focused (the newest at first), u undoes the last rating.
3. **Visualizer**: per instance, the look's settings as form controls applied live; presets to load, save and
   delete, and a gallery of them, each card with its screenshot (or a stand-in), name and description (or summary),
   the one in force pressed and a click loading another.
4. **Search**: words, kind, orientation and pages for a Pexels search; the results as tiles with their pictures,
   the ones still waiting picked with checkboxes and downloaded in the background, with progress; ones already in
   the library or skipped before are shown but cannot be picked.
5. **Config**: a form per section, each field with its default and a "needs a restart" mark.
6. **Status**: load level, screensaver, playback cost by kind and decoder, the bounce cache, and `doctor`'s
   checks.

## Testing

- Services: the existing command tests keep passing through the refactor (D6), plus service tests that check the
  returned data.
- Routes: request handlers driven over a real `http.Server` on port 0 with the fakes in `test/helpers/fakes.js`
  (`FakeMpvClient`, `makeConfig`), offline like the rest of the suite. The token, Host and Origin checks get their
  own tests.
- Front end: one optional browser test (Playwright or Chromium headless) that loads Now playing against a fake
  backend, skipped when no browser is installed, like the rofi and Xvfb integration tests.

## Order of work

1. Services (D6), with no behavior change.
2. `backdrop web`: the server, D5's checks, `/api/state`, `/api/events` and the Now playing page.
3. Library page and the media routes, with thumbnails on demand.
4. Visualizer page.
5. Config page.
6. Status page, `backdrop web --open`, and a systemd user unit (`SystemdCommand`).

## Decisions on scope

- **Port:** `web.port`, 7737 by default, so a bookmark keeps working; when it is taken, `backdrop web` takes a free
  port and says so (the token changes every run anyway, but for `backdrop restart`). `web.json` records the port in use.
- **Autostart:** not in the first version. `backdrop web` is started by hand or by its own systemd user unit; a
  `web.autostart` for `backdrop start` can follow once both have run side by side for a while.
- **Video previews:** thumbnails only in the first version. Serving the files with HTTP range requests is a later
  step for the library drawer.
- **Deleting items:** `remove` stays out of the first version. Skipping (rating 0) is there, and undo reverses it;
  a permanent delete waits for a confirmation flow of its own.
- **New config keys:** a `web` section with `port`, given defaults in `getUserDefaults()` like every key.
