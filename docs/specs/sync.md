# Rating sync

Ratings and the attributes a person gives an item (speed, bounce) follow it between machines (minerva and charon),
both ways, over SSH. Media files do not travel: each machine downloads or imports its own. Dim stays per machine.
Decided 2026-11-15 (what syncs) and 2026-12-12 (when it runs, what a missing item does).

## The change log

Every database has a host id (`settings` key `sync.host`, random, made by the v15 migration) and a change log,
`sync_log`, keyed by (host, seq): each machine numbers its own changes, and keeps the other's with their numbers.

| kind | payload | written by |
|---|---|---|
| `rating` | `rating`, `orientation`, `resolution`, and `media`, the item's source fields (to make a row for an item the other machine lacks) | `addRating` |
| `undo` | `origin`, the `host:seq` of the rating it takes back | `undoLastRating` |
| `speed` | `speed` | `setSpeed` |
| `bounce` | `bounce` (true, false or null) | `setBounce` |

Each entry names its item by `item`: `SOURCE:SOURCE_ID` (`pexels:123`), or `sha256:HASH` for a local import, which
has no shared id; an item with neither is not logged. Each entry has its `created_at`, UTC, as SQLite writes it.

A rating keeps the entry that made it in `ratings.origin` (`host:seq`). The migration logs every rating there was
(marked `backfill`) and every speed and bounce set, so the first exchange carries the whole history. A backfilled
rating is added like any other, also to an item already holding one of the same value: 3.113.0 left those out, which
could leave the machines with different statuses, and since 3.113.1 a sync adds the rows it had left out.

## Merging

- **Ratings** merge as a set: a rating from the other machine is added (`final`, so undo here never takes it back).
  An item's status comes from its latest rating, wherever it was made: by `created_at`, then origin (see Time).
- **An import's own rating** (`library.default_import_rating`) comes after every rating a person gave, whatever their
  times: its entry has `default: true` in the payload and its row `is_default = 1`. Importing here a file skipped or
  rated on the other machine therefore keeps that rating on both. A machine on a schema before v17 stores such an entry
  as an ordinary rating, and its upgrade marks it from the log. Imports from before v17 are not marked, since nothing
  tells them from ratings a person gave.
- **Undo** removes the rating its `origin` names, wherever that rating was made, and the status follows.
- **Speed and bounce**: the latest `created_at` wins (the host id breaks a tie). All the keys an item has count together
  (`syncItems`: its source, its content hash, those its ratings came under), as a file imported on one machine and
  downloaded on the other is logged under both.
- **Time**: a change made here is stamped no earlier than a second past the newest change to its item already in the
  log, so a clock running behind the other machine's cannot put it before one it follows. Ratings in the same second
  are ordered by their origin (host, then seq), which both machines hold alike, never by local row ids.
- **An item the machine lacks**: a Pexels (or other source) item gets a row with no file from the entry's `media`
  fields, so a skip stops it being downloaded, and a keep queues it for download (`sync.download_kept`). A local import
  stays an entry not yet applied (`applied = 0`) until a file with that sha256 is imported here, which applies it.
- **Files follow the status**: a skip moves the file to the trash and out of the playlists; a keep moves it to the
  library (from the inbox or the trash); new puts it back in the inbox, as rating and undo here do.

## The exchange

`backdrop sync` connects to `sync.peer` over SSH and runs `sync.command` there (`backdrop sync --serve`), speaking
JSON lines on stdin and stdout:

1. client: `{ type: 'hello', protocol, host, name, seen }`, where `seen` maps each host id to the highest seq it holds
2. server: the same hello, with `entries`, every entry the client has not seen
3. client applies them, then sends `{ type: 'entries', entries }`, every entry the server has not seen
4. server applies them and answers `{ type: 'done', applied }`

After the confirmation each side drops the bulk of the rating entries the other's hello said it holds (variants, tags,
attribution: most of an entry), keeping what names the item. A new entry kind raises `SYNC_PROTOCOL`: machines on
different protocols refuse at the hello, so neither drops entries the other cannot read.

Both sides move files and update their own daemon's playlists as they apply. Downloads of kept items wait for each
machine's own `backdrop sync` (the server side would hold the session open), which downloads the kept items of a
source that have no file, after the exchange: at most 10 a sync and `sync.downloads_per_hour` (30) an hour, the longest
kept first, so a first sync's hundreds trickle in over the turns, and none while the disk holding the inbox has less
free than `sync.min_free_gb` (10). One that fails (no variant big enough here, a dead link) waits a day;
one a rate limit or a lost connection kept from being tried (`unreached`) is tried at the next sync. A variant whose file is
smaller than listed is kept with its real size in `media.variants`, so it is not picked again. `sync-status.json`'s `kept`
says what waits, `{ missing, failed, held }`; the disk holding them back is logged and notified once (`sync.downloads_held`).
The serving side gives up a client that sends nothing for `EXCHANGE_TIMEOUT_MS`. One sync runs at a time per machine (`sync.lock` in the runtime dir). The
downloads hold `sync-downloads.lock` instead, so ratings go both ways while they run.

### After a restore from a backup

`sync.sent` holds the highest of a database's own numbers it has sent, written before each send. A peer that has seen
more has changes made after the backup this database was restored from. Changes made since the restore then share
numbers with those, so they move to a new host id (`renumberRestored` in `src/sync/log.js`), and the old id's entries
past `sync.sent` come from the peer, in the same sync or the next. A change made before the backup and first synced
after it is then held under both ids: twice in the history, with one time.

## When

With `sync.peer` set, the daemon runs `backdrop sync --quiet --no-download` as a child, and after it `--downloads`
(hidden) when kept items lack a file: within `CHECK_MS` (15 s) of a change made
here (the log's own head moved), and every `sync.interval_minutes` (5) for the other machine's changes. A failed
sync (the peer off, asleep, or off the LAN) is retried at the next turn, and logged once per
reason until one works; the last result is in `sync-status.json` in the
runtime dir, for `backdrop sync status`.
