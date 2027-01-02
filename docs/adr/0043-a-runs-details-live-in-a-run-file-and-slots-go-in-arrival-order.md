# 0043. A run's details live in a run file, and slots go in arrival order

Date: 2026-12-10 · Status: accepted, on the owner's merge · Extends: 0004, 0011 · Source: spec 0003 (ATH-26), now folded into `docs/spec/`, with the owner's decisions relayed on 2026-12-09

Several agent sessions on one machine ran athanor at once, and nobody could
tell which run held which slot, who was waiting, or whether a quiet container
was stuck. A run that waited too long was killed by its caller's own time
limit.

- **Three places, three reaches.** A run's details sit where their reach
  allows. The slot lock's answer (ADR 0004, 0037) crosses the network pipe on
  Windows and the loopback on macOS, so it gains only a random run id. The
  container's labels reach whoever can reach the engine, a remote engine's
  operator included, so they hold the run id, the owner label, the repo folder
  name, a named command's name and the start time, never a path, a branch or
  an argument. Everything else (worktree path, branch, arguments, phase,
  progress, queue entry) goes in the **run file**, `runs/<run id>.json` in the
  state folder (ADR 0011), which only the machine's readers of that folder see.
  A field can move outward later as an addition; moving one back would be a
  break.
- **Arrival order.** Every run joins the queue before it takes a slot, and the
  earliest live waiter takes the next free one. Without it the first waiter to
  poll after a release won, and an unlucky one could wait past its caller's
  limit. The owner chose this over showing a position alone.
- **Files and heartbeats, not locks, for waiters.** A lock per waiter would
  free itself when its process ends, but on macOS each lock is a port, and
  more ports is a wider footprint. A run file's heartbeat every 5 seconds, and
  a 15-second limit on its age, bound how long a waiter that died holds the
  queue up. The next run removes a file whose heartbeat is over 10 minutes old.
- **Giving up is its own exit.** `--max-wait` or `ATHANOR_MAX_WAIT` ends a run
  that got no slot with exit 75 and outcome `busy`. It never uses 124, which
  means the time limit ended a test, nor 125, which is a Docker or image fault
  and allowed an agent's host fallback until [ADR 0053](0053-when-athanor-cant-run-the-tests-stay-off-the-host.md).
- **Show, don't stop.** `status` flags a live run whose parent process has
  ended, and a container on a free slot, each with a `NEXT:` line. athanor
  stops and removes nothing on its own: a parent pid is a weak sign.

Runs in different state folders, and an older athanor that writes no run file,
take part in no queue order.
