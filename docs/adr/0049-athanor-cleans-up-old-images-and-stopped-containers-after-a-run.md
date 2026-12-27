# 0049. athanor cleans up its own old images and stopped containers after a run

Date: 2026-12-27 · Status: accepted, on the owner's merge · Extends: 0011 · Source: ATH-50

Until now, old `athanor:<hash>` images stayed on disk until someone ran
`athanor prune` by hand, and a stopped orphan container on a slot or server
lock that was never reused stayed behind and pinned its image too.

After a finished `athanor run` on a local Docker engine, at most once every 24
hours per state folder, athanor cleans up its own stopped orphan containers and
old images automatically, reusing `athanor prune`'s 30-day age (`pruneDays`)
and in-use rules.

- **On by default, with no opt-out key.** Cleaning up old athanor images and
  stopped orphans is routine housekeeping for a tool meant to run many sessions
  on one computer; `pruneDays` in `config.json` already lets a machine owner
  keep images for longer.
- **After the slot and run file are free, bounded to 5 seconds.** Clean-up runs
  in-process after the run removes its container, releases its slot, and removes
  its scratch folder and run file. Runs within 24 hours of `<home>/last-prune`
  return after one `stat` with no Docker calls. On the one run a day that cleans
  up, a single 5-second timer stops any slow or hung Docker call and leaves the
  rest for the next day.
- **No lock is needed.** Writing `<home>/last-prune` first narrows overlap to a
  moment, and two clean-ups running at once are harmless because the second
  removal simply fails and skips.
- **Safe around concurrent runs and foreign resources.** Clean-up skips remote
  engines (`!local`), checks each stopped container's OS lock before `docker rm`
  by full 64-hex ID without `-f` (`-v` for servers) so a container still copying
  outputs or running is untouched, and removes old images without `-f` (a run
  waiting for a slot already rebuilds if its image was removed, C26). Manual
  `athanor prune` stays images-only.
- **Never alters a run's outcome, exit code or `--json` output.** Failures and
  timeouts are caught, reported in at most one plain sanitized line on stderr,
  and never change `RunResult` (`schema: 1`).
