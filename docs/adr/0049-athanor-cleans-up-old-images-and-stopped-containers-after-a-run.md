# 0049. athanor cleans up its own old images and stopped containers after a run

Date: 2026-12-27 · Status: accepted, on the owner's merge · Extends: 0004, 0011, 0037 · Source: ATH-50

Until now, old `athanor:<hash>` images stayed on disk until someone remembered
to run `athanor prune` by hand, and a stopped orphan container on a slot or
server lock that was never reused (for instance after lowering `maxRuns` or
`maxServers`) stayed behind and pinned its image too.

After a finished `athanor run` on a local Docker engine, at most once every 24
hours per state folder, athanor now cleans up its own stopped orphan containers
and old images automatically, reusing `athanor prune`'s 30-day age (`pruneDays`)
and in-use rules.

- **On by default, with no opt-out key.** Cleaning up old athanor images and
  stopped orphans is routine housekeeping for a tool meant to run many sessions
  on one computer. Adding a switch nobody asked for would widen the machine
  configuration for little gain; `pruneDays` in `config.json` already lets a
  machine owner keep images for longer.
- **After the slot and run file are free, bounded to 5 seconds.** Clean-up runs
  in-process after the run removes its container, releases its slot, and removes
  its scratch folder and run file. Runs within 24 hours of `<home>/last-prune`
  return after one `stat` with no Docker calls. On the one run a day that cleans
  up, a 5-second ceiling kills any slow or hung Docker call and leaves the rest
  for the next day, so a caller never waits noticeably and no detached background
  process is left behind.
- **One OS lock for the daily turn.** Concurrent runs coordinate through the
  same OS lock as run slots and servers (`<prefix>-prune-1`, port 47501 on
  macOS), which the OS frees even after a hard kill, so no lock file or stale
  lock rule is needed. The holder answers `{"prune":1}` only, exposing no repo,
  path or pid.
- **Safe around concurrent runs and foreign resources.** Clean-up skips remote
  engines (`!local`), defers without updating `last-prune` while another live
  run is starting up (`config` or `image` before its tag is known), re-checks
  each stopped container's OS lock and Docker state by full 64-hex ID before
  `docker rm` (without `-f`, `-v` for servers), and re-stats each image mark and
  live run file before `docker rmi` (without `-f`). Starting runs refresh any
  existing mark for their image as soon as its build context is hashed. Manual
  `athanor prune` stays images-only so its interface and claims stay unchanged.
- **Never alters a run's outcome, exit code or `--json` output.** Failures and
  timeouts are caught, reported in at most one plain sanitized line on stderr,
  and never change `RunResult` (`schema: 1`).
