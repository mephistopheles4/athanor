# Machine design patterns

<!-- toc -->

- [The OS lock is the slot](#the-os-lock-is-the-slot)
- [Wait by polling every slot](#wait-by-polling-every-slot)
- [Holder answers are shown, never trusted](#holder-answers-are-shown-never-trusted)
- [Three places, three reaches](#three-places-three-reaches)
- [A run file with a heartbeat](#a-run-file-with-a-heartbeat)
- [The queue is read from the run files](#the-queue-is-read-from-the-run-files)
- [Phases follow the run's steps](#phases-follow-the-runs-steps)
- [Status reads and starts nothing](#status-reads-and-starts-nothing)
- [Leftovers are cleared by their next user](#leftovers-are-cleared-by-their-next-user)
- [Image tags age by their marks](#image-tags-age-by-their-marks)
- [Check the engine, then pin it](#check-the-engine-then-pin-it)
- [Every refusal names its way out](#every-refusal-names-its-way-out)

<!-- /toc -->

## The OS lock is the slot

A run holds slot n by listening on `\\.\pipe\athanor-slot-<n>` on Windows, the
abstract socket `\0athanor-slot-<n>` on Linux, or `127.0.0.1:<47300 + n>` on
macOS, with Node's `net.createServer`. A listen that fails because the name or
port is in use means the slot is held. The OS frees the lock when the process
ends, so a run killed hard leaves no lock behind. A server lock is the same
mechanism under the name `athanor-server-<n>`, or port 47400 + n, so a server
never holds a run slot. On macOS athanor holds at most 64 of each, and a lock
number above 65 has no port.
[Slot lock decision](../../adr/0004-the-os-lock.md) ·
[macOS lock decision](../../adr/0037-the-macos-lock-is-a-loopback-port.md)

## Wait by polling every slot

A run that finds every slot held says so once, through its progress line, and
tries slots 1 to N again every second until it holds one or is stopped. There
is no wake-up message between runs; the OS lock and the run files are the only
shared state. Once it holds a slot, the run asks slots 1 to N + 1 and warns
when a holder reports a different limit or slot N + 1 is held, since another
caller then uses another run limit.

## Holder answers are shown, never trusted

Whoever connects to a held lock gets one JSON line from the holder and the
connection closes. A run slot's line holds `slot`, `pid`, `started`, `repo`
(the repo folder name), `limit` and `run`; a server lock's holds its own
fields. `status` asks each lock with a one-second limit, reads at most 4096
bytes, and shows an answer only when it is one line of the right shape. Any
other answer counts as a held lock with no details. athanor acts on no field
of an answer but the limit check above.
[Slot lock decision](../../adr/0004-the-os-lock.md) ·
[Cut guards](../../adr/0038-guards-against-the-owners-own-machine-are-cut.md)

## Three places, three reaches

A run's details sit where their reach allows. The lock's answer adds only the
random run id. The test container's labels add `athanor.run`, `athanor.owner`
(when set), `athanor.repo`, `athanor.command` (a named command's name) and
`athanor.started` to `athanor.slot`, so `docker ps` and a leftover container
say whose they are. Paths, branches, arguments, phases and progress go only in
the run file. A field can move outward later as an addition; moving one back
would break the public interface.
[Run file decision](../../adr/0043-a-runs-details-live-in-a-run-file-and-slots-go-in-arrival-order.md)

## A run file with a heartbeat

Each run keeps `runs/<run id>.json` in the state folder, named by 16 hex
digits from Node's crypto source. It writes the file at each phase change, at
most every 2 seconds while the test prints, and at least every 5 seconds as a
heartbeat, each time to a temporary file renamed over the old one. A failed
write waits for the next tick and never ends the run. The run removes the file
on every ending. A run is live while its heartbeat is under 15 seconds old or
while it holds its slot. Readers treat each file as untrusted JSON: one of the
wrong shape, or whose name does not match its id, is skipped.
[Run file decision](../../adr/0043-a-runs-details-live-in-a-run-file-and-slots-go-in-arrival-order.md)

## The queue is read from the run files

Every run joins the queue before it takes a slot: its run file gets phase
`waiting` and `waitingSince`. Before each round of tries, a run reads every
run file and takes a free slot only when no live waiter is ahead of it, by
earliest `waitingSince` and then the lower run id. No process keeps the
queue; each run works out its own place. A waiter that dies stops its
heartbeat and drops out within 15 seconds.
[Run file decision](../../adr/0043-a-runs-details-live-in-a-run-file-and-slots-go-in-arrival-order.md)

## Phases follow the run's steps

A run moves through `config`, `image`, `snapshot`, `waiting`, `starting`,
`running`, `copying` and `cleaning`, the order the run part takes its steps
in. While `running`, it counts the lines and bytes of the test's output as
they stream and keeps the time of the last one. It keeps no copy of the
output. `status` turns the phase into words, and for a running test shows the
time used of its limit.

## Status reads and starts nothing

`athanor status` reads the run limit, asks each lock, lists containers with an
athanor slot or server label, and reads the run files. It starts, stops and
removes nothing, and it runs no engine check, since it sends no repo data.
Each line says where its facts came from (`as the holder reports`, `as the run
reports`). Text from a run file or a label has its control characters shown as
`?`. A finding that wants action, such as a caller that has ended or a
container on a free slot, gets a `NEXT:` line.
[Core and CLI decision](../../adr/0003-core-and-thin-cli.md)

## Leftovers are cleared by their next user

athanor never sweeps the machine on its own. The next run on a slot removes
that slot's old container, and only when it carries the `athanor.slot` label;
a container of that name without the label stops the run. Each run removes run
files whose heartbeat is over 10 minutes old, and temporary run files of that
age. `prune` removes old images only when asked.

## Image tags age by their marks

Each use of an image touches a mark named by its hash in the state folder's
`images` folder. `prune` reads the marks: it removes an `athanor:<32 hex>` tag
whose mark is older than the age given, and keeps a tag any athanor container
uses. A tag with no mark gets one, so it ages from the first prune that sees
it. Other images, and other `athanor` tags, are left alone.

## Check the engine, then pin it

Before any build or run, the engine is read as Docker reads it, from
`DOCKER_HOST` or the active context. Plain tcp is refused first, then an
engine off this machine, both before any call that contacts the engine. Then
`docker version` checks that it answers, and the buildx builder is read
strictly, each node held to the engine's rules. What passed is pinned: every
later Docker call gets the checked context and builder by name, with the run's
own environment. Every endpoint athanor shows has its user-info removed and
its control characters escaped.
[Remote engine decision](../../adr/0021-docker-off-this-machine-refused-by-default.md) ·
[Plain tcp decision](../../adr/0013-plain-tcp-refused-by-default.md) ·
[Cut guards](../../adr/0038-guards-against-the-owners-own-machine-are-cut.md)

## Every refusal names its way out

A bad `ATHANOR_OWNER`, `ATHANOR_MAX_RUNS`, `--max-wait` or `ATHANOR_MAX_WAIT`,
an engine or builder athanor refuses, and a stopped engine each end the run
with exit 125, before any build or container, with a message and a `NEXT:`
line. A run that gives up waiting ends with exit 75 and its own
`NEXT:` line.
[Refusals rule](../../../AGENTS.md#rules-for-changes)
