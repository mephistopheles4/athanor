# Claims: the machine

Each claim names the tests titled by its id, or how it is checked without one. The [philosophy](01-philosophy.md), [design patterns](02-design-patterns.md) and [modules](03-modules.md) cover all of athanor.

<!-- toc -->

- [Slots and their locks](#slots-and-their-locks)
- [The run limit](#the-run-limit)
- [The queue and giving up](#the-queue-and-giving-up)
- [Run files](#run-files)
- [Status and leftovers](#status-and-leftovers)
- [Prune](#prune)
- [The Docker engine and builder](#the-docker-engine-and-builder)

<!-- /toc -->

## Slots and their locks

**MC1.** On macOS a held run slot refuses a second holder and answers on its port on 127.0.0.1, and a connection to the Mac's own network address does not reach it. Test: [`slots.test.ts`](../../test/fast/slots.test.ts).

**MC2.** On Linux and macOS a slot is free again within 2 seconds of its holder being killed hard; on Windows the probe in ADR 0004 recorded the same for the named pipe. Test: [`slots.test.ts`](../../test/fast/slots.test.ts).

**MC3.** With every slot held, another caller is told once that it waits, keeps waiting while they stay held, and takes the slot that is released. Test: [`slots.test.ts`](../../test/fast/slots.test.ts).

**MC4.** Run slot n listens on port 47300 + n and server lock n on 47400 + n, for n up to 65; a lock number above 65 has no port and counts as held by nobody. Test: [`slots.test.ts`](../../test/fast/slots.test.ts).

**MC6.** On macOS a port another program holds counts as a held slot: `status` names the port and the `lsof` command that shows the program, and a run waits for it. On Linux and Windows a run slot held with no athanor answer still reads `free.`, and such a server lock reads `held.`. Test: [`slots.test.ts`](../../test/fast/slots.test.ts).

**MC13.** On Linux and Windows a lock listens on the abstract socket `\0<prefix>-<kind>-<n>` or the pipe `\\.\pipe\<prefix>-<kind>-<n>`. Test: [`slots.test.ts`](../../test/fast/slots.test.ts).

**WH9.** A run slot's holder answers with `slot`, `pid`, `started`, `repo`, `limit` and its 16-hex `run` id, and nothing else. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

## The run limit

**C8.** With the default limit of 2, three runs started together never have more than two containers at once, exactly one of them says it waits for a free slot, all three pass, and `status` sees both holders. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**C9.** `ATHANOR_MAX_RUNS` sets the run limit; a value that is not a positive whole number, empty included, ends the run with exit 125 before any Docker call; and a run that finds the slot after the limit held warns that another caller uses a different limit. Test: [`slots.test.ts`](../../test/fast/slots.test.ts).

## The queue and giving up

**WH5.** With a limit of 1 and three runs, `status` shows one holder and two waiters at positions 1 and 2, in the order they arrived. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

**WH6.** Runs take slots in the order they started waiting, and a free slot is left to an earlier waiter while it is live; a waiter whose heartbeat stopped is passed over once its heartbeat is 15 seconds old, which ends it being [live](../../GLOSSARY.md). Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

**WH7.** A run that waits past `--max-wait` or `ATHANOR_MAX_WAIT` ends with exit 75, outcome `busy` and a `NEXT:` line, starts no container and leaves no run file; a value that is not a whole number from 1 exits 125 with a `NEXT:` line. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

**MA1.** A waiting run prints its place again each time the number of runs ahead of it changes, and not while it stays the same. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

**MA2.** A run that still waits prints a line each minute saying how long it has waited and how many runs are ahead. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

## Run files

**WH1.** An `ATHANOR_OWNER` over 64 characters, or with a character other than letters, digits, space and `. _ - : @ / +`, ends the run with exit 125 and a `NEXT:` line before any Docker call; a valid one shows in `status`, in `status --json` and in the `athanor.owner` label. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

**WH2.** A live run keeps exactly one run file, with its id, pids, start, worktree, repo folder name, branch, command name, arguments, phase, slot, time limit, output counts and heartbeat; after a pass, a failure, a timeout, an interrupt or an error, none is left. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

**WH3.** `status` names the phase of a run that holds no slot yet, such as building the test image or taking its snapshot. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

**WH4.** While a test prints, `status` shows its line count, how long ago the last output came, and the time used of its limit, and `output.lastAt` stays within 5 seconds of the last line. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

## Status and leftovers

**C13.** `status` lists the run limit and where it came from, each slot's holder as it reports itself, a held slot whose answer is malformed or has no real start time as held with no details, and every athanor slot container with whether it is an orphan; it starts no container. Test: [`slots.test.ts`](../../test/fast/slots.test.ts).

**WH8.** The test container carries only the labels `athanor.slot`, `athanor.run`, `athanor.owner`, `athanor.repo`, `athanor.command` and `athanor.started`, none holding the worktree path, the branch or an argument, and `status` reads them back from a real container. Tests: [`runs.test.ts`](../../test/fast/runs.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts).

**WH10.** A container on a free slot shows in `status` with its owner, repo, command, start time and whether it still runs, and a `NEXT:` line that names `docker rm -f` or the next run on that slot. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

**WH11.** A run file whose heartbeat is stale and whose run holds no slot shows as `ended without cleaning up`, with its owner; the next run removes such a file once its heartbeat is over 10 minutes old and leaves a newer one. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

**WH12.** A live run whose parent process has ended is flagged in `status` as `its caller (pid <n>) has ended`, with a `NEXT:` line to stop its pid, and `status` stops nothing. Test: [`runs.test.ts`](../../test/fast/runs.test.ts).

## Prune

**C14.** `prune` removes `athanor:<hash>` tags unused for the given days, keeps newer ones and other images, and with `--dry-run` removes nothing; without `--days` it takes `pruneDays` from the machine configuration, else 30. Test: [`prune.test.ts`](../../test/fast/prune.test.ts).

**C26.** athanor leaves alone what is not its own or is in use: `prune` keeps a tag that is not a hash, a tag with no mark (which gets one), and a tag an athanor container uses; a run that finds a container of its slot's name without the `athanor.slot` label exits 125 and removes nothing; and an image pruned while a run waits for its slot is built again, never pulled. Test: [`prune.test.ts`](../../test/fast/prune.test.ts).

**MA3.** After a finished run on a local engine, at most once every 24 hours per state folder, athanor removes stopped orphan athanor slot and server containers whose OS lock is free (by full 64-hex ID without `-f`, with `-v` for servers) and old `athanor:<32 hex>` images unused past `pruneDays` (default 30), reusing `prune`'s rules, leaving unmarked tags, newer images, non-athanor images and containers, running containers and locked containers alone; a second run within 24 hours makes no clean-up Docker calls, and manual `athanor prune` stays images-only and leaves stopped orphan containers alone. Tests: [`prune.test.ts`](../../test/fast/prune.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts).

**MA4.** Post-run clean-up skips on a remote engine (`allowRemoteDocker`) and on `interrupted`, `busy`, or setup-error runs. Test: [`prune.test.ts`](../../test/fast/prune.test.ts).

**MA5.** Post-run clean-up never changes `outcome`, `exitCode`, or `RunResult`'s JSON fields, and on a Docker error prints at most one plain sanitized line. Test: [`prune.test.ts`](../../test/fast/prune.test.ts).

**MA6.** Post-run clean-up stops at its 5-second ceiling, killing a slow or hung Docker call, leaving the run's outcome and exit code unchanged and printing at most one plain line; a caller abort during clean-up stops quietly with no timeout line. Test: [`prune.test.ts`](../../test/fast/prune.test.ts).

**MA7.** Post-run clean-up never gets in the way of a concurrent run: it runs after the slot and run file are released, skips immediately when the OS prune lock is held, defers without touching `last-prune` while another live run is starting up (`config` or `image`), keeps any image whose mark was refreshed right before `docker rmi` or named in a live run file, and re-checks container state and OS lock right before each `docker rm`. Test: [`prune.test.ts`](../../test/fast/prune.test.ts).

## The Docker engine and builder

**L1.** An engine on this machine passes with no opt-out and no notice: a unix socket, the local pipe `npipe:////./pipe/<name>`, or tcp to 127.0.0.1, localhost or `[::1]`, from `DOCKER_HOST` or a context. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L2.** With no opt-out, an engine off this machine ends the run with exit 125, naming the setting it came from and `allowRemoteDocker`; an empty or unreadable endpoint, another pipe form, a pipe named `.` or `..`, loopback with user-info, and a value with no `://` count as off this machine. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L12.** That refusal comes before any call that contacts the engine, and with `DOCKER_HOST` set, before any Docker call at all. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L3.** With `allowRemoteDocker`, an engine off this machine runs, and the run names it once in a notice before any image check or build. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L9.** A run through the opt-out returns the same result fields as a local one. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L4.** No user name, password or control character from an endpoint is shown: user-info is removed up to the value's last `@`, the ssh helper's login is dropped from Docker's error text, and control characters are escaped. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L5.** A buildx builder off this machine, or one athanor cannot inspect or read, is refused unless the machine allows it; a builder on a local context passes, and without buildx the classic builder runs with no `buildx inspect` call. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L6.** `allowRemoteDocker` is read only from the machine configuration, as true or false: a repo configuration that sets it fails as an unknown key, and no environment variable sets it. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L7.** `allowRemoteDocker` alone does not let a plain tcp engine through, a host and port with no scheme included. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L8.** A builder reached over plain tcp, through a connection helper, or by a way athanor could not read needs `allowPlainTcp` as well as `allowRemoteDocker`; with neither, the refusal names `allowPlainTcp` first. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L10.** Every Docker call after the engine is read keeps the checked context and builder by name, and the run's own `DOCKER_TLS_VERIFY` and `PATH`. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L13.** A stopped engine says Docker is not reachable and to start it, with no buildx call, build or run; a remote builder's refusal names `docker buildx use default` and the opt-out with the machine file, and one athanor cannot inspect says to install or repair buildx. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**L15.** The engine's own docker builder, for `DOCKER_HOST` or for a context, gets no notice of its own beside the engine's. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**MC16.** The default sockets of Docker Desktop, Colima and OrbStack on macOS count as on this machine. Test: [`remote.test.ts`](../../test/fast/remote.test.ts).

**S4.** A context's tcp endpoint without TLS verification, or with its verification skipped, is refused with exit 125 before any build or run unless the machine configuration sets `allowPlainTcp`, with `allowRemoteDocker` too for another host; a repo that sets `allowPlainTcp` fails as an unknown key, and a value other than true or false is refused. Test: [`run.test.ts`](../../test/fast/run.test.ts).

