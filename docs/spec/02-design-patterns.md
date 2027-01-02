# athanor design patterns

The patterns athanor repeats, each said once, grouped by area in roughly the
order a run meets them: the configuration, the snapshot, the container, the
result, the machine and the server, then athanor's own checks and release. The code wins where this
disagrees with it.

<!-- toc -->

- [Everything is checked before Docker](#everything-is-checked-before-docker)
- [Every refusal names its way out](#every-refusal-names-its-way-out)
- [Messages show names, never content](#messages-show-names-never-content)
- [One table of keys](#one-table-of-keys)
- [One configuration, read whole](#one-configuration-read-whole)
- [Every value keeps its source and its pick order](#every-value-keeps-its-source-and-its-pick-order)
- [Argument arrays, never a shell](#argument-arrays-never-a-shell)
- [Paths are checked after links](#paths-are-checked-after-links)
- [A build path is a string or a `config` object](#a-build-path-is-a-string-or-a-config-object)
- [A scratch folder per run](#a-scratch-folder-per-run)
- [Recording the work on a copy of the index](#recording-the-work-on-a-copy-of-the-index)
- [Every set of files is a git tree](#every-set-of-files-is-a-git-tree)
- [One archive step, in a folder of athanor's own](#one-archive-step-in-a-folder-of-athanors-own)
- [Three git environments](#three-git-environments)
- [Settle before the slot, carry after it](#settle-before-the-slot-carry-after-it)
- [A base rides after the tree](#a-base-rides-after-the-tree)
- [One function builds each container](#one-function-builds-each-container)
- [A marker says the command started](#a-marker-says-the-command-started)
- [The container ends itself when athanor can't](#the-container-ends-itself-when-athanor-cant)
- [The container stays until athanor has read it](#the-container-stays-until-athanor-has-read-it)
- [An outcome beside the exit code](#an-outcome-beside-the-exit-code)
- [The copy refuses rather than repairs](#the-copy-refuses-rather-than-repairs)
- [A core that returns, a CLI that prints](#a-core-that-returns-a-cli-that-prints)
- [The OS lock is the slot](#the-os-lock-is-the-slot)
- [Holder answers are shown, never trusted](#holder-answers-are-shown-never-trusted)
- [Three places, three reaches](#three-places-three-reaches)
- [The queue is read from run files](#the-queue-is-read-from-run-files)
- [Status reads and starts nothing](#status-reads-and-starts-nothing)
- [Leftovers are cleared by their next user](#leftovers-are-cleared-by-their-next-user)
- [Image tags age by their marks](#image-tags-age-by-their-marks)
- [Check the engine, then pin it](#check-the-engine-then-pin-it)
- [A short-lived container asks the image](#a-short-lived-container-asks-the-image)
- [Built before every use, with install scripts off](#built-before-every-use-with-install-scripts-off)
- [An agent's fast runs go through athanor](#an-agents-fast-runs-go-through-athanor)
- [Workflows read as lines](#workflows-read-as-lines)
- [Two Node lines and one required check](#two-node-lines-and-one-required-check)
- [The pack is checked against a rebuild](#the-pack-is-checked-against-a-rebuild)
- [The release checks first, then only stages](#the-release-checks-first-then-only-stages)

<!-- /toc -->

## Everything is checked before Docker

A run refuses what it can on its own inputs before its first Docker call:
`ATHANOR_OWNER`, the wait, the machine file and run limit, the repo root, the
configuration, a command's `outputs` and the `--output` folder. Such a refusal
exits 125 with no image built, no slot taken and nothing created. The engine
checks, the image, the snapshot and a base come next, all before the wait.
`serve` checks the flags, the configuration, the engine, the image, its
`WORKDIR`, each writable folder on the host and in the image, and both mount
paths before it takes a server lock.
[ADR 0023](../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md) ·
[ADR 0032](../adr/0032-a-named-base-rides-in-the-snapshot.md)

## Every refusal names its way out

Every refusal is an `AthanorError`, or the copy's `CopyError`, with a message
and a required `next`. The CLI prints them on an `athanor:` line and a `NEXT:`
line, and the JSON result carries both. Each message names the file, key or
path to fix, such as `mkdir -p` for a missing writable folder. The repo's
scripts, test runner and hook follow the same rule.
[Rules for changes](../../AGENTS.md#rules-for-changes)

## Messages show names, never content

A quoted name from a configuration, a run file or a label has its control and
format characters escaped. A repo configuration that can't be read or parsed
gets a message with no file content, system error text or host path. A
configuration-side file, or the base's pack, that can't be read or written is
named by its error code, never its absolute path, which holds the account
name. A Docker or git message is quoted by its first line, without the
user-info of an address or the login an ssh helper names.

## One table of keys

`KEYS` in [`run-config.ts`](../../src/run-config.ts) lists every key once:
whether a repo may set it, whether the machine file may, and the check on its
value. A key in the wrong file is unknown there, and the message lists the
keys that file takes. Keys are looked up in a list, so `__proto__` is unknown,
never found on a prototype.
[ADR 0009](../adr/0009-machine-configuration-and-ceilings.md)

## One configuration, read whole

`athanor.json` and the `athanor` key in `package.json` together are a refusal.
The CLI takes `--config` on `run` and `serve`, else `ATHANOR_CONFIG`, empty
counting as unset, and resolves it from the current folder; the core refuses a
relative path. Messages show the path as given, and `--json` the absolute one.
An outside configuration replaces the repo's whole and wins over it; making
that a refusal later would change the public interface.
[ADR 0039](../adr/0039-an-outside-configuration-is-a-second-source-of-build-files.md)

## Every value keeps its source and its pick order

`memory`, `cpus`, `timeoutMinutes` and `processes` take the command's own
value, then the top level, then the machine file, then the default; a server
does the same and has no time limit, and a whole command given after `--` takes the top level.
Each picked value carries its source, such as `commands.mutation.memory`, so a
message names the file to change, and is held to its ceiling; a default over a
ceiling sends the user to the repo configuration. Only the command that runs
meets the ceilings, but every command and server gets the shape checks. `cpus`
has no default, and a set `maxCpus` is the `cpus` of a run that sets none.
`processes` defaults to the smaller of 1024 and `maxProcesses`.
[ADR 0017](../adr/0017-no-cpu-limit-unless-one-is-configured.md) ·
[ADR 0028](../adr/0028-a-command-can-raise-its-process-limit-up-to-a-machine-ceiling.md)

## Argument arrays, never a shell

Every child process starts from an argument array with `shell: false`, through
[`proc.ts`](../../src/proc.ts). A configured command is an array, and takes
words from the command line only with `"args": true`. The test command follows
`sh -c <boot script> athanor`, which runs it with `exec "$@"`, so a `;` or
`$(...)` stays literal. Recording git calls set `GIT_LITERAL_PATHSPECS=1`, so
`secret[1].env` names that file, and a checked base name follows
`--end-of-options`. `scripts/check-source.mjs` fails on any other form in
`bin/`, `src/`, `scripts/` and `.claude/hooks/`.
[ADR 0002](../adr/0002-no-shell.md)

## Paths are checked after links

A repo path is checked to stay inside the repo root's real path, then resolved
through links and checked again. A configuration-side path gets the same
against the configuration folder, and must also be relative, of its kind and
in no `.git` entry. Both compare segment by segment, ignoring case on Windows,
and return a path with forward slashes, which an input keeps under the context
root. A repo's configuration file may be a link; ADR 0038 says why.
[ADR 0010](../adr/0010-inputs-keep-their-repo-relative-path.md) ·
[ADR 0038](../adr/0038-guards-against-the-owners-own-machine-are-cut.md)

## A build path is a string or a `config` object

In an outside configuration, `dockerfile`, `context` and each `inputs` entry
is a repo-relative string or `{ "config": "<path>" }`; a repo configuration
refuses the object form. A configuration-side Dockerfile with a repo context
goes in at `.athanor-dockerfile`; the reverse is refused. Each
configuration-side file is read once as bytes, with no git filter, at mode
`100644`. One `git fast-import` stores all of a context's files; a Dockerfile
or an input named on its own gets one each. An interrupt ends it. A configuration-side context takes every regular file but `.git`
entries and refuses any other kind. A path taken twice is refused.
[ADR 0039](../adr/0039-an-outside-configuration-is-a-second-source-of-build-files.md)

## A scratch folder per run

Each run makes a folder under `runs/` in the state folder: an object folder
whose `info/alternates` names the repo's store, the index copies, an empty
file, the archive folder and, with a base, the pack. athanor writes the
alternates file because `GIT_ALTERNATE_OBJECT_DIRECTORIES`'s separator differs
by platform. The run removes the folder at its end, and each `run`, `serve`
and `prune` removes any older than 24 hours.
[ADR 0007](../adr/0007-snapshots-never-write-the-repo.md)

## Recording the work on a copy of the index

The snapshot is the tree `git write-tree` makes from a copy of the index after
`git add -u`, which turns `git add -N` entries into real ones, or with
`--untracked` after `git add -A`. When HEAD holds the same tree, the snapshot is
HEAD's commit. Each
`--ignored` path is then added to that index with `git add -f`, and refused if
git left out any file it names. Every git
call sets `GIT_INDEX_FILE` to a copy and `GIT_OBJECT_DIRECTORY` to the run's
folder. The copy keeps the index's file times, since git trusts a cached stat
only for a file older than the index. A run without `--untracked` says how
many untracked files it left out.
[ADR 0007](../adr/0007-snapshots-never-write-the-repo.md),
[ADR 0047](../adr/0047-a-run-takes-ignored-files-by-name.md),
[ADR 0048](../adr/0048-the-snapshot-is-written-from-the-index.md)

## Every set of files is a git tree

The build context is the tree of the tracked files under `context`, with each
`inputs` and configuration-side file added, wrapped in a commit with no parent
and a fixed author, date and message. The tag hashes `athanor-image-v3`,
the tree id and the Dockerfile's path in the context, so it stays the same across clones, worktrees and git versions.
An untracked input, an input folder and a Dockerfile not tracked under the
context are refused.
[ADR 0006](../adr/0006-the-image-is-built-from-the-hashed-set.md)

## One archive step, in a folder of athanor's own

Every tar stream comes from `git archive` with `GIT_DIR` set to a bare folder
in the scratch folder, of the repo's object format. Its `info/attributes` is
`* -export-ignore -export-subst -filter`. Each archive pins
`core.autocrlf=false`, `core.eol=lf` and an empty `core.attributesFile`; the
snapshot's pins `tar.umask=0002`, the build context's `0022`. The tree's own
`text`, `eol`, `ident` and `working-tree-encoding` attributes still apply.
[ADR 0020](../adr/0020-the-archive-step-carries-the-tree-as-committed.md)

## Three git environments

Recording calls take the host's git configuration and `GIT_*` variables, clean
filters included, apart from the index, object folder and pathspecs. The
archive step takes the host's environment minus `GIT_COMMON_DIR` and
`GIT_WORK_TREE`. Base calls run clean: no inherited `GIT_*`, an empty global
config, no system config or attributes, lazy fetching off. The repo's own
config, replace refs and grafts included, is still read there.
[ADR 0042](../adr/0042-a-snapshots-git-calls-take-the-hosts-git-settings.md)

## Settle before the slot, carry after it

The image is settled before the wait, so a cold build never holds a slot, and
again once the slot is held, in case a prune removed it. A base is resolved
before the wait, so one that can't be carried never takes a slot; its pack is
built after, so the history sits in the state folder as briefly as it can.
[ADR 0032](../adr/0032-a-named-base-rides-in-the-snapshot.md)

## A base rides after the tree

A carried base is four files, `pack`, `shallow`, `refs` and `tree`, added to
the snapshot's tar under `.athanor-base/` with `git archive --add-file` and
removed once the archive ends. The pack holds every commit from the merge
bases onward on both sides, with each tree and file they reach. Inside, one of
two fixed boot scripts, by object format, replaces the git block and rebuilds
the repository. Without a base, nothing changes.
[ADR 0032](../adr/0032-a-named-base-rides-in-the-snapshot.md)

## One function builds each container

`containerSettings` in
[`container-settings.ts`](../../src/container-settings.ts) builds every option
of the test's `docker run`, the boot script and the command, as an allow-list;
the fast tier compares the whole list. The Docker options of the repo, the command's or
server's own entry, the machine and the command line follow the
defaults, all but seven that break a run
([ADR 0051](../adr/0051-a-run-takes-any-docker-option-but-seven.md)). It sets no proxy name, so the Docker
client's own proxy settings reach the test, as they reach any container.
[`serve-settings.ts`](../../src/serve-settings.ts) does the same for a server
with the same Docker options. Its writable check gets the limits, the
capabilities and any `--user`. A mount of the user's on a folder athanor would
mount takes its place, since Docker refuses two on one folder
([ADR 0052](../adr/0052-a-server-takes-any-docker-option-but-those-that-break-it.md)).
`SERVE_BOOT` is fixed text: the `argv` follows as `$@`, and paths go in as
`--mount` values, so one holding a comma, a double quote or a control
character is refused.
[ADR 0016](../adr/0016-the-container-keeps-six-capabilities.md) ·
[ADR 0046](../adr/0046-a-test-run-has-the-network.md) ·
[ADR 0034](../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md)

## A marker says the command started

The boot script unpacks the snapshot into `$HOME/work`, commits it when the
image has git, and prints the work line and `athanor-boot-ok` on stderr just
before `exec "$@"`; a server's prints the marker only. athanor strips both.
With no marker the test never started, so the outcome is `error`, exit 125,
and a test's own 125 after it stays `fail`. Lines after the marker are output.
After a server's marker, `serve` asks `docker port` for up to 30 seconds,
removes a container published anywhere but 127.0.0.1 unless a Docker option
publishes too, and then reports
`serving`: the port is published, which does not mean the server listens yet.
[ADR 0023](../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md)

## The container ends itself when athanor can't

A host timer removes the container at the time limit, making the outcome
`timeout`. A second timer in the boot script, 60 seconds later, runs
`kill -KILL -1` for a caller killed hard; `KILL` is kept for it. It is written
`-KILL` because dash reads the `-1` in `kill -s KILL -1` as an option. A server's stdin is a pipe athanor holds open
and never writes; when it closes, the boot script sends `kill -TERM -1`, waits
5 seconds and sends `kill -KILL -1`. On Windows a hard kill leaves the server
running until the next `serve` sweeps it.
[ADR 0016](../adr/0016-the-container-keeps-six-capabilities.md) ·
[ADR 0034](../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md)

## The container stays until athanor has read it

`docker run` gets no `--rm`. One `docker inspect` reads the exit code,
`OOMKilled` and the ID, and the copy addresses the stopped container by ID
while the slot is held. Every path removes it, by ID after a copy and by name
otherwise. A server's container goes with `docker rm -f -v` on every path, and
then its lock.
[ADR 0023](../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md)

## An outcome beside the exit code

A run's `outcome` (`pass`, `fail`, `timeout`, `memory`, `interrupted`,
`error`, `busy`) tells a test's own 124, 125, 130 or 137 apart from athanor's.
`memory` carries `containerExitCode`, and a failed copy `testExitCode`. Docker
flags no hit process limit, so the test's exit decides it. A serve ends
`stopped` (130), which wins over the server's exit, `exited` with the server's
code, `memory` (137) or `error` (125), with `ranMs` only after the marker.
[ADR 0030](../adr/0030-oomkilled-means-some-process-was-killed-not-the-test.md) ·
[Exit codes](../../README.md#exit-codes)

## The copy refuses rather than repairs

[`copy-out.ts`](../../src/copy-out.ts) reads each `docker cp` tar itself:
names as text, never resolved, each segment checked against rules that hold on
every platform. It writes only files and folders, with exclusive creates, and
caps bytes, entries and time. A hard link to a file it wrote becomes a file;
other links, devices and FIFOs are skipped and counted. On a refusal or a
failed write it removes what it made, deepest first. The same name rules check
`outputs` and `writable`.
[ADR 0023](../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md) ·
[ADR 0050](../adr/0050-what-a-copy-of-outputs-keeps-counts-and-refuses.md)

## A core that returns, a CLI that prints

`run()` and `serve()` take options, report through `onProgress`, stop on an
`AbortSignal` and return a result. [`cli.ts`](../../src/cli.ts) turns
`SIGINT`, `SIGTERM`, `SIGHUP` and, on Windows, `SIGBREAK` into the abort,
prints `athanor:` lines on stderr, and returns the exit code. With `--json`, a
run writes one object on stdout and moves the test's stdout to stderr; a serve
writes `serving` and `ended` lines. Options marked `@internal`, such as the
Docker command and name prefix, exist for tests.
[ADR 0003](../adr/0003-core-and-thin-cli.md)

## The OS lock is the slot

A run holds slot n by listening on `\\.\pipe\athanor-slot-<n>` on Windows, the
abstract socket `\0athanor-slot-<n>` on Linux, or `127.0.0.1:<47300 + n>` on
macOS; a listen that fails means the slot is held. A server lock is the same
under `<prefix>-server-<n>` or port 47400 + n, taken at once or refused, never
queued. On macOS athanor holds at most 64 of each.
[ADR 0004](../adr/0004-the-os-lock.md) ·
[ADR 0037](../adr/0037-the-macos-lock-is-a-loopback-port.md)

## Holder answers are shown, never trusted

A held lock answers one JSON line: a slot its `slot`, `pid`, `started`,
`repo`, `limit` and `run`; a server lock its pid, start, repo, limit, name and
host port. `status` asks with a one-second limit, reads at most 4096 bytes,
and shows only one line of the right shape. athanor acts only on `limit`:
after taking a slot, a run asks slots 1 to the run limit plus one and warns of another run
limit. [ADR 0004](../adr/0004-the-os-lock.md)

## Three places, three reaches

The lock's answer, which crosses the network on Windows and reaches containers
on macOS, adds only the run id. Labels add `athanor.run`, `athanor.owner`,
`athanor.repo`, `athanor.command` and `athanor.started` to `athanor.slot`, or
`athanor.server=<n>`. Paths, branches, arguments, phases and progress stay in
the run file. A field can move outward later; moving one back would break the
public interface.
[ADR 0043](../adr/0043-a-runs-details-live-in-a-run-file-and-slots-go-in-arrival-order.md)

## The queue is read from run files

Each run writes `runs/<run id>.json`, its id 16 random hex digits, at each
phase, at most every 2 seconds while the test prints and at least every 5, to
a temporary file renamed over the old. A failed write waits for the next tick.
While `running` it counts lines and bytes, never copies output. A run joins
the queue as `waiting`, then every second reads all run files and takes a free
slot only when no live waiter is ahead, by `waitingSince` then run id. No
process keeps the queue; a waiter that stops its heartbeat drops out within 15
seconds. Readers skip a file of the wrong shape or name.
[ADR 0043](../adr/0043-a-runs-details-live-in-a-run-file-and-slots-go-in-arrival-order.md)

## Status reads and starts nothing

`athanor status` asks each lock, lists labelled containers and reads the run
files. It starts and removes nothing and runs no engine check. It turns each
phase into words and shows a running test's time used of its limit. Each line
says whose report it is (`as the holder reports`), and control characters from
a run file or label show as `?`. A caller that has ended, or a container on a
free slot, gets a `NEXT:` line.

## Leftovers are cleared by their next user

The next run on a slot removes that slot's old container if it carries
`athanor.slot`, and stops on one that doesn't. Each run removes run files
older than 10 minutes. `serve` takes each other free lock within `maxServers`
for a moment, marked `sweep`, removes its labelled container and volumes, and
lets go. When every lock is held, one of them for a sweep, it asks again every
quarter second for up to 30 seconds; otherwise it tries once more after a
second. Once every 24 hours per state folder (tracked by `last-prune`), after a
finished run on a local engine releases its slot and run file, athanor also
sweeps stopped orphan athanor slot and server containers (checking each
container's OS lock before removing by full 64-hex ID without `-f`, with `-v`
for servers) and old images within a 5-second ceiling.
[ADR 0034](../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md) ·
[ADR 0049](../adr/0049-athanor-cleans-up-old-images-and-stopped-containers-after-a-run.md)

## Image tags age by their marks

Each use touches a mark named by the image's hash in the state folder. `prune`
and daily post-run clean-up share the same image pruning pass: both remove an
`athanor:<32 hex>` tag whose mark is older than the age given, keep one any
athanor container uses, and give an unmarked tag a mark. Other images are left
alone, and manual `prune` removes no containers.
[ADR 0049](../adr/0049-athanor-cleans-up-old-images-and-stopped-containers-after-a-run.md)

## Check the engine, then pin it

The engine is read as Docker reads it, from `DOCKER_HOST` or the context.
Plain tcp is refused, then an engine off this machine, before any call
contacts it, unless the machine sets `allowPlainTcp` or `allowRemoteDocker`.
`docker version` checks it answers, and each buildx node is held to the same
rules. Later calls get the checked context and builder by name. A shown
endpoint loses its user-info.
[ADR 0021](../adr/0021-docker-off-this-machine-refused-by-default.md) ·
[ADR 0013](../adr/0013-plain-tcp-refused-by-default.md)

## A short-lived container asks the image

Before the server starts, a container with no mount and `--network none` runs
a fixed `sh` loop that prints each writable folder the server's user can't
write: the image's user, or the one `--user` names. A volume on a folder the image lacks would start owned by root.
[ADR 0034](../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md)

## Built before every use, with install scripts off

`scripts/build.mjs` clears `dist/` and compiles `src/` with the repo's own
`tsc`; each test tier and every pack runs it first. `test/run.mjs` then drops
`ATHANOR_CONFIG` and runs one test file per CPU, and a filter picks files by
name. The tests import the core as `#dist/...`, which `test/tsconfig.json`
maps to `src/`. `.npmrc` holds only `ignore-scripts=true`; CI checks that npm
reads it and that every package resolves from the public registry, then runs
`npm audit signatures`.
[ADR 0018](../adr/0018-typescript-compiled-to-dist-with-install-scripts-off.md)

## An agent's fast runs go through athanor

`athanor.json` runs the fast tier, both type checks and the source check in an
image from `test/container/Dockerfile`. A PreToolUse hook reads each Bash and
PowerShell call as data and refuses a host fast run while athanor is on PATH,
naming `athanor run fast` and what to do when athanor can't run it. The runner
still takes `--host-fallback='<reason>'` on the fast tier alone. The hook
fails open, never allows explicitly, and on Windows runs `bin/athanor.mjs` in
place of the `.cmd` shim.
[ADR 0024](../adr/0024-a-hook-holds-agent-fast-runs-to-athanor.md),
[ADR 0053](../adr/0053-when-athanor-cant-run-the-tests-stay-off-the-host.md)

## Workflows read as lines

`scripts/check-workflows.mjs` and the Node lines test read workflows line by
line, block style only, since a YAML package would widen the supply chain.
They guard against mistakes; the owner's review is the control. The rules are
those in [AGENTS.md](../../AGENTS.md#running-the-tests), plus
`package-manager-cache: false` and no `cache` or `registry-url` on setup-node.
[ADR 0019](../adr/0019-releases-are-staged-by-a-trusted-publisher-and-approved-twice.md)

## Two Node lines and one required check

`engines.node` is `>=24`, `@types/node` keeps major 24, and both TypeScript
configurations target `es2024`. `suite` runs 24 and 26 on Linux; the rest, the
release pin and `node:24-alpine` stay on 24, and a test fails on drift. The
ruleset requires `ci`, which runs with `if: always()` and fails unless every
job it needs succeeded, since GitHub counts a skipped required check as
passing. `ci-macos` and `ci-windows` don't block a merge; the release waits
for the whole run.
[ADR 0040](../adr/0040-two-node-lines-the-floor-and-the-newest-lts.md)

## The pack is checked against a rebuild

`scripts/check-pack.mjs` allows only `bin/*.mjs`, the files directly under
`dist/`, `README.md`, `LICENSE` and `package.json`, and needs
`dist/index.d.ts`. CI compares the packed `dist/` with a fresh build, installs
the tarball, and type-checks an import that can't name a test-only option. The
rebuild uses the same compiler, so it can't see a hijacked one.
[Release and CI](../threat-model.md#release-and-ci)

## The release checks first, then only stages

The `check` job refuses, before any repo code runs, a ref that is not a `v*`
tag, a start that is neither the owner's nor release-please's on a stable
version's tag, and a commit that is neither `main`'s head nor behind it. It
waits for the commit's `ci` run, and refuses one that is not green. `scripts/check-release-ref.mjs`
matches the tag to the version. The job tests, packs once and checks the pack.
`publish` never checks out the repo and stages exactly that tarball, under the
dist-tag its own version names. Dependabot waits 7 days, holds the major of
`@types/node`, and never moves a `node-version`; the owner
moves that pin by hand. [ADR 0035](../adr/0035-a-tag-starts-staging.md) ·
[ADR 0045](../adr/0045-merging-the-release-pull-request-is-the-release.md) ·
[The release steps](../releasing.md#each-release)
