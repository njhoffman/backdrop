# Database

SQLite via the built-in `node:sqlite` module (synchronous). The schema version is stored in
`PRAGMA user_version` (currently 22); opening a database with a newer version fails rather than guessing.
Foreign keys are enforced, and file databases use WAL so the daemon and CLI can share them.

## Backups

`backups/` beside the database holds copies made with `VACUUM INTO` and checked before they count
(`src/database/backup.js`): `backdrop-YYYYMMDD-HHMMSS.db`, one every `library.backup_days` from the daemon's daily run,
and `...-vN.db`, the schema `N` database before a migration. The newest `library.backup_keep` of each kind stay. A
migration whose backup fails goes on, with a warning in the log. They are on the same disk, so they cover a bad
migration, a corrupt file or a mistake, not a lost disk.

To restore one (`backdrop doctor` prints this with the paths when the database fails its check): `backdrop stop`, remove
`backdrop.db-wal` and `backdrop.db-shm`, copy the backup over `backdrop.db`, `backdrop start`. With rating sync, the
next syncs bring back the changes made after the backup (`docs/specs/sync.md`).

## media

One row per item, from any source.

| Column | Notes |
| --- | --- |
| `id` | integer primary key, never reused |
| `kind` | `image`, `video` or `gif` |
| `source`, `source_id` | e.g. `pexels` / `12345`, `local` / `7`; unique together |
| `path` | library file; `NULL` until downloaded; unique |
| `original_name` | filename before import or download |
| `width`, `height`, `duration` | probed dimensions; used for the never-upscale filter |
| `fps` | average frame rate from ffprobe, or from mpv the first time an older item plays; `NULL` for images and until known. Added in v7 |
| `sha256` | content hash, unique; prevents duplicate imports |
| `status` | `new`, `kept` or `skipped`; follows the latest rating |
| `status_changed_at` | drives trash expiry |
| `speed` | mpv playback speed (0.01-100), one per item, default 1.0 |
| `dim` | 0 (none) to 100 (black), applied as mpv `contrast` = -dim, a plain darkening; added in v5, default 0 |
| `duplicate_of` | set when a download's content matched this media id; the item is never downloaded again. Added in v6; no foreign key, so it stays hidden if the original is removed |
| `bounce` | 1 or 0: the video plays backwards at its end and forwards again (`backdrop bounce`); `NULL` follows `display.video_loop`. Added in v10 |
| `preview_url` | a search result's picture, for the web Search page before it is downloaded. Added in v14 |
| `tags`, `variants` | JSON arrays; `tags` holds the source's own descriptions (e.g. Pexels alt text), `variants` download options `{url, width, height, ...}` |
| `author`, `page_url` | attribution |
| `added_at`, `updated_at` | timestamps (UTC) |

## media_tags

Words derived from each item, rebuilt whenever its `source`, `original_name`, `page_url` or `tags` change
(`src/library/tags.js`). Added in v7; the migration backfills every existing item.

| Column | Notes |
| --- | --- |
| `media_id`, `tag` | primary key; cascades on media delete |
| `origin` | `filename` (local imports), `page` (source page URL slug) or `description` (the `tags` column) |

Words are lowercased and split on punctuation and camelCase; words shorter than three letters, words with
digits (ids, resolutions, codecs) and stop words such as `pexels`, `uhd`, `video` or `the` are dropped.

## playback_stats

What playing an item costs, sampled by the daemon every 30 seconds from `/proc/<mpv pid>/stat`. A sample
counts toward an item only when that item played through the whole interval. Added in v8.

| Column | Notes |
| --- | --- |
| `media_id` | primary key; cascades on media delete |
| `seconds`, `cpu_seconds` | wall time sampled and the CPU time mpv used in it; average CPU % is `cpu_seconds / seconds * 100` |
| `hwdec` | decoder mpv last reported (`hwdec-current`): a hardware API such as `vaapi`, or `no` for software |

## plays

Each item a monitor showed, for `backdrop history`: `media_id` (cascades), `monitor`, `started_at` (ISO UTC) and
`seconds`, how long it stayed, `NULL` while it plays. The daemon writes them (`startPlay`, `endPlay`); a start
closes those a daemon that died left open (`closeOpenPlays`). The newest 5000 are kept. Added in v13.

## hangs

Items mpv stopped answering on while it played them. At two hangs (`HANGS_TO_DROP`) the daemon leaves the item out of
every playlist until its files change or `backdrop retry --hung`. Added in v16.

| Column | Notes |
| --- | --- |
| `media_id` | primary key; cascades on media delete |
| `hangs` | how many in a row; starts again when the files changed or the last one is over a day old, and is forgotten when the item plays through |
| `size`, `mtime_ms` | the item's file and its reversed and smoothed copies at the time: sizes summed, the newest mtime |
| `last_at` | the latest hang (UTC) |

## fingerprints

What near duplicates are found by (`src/library/similar.js`). Added in v18; `backdrop rescan` makes the missing ones.

| Column | Notes |
| --- | --- |
| `media_id` | primary key; cascades on media delete |
| `hashes` | 256-bit difference hashes of one frame, hex, joined by dots: whole, then cropped to 21:9, 16:9, 16:10, 3:2 and 4:3; empty for a picture too plain to compare |
| `sha256` | the content they were made from; another in `media` means they are out of date |

## measures

How each item looks in numbers (`src/library/measure.js`), told as milkglass's analysis tells projectM's presets. Added in v19; imports,
downloads, `backdrop rescan` and the daemon fill it in. The named looks an item has (`src/library/looks.js`) are rows of
`media_tags` with the origin `look` (`look:dark`), made again for every item when the looks change (the setting `looks` holds the conditions they were made by).

