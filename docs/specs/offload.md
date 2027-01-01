# Offload: encodes on another machine

Agreed 2026-11-15. A laptop (charon) has its reversed (bounce) and smoothed copies made by an always-on desktop
(minerva) instead of itself. Media and ratings are not shared by this; rating sync is separate (TODO.md, project 11).

## Pieces

- `offload.hosts` lists SSH destinations, tried in order. Empty (the default) encodes here, as before.
- `backdrop worker` (hidden, `src/offload/worker.js`) runs on the host, one job per invocation.
- `RemoteEncoder` (`src/offload/RemoteEncoder.js`) is the daemon's side. `Daemon.checkOffload` asks the hosts on
  start and every 5 minutes (`backdrop worker --hello`); the first that answers with this protocol is used.
- `src/offload/jobs.js` keeps a record of each running job on the host, and `src/offload/switches.js` the switches
  (see Seeing and switching it).
- `src/offload/protocol.js` holds what both agree on: `PROTOCOL` (bumped on any change of shape), the job check and
  the heartbeat.

- A worker that hears nothing for its heartbeat limit, as when this machine sleeps, or whose disk is full, answers
  `failed { code: stopped }`: the job is no fault of the video's and goes back in the queue. An encode that fails is left
  out for an hour, then 6, then a day (`daemon/FailedItems.js`), and a full disk here holds every encode for 10 minutes.

## A job

1. rsync uploads the source to `<host's paths.worker>/in/<key><ext>` (`--partial`, so a cut upload resumes).
2. `ssh <host> -- bash -lc 'exec systemd-run --user --scope --quiet -p MemoryMax=<memory_max> -- <worker_command>'`.
   A login shell, since node is on PATH only there on minerva. The job goes on stdin as one JSON line:
   `{ protocol, job: { kind: reverse | smooth, key, ext, bytes, media: { kind, duration, fps, width, height, speed },
   size?, target? } }`. `key` is the copy's key (`copyKey`: a sha256, or `<sha256>@<speed>.reversed`), so copies
   keep their names everywhere.
3. The worker answers JSON lines: `waiting` (another job holds `worker.lock`), `started`, then `done { file }` or
   `failed { code, error }` (`protocol`, `invalid`, `input`, `unsupported`, `encode`, `rife-timeout`, and `refused` and
   `stopped`, see Seeing and switching it).
4. rsync fetches `<dir>/out/<file>` with `--remove-source-files` to `<target>.remote.tmp`, renamed into place. A
   smoothed copy's size record is written here.

The worker uses its own config for how: `display.smooth_rife`, `display.smooth_gpu` and its encoders
(`defaultEncoders`). The client says what: the kind, the size (for this machine's monitors) and the frame rate.

## Never left running

The worker stops its job when stdin closes or no line arrives for 90 s; the client writes `{ ping: true }` every
15 s and closes stdin after the last event. Stopping a job here kills the SSH session, which closes the worker's
stdin. ssh runs with `ServerAliveInterval`, and the job in a `MemoryMax` scope: on 2026-11-15 an endless ffmpeg
filled minerva's 15 GiB and swap and froze it, since the kernel's OOM killer acts long after swapping starts.
A stopped job keeps its source and chunks for the next attempt; leftovers older than a day are cleared.

## Gates

A job on a host does not load this machine, so with a host available the bounce and smoothing queues ignore this
machine's load level and idle gate, and a load rise does not stop a remote job (`pause`, `tick`). They still share
one slot. When a job finds the host gone (upload or ssh fails before the worker starts) the host is dropped until
the next check and the job goes back to the front of the queue, for this machine's gates to start here. A job the
host could not make (`failed`) is not retried here: smoothing locally would mean hours on a laptop.

A copy made on the host whose download failed is recorded in `offload-finished.json` beside the copies here (host, file
and the job, for the day the host keeps it): the same job's next attempt on that host fetches it before anything is sent.
A session still open `DONE_GRACE_MS` (30 s) after the worker said `done` or `failed` is ended here.

## Seeing and switching it

Agreed 2026-12-04. `backdrop offload` (`OffloadCommand`, `src/services/OffloadService.js`) shows and switches both
sides; every action takes `--host NAME` to run there over SSH (`backdrop offload <action> --json` in a login shell,
the backdrop command being `offload.worker_command` without its `worker`).

- **Job records.** A worker with a job keeps `<paths.worker>/jobs/<pid>.json` (`src/offload/jobs.js`): the client
  (`SSH_CONNECTION`, named by `getent hosts`), the client's media id (`id`, an optional job field), kind, key, size,
  and `waiting` or `encoding` since when, with `progress: { done, total }` chunks while encoding (3.28.0: the encoders'
  `onProgress`, written at most every 3 s and always the last). A record whose pid no longer runs with its /proc start time is dropped by
  whoever lists them. `backdrop status` and `backdrop offload` list them, with or without a daemon here, and the
  hello answer carries them, so the client's state shows what its hosts are doing at each check.
- **Switches** (`src/offload/switches.js`), kept in the database until set back with `default`:
  - `accept on|off` (default `offload.accept`): the hello answers `accepting: false` and the worker fails a job
    with `refused`, so clients encode elsewhere. Jobs already running go on.
  - `send on|off` (default `offload.send`): the daemon asks no host and encodes here. A job already on a host goes on.
  - `pause` / `resume`: the bounce and smoothing queues start nothing, here or on a host; a pause stops the job
    running (its chunks kept, queued again at the front). It lasts across restarts.
  `send`, `pause` and `resume` reach a running daemon as an `{ offload: true }` control request.
- **Stop.** `offload stop` sends SIGTERM to the workers here. A worker ends its job as for a lost client, keeping the
  source and chunks, and answers `failed { code: stopped }`. The client counts `refused` and `stopped` like a host
  gone: the host is dropped until its next check and the job goes back to the queue, for this machine's gates. Stop
  ends what runs now; with `accept on` the client sends the job again at its next check, so `accept off` (on the
  host) or `pause` (on the client) is what keeps work from coming back.

The client's `state.json` has `offload_status: { send, paused, checked_at, hosts }`, `hosts` being what each host
asked answered (`available`, `accepting`, `smooth`, `version`, `jobs`, `reason`); the check writes the state again.

## Not yet

- The worker fetching Pexels sources itself, which would save the upload when away from home.
- More than one job at a time, or several hosts at once.
