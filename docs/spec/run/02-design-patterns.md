# Run design patterns

<!-- toc -->

- [A core that returns, a CLI that prints](#a-core-that-returns-a-cli-that-prints)
- [Argument arrays, never a shell](#argument-arrays-never-a-shell)
- [One function decides what reaches the container](#one-function-decides-what-reaches-the-container)
- [Two clocks for the time limit](#two-clocks-for-the-time-limit)
- [A marker says the test started](#a-marker-says-the-test-started)
- [The container stays until athanor has read it](#the-container-stays-until-athanor-has-read-it)
- [An outcome beside the exit code](#an-outcome-beside-the-exit-code)
- [Check before any Docker call](#check-before-any-docker-call)
- [The copy refuses rather than repairs](#the-copy-refuses-rather-than-repairs)
- [Every refusal names its way out](#every-refusal-names-its-way-out)

<!-- /toc -->

## A core that returns, a CLI that prints

`run()` in the core takes options, reports progress through `onProgress`,
stops on an `AbortSignal` and returns a result. It never prints, exits or
registers a signal handler. `src/cli.ts` parses the arguments, turns `SIGINT`,
`SIGTERM`, `SIGHUP` (and `SIGBREAK` on Windows) into the abort, prints each
progress line as `athanor: <line>`, prints the result line, and returns the
result's `exitCode`. The tests drive the core directly, the CLI as a child
process, and the CLI's `resultLine` on its own. Options marked `@internal`,
such as the Docker command, the name prefix and short time limits, exist only
for tests.
[Core and CLI](../../adr/0003-core-and-thin-cli.md) ·
[resultLine](../../adr/0030-oomkilled-means-some-process-was-killed-not-the-test.md)

## Argument arrays, never a shell

Every child process, `git` and `docker` included, starts from an argument array
with `shell: false`, through `start` and `call` in `src/proc.ts`. The test
command goes to `docker run` as separate words after
`sh -c <boot script> athanor`, and the boot script runs it with `exec "$@"`, so
a `;` or a `$(...)` in an argument stays a literal character.
`scripts/check-source.mjs` fails the build on any shell use.
[No shell](../../adr/0002-no-shell.md)

## One function decides what reaches the container

`containerSettings` in `src/container-settings.ts` builds every option of the
test's `docker run`, the boot script and the command after it, and nothing
else adds one. The options are an allow-list: `--network none`,
`--cap-drop ALL` then six `--cap-add`, `no-new-privileges`, the limits, and no
`-e` but `ATHANOR_GRACE_LIMIT` and the ten proxy names written `-e NAME=`. The
fast tier compares the whole option list, so an option added under any
spelling fails it. The container's name is `<prefix>-slot-<n>`, and its
labels say whose run it is without a path, a branch or an argument.
[Six capabilities](../../adr/0016-the-container-keeps-six-capabilities.md)

## Two clocks for the time limit

The host starts a timer for the time limit and removes the container when it
fires, which makes the outcome `timeout`. The boot script starts a second
timer in the container, at the limit plus 60 seconds of grace, that runs
`kill -KILL -1`. It ends a container whose caller was killed hard and so never
removes it. `KILL` is kept among the six capabilities for this timer, so it
can end a test that switched to another user. The words are `kill -KILL -1`
because dash reads `kill -s KILL -1` as an option and signals nothing.
[Six capabilities](../../adr/0016-the-container-keeps-six-capabilities.md)

## A marker says the test started

The boot script unpacks the snapshot into `$HOME/work`, commits it with git
when the image has git, then prints `athanor-work <path>` and
`athanor-boot-ok` on stderr just before `exec "$@"`. The run strips both lines
from stderr and keeps the work line's path for the copy. A run with no marker
never started its test, whatever the container's exit, so its outcome is
`error`, exit 125, and a test's own 125 after the marker stays `fail`. A line
like either one after the marker is test output.
[Work line](../../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md)

## The container stays until athanor has read it

`docker run` gets no `--rm`. After the test, one `docker inspect` reads the
exit code, `OOMKilled` and the container's ID. A copy addresses the stopped
container by that ID, while the slot is still held. The container is removed
on every path, by ID after a copy and by name otherwise. A container left on a
slot by a caller killed hard is removed by the next run on that slot, before
it starts its own; one on that name without athanor's label is left alone,
and the run refuses the slot.
[Six capabilities](../../adr/0016-the-container-keeps-six-capabilities.md) ·
[Outputs](../../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md)

## An outcome beside the exit code

The result's `outcome` (`pass`, `fail`, `timeout`, `memory`, `interrupted`,
`error`, `busy`) tells a test's own 124, 125, 130 or 137 apart from athanor's.
`memory` carries `containerExitCode`, the container's own exit. A failed copy
carries `testExitCode`, so the test's result survives athanor's own exit 125.
A hit process limit has no outcome of its own: the test's exit decides it.
[OOMKilled](../../adr/0030-oomkilled-means-some-process-was-killed-not-the-test.md) ·
[Processes](../../adr/0028-a-command-can-raise-its-process-limit-up-to-a-machine-ceiling.md) ·
[Exit codes](../../../README.md#exit-codes)

## Check before any Docker call

What a run can refuse on its own inputs it refuses before the first Docker
call: the owner label, the wait, the configuration, a command's `outputs` and
the `--output` folder. A refused `--output` creates nothing.
[Outputs](../../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md)

## The copy refuses rather than repairs

`src/copy-out.ts` reads each `docker cp` tar stream itself. It reads names as
text and never resolves them, checks every segment against rules that hold on
every platform, writes only regular files and folders with exclusive creates,
and caps bytes, entries and time across the whole copy. Links, devices and
FIFOs are skipped and counted. On any refusal it removes what it made from its
own list, deepest first, and the run ends `error`.
[Outputs](../../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md) ·
[What was cut](../../adr/0038-guards-against-the-owners-own-machine-are-cut.md)

## Every refusal names its way out

`AthanorError` and the copy's `CopyError` each take a required `next`: what to
do instead. The CLI prints the message on an `athanor:` line and `next` on a
`NEXT:` line, and the JSON error result carries both as `message` and `next`.
A Docker or git message is quoted by its first line, without the user-info
part of an address or the login an ssh helper names.
[Rules for changes](../../../AGENTS.md#rules-for-changes)
