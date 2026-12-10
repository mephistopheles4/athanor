# Spec: who holds a slot, who waits, and how far each run has got — V1

Status: proposed, revision 2. Tier: standard. Item: ATH-26. Claims: `WH<n>`.

<!-- toc -->

- [Objective](#objective)
- [The owner's decisions (relayed by the lead, 2026-12-09)](#the-owners-decisions-relayed-by-the-lead-2026-12-09)
- [Where each piece lives](#where-each-piece-lives)
- [Behaviour](#behaviour)
- [Commands](#commands)
- [Project structure](#project-structure)
- [Code style](#code-style)
- [Testing strategy](#testing-strategy)
- [Success criteria](#success-criteria)
- [Boundaries](#boundaries)
- [Trade-offs](#trade-offs)
- [Out of scope (deferred)](#out-of-scope-deferred)
- [Open questions](#open-questions)

<!-- /toc -->

## Objective

Several agent sessions, each in its own worktree, run `athanor run check` on
one machine at once. Today a person or a lead session can't tell which of them
holds which slot. `docker ps` shows `athanor-slot-1` to `-3` with an age and
CPU use. `athanor status` shows a pid, a repo folder name and a start time for
each held slot. It shows nothing about a run that is still building its image,
taking its snapshot or waiting for a slot. A waiting run holds no lock, so it
doesn't show at all. Nobody can tell whether a quiet container is stuck or
slow, who is waiting, or in what order. When a caller has its own time limit,
such as an agent harness that ends a command after 10 minutes, a run that waits
too long is killed from outside. A killed run can leave a container behind,
and nothing says who it belonged to.

This spec makes every live run on the machine visible. For each slot holder
and each waiting run, `athanor status` shows the **owner** (a label the caller
sets, the worktree and the branch), what the run runs (the named command and
its arguments), since when, its **phase**, and its **progress** (output lines,
age of the last output, time used of its limit). Waiting runs take slots in
the order they arrived, and `status` shows each one's position. A run can give
up waiting after a set time and exit cleanly. A container left behind shows
whose it was.

The user is a person or a lead session watching several runs on one machine.
The task a new user completes: with three sessions running `athanor run check`
at once and a run limit of 2, run `athanor status` and name, for each of the
three runs, the session, the branch, whether it holds a slot or waits (and in
which position), and when it last printed output.

## The owner's decisions (relayed by the lead, 2026-12-09)

The owner's words, relayed by the Brigade lead: "Athanor should keep track
and keep it ... first in, first serve. For the other two, I will go with your
picks."

| Decision | Choice |
| --- | --- |
| The queue | Arrival order, first come first served (Behaviour 5, WH6); not position shown alone |
| A run that gives up waiting | Exit 75 with `outcome: "busy"` (Behaviour 6, WH7); 125 stays a Docker or image fault, which allows the host fallback |
| The branch | In the run file only; never a container label (WH8) |

## Where each piece lives

A run's details sit in three places. Each place has a different reach, so each
holds only what that reach allows.

| Place | Who can read it | What it holds |
| --- | --- | --- |
| The slot lock's answer (ADR 0004, 0037) | Any local program; on Windows, possibly a signed-in user elsewhere on the network; on macOS, a Mac engine's `serve` containers and image builds | Today's fields (`pid`, `started`, `repo`, `limit`) and one new field, `run`: the run's random id. Nothing else. |
| The **run file**, `<state folder>/runs/<run id>.json` | The machine's account that owns the state folder, and whoever the state folder's mode lets in (ATH-5) | Everything `status` shows: owner label, worktree path, repo folder name, branch, command name and arguments, pids, times, phase, progress, queue entry |
| The test container's labels | Whoever can reach the Docker engine; with `allowRemoteDocker`, that engine's operator | `athanor.slot` (today), `athanor.run`, `athanor.owner` (when set), `athanor.repo`, `athanor.command`, `athanor.started`. Never a path, a branch or an argument. |

The labels are set when the container starts and can't change after, so they
hold no phase or progress. They exist so that `docker ps` alone, and a
container left behind after its run is gone, still say whose it was.

## Behaviour

1. **The owner label.** `ATHANOR_OWNER` names the caller, such as a Brigade
   member's name or a session label. An empty variable counts as unset. A
   value longer than 64 characters, or with a character outside letters,
   digits, space and `. _ - : @ / +`, ends the run with exit 125 before
   anything starts. The message says what was wrong, and the `NEXT:` line says
   to set a shorter value of those characters, or unset it. With no owner
   label, `status` names the worktree and branch alone.
2. **The run file.** Every `athanor run` writes its run file as soon as it has
   read its configuration and found the repo root. The file is named by a
   random id from Node's crypto source (ADR 0011). It holds:
   `schema`, `run`, `pid`, `parentPid`, `started`, `owner` (when set),
   `worktree` (the repo root, a full path), `repo` (its folder name), `branch`
   (the short branch name, or `detached at <12-hex commit>`), `command` (the
   named command's name, or `null` for a command given on the command line),
   `args` (the full argument array the container runs), `phase`,
   `phaseSince`, `waitingSince` (while waiting), `slot` and `slotSince` (once
   held), `timeLimitSeconds`, `output` (`lines`, `bytes`, `lastAt`) and
   `heartbeatAt`. The run writes it by writing a temporary file and renaming
   it over the old one. It writes again on each phase change, at most once
   every 2 seconds while output flows, and at least every 5 seconds as a
   heartbeat. A failed write is retried at the next tick and never ends the
   run. The run removes the file on every ending: pass, fail, time limit,
   memory, interrupted and error.
3. **Phases.** `config`, `image` (finding or building the test image),
   `snapshot`, `waiting`, `starting` (packing a base, clearing the slot's old
   container, starting the new one), `running`, `copying` (outputs) and
   `cleaning`. They follow the steps `runInner` already takes.
4. **Progress.** While `running`, the run counts the lines and bytes of the
   test's stdout and stderr as it streams them, and the time of the last
   output. It keeps no copy of the output. `status` shows the line count, how
   long ago the last output came, and the time used of the run's limit, such
   as `412 lines, last output 3 s ago, 4m 12s of 15m`.
5. **The queue.** A run that finds every slot taken enters the queue: its run
   file gets `phase: waiting` and `waitingSince`. A waiter is **live** while
   its heartbeat is less than 15 seconds old. When a slot is free, the live
   waiter with the earliest `waitingSince` takes it; ties go to the lower run
   id. A waiter that sees an earlier live waiter leaves the free slot alone
   and keeps waiting. A waiter whose heartbeat is 15 seconds old or more is
   skipped, so a frozen or killed waiter holds the queue up for 15 seconds at
   most. Its position is its place among live waiters, from 1. The progress
   line a waiting run prints today also names its position:
   `waiting for a free run slot: all 2 are in use, 1 run ahead of this one. athanor status shows who holds them.`
6. **Giving up.** `--max-wait <minutes>` on `athanor run`, or
   `ATHANOR_MAX_WAIT` in minutes, sets how long a run waits for a slot; the
   flag wins. An empty variable counts as unset. The value is a whole number
   from 1; any other value ends the run with exit 125 and a `NEXT:` line. With
   neither set, a run waits as long as it takes, as today. When the time
   passes, the run leaves the queue, removes its run file, starts no
   container and ends with exit 75 and `outcome: "busy"`. Its message says how
   long it waited and how many runs held slots, and the `NEXT:` line says to
   run again later, or to run `athanor status` to see who holds them. It never
   uses 124, which means the time limit ended a test.
7. **Status, in text.** `athanor status` prints today's lines, then one line
   for each live run, slot holders first by slot, then waiters by position:
   - `slot 1: athanor-review (worktree slot-owner, branch fix/x), check, running 4m 12s of 15m, 412 lines, last output 3 s ago, since 01:02:03Z (as the run reports).`
   - `waiting 1: build-7 (worktree w2, branch main), fast, waiting since 01:05:40Z, 1m 2s.`
   - `run pid 4412: build-9 (worktree w3, branch spec/y), types, building the test image since 01:06:00Z.`

   The arguments show after the command when there are any, cut to 80
   characters in text. A value from a run file or a label is printed with
   control characters replaced by `?`.
8. **Status, in JSON.** `status --json` keeps `schema: 1` and adds: `run` on
   each slot entry; a `runs` array, one entry per run file, with every field
   the file holds plus `position` for a waiter and `live` (false when the
   heartbeat is stale); and, on each `containers` entry, `run`, `owner`,
   `repo`, `command`, `started` and `running` (true when Docker reports the
   container running). These are additions; nothing is removed or changes
   meaning.
9. **A caller that has ended.** `status` checks each live run's `parentPid`.
   When that process is gone, the run's line adds
   `its caller (pid 3120) has ended` and a `NEXT:` line: stop pid 4412 if
   nobody needs this run. On Windows and POSIX the check is
   `process.kill(pid, 0)`. A reused pid can hide an ended caller, so the line
   says what athanor can tell, not more. athanor stops nothing on its own.
10. **Leftovers.** A container on a slot nobody holds is an orphan, as today.
    `status` now prints its labels: owner, repo, command and start time, and
    whether it is still running. Its `NEXT:` line says
    `docker rm -f <name>` removes it, or the next run on that slot does. A run
    file whose heartbeat is older than 15 seconds and whose run holds no lock
    belongs to a run that ended without cleaning up. `status` shows it once,
    as `ended without cleaning up`, with its owner. The next `athanor run`
    removes run files whose heartbeat is more than 10 minutes old, beside the
    stale files `clearStale` already removes.
11. **Older versions.** An older athanor's run writes no run file, so `status`
    shows it only through its lock answer, as today, and it doesn't join the
    queue: it can take a free slot ahead of a waiter. An older `status`
    ignores the new `run` field. The README says to update every caller on a
    machine together.

## Commands

From the repo root, in an agent session (AGENTS.md):

- `npm ci --ignore-scripts`, once per worktree.
- `athanor run fast`, `athanor run types`, `athanor run check`; add
  `--untracked` for new files.
- `node test/run.mjs docker`, on the host, for the label check against real
  Docker.
- `node scripts/toc.mjs` after a heading change in any doc.

## Project structure

- `src/runs.ts` (new): the run file (write, heartbeat, remove, read all,
  stale), the queue order, and the owner label check. No printing (ADR 0003).
- `src/slots.ts`: `acquire` takes a `mayTake(slot)` check that the queue
  supplies, and the holder answer gains `run`.
- `src/index.ts`: `runInner` writes the run file and its phases, counts
  output, applies `--max-wait`; `status` reads run files and labels.
- `src/container-settings.ts`: the five new `--label` pairs.
- `src/docker.ts`: `listSlotContainers` reads the labels and the running state.
- `src/cli.ts`: `--max-wait`, `ATHANOR_MAX_WAIT`, `ATHANOR_OWNER`, exit 75,
  the new status lines.
- Tests in `test/fast/runs.test.ts` (new), `test/fast/slots.test.ts`,
  `test/fast/cli.test.ts`; the label check in the docker tier.
- Docs: README (status, exit codes, environment variables, the accepted-class
  lines below), GLOSSARY (owner label, run file, phase, queue, live), the
  threat model, and an ADR for the three places and the queue order.

## Code style

As the repo's code: plain functions, comments that say why, errors as
`AthanorError(message, next)`. A run file is read as untrusted JSON, like a
lock answer:

```ts
const isRunFile = (v: any): v is RunFile =>
  v !== null && typeof v === 'object' && !Array.isArray(v) &&
  v.schema === 1 && typeof v.run === 'string' && /^[0-9a-f]{16}$/.test(v.run) &&
  Number.isInteger(v.pid) && typeof v.started === 'number' && typeof v.phase === 'string';
```

## Testing strategy

Each claim gets one test, named by its id, in the fast tier with the fake
Docker and real git, unless the claim says otherwise. Tests that need time to
pass (heartbeats, `--max-wait`) take `@internal` options for the intervals
(ADR 0003), so no test waits more than a few seconds. CI's Windows and macOS
jobs run the fast tier, which carries the cross-platform evidence.

## Success criteria

- **WH1** An `ATHANOR_OWNER` of 65 characters, or one holding a newline, ends
  `athanor run` with exit 125 and a `NEXT:` line before any Docker call; a
  valid one shows in `status`, `status --json` and the `athanor.owner` label.
- **WH2** During a run, exactly one run file exists for it in
  `<state folder>/runs/`, with every field in Behaviour 2; after each of
  pass, fail, time limit, interrupted and error, none does.
- **WH3** `status` names the phase of a run that is building its image, and
  of one taking its snapshot, though neither holds a slot.
- **WH4** While a test prints, `status --json` shows `output.lines` rising and
  `output.lastAt` within 5 seconds of the last line, and the text line shows
  the time used of the limit.
- **WH5** With a limit of 1 and three runs started one after another, `status`
  shows one holder and two waiters at positions 1 and 2, in arrival order.
- **WH6** In that setup, the slots go in arrival order; and a waiter whose
  heartbeat is stopped is passed over within 15 seconds.
- **WH7** With `--max-wait 1` (interval shortened for the test) and every slot
  held, the run ends with exit 75, `outcome: "busy"`, a `NEXT:` line, no
  `docker run` call and no run file left.
- **WH8** The `docker run` arguments carry exactly the six `athanor.*` labels
  in "Where each piece lives", and none holds the worktree path, the branch
  or an argument. In the docker tier, `docker inspect` shows them.
- **WH9** The slot lock's answer has exactly today's fields plus `run`.
- **WH10** A container left on a free slot shows in `status` with its owner,
  repo, command, start time, whether it runs, and a `NEXT:` line.
- **WH11** A run file with a stale heartbeat and no held lock shows as
  `ended without cleaning up`; the next run removes one more than 10 minutes
  old.
- **WH12** A run whose parent process has ended shows `its caller ... has
  ended` and a `NEXT:` line; athanor stops nothing.
- **WH13** README, GLOSSARY, the threat model and a new ADR say what this spec
  adds, and the accepted-class lines below change in the same pull request.

## Boundaries

- **Always:** keep the lock answer to today's fields plus `run`; keep paths,
  branches and arguments out of labels; give every new refusal a `NEXT:` line.
- **Ask first:** any new field in the lock answer or a label; any change to
  the queue order; stopping or removing anything on the user's behalf.
- **Never:** a new port range or lock kind; a network call; a copy of test
  output on disk; a change to what reaches the test container.

**Security.** This matches nothing on the sensitive-work list as written:
the locks stay as they are, and nothing new reaches the container. It changes
what athanor records and shows, so it updates the accepted class "What athanor
records, shows and leaves behind": the run file holds the worktree path, the
branch, the owner label and the arguments while a run lives (the arguments are
in the host's process list already), and the engine's record of a container
gains the owner label, the repo folder name and the command name. The README
lines for "The Windows slot pipe on the network" and "Containers on a Mac"
add the run id to the fields they list. The guards here (the owner label's
characters, control characters replaced when printing) keep labels and
terminal output well formed; they guard against no attacker, so they add no
hardening.

## Trade-offs

- **Detail against reach.** Interaction capability (a reader sees everything
  in one command) pulls against security (the lock answer crosses the network
  pipe on Windows and the loopback on macOS). Taken: details in the run file
  only; the lock answer gains a random id. The labels sit between: enough for
  `docker ps` and leftovers, no path, branch or argument. Driver: no business
  driver is written in AGENTS.md, so this leans to what is cheaper to reverse.
  A field added later is an addition; a field removed is a break.
- **An ordered queue against a simple race.** Reliability for a caller with
  its own time limit pulls against simplicity: today the first waiter to poll
  after a release wins, so an unlucky one can wait past its caller's limit.
  Taken: arrival order (the owner's decision). Cost: a run file per waiter, a 15-second hold-up
  when a waiter dies, and no order between runs with different state folders
  or with older versions.
- **Files against locks for waiters.** A lock per waiter would free itself
  when its process ends, but on macOS each lock is a port, and 64 more ports
  is a wider footprint. Taken: run files with a heartbeat. Cost: staleness of
  up to 15 seconds, and cleanup of files a killed run leaves.
- **Labels against `docker ps` alone.** Branch and arguments are what a reader
  of `docker ps` most wants after the owner. Taken: out of labels, because a
  branch name or an argument can carry anything, and labels reach a remote
  engine. `athanor status` shows both. The owner kept this pick.
- **A caller that has ended: show, don't stop.** Stopping an orphaned run
  would free its slot sooner, but a parent pid is a weak sign (it may be a
  shell that ended normally while its child goes on). Taken: show it with a
  `NEXT:` line.

## Out of scope (deferred)

- `athanor serve`'s owner label and run file: servers already show name and
  port; the same fields can follow in their own spec.
- A `--watch` or follow mode for `status`.
- Stopping a run from `status` (`athanor stop <run>`).
- A way for the agent harness itself to set `ATHANOR_OWNER`; Brigade, or the
  repo's agent docs, can set it per session.
- Holding athanor's own `athanor.json` time limit (15 minutes) under an
  agent harness's 10-minute command limit: a note for AGENTS.md, not this
  change.

## Open questions

None. The three in revision 1 are settled in
[The owner's decisions](#the-owners-decisions-relayed-by-the-lead-2026-12-09).