| Column | |
|---|---|
| `media_id` | The item, one row each |
| `brightness`, `contrast`, `dark`, `color`, `detail` | The average light (0 to 1), its spread, the share that is dark, how colorful, how detailed |
| `symmetry` | How alike its left and right are, 0 to 1, against the picture moved aside; null for one measured before schema v20, which is measured again |
| `motion`, `jerk` | For a video, how far frames are apart as at 30 a second, and how unevenly; null for an image |
| `flashes` | For a video, how many times a second its light goes there and back, counted over two seconds; null for an image, and for a video measured before schema v22, which is measured again |
| `colors` | Up to four main colors, a JSON list of `#rrggbb` |
| `shares` | How much of it each color covers, a JSON object of cells (`blue.1.2`: hue, lightness band, chroma band in OKLCH, `src/library/colors.js`) to shares of the picture; null for one measured before schema v21, which is measured again |
| `sha256` | The file the numbers are of; another one is measured again |

## ratings

Full history; the item's status follows its latest rating (`statusOf`): one a person gave before an import's own, then by
`created_at`, `origin` and `id` (`LATEST_RATING`).

| Column | Notes |
| --- | --- |
| `media_id` | cascades on media delete |
| `rating` | 0 = skip, 1-3 = keep |
| `orientation` | `landscape` or `portrait`, from the monitor resolution (portrait when height > width) |
| `resolution` | monitor resolution at rating time, e.g. `1920x1080` |
| `previous_path`, `rated_path` | file location before and after the rating; nullable for imports and pre-v4 history. `download --upgrade` renames them along with the file |
| `final` | 1 when undo must skip the rating: purge sets it on every rating of a purged item, `undo --discard` on one rating. Added in v9 |
| `created_at` | when it was given (UTC); a rating from the other machine keeps its own time |
| `origin` | `host:seq` of the sync log entry that carries it, unique (see sync_log). Added in v15 |
| `is_default` | 1 for the rating an import gives by itself, which counts only while nobody has rated the item. Added in v17 |

Adding a rating sets the item's status in the same transaction. Undo deletes the most recent rating
across all items and restores the status from the previous rating, or `new` if none is left.
The command restores `previous_path`; history without recorded paths uses the directory for the previous
status (inbox, media or trash). File moves are reversed if the database transaction fails. Re-rating an
import changes its effective latest rating while retaining history for undo.

## searches, search_results

`searches` records each query with its source and parameters as JSON. `search_results` links a search to
the media it returned with its rank; recording the same pair again updates the rank. When an item turns out
to duplicate another, its results move to the original (keeping the better rank), and later searches that
return it credit the original, so the original lists every query that found either copy.

## imported_files

One row per source file the importer has looked at: `source_path` (primary key), `size`, `mtime_ms`,
`sha256`, `media_id` (set null if the media is deleted), `status` (`imported`, `duplicate`, `too_small`,
`unsupported`, `failed`), `detail`, `checked_at`, and `ffprobe_version` (v11), so an unsupported file is probed again
after an FFmpeg upgrade. A file is re-examined only when its size or mtime changes, or
its item lost its file to the trash purge and is kept again. An item you skipped never comes back, also when its file is named to `backdrop import`. v12 indexes `search_results` and
`imported_files` by `media_id`.

## sync_log

Every rating, undo, speed and bounce change made here or received from the other machine, for rating sync
(`docs/specs/sync.md`). Added in v15, backfilled from the history at the migration.

| Column | Notes |
| --- | --- |
| `host`, `seq` | primary key: the machine's id (the `sync.host` setting) and its own counter (the `sync` sequence) |
| `kind` | `rating`, `undo`, `speed` or `bounce` |
| `item` | `source:source_id`, or `sha256:HASH` for a local import; indexed |
| `payload` | JSON: the change, and for a rating the item's source fields |
| `created_at` | when the change was made, on its machine's clock |
| `applied` | 0 while the item is not here yet; applied when it arrives |

## settings

JSON values by key:

| Key | Value |
| --- | --- |
| `mode` | `video` or `image`, as `backdrop mode` set it |
| `mode_hold` | the mode the load or battery holds over it, or null |
| `last_media:<mode>:<monitor>` | the item a monitor showed last in a mode, where its playlist resumes |
| `playlist_filter`, `schedule_filter` | the filter `backdrop playlist` set, and the `display.schedule` rule in force |
| `wallpaper_preset` | the wallpaper preset playing in place of the library, or null |
| `audio.hold` | the audio relay role `backdrop audio hold` keeps |
| `span` | whether `backdrop span` is on, over `display.span` |
| `visualizer_auto`, `visualizer_prefer` | the automatic preset on or off, and what it follows |
| `offload_accept`, `offload_send`, `offload_paused` | the `backdrop offload` switches over the config |
| `bounce_encodes` | encodes per day for `doctor`, the last week |
| `notify_id:<name>`, `notify_waiter:<name>` | the notification a later one replaces, and its waiter |
| `source_rate_limit:<source>` | a source's rate limit as its last response gave it |
| `sync.host` | this database's id for rating sync, made once |
| `sync.sent` | `{ host, seq }`: how far this database's own changes went out, which shows a restore from a backup |
| `sync.downloads_recent` | when each of the last hour's downloads of kept items ran, for `sync.downloads_per_hour` |
| `sync.download_failed` | kept items whose download failed, by id, with when; tried again after a day |

## Transactions

`transaction(fn)` nests: inner calls use savepoints, so a caught inner failure rolls back only its own work.

## sequences

Named counters (`nextSequence(name)`) that only count up. Local imports use the `local` sequence so
`local-<n>` names are never reused after deletion; rating sync numbers this machine's changes with `sync`, kept
past its entries already in the log.
